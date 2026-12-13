//! Métadonnées des jeux Steam via l'API publique du Steam Store (sans clé).
//! Le résultat est mis en cache dans SQLite et revérifié chaque semaine
//! (visuels renouvelés à chaque saison pour certains jeux).

use std::sync::atomic::Ordering;
use std::thread;
use std::time::Duration;

use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager};

use crate::db::{Artwork, PendingMetadata};
use crate::models::Metadata;
use crate::scanners::{normalize_title, steam_art_urls};
use crate::store::providers::steam as steam_store;
use crate::{db, msstore, AppState};

pub const LIBRARY_UPDATED: &str = "library-updated";

/// Pause entre deux requêtes pour rester sous la limite de l'API.
const REQUEST_INTERVAL: Duration = Duration::from_millis(1500);

/// Complète en arrière-plan les jeux sans métadonnées, puis prévient l'interface.
pub fn spawn_refresh(app: AppHandle) {
    let already_running = app
        .state::<AppState>()
        .metadata_running
        .swap(true, Ordering::SeqCst);
    if already_running {
        return;
    }
    thread::spawn(move || {
        refresh(&app);
        app.state::<AppState>()
            .metadata_running
            .store(false, Ordering::SeqCst);
    });
}

fn refresh(app: &AppHandle) {
    let state = app.state::<AppState>();
    let Ok(pending) = db::games_missing_metadata(&state.db.lock().unwrap()) else {
        return;
    };
    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(10))
        .build();

    for game in &pending {
        // Hors ligne ou limite atteinte : on réessaiera au prochain scan.
        let Some(found) = lookup(&agent, game) else {
            break;
        };
        let saved = db::save_metadata(
            &state.db.lock().unwrap(),
            &game.id,
            &found.meta,
            found.appid.as_deref(),
            found.artwork.as_ref(),
        );
        if saved.is_ok() {
            let _ = app.emit(LIBRARY_UPDATED, ());
        }
    }
}

struct Lookup {
    appid: Option<String>,
    meta: Metadata,
    artwork: Option<Artwork>,
}

/// `None` = échec réseau. Un jeu absent de Steam donne un résultat vide.
fn lookup(agent: &ureq::Agent, game: &PendingMetadata) -> Option<Lookup> {
    let is_steam = game.platform == "steam";
    let appid = if is_steam {
        Some(game.platform_id.clone())
    } else {
        let found = search_steam(agent, &game.title)?;
        thread::sleep(REQUEST_INTERVAL);
        found
    };
    let Some(appid) = appid else {
        // Absent de Steam : un jeu du Microsoft Store a sa fiche dans le
        // catalogue du Store (visuels officiels, description, catégories).
        let family = (game.platform == "xbox")
            .then(|| game.launch_uri.as_deref().and_then(msstore::package_family))
            .flatten();
        if let Some(family) = family {
            let found = msstore::lookup(agent, family)?;
            thread::sleep(REQUEST_INTERVAL);
            if let Some(found) = found {
                return Some(Lookup { appid: None, meta: found.meta, artwork: found.artwork });
            }
        }
        return Some(Lookup {
            appid: None,
            meta: Metadata::default(),
            artwork: None,
        });
    };

    let meta = fetch_steam(agent, &appid)?;
    thread::sleep(REQUEST_INTERVAL);

    // Visuels Steam à leur adresse exacte (elle change quand le jeu renouvelle
    // ses visuels) ; l'adresse reconstituée peut garder une ancienne image.
    // Ceux du catalogue Epic sont officiels et tenus à jour : on les garde.
    // Ailleurs (logo local Xbox, rien pour Ubisoft / EA), les visuels Steam
    // sont meilleurs.
    let exact = current_steam_art(&appid);
    thread::sleep(REQUEST_INTERVAL);
    let artwork = if is_steam {
        exact.map(|(cover_url, backdrop_url)| Artwork { cover_url, backdrop_url, replace_existing: true })
    } else {
        let (cover_url, backdrop_url) = exact.unwrap_or_else(|| steam_art_urls(&appid));
        Some(Artwork {
            cover_url,
            backdrop_url,
            replace_existing: game.platform != "epic",
        })
    };
    Some(Lookup {
        appid: Some(appid),
        meta,
        artwork,
    })
}

/// Jaquette et fond actuels d'un jeu Steam (adresses exactes), si Steam les
/// donne. Échec réseau : `None`, les visuels connus restent en place.
fn current_steam_art(appid: &str) -> Option<(String, String)> {
    let game = steam_store::items(&[appid.to_string()]).ok()?.into_iter().next()?;
    let cover = game.cover_url.filter(|url| steam_store::is_exact_art(url))?;
    let backdrop = game
        .hero_url
        .filter(|url| steam_store::is_exact_art(url))
        .unwrap_or_else(|| steam_art_urls(appid).1);
    Some((cover, backdrop))
}

/// Cherche un jeu par son titre (voir `find_match` pour les règles).
/// `None` = échec réseau, `Some(None)` = pas sur Steam.
fn search_steam(agent: &ureq::Agent, title: &str) -> Option<Option<String>> {
    for (attempt, term) in search_terms(title).iter().enumerate() {
        if attempt > 0 {
            thread::sleep(REQUEST_INTERVAL);
        }
        let body: Value = agent
            .get("https://store.steampowered.com/api/storesearch/")
            .query("term", term)
            .query("l", "english")
            .query("cc", "US")
            .call()
            .ok()?
            .into_json()
            .ok()?;
        if let Some(appid) = find_match(&body, title) {
            return Some(Some(appid));
        }
    }
    Some(None)
}

/// Le titre tel quel, puis sans son suffixe d'édition éventuel : la recherche
/// Steam ne renvoie rien pour « … Siege X » alors que « … Siege » existe.
fn search_terms(title: &str) -> Vec<String> {
    let mut terms = vec![title.to_string()];
    if let Some((base, last)) = title.trim().rsplit_once(' ') {
        if last.chars().count() <= 2 && last.chars().all(char::is_alphabetic) {
            terms.push(base.trim().to_string());
        }
    }
    terms
}

/// Suffixes (titres normalisés) qui désignent une édition du même jeu.
const EDITIONS: [&str; 9] = [
    "completeedition",
    "definitiveedition",
    "enhancededition",
    "enhanced",
    "gameoftheyearedition",
    "gotyedition",
    "goty",
    "standardedition",
    "ultimateedition",
];

/// Retient une correspondance exacte (à la ponctuation et aux symboles ® ™
/// près). À défaut, accepte un nom qui ne diffère que par une ou deux lettres
/// finales : un suffixe d'édition (« Siege X » installé, « Siege » sur Steam).
/// Un chiffre final n'est jamais toléré : ce serait une suite, un autre jeu.
fn find_match(body: &Value, title: &str) -> Option<String> {
    let wanted = normalize_title(title);
    let candidates: Vec<(String, String)> = body
        .get("items")?
        .as_array()?
        .iter()
        .filter_map(|item| {
            let name = normalize_title(item.get("name")?.as_str()?);
            Some((name, item.get("id")?.as_u64()?.to_string()))
        })
        .collect();

    let edition_suffix = |long: &str, short: &str| {
        long.strip_prefix(short).is_some_and(|rest| {
            let rest = rest.strip_prefix("the").unwrap_or(rest);
            !short.is_empty()
                && (((1..=2).contains(&rest.chars().count())
                    && rest.chars().all(char::is_alphabetic))
                    || EDITIONS.contains(&rest))
        })
    };
    candidates
        .iter()
        .find(|(name, _)| *name == wanted)
        .or_else(|| {
            candidates
                .iter()
                .find(|(name, _)| edition_suffix(&wanted, name) || edition_suffix(name, &wanted))
        })
        .map(|(_, id)| id.clone())
}

/// `None` = échec réseau ; une app inconnue du store renvoie des métadonnées vides.
fn fetch_steam(agent: &ureq::Agent, appid: &str) -> Option<Metadata> {
    let url = format!("https://store.steampowered.com/api/appdetails?appids={appid}&l=english");
    let body: Value = agent.get(&url).call().ok()?.into_json().ok()?;
    let entry = body.get(appid)?;
    if entry.get("success").and_then(Value::as_bool) != Some(true) {
        return Some(Metadata::default());
    }
    Some(parse_steam(entry.get("data")?))
}

fn parse_steam(data: &Value) -> Metadata {
    let genres = data
        .get("genres")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .filter_map(|g| g.get("description")?.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default();

    Metadata {
        description: data
            .get("short_description")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(str::to_string),
        publisher: data
            .get("publishers")
            .and_then(|p| p.get(0))
            .and_then(Value::as_str)
            .map(str::to_string),
        release_year: data
            .get("release_date")
            .and_then(|d| d.get("date"))
            .and_then(Value::as_str)
            .and_then(parse_year),
        genres,
        header_url: data
            .get("header_image")
            .and_then(Value::as_str)
            .map(str::to_string),
        developer: data
            .get("developers")
            .and_then(Value::as_array)
            .map(|list| {
                list.iter()
                    .filter_map(Value::as_str)
                    .take(2)
                    .collect::<Vec<_>>()
                    .join(", ")
            })
            .filter(|s| !s.is_empty()),
        release_date: data
            .get("release_date")
            .and_then(|d| d.get("date"))
            .and_then(Value::as_str)
            .and_then(parse_release_date),
    }
}

/// "21 Aug, 2012" ou "Aug 21, 2012" → "2012-08-21".
fn parse_release_date(date: &str) -> Option<String> {
    const FORMATS: [&str; 4] = ["%d %b, %Y", "%b %d, %Y", "%d %B, %Y", "%B %d, %Y"];
    FORMATS
        .iter()
        .find_map(|format| chrono::NaiveDate::parse_from_str(date.trim(), format).ok())
        .map(|day| day.format("%Y-%m-%d").to_string())
}

/// "21 Aug, 2012" → 2012
fn parse_year(date: &str) -> Option<i32> {
    date.split(|c: char| !c.is_ascii_digit())
        .filter(|part| part.len() == 4)
        .filter_map(|part| part.parse().ok())
        .next_back()
}

#[cfg(test)]
mod tests {
    use super::{find_match, parse_release_date, parse_steam, parse_year};

    #[test]
    fn parses_release_dates() {
        assert_eq!(parse_release_date("21 Aug, 2012").as_deref(), Some("2012-08-21"));
        assert_eq!(parse_release_date("Jan 16, 2025").as_deref(), Some("2025-01-16"));
        assert_eq!(parse_release_date("Coming soon"), None);
    }

    #[test]
    fn matches_title_ignoring_symbols_only() {
        let body = serde_json::json!({ "items": [
            { "id": 1, "name": "Some Game 2" },
            { "id": 2, "name": "Some Game® – Deluxe" },
            { "id": 3, "name": "Some: Game™" }
        ]});
        assert_eq!(find_match(&body, "Some Game").as_deref(), Some("3"));
        assert_eq!(find_match(&body, "Other"), None);
    }

    #[test]
    fn tolerates_edition_suffix_but_not_sequels() {
        let body = serde_json::json!({ "items": [
            { "id": 7, "name": "Some Game - Texture Pack" },
            { "id": 8, "name": "Some Game" }
        ]});
        assert_eq!(find_match(&body, "Some Game X").as_deref(), Some("8"));
        assert_eq!(find_match(&body, "Some Game 2"), None);
        assert_eq!(find_match(&body, "Some Game Remastered"), None);

        let gta = serde_json::json!({ "items": [
            { "id": 5, "name": "Grand Theft Auto IV: The Complete Edition" }
        ]});
        assert_eq!(find_match(&gta, "Grand Theft Auto IV").as_deref(), Some("5"));
        assert_eq!(find_match(&gta, "Grand Theft Auto V"), None);
    }

    #[test]
    fn extracts_year() {
        assert_eq!(parse_year("21 Aug, 2012"), Some(2012));
        assert_eq!(parse_year("Coming soon"), None);
    }

    #[test]
    fn parses_store_payload() {
        let data = serde_json::json!({
            "short_description": "A game.",
            "publishers": ["Studio"],
            "release_date": { "date": "3 Mar, 2020" },
            "genres": [{ "id": "1", "description": "Action" }, { "id": "3", "description": "RPG" }]
        });
        let meta = parse_steam(&data);
        assert_eq!(meta.description.as_deref(), Some("A game."));
        assert_eq!(meta.publisher.as_deref(), Some("Studio"));
        assert_eq!(meta.release_year, Some(2020));
        assert_eq!(meta.genres, vec!["Action", "RPG"]);
    }
}

#[cfg(test)]
mod live {
    /// Diagnostic réseau : `cargo test -- --ignored --nocapture live_search`
    #[test]
    #[ignore]
    fn live_search() {
        let agent = ureq::AgentBuilder::new().build();
        for title in ["Grand Theft Auto V Enhanced", "Grand Theft Auto IV", "Among Us", "Minecraft Launcher", "Minecraft for Windows"] {
            println!("{title} -> {:?}", super::search_steam(&agent, title));
        }
    }
}
