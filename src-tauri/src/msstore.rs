//! Fiches du catalogue public du Microsoft Store (API « displaycatalog »,
//! sans clé), pour les jeux Xbox / Microsoft Store absents de Steam
//! (Minecraft, Roblox…). On y trouve les visuels officiels du Store, la
//! description, l'éditeur et les catégories.

use serde_json::Value;

use crate::db::Artwork;
use crate::models::Metadata;

const CATALOG: &str = "https://displaycatalog.mp.microsoft.com/v7.0/products/lookup";

pub struct StoreLookup {
    pub meta: Metadata,
    pub artwork: Option<Artwork>,
}

/// Famille de paquet (`Editeur.Nom_hash`) tirée de l'URI de lancement
/// `shell:AppsFolder\<famille>!<application>`.
pub fn package_family(launch_uri: &str) -> Option<&str> {
    let rest = launch_uri.strip_prefix(r"shell:AppsFolder\")?;
    let family = rest.split('!').next()?;
    (family.contains('_') && !family.is_empty()).then_some(family)
}

/// `None` = échec réseau ; `Some(None)` = paquet inconnu du Store.
pub fn lookup(agent: &ureq::Agent, family: &str) -> Option<Option<StoreLookup>> {
    let body: Value = agent
        .get(CATALOG)
        .query("alternateId", "PackageFamilyName")
        .query("value", family)
        .query("market", "FR")
        .query("languages", "fr-FR")
        .query("fieldsTemplate", "details")
        .call()
        .ok()?
        .into_json()
        .ok()?;
    Some(parse(&body))
}

fn parse(body: &Value) -> Option<StoreLookup> {
    let product = body.get("Products")?.as_array()?.first()?;
    let local = product.get("LocalizedProperties")?.as_array()?.first()?;
    let text = |key: &str| {
        local
            .get(key)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from)
    };

    let images: Vec<(&str, &str, u64)> = local
        .get("Images")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .filter_map(|image| {
                    Some((
                        image.get("ImagePurpose")?.as_str()?,
                        image.get("Uri")?.as_str()?,
                        image.get("Width").and_then(Value::as_u64).unwrap_or(0),
                    ))
                })
                .collect()
        })
        .unwrap_or_default();
    // Plus grande image d'un type donné, en https et redimensionnée par le
    // serveur d'images du Store (les originaux font jusqu'à 4K).
    let image = |purposes: &[&str], width: u32| {
        purposes.iter().find_map(|purpose| {
            images
                .iter()
                .filter(|(p, _, _)| p == purpose)
                .max_by_key(|(_, _, w)| *w)
                .map(|(_, uri, _)| {
                    let uri = uri.strip_prefix("//").map_or(uri.to_string(), |rest| format!("https://{rest}"));
                    format!("{uri}?w={width}")
                })
        })
    };
    let cover = image(&["BoxArt", "Poster", "FeaturePromotionalSquareArt"], 600);
    let backdrop = image(&["SuperHeroArt", "TitledHeroArt", "Screenshot"], 1920);

    let release_date = product
        .get("MarketProperties")
        .and_then(Value::as_array)
        .and_then(|list| list.first())
        .and_then(|market| market.get("OriginalReleaseDate"))
        .and_then(Value::as_str)
        .and_then(|date| date.get(..10))
        .filter(|date| date.as_bytes().get(4) == Some(&b'-'))
        .map(String::from);

    let categories: Vec<&str> = product
        .get("Properties")
        .and_then(|props| props.get("Categories"))
        .and_then(Value::as_array)
        .map(|list| list.iter().filter_map(Value::as_str).collect())
        .unwrap_or_default();

    let meta = Metadata {
        description: text("ShortDescription").or_else(|| text("ProductDescription")),
        publisher: text("PublisherName"),
        developer: text("DeveloperName"),
        release_year: release_date.as_deref().and_then(|d| d[..4].parse().ok()),
        release_date,
        genres: genres(&categories),
        header_url: None,
    };
    let artwork = match (cover, backdrop) {
        (Some(cover_url), Some(backdrop_url)) => Some(Artwork { cover_url, backdrop_url, replace_existing: true }),
        (Some(cover_url), None) => Some(Artwork { backdrop_url: cover_url.clone(), cover_url, replace_existing: true }),
        (None, Some(backdrop_url)) => Some(Artwork { cover_url: backdrop_url.clone(), backdrop_url, replace_existing: true }),
        (None, None) => None,
    };
    Some(StoreLookup { meta, artwork })
}

/// Catégories du Store converties dans les genres utilisés par les fiches
/// Steam (ceux que l'accueil sait classer) ; les autres sont gardées telles quelles.
fn genres(categories: &[&str]) -> Vec<String> {
    let mut genres: Vec<String> = Vec::new();
    let mut push = |genre: &str| {
        if !genres.iter().any(|g| g == genre) {
            genres.push(genre.to_string());
        }
    };
    for category in categories {
        match category.to_lowercase().as_str() {
            "action & adventure" => {
                push("Action");
                push("Adventure");
            }
            "racing & flying" => push("Racing"),
            "role playing" => push("RPG"),
            "simulation" => push("Simulation"),
            "strategy" => push("Strategy"),
            "sports" => push("Sports"),
            "shooter" => push("Shooter"),
            "family & kids" | "puzzle & trivia" | "card & board" => push("Casual"),
            // Catégorie fourre-tout du Store, sans intérêt pour le classement.
            "other" => {}
            _ => push(category),
        }
    }
    genres
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::{package_family, parse};

    #[test]
    fn extracts_the_package_family() {
        assert_eq!(
            package_family(r"shell:AppsFolder\Microsoft.MinecraftUWP_8wekyb3d8bbwe!Game"),
            Some("Microsoft.MinecraftUWP_8wekyb3d8bbwe")
        );
        assert_eq!(package_family("uplay://launch/635/0"), None);
    }

    #[test]
    fn parses_a_catalog_product() {
        let body = json!({ "Products": [{
            "LocalizedProperties": [{
                "ProductTitle": "Minecraft for Windows",
                "ShortDescription": "Explorez des mondes.",
                "PublisherName": "Microsoft Studios",
                "DeveloperName": "Mojang",
                "Images": [
                    { "ImagePurpose": "Logo", "Uri": "//img/logo", "Width": 300 },
                    { "ImagePurpose": "BoxArt", "Uri": "//img/box", "Width": 1080 },
                    { "ImagePurpose": "SuperHeroArt", "Uri": "//img/hero", "Width": 1920 }
                ]
            }],
            "MarketProperties": [{ "OriginalReleaseDate": "2015-07-14T18:40:34Z" }],
            "Properties": { "Categories": ["Action & adventure", "Family & kids", "Simulation"] }
        }]});
        let found = parse(&body).unwrap();
        assert_eq!(found.meta.description.as_deref(), Some("Explorez des mondes."));
        assert_eq!(found.meta.release_date.as_deref(), Some("2015-07-14"));
        assert_eq!(found.meta.release_year, Some(2015));
        assert_eq!(found.meta.genres, vec!["Action", "Adventure", "Casual", "Simulation"]);
        let artwork = found.artwork.unwrap();
        assert_eq!(artwork.cover_url, "https://img/box?w=600");
        assert_eq!(artwork.backdrop_url, "https://img/hero?w=1920");
        assert!(parse(&json!({ "Products": [] })).is_none());
    }

    /// Catalogue réel : cargo test live_store -- --ignored --nocapture
    #[test]
    #[ignore]
    fn live_store() {
        let agent = ureq::AgentBuilder::new().timeout(std::time::Duration::from_secs(10)).build();
        for family in ["Microsoft.MinecraftUWP_8wekyb3d8bbwe", "Microsoft.4297127D64EC6_8wekyb3d8bbwe"] {
            let found = super::lookup(&agent, family).expect("réseau").expect("fiche");
            let art = found.artwork.expect("visuels");
            println!("{family}
  {:?} {:?}
  {}
  {}", found.meta.genres, found.meta.release_date, art.cover_url, art.backdrop_url);
        }
    }
}
