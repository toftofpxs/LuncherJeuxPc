//! Catalogue Steam : API publiques du Steam Store (sans clé), en euros pour
//! la France (`cc=fr`) et en français (`l=french`). Aucune page web n'est
//! analysée : uniquement les points d'accès JSON du Store.

use std::collections::HashMap;
use std::time::Duration;

use serde_json::Value;

use crate::news;
use crate::store::model::{Money, PriceSummary, Rating, Requirements, StoreGame, StoreOffer};

pub const SHOP: &str = "Steam";
const COUNTRY: &str = "fr";
const LANGUAGE: &str = "french";
const ART: &str = "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps";

/// Erreur réseau ou réponse illisible : distincte d'un jeu introuvable.
#[derive(Debug)]
pub struct Unreachable(pub String);

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(12))
        .user_agent("GamingHub/0.1 (launcher personnel)")
        .build()
}

fn get_json(url: &str, query: &[(&str, &str)]) -> Result<Value, Unreachable> {
    let mut request = agent().get(url);
    for (key, value) in query {
        request = request.query(key, value);
    }
    request
        .call()
        .map_err(|e| Unreachable(e.to_string()))?
        .into_json()
        .map_err(|e| Unreachable(e.to_string()))
}

pub fn game_id(appid: &str) -> String {
    format!("steam:{appid}")
}

pub fn appid_of(id: &str) -> Option<&str> {
    id.strip_prefix("steam:").filter(|appid| !appid.is_empty() && appid.bytes().all(|b| b.is_ascii_digit()))
}

/// Jeu Steam connu seulement par son titre (promotion vue ailleurs) :
/// visuels Steam, fiche à compléter.
pub fn listed_game(appid: &str, title: &str) -> StoreGame {
    base_game(appid, title)
}

fn base_game(appid: &str, title: &str) -> StoreGame {
    StoreGame {
        id: game_id(appid),
        title: title.trim().to_string(),
        steam_app_id: Some(appid.to_string()),
        short_description: String::new(),
        description: String::new(),
        developer: None,
        publisher: None,
        genres: Vec::new(),
        release_date: None,
        coming_soon: false,
        cover_url: Some(format!("{ART}/{appid}/library_600x900.jpg")),
        hero_url: Some(format!("{ART}/{appid}/library_hero.jpg")),
        header_url: Some(format!("{ART}/{appid}/header.jpg")),
        logo_url: Some(format!("{ART}/{appid}/logo.png")),
        screenshots: Vec::new(),
        trailer_url: None,
        platforms: vec!["Windows".into()],
        stores: vec![SHOP.into()],
        free: false,
        price: None,
        ratings: Vec::new(),
        requirements: None,
        popularity: 100_000,
    }
}

/* ---------------- Listes de l'accueil ---------------- */

/// Jeu tiré d'une liste d'offres : informations partielles, complétées plus
/// tard par la fiche.
fn list_item(item: &Value, coming_soon: bool) -> Option<StoreGame> {
    // type 0 : application ; les lots et abonnements sont écartés.
    if item.get("type").and_then(Value::as_i64).unwrap_or(0) != 0 {
        return None;
    }
    let appid = item.get("id")?.as_i64()?.to_string();
    let title = item.get("name")?.as_str()?;
    let mut game = base_game(&appid, title);
    if let Some(header) = item.get("header_image").and_then(Value::as_str) {
        game.header_url = Some(header.to_string());
    }
    game.coming_soon = coming_soon;
    let currency = item.get("currency").and_then(Value::as_str).unwrap_or("EUR");
    let final_price = item.get("final_price").and_then(Value::as_i64);
    let original = item.get("original_price").and_then(Value::as_i64);
    let cut = item.get("discount_percent").and_then(Value::as_i64).unwrap_or(0);
    // Un prix final à 0 sans prix d'origine : jeu pas encore en vente ou
    // gratuit, impossible à distinguer ici. On n'affiche rien plutôt qu'un
    // « Gratuit » peut-être faux ; la fiche le précisera.
    if let Some(final_price) = final_price.filter(|price| *price > 0 && !coming_soon) {
        game.price = Some(PriceSummary {
            current: Money::from_cents(final_price, currency),
            regular: original.filter(|o| *o > 0).map(|o| Money::from_cents(o, currency)),
            cut,
            store: SHOP.into(),
            lowest: None,
            deal_ends_at: item
                .get("discount_expiration")
                .and_then(Value::as_i64)
                .filter(|_| cut > 0)
                .and_then(iso_date),
        });
    }
    Some(game)
}

fn parse_list(value: Option<&Value>, coming_soon: bool) -> Vec<StoreGame> {
    let mut seen = std::collections::HashSet::new();
    value
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| list_item(item, coming_soon))
                .filter(|listed| seen.insert(listed.id.clone()))
                .collect()
        })
        .unwrap_or_default()
}

/// Offres Steam du moment (repli quand IsThereAnyDeal n'est pas configuré).
pub fn specials() -> Result<Vec<StoreGame>, Unreachable> {
    let categories = get_json(
        "https://store.steampowered.com/api/featuredcategories",
        &[("cc", COUNTRY), ("l", LANGUAGE)],
    )?;
    Ok(parse_list(categories.pointer("/specials/items"), false))
}

/* ---------------- Classements (services du Steam Store) ---------------- */

// Services publics utilisés par le Store Steam lui-même (sans clé) : ils
// renvoient les jeux connus du moment avec leurs visuels exacts, leur prix
// en France et leur type (jeu, DLC, matériel).
const ASSETS: &str = "https://shared.akamai.steamstatic.com/store_item_assets/";
/// Tri « popularité » du service de requête du Store (vérifié : jeux les
/// plus en vue, sortis ou à venir).
const SORT_POPULAR: u32 = 12;

fn service(path: &str, input: Value) -> Result<Value, Unreachable> {
    let body = get_json(&format!("https://api.steampowered.com/{path}"), &[("input_json", &input.to_string())])?;
    body.get("response").cloned().ok_or_else(|| Unreachable("réponse Steam inattendue".into()))
}

fn context() -> Value {
    serde_json::json!({ "language": LANGUAGE, "country_code": "FR" })
}

fn data_request() -> Value {
    serde_json::json!({ "include_basic_info": true, "include_release": true, "include_assets": true })
}

fn asset(assets: &Value, key: &str) -> Option<String> {
    let format = assets.get("asset_url_format")?.as_str()?;
    let file = assets.get(key)?.as_str()?;
    Some(format!("{ASSETS}{}", format.replace("${FILENAME}", file)))
}

fn names(value: Option<&Value>) -> Vec<String> {
    value
        .and_then(Value::as_array)
        .map(|list| list.iter().filter_map(|entry| entry.get("name")?.as_str().map(str::to_string)).collect())
        .unwrap_or_default()
}

/// Élément du Store (classements, requêtes) : uniquement les jeux (type 0 ;
/// DLC, logiciels et matériel comme le Steam Deck sont écartés).
pub fn store_item(item: &Value) -> Option<StoreGame> {
    if item.get("success").and_then(Value::as_i64) != Some(1) || item.get("type").and_then(Value::as_i64) != Some(0) {
        return None;
    }
    let appid = item.get("appid")?.as_i64()?.to_string();
    let mut game = base_game(&appid, item.get("name")?.as_str()?);
    if looks_like_extra(&game.title) {
        return None;
    }
    if let Some(info) = item.get("basic_info") {
        game.short_description = info.get("short_description").and_then(Value::as_str).map(news::to_text).unwrap_or_default();
        game.developer = joined(&names(info.get("developers")));
        game.publisher = joined(&names(info.get("publishers")));
    }
    if let Some(assets) = item.get("assets") {
        game.cover_url = asset(assets, "library_capsule_2x").or_else(|| asset(assets, "library_capsule")).or(game.cover_url);
        game.hero_url = asset(assets, "library_hero").or(game.hero_url);
        game.header_url = asset(assets, "header").or(game.header_url);
    }
    let release = item.get("release");
    game.coming_soon = item.get("is_coming_soon").and_then(Value::as_bool).unwrap_or(false)
        || release.and_then(|r| r.get("is_coming_soon")).and_then(Value::as_bool).unwrap_or(false);
    // Date exacte seulement : « 2027 » ou « T1 2027 » ne sont pas des dates.
    let precise = release.and_then(|r| r.get("coming_soon_display")).and_then(Value::as_str).is_none_or(|d| d == "date_full");
    if precise {
        game.release_date = release
            .and_then(|r| r.get("steam_release_date"))
            .and_then(Value::as_i64)
            .filter(|t| *t > 0)
            .and_then(iso_date);
    }
    game.free = item.get("is_free").and_then(Value::as_bool).unwrap_or(false);
    if let Some(option) = item.get("best_purchase_option").filter(|_| !game.free) {
        let cents = |key: &str| option.get(key).and_then(|v| v.as_str().and_then(|s| s.parse().ok()).or_else(|| v.as_i64()));
        // Prix en euros pour la France ; on vérifie la devise affichée.
        let in_euros = option.get("formatted_final_price").and_then(Value::as_str).is_some_and(|f| f.contains('€'));
        if let (Some(final_price), true) = (cents("final_price_in_cents").filter(|c| *c > 0), in_euros) {
            let original = cents("original_price_in_cents").filter(|o| *o > final_price);
            game.price = Some(PriceSummary {
                current: Money::from_cents(final_price, "EUR"),
                regular: Some(Money::from_cents(original.unwrap_or(final_price), "EUR")),
                cut: option.get("discount_pct").and_then(Value::as_i64).unwrap_or(0),
                store: SHOP.into(),
                lowest: None,
                deal_ends_at: None,
            });
        }
    }
    Some(game)
}

fn store_items(response: &Value, pointer: &str) -> Vec<StoreGame> {
    response
        .pointer(pointer)
        .and_then(Value::as_array)
        .map(|items| items.iter().filter_map(store_item).collect())
        .unwrap_or_default()
}

/// Jeux les plus en vue, déjà sortis (`upcoming = false`) ou à venir.
pub fn popular(upcoming: bool, count: u32) -> Result<Vec<StoreGame>, Unreachable> {
    let filters = if upcoming {
        serde_json::json!({ "coming_soon_only": true, "type_filters": { "include_games": true } })
    } else {
        serde_json::json!({ "released_only": true, "type_filters": { "include_games": true } })
    };
    let response = service(
        "IStoreQueryService/Query/v1/",
        serde_json::json!({
            "query": { "start": 0, "count": count, "sort": SORT_POPULAR, "filters": filters },
            "context": context(),
            "data_request": data_request(),
        }),
    )?;
    Ok(store_items(&response, "/store_items"))
}

/// Jeux d'après leurs identifiants Steam, dans le même ordre.
pub fn items(appids: &[String]) -> Result<Vec<StoreGame>, Unreachable> {
    let mut games = Vec::new();
    for chunk in appids.chunks(50) {
        let ids: Vec<Value> = chunk.iter().filter_map(|id| id.parse::<i64>().ok()).map(|id| serde_json::json!({ "appid": id })).collect();
        let response = service(
            "IStoreBrowseService/GetItems/v1/",
            serde_json::json!({ "ids": ids, "context": context(), "data_request": data_request() }),
        )?;
        games.extend(store_items(&response, "/store_items"));
    }
    Ok(games)
}

/// Meilleures ventes de la semaine en France.
pub fn weekly_top_sellers(count: u32) -> Result<Vec<StoreGame>, Unreachable> {
    let response = service(
        "IStoreTopSellersService/GetWeeklyTopSellers/v1/",
        serde_json::json!({ "context": context(), "data_request": data_request(), "page_start": 0, "page_count": count }),
    )?;
    let appids: Vec<String> = response
        .get("ranks")
        .and_then(Value::as_array)
        .map(|ranks| ranks.iter().filter_map(|rank| rank.get("appid")?.as_i64().map(|id| id.to_string())).collect())
        .unwrap_or_default();
    items(&appids)
}

/// Jeux les plus joués sur Steam (pic de joueurs simultanés).
pub fn most_played(count: usize) -> Result<Vec<StoreGame>, Unreachable> {
    let response = service("ISteamChartsService/GetMostPlayedGames/v1/", serde_json::json!({}))?;
    let appids: Vec<String> = response
        .get("ranks")
        .and_then(Value::as_array)
        .map(|ranks| ranks.iter().filter_map(|rank| rank.get("appid")?.as_i64().map(|id| id.to_string())).take(count).collect())
        .unwrap_or_default();
    items(&appids)
}

/// Visuel à l'adresse exacte donnée par Steam (`…/apps/<id>/<empreinte>/fichier`)
/// plutôt qu'une adresse reconstituée (`…/apps/<id>/fichier`, absente pour
/// les jeux récents).
pub fn is_exact_art(url: &str) -> bool {
    url.split("/apps/").nth(1).is_some_and(|rest| rest.split('/').count() >= 3)
}

/* ---------------- Recherche ---------------- */

pub fn search(term: &str) -> Result<Vec<StoreGame>, Unreachable> {
    let body = get_json(
        "https://store.steampowered.com/api/storesearch/",
        &[("term", term), ("l", LANGUAGE), ("cc", COUNTRY)],
    )?;
    let items = body.get("items").and_then(Value::as_array).cloned().unwrap_or_default();
    Ok(items
        .iter()
        .filter(|item| item.get("type").and_then(Value::as_str) == Some("app"))
        .filter_map(|item| {
            let appid = item.get("id")?.as_i64()?.to_string();
            let title = item.get("name")?.as_str()?;
            if looks_like_extra(title) {
                return None;
            }
            let mut game = base_game(&appid, title);
            if let Some(price) = item.get("price") {
                let currency = price.get("currency").and_then(Value::as_str).unwrap_or("EUR");
                let initial = price.get("initial").and_then(Value::as_i64).unwrap_or(0);
                let final_price = price.get("final").and_then(Value::as_i64).unwrap_or(0);
                if final_price > 0 {
                    let cut = if initial > final_price { ((initial - final_price) * 100 + initial / 2) / initial } else { 0 };
                    game.price = Some(PriceSummary {
                        current: Money::from_cents(final_price, currency),
                        regular: Some(Money::from_cents(initial.max(final_price), currency)),
                        cut,
                        store: SHOP.into(),
                        lowest: None,
                        deal_ends_at: None,
                    });
                }
            }
            Some(game)
        })
        .collect())
}

/// Bandes-son, artbooks et outils : jamais présentés comme des jeux.
pub fn looks_like_extra(title: &str) -> bool {
    let lower = title.to_lowercase();
    ["soundtrack", " ost", "artbook", "art book", "dedicated server", "soundtrack)"]
        .iter()
        .any(|word| lower.contains(word))
        || lower.ends_with(" ost")
}

/* ---------------- Fiche ---------------- */

pub struct Details {
    pub game: StoreGame,
    pub offers: Vec<StoreOffer>,
    /// « game », « dlc », « music », « hardware »…
    pub kind: String,
}

/// `Ok(None)` : jeu inconnu ou indisponible en France.
pub fn details(appid: &str, now: i64) -> Result<Option<Details>, Unreachable> {
    let body = get_json(
        "https://store.steampowered.com/api/appdetails",
        &[("appids", appid), ("cc", COUNTRY), ("l", LANGUAGE)],
    )?;
    let Some(entry) = body.get(appid) else {
        return Err(Unreachable("réponse Steam inattendue".into()));
    };
    if entry.get("success").and_then(Value::as_bool) != Some(true) {
        return Ok(None);
    }
    Ok(entry.get("data").map(|data| parse_details(appid, data, now)))
}

fn strings(value: Option<&Value>) -> Vec<String> {
    value
        .and_then(Value::as_array)
        .map(|list| list.iter().filter_map(Value::as_str).map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect())
        .unwrap_or_default()
}

fn joined(list: &[String]) -> Option<String> {
    let mut unique: Vec<&str> = Vec::new();
    for item in list {
        if !unique.contains(&item.as_str()) {
            unique.push(item);
        }
    }
    Some(unique.into_iter().take(2).collect::<Vec<_>>().join(", ")).filter(|s| !s.is_empty())
}

pub fn parse_details(appid: &str, data: &Value, now: i64) -> Details {
    let title = data.get("name").and_then(Value::as_str).unwrap_or(appid);
    let mut game = base_game(appid, title);
    let kind = data.get("type").and_then(Value::as_str).unwrap_or("game").to_string();
    let text = |key: &str| data.get(key).and_then(Value::as_str).unwrap_or_default();

    game.short_description = news::to_text(text("short_description"));
    game.description = news::to_text(text("about_the_game"));
    if game.description.is_empty() {
        game.description = game.short_description.clone();
    }
    game.developer = joined(&strings(data.get("developers")));
    game.publisher = joined(&strings(data.get("publishers")));
    game.genres = data
        .get("genres")
        .and_then(Value::as_array)
        .map(|list| list.iter().filter_map(|g| g.get("description")?.as_str().map(str::to_string)).collect())
        .unwrap_or_default();
    let release = data.get("release_date");
    game.coming_soon = release.and_then(|r| r.get("coming_soon")).and_then(Value::as_bool).unwrap_or(false);
    game.release_date = release.and_then(|r| r.get("date")).and_then(Value::as_str).and_then(parse_release_date);
    if let Some(header) = data.get("header_image").and_then(Value::as_str) {
        game.header_url = Some(header.to_string());
    }
    game.screenshots = data
        .get("screenshots")
        .and_then(Value::as_array)
        .map(|list| list.iter().filter_map(|s| s.get("path_full")?.as_str().map(str::to_string)).take(12).collect())
        .unwrap_or_default();
    // Bande-annonce : seulement un fichier MP4 / WebM lisible directement
    // (les flux HLS / DASH récents ne le sont pas dans WebView2).
    game.trailer_url = data.get("movies").and_then(Value::as_array).and_then(|movies| {
        movies.iter().find_map(|movie| {
            ["mp4", "webm"].iter().find_map(|format| {
                let sources = movie.get(format)?;
                sources.get("max").or_else(|| sources.get("480"))?.as_str().map(str::to_string)
            })
        })
    });
    if let Some(platforms) = data.get("platforms") {
        game.platforms = [("windows", "Windows"), ("mac", "macOS"), ("linux", "Linux")]
            .iter()
            .filter(|(key, _)| platforms.get(key).and_then(Value::as_bool) == Some(true))
            .map(|(_, label)| label.to_string())
            .collect();
    }
    game.free = data.get("is_free").and_then(Value::as_bool).unwrap_or(false);
    let currency;
    if let Some(overview) = data.get("price_overview") {
        currency = overview.get("currency").and_then(Value::as_str).unwrap_or("EUR").to_string();
        let initial = overview.get("initial").and_then(Value::as_i64).unwrap_or(0);
        let final_price = overview.get("final").and_then(Value::as_i64).unwrap_or(0);
        let cut = overview.get("discount_percent").and_then(Value::as_i64).unwrap_or(0);
        if final_price > 0 {
            game.price = Some(PriceSummary {
                current: Money::from_cents(final_price, &currency),
                regular: Some(Money::from_cents(initial.max(final_price), &currency)),
                cut,
                store: SHOP.into(),
                lowest: None,
                deal_ends_at: None,
            });
        }
    } else {
        currency = "EUR".into();
    }

    // Notes : Metacritic (note) et Steam (nombre de recommandations).
    if let Some(score) = data.pointer("/metacritic/score").and_then(Value::as_i64) {
        game.ratings.push(Rating {
            source: "Metacritic".into(),
            label: format!("{score} / 100"),
            score: Some(score),
            count: None,
            url: data.pointer("/metacritic/url").and_then(Value::as_str).map(str::to_string),
        });
    }
    if let Some(total) = data.pointer("/recommendations/total").and_then(Value::as_i64).filter(|n| *n > 0) {
        game.ratings.push(Rating {
            source: "Steam".into(),
            label: format!("{} recommandations", group_thousands(total)),
            score: None,
            count: Some(total),
            url: Some(format!("https://store.steampowered.com/app/{appid}/#app_reviews_hash")),
        });
        // Popularité relative : plus de recommandations = mieux classé.
        game.popularity = 200 + 10_000_000 / (total + 100);
    }
    let requirements = data.get("pc_requirements");
    let minimum = requirements.and_then(|r| r.get("minimum")).and_then(Value::as_str).map(parse_requirements);
    let recommended = requirements.and_then(|r| r.get("recommended")).and_then(Value::as_str).map(parse_requirements);
    if let Some(minimum) = minimum.filter(|m| !m.is_empty()) {
        game.requirements = Some(Requirements { minimum, recommended: recommended.filter(|r| !r.is_empty()) });
    }

    let offers = editions(appid, &game, data, &currency, now);
    Details { game, offers, kind }
}

/// Offres Steam : l'édition standard (`price_overview`) et les autres
/// éditions vendues sur la même fiche (`package_groups`), chacune à part.
fn editions(appid: &str, game: &StoreGame, data: &Value, currency: &str, now: i64) -> Vec<StoreOffer> {
    let mut offers = Vec::new();
    let page = format!("https://store.steampowered.com/app/{appid}/");
    if let Some(price) = &game.price {
        offers.push(StoreOffer {
            store: SHOP.into(),
            edition: "Standard".into(),
            price: price.current.clone(),
            regular: price.regular.clone(),
            cut: price.cut,
            region: "FR".into(),
            url: page.clone(),
            checked_at: now,
            drm: Some("Steam".into()),
        });
    }
    let subs = data
        .pointer("/package_groups/0/subs")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let standard_cents = game.price.as_ref().map(|p| (p.current.amount * 100.0).round() as i64);
    for (index, sub) in subs.iter().enumerate() {
        if sub.get("is_free_license").and_then(Value::as_bool) == Some(true) {
            continue;
        }
        let Some(cents) = sub.get("price_in_cents_with_discount").and_then(Value::as_i64).filter(|c| *c > 0) else {
            continue;
        };
        let label = sub.get("option_text").and_then(Value::as_str).map(edition_label).unwrap_or_default();
        let edition = edition_name(&label, &game.title);
        // La première option est l'édition standard, déjà comptée.
        if edition == "Standard" || (index == 0 && Some(cents) == standard_cents) {
            continue;
        }
        if offers.iter().any(|offer| offer.edition == edition) {
            continue;
        }
        let cut = sub.get("percent_savings").and_then(Value::as_i64).unwrap_or(0);
        let url = sub
            .get("packageid")
            .and_then(Value::as_i64)
            .map(|id| format!("https://store.steampowered.com/sub/{id}/"))
            .unwrap_or_else(|| page.clone());
        offers.push(StoreOffer {
            store: SHOP.into(),
            edition,
            price: Money::from_cents(cents, currency),
            // Steam ne donne pas le prix d'origine des éditions : on ne
            // le reconstitue pas.
            regular: None,
            cut,
            region: "FR".into(),
            url,
            checked_at: now,
            drm: Some("Steam".into()),
        });
    }
    offers
}

/// « ELDEN RING Deluxe Edition - 99,99€ » → « ELDEN RING Deluxe Edition ».
fn edition_label(option: &str) -> String {
    let text = news::to_text(option);
    match text.rsplit_once(" - ") {
        Some((name, price)) if price.chars().any(|c| c.is_ascii_digit()) => name.trim().to_string(),
        _ => text.trim().to_string(),
    }
}

/// Nom d'édition sans le titre du jeu ; « Standard » s'il ne reste rien.
pub fn edition_name(label: &str, title: &str) -> String {
    let prefixed = label.get(..title.len()).is_some_and(|head| head.eq_ignore_ascii_case(title));
    let rest = match label.get(title.len()..) {
        Some(tail) if prefixed => tail.trim_start_matches([' ', ':', '-', '–']).trim(),
        _ => label.trim(),
    };
    if rest.is_empty() || rest.eq_ignore_ascii_case("standard") || rest.eq_ignore_ascii_case("standard edition") {
        "Standard".into()
    } else {
        rest.to_string()
    }
}

/// Configuration requise : une paire (intitulé, valeur) par ligne.
pub fn parse_requirements(html: &str) -> Vec<(String, String)> {
    html.split("<li>")
        .skip(1)
        .filter_map(|item| {
            let line = news::to_text(item).replace('\n', " ");
            let (label, value) = line.split_once(':')?;
            let (label, value) = (label.trim(), value.trim());
            (!label.is_empty() && !value.is_empty() && label.len() < 60).then(|| (label.to_string(), value.to_string()))
        })
        .collect()
}

/// « 24 févr. 2022 », « 1 mai 2024 », « Feb 24, 2022 » → « 2022-02-24 ».
/// Les dates vagues (« T1 2027 », « À venir ») donnent `None`.
pub fn parse_release_date(text: &str) -> Option<String> {
    const MONTHS: [(&str, u32); 24] = [
        ("janv", 1), ("févr", 2), ("fevr", 2), ("mars", 3), ("avr", 4), ("mai", 5), ("juin", 6), ("juil", 7),
        ("août", 8), ("aout", 8), ("sept", 9), ("oct", 10), ("nov", 11), ("déc", 12), ("dec", 12),
        ("jan", 1), ("feb", 2), ("mar", 3), ("apr", 4), ("may", 5), ("jun", 6), ("jul", 7), ("aug", 8), ("sep", 9),
    ];
    let lower = text.to_lowercase().replace([',', '.'], " ");
    let tokens: Vec<&str> = lower.split_whitespace().collect();
    let mut day = None;
    let mut month = None;
    let mut year = None;
    for token in &tokens {
        if let Ok(n) = token.parse::<u32>() {
            if n > 1900 {
                year = Some(n);
            } else if (1..=31).contains(&n) {
                day = Some(n);
            }
        } else if month.is_none() {
            month = MONTHS.iter().find(|(prefix, _)| token.starts_with(prefix)).map(|(_, m)| *m);
        }
    }
    match (day, month, year) {
        (Some(d), Some(m), Some(y)) => Some(format!("{y:04}-{m:02}-{d:02}")),
        _ => None,
    }
}

fn iso_date(timestamp: i64) -> Option<String> {
    chrono::DateTime::from_timestamp(timestamp, 0).map(|date| date.format("%Y-%m-%d").to_string())
}

fn group_thousands(n: i64) -> String {
    let digits = n.to_string();
    let mut out = String::new();
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i).is_multiple_of(3) {
            out.push('\u{202f}');
        }
        out.push(c);
    }
    out
}

/* ---------------- Prix groupés ---------------- */

/// Prix actuels de plusieurs jeux en une requête (wishlist, alertes).
/// `None` dans la table : jeu sans prix (gratuit, pas en vente).
pub fn prices(appids: &[String]) -> Result<HashMap<String, Option<PriceSummary>>, Unreachable> {
    let mut result = HashMap::new();
    for chunk in appids.chunks(50) {
        let list = chunk.join(",");
        let body = get_json(
            "https://store.steampowered.com/api/appdetails",
            &[("appids", &list), ("cc", COUNTRY), ("filters", "price_overview")],
        )?;
        for appid in chunk {
            let Some(entry) = body.get(appid) else { continue };
            if entry.get("success").and_then(Value::as_bool) != Some(true) {
                continue;
            }
            let overview = entry.pointer("/data/price_overview");
            let price = overview.and_then(|o| {
                let currency = o.get("currency").and_then(Value::as_str).unwrap_or("EUR");
                let initial = o.get("initial").and_then(Value::as_i64).unwrap_or(0);
                let final_price = o.get("final").and_then(Value::as_i64).filter(|p| *p > 0)?;
                Some(PriceSummary {
                    current: Money::from_cents(final_price, currency),
                    regular: Some(Money::from_cents(initial.max(final_price), currency)),
                    cut: o.get("discount_percent").and_then(Value::as_i64).unwrap_or(0),
                    store: SHOP.into(),
                    lowest: None,
                    deal_ends_at: None,
                })
            });
            result.insert(appid.clone(), price);
        }
    }
    Ok(result)
}

#[cfg(test)]
pub mod tests_support {
    use super::*;

    /// Jeu minimal pour les tests des autres modules.
    pub fn game(id: &str, title: &str) -> StoreGame {
        let mut game = base_game("1", title);
        game.id = id.to_string();
        game
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn release_dates() {
        assert_eq!(parse_release_date("24 févr. 2022").as_deref(), Some("2022-02-24"));
        assert_eq!(parse_release_date("1 mai 2024").as_deref(), Some("2024-05-01"));
        assert_eq!(parse_release_date("12 déc. 2025").as_deref(), Some("2025-12-12"));
        assert_eq!(parse_release_date("Feb 24, 2022").as_deref(), Some("2022-02-24"));
        assert_eq!(parse_release_date("T1 2027"), None);
        assert_eq!(parse_release_date("À venir"), None);
    }

    #[test]
    fn edition_names() {
        assert_eq!(edition_name("ELDEN RING", "ELDEN RING"), "Standard");
        assert_eq!(edition_name("ELDEN RING Shadow of the Erdtree Deluxe Edition", "ELDEN RING"), "Shadow of the Erdtree Deluxe Edition");
        assert_eq!(edition_label("ELDEN RING Deluxe Edition - 99,99€"), "ELDEN RING Deluxe Edition");
        assert_eq!(edition_name("Cyberpunk 2077: Ultimate Edition", "Cyberpunk 2077"), "Ultimate Edition");
    }

    #[test]
    fn requirements() {
        let html = "<strong>Minimale :</strong><br><ul class=\"bb_ul\"><li>Système 64 bits nécessaires<br></li><li><strong>Système d'exploitation :</strong> Windows 10<br></li><li><strong>Mémoire vive :</strong> 12 GB de mémoire<br></li><li><strong>Notes supplémentaires :</strong> </li></ul>";
        assert_eq!(
            parse_requirements(html),
            vec![
                ("Système d'exploitation".to_string(), "Windows 10".to_string()),
                ("Mémoire vive".to_string(), "12 GB de mémoire".to_string()),
            ]
        );
    }

    #[test]
    fn listed_games_never_invent_prices() {
        let coming: Value = serde_json::json!({"id": 5, "type": 0, "name": "Bientôt", "final_price": 0, "original_price": null, "currency": "EUR"});
        assert!(list_item(&coming, true).unwrap().price.is_none());
        let deal: Value = serde_json::json!({"id": 6, "type": 0, "name": "Promo", "discount_percent": 20, "original_price": 3332, "final_price": 2665, "currency": "EUR", "discount_expiration": 1795208400});
        let price = list_item(&deal, false).unwrap().price.unwrap();
        assert_eq!(price.current.amount, 26.65);
        assert_eq!(price.cut, 20);
        assert!(price.deal_ends_at.is_some());
        let bundle: Value = serde_json::json!({"id": 7, "type": 1, "name": "Pack"});
        assert!(list_item(&bundle, false).is_none());
    }

    #[test]
    fn store_items_keep_only_games_with_exact_art() {
        let game: Value = serde_json::json!({
            "success": 1, "type": 0, "appid": 4435490, "name": "Call of Duty®: Modern Warfare® 4",
            "basic_info": {"short_description": "Campagne &amp; multijoueur.", "developers": [{"name": "Infinity Ward"}], "publishers": [{"name": "Activision"}]},
            "assets": {"asset_url_format": "steam/apps/4435490/${FILENAME}?t=1", "library_capsule_2x": "abc/library_capsule_2x.jpg", "library_hero": "def/library_hero.jpg", "header": "ghi/header.jpg"},
            "release": {"steam_release_date": 1792713600},
            "best_purchase_option": {"final_price_in_cents": "6999", "original_price_in_cents": "6999", "formatted_final_price": "69,99€", "discount_pct": 0}
        });
        let parsed = store_item(&game).unwrap();
        assert_eq!(parsed.id, "steam:4435490");
        assert_eq!(parsed.short_description, "Campagne & multijoueur.");
        assert_eq!(parsed.developer.as_deref(), Some("Infinity Ward"));
        assert_eq!(parsed.price.unwrap().current.amount, 69.99);
        assert!(is_exact_art(parsed.cover_url.as_deref().unwrap()));
        assert!(is_exact_art(parsed.hero_url.as_deref().unwrap()));
        assert_eq!(parsed.release_date.as_deref(), Some("2026-10-23"));

        let hardware: Value = serde_json::json!({"success": 1, "type": 10, "appid": 1675200, "name": "Steam Deck"});
        assert!(store_item(&hardware).is_none(), "le matériel n'est pas un jeu");
        let dlc: Value = serde_json::json!({"success": 1, "type": 4, "appid": 9, "name": "Extension"});
        assert!(store_item(&dlc).is_none());
        // Date vague (« 2027 ») : pas de date affichée.
        let vague: Value = serde_json::json!({"success": 1, "type": 0, "appid": 1, "name": "Fable", "is_coming_soon": true,
            "release": {"steam_release_date": 1798761600, "is_coming_soon": true, "coming_soon_display": "date_year"}});
        let vague = store_item(&vague).unwrap();
        assert!(vague.coming_soon && vague.release_date.is_none());
        // Prix dans une autre devise : jamais affiché comme des euros.
        let dollars: Value = serde_json::json!({"success": 1, "type": 0, "appid": 2, "name": "X",
            "best_purchase_option": {"final_price_in_cents": "999", "formatted_final_price": "$9.99"}});
        assert!(store_item(&dollars).unwrap().price.is_none());
    }

    #[test]
    fn exact_art_detection() {
        assert!(is_exact_art("https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1/abc/library_hero.jpg"));
        assert!(!is_exact_art("https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1/library_hero.jpg"));
    }

    #[test]
    fn extras_are_not_games() {
        assert!(looks_like_extra("Hollow Knight - Official Soundtrack"));
        assert!(!looks_like_extra("Hollow Knight: Silksong"));
    }
}
