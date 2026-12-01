//! Gaming Hub Store : découverte de jeux, fiches, prix, wishlist.
//!
//! - `model`     : types normalisés (miroir de `src/types/store.ts`)
//! - `providers` : fournisseurs de données (Steam, IsThereAnyDeal)
//! - `catalog`   : catalogue local, filtres, recherche approximative
//! - `prices`    : comparateur multi-boutiques, historique, promotions
//! - `cache`     : cache des réponses, repli hors ligne
//! - `wishlist`  : wishlist et prix cibles
//!
//! Les appels réseau ne se font jamais sur le fil principal (commandes
//! `async`) ni en tenant le verrou de la base.

pub mod cache;
pub mod catalog;
pub mod model;
pub mod prices;
pub mod providers;
pub mod wishlist;

use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::MutexGuard;
use std::time::Duration;

use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};

use crate::db;
use crate::error::{AppError, AppResult};
use crate::AppState;
use model::*;
use providers::steam::{self, Unreachable};

/// Listes de l'accueil (Offres, Nouveautés…) : 30 min.
const HOME_TTL: i64 = 30 * 60;
/// Fiche complète (description, captures, éditions) : 12 h.
const DETAILS_TTL: i64 = 12 * 3600;
/// Résultats d'une recherche chez le fournisseur : 1 h.
const SEARCH_TTL: i64 = 3600;
/// Prix d'un jeu de la wishlist : 1 h.
const PRICE_TTL: i64 = 3600;
/// Fiches lues au plus par appel « jeux de la wishlist ».
const DETAILS_PER_CALL: usize = 12;
/// Intervalle entre deux fiches lues en arrière-plan (limite de Steam :
/// environ 200 fiches par 5 minutes).
const ENRICH_INTERVAL: Duration = Duration::from_millis(1600);
const ENRICH_BATCH: usize = 40;
const HOME_KEY: &str = "steam:home:v2";
/// Jeux par rangée de l'accueil.
const RAIL_COUNT: usize = 15;
/// Jeux populaires demandés (tendances + sorties récentes parmi eux).
const POPULAR_COUNT: u32 = 80;
/// « Sorties récentes » : jeux sortis depuis moins de 120 jours.
const RECENT_DAYS: i64 = 120;
/// Cartes visibles d'une rangée sans défiler (écran 16:9).
const VISIBLE_CARDS: usize = 8;
/// Fiches lues en parallèle.
const PARALLEL_FETCHES: usize = 5;
/// Promotions toutes boutiques dont la fiche est lue pour l'accueil.
const DEALS_RAIL: usize = 16;

static ENRICHING: AtomicBool = AtomicBool::new(false);

fn lock(state: &AppState) -> MutexGuard<'_, Connection> {
    state.db.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn offline(error: &Unreachable) -> AppError {
    AppError::msg(format!("Steam est injoignable ({}).", error.0))
}

/* ---------------- Fiches ---------------- */

/// Lit la fiche chez Steam et l'enregistre. `Ok(None)` : jeu indisponible.
fn fetch_details(state: &AppState, appid: &str) -> Result<Option<StoreGame>, Unreachable> {
    let now = db::now();
    let fetched = steam::details(appid, now)?;
    let conn = lock(state);
    let id = steam::game_id(appid);
    let result = match fetched {
        Some(details) => {
            let game = catalog::upsert_details(&conn, &details.game, &details.kind, now).ok();
            let _ = catalog::replace_offers(&conn, &id, steam::SHOP, &details.offers);
            game.filter(|_| details.kind == "game")
        }
        None => {
            let _ = catalog::mark_unavailable(&conn, &id, now);
            None
        }
    };
    let _ = cache::touch(&conn, &format!("steam:details:{appid}"), now, DETAILS_TTL);
    Ok(result)
}

#[tauri::command(async)]
pub fn store_details(state: State<'_, AppState>, id: String) -> AppResult<StoreGameDetails> {
    load_details(&state, &id)
}

fn load_details(state: &AppState, id: &str) -> AppResult<StoreGameDetails> {
    let appid = steam::appid_of(id).ok_or_else(|| AppError::msg("Fiche indisponible."))?.to_string();
    let now = db::now();
    let (entry, fresh) = {
        let conn = lock(state);
        (catalog::get(&conn, id)?, cache::is_fresh(&conn, &format!("steam:details:{appid}"), now)?)
    };
    let mut cached = false;
    let mut refetched = false;
    let detailed = entry.as_ref().is_some_and(|e| e.detailed && e.kind.as_deref() == Some("game"));
    if !(fresh && detailed) {
        match fetch_details(state, &appid) {
            Ok(Some(_)) => refetched = true,
            Ok(None) => return Err(AppError::msg("Ce jeu n’est pas vendu sur Steam en France.")),
            // Hors ligne : la fiche déjà lue reste affichée, marquée « en cache ».
            Err(error) if detailed => {
                let _ = error;
                cached = true;
            }
            Err(error) => return Err(offline(&error)),
        }
    }
    // Toutes les boutiques (1 h) ; la fiche Steam relue réécrit le prix
    // Steam, le meilleur prix est alors recalculé. Hors ligne, les offres
    // déjà connues restent affichées avec leur date de vérification.
    let _ = prices::refresh(state, std::slice::from_ref(&appid), refetched);
    let current = catalog::get(&lock(state), id)?.and_then(|entry| entry.game.price).map(|price| price.current.amount);
    let history = prices::history(state, &appid, current);

    let conn = lock(state);
    let game = catalog::get(&conn, id)?.ok_or_else(|| AppError::msg("Fiche indisponible."))?.game;
    let offers = catalog::offers(&conn, id)?;
    let prices_checked_at = offers.iter().map(|offer| offer.checked_at).max();
    let mut sources = vec![steam::SHOP.to_string()];
    if !history.is_empty() || offers.iter().any(|offer| offer.store != steam::SHOP) {
        sources.push(providers::itad::SOURCE.to_string());
    }
    Ok(StoreGameDetails { game, offers, history, cached, prices_checked_at, sources })
}

/// Lit plusieurs fiches à la fois (`PARALLEL_FETCHES` requêtes en parallèle).
/// Un groupe s'arrête à la première erreur réseau.
fn fetch_many(state: &AppState, appids: &[String]) {
    let mut groups: Vec<Vec<&str>> = vec![Vec::new(); PARALLEL_FETCHES];
    for (index, appid) in appids.iter().enumerate() {
        groups[index % PARALLEL_FETCHES].push(appid);
    }
    std::thread::scope(|scope| {
        for group in groups.into_iter().filter(|g| !g.is_empty()) {
            scope.spawn(move || {
                for appid in group {
                    if fetch_details(state, appid).is_err() {
                        break;
                    }
                }
            });
        }
    });
}

/// Complète en arrière-plan les fiches des jeux vus dans les listes
/// (genres, description, éditions), à un rythme compatible avec Steam.
fn spawn_enrich(app: &AppHandle) {
    if ENRICHING.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let state = app.state::<AppState>();
        for _ in 0..ENRICH_BATCH {
            let next = catalog::undetailed(&lock(&state), 1).ok().and_then(|ids| ids.into_iter().next());
            let Some(appid) = next.as_deref().and_then(steam::appid_of).map(str::to_string) else { break };
            if fetch_details(&state, &appid).is_err() {
                break;
            }
            std::thread::sleep(ENRICH_INTERVAL);
        }
        ENRICHING.store(false, Ordering::SeqCst);
    });
}

/* ---------------- Accueil ---------------- */

#[derive(Debug, Default, Serialize, Deserialize)]
struct HomeLists {
    /// Jeux sortis les plus en vue (CoD, EA FC, AION 2…).
    trending: Vec<String>,
    /// Les plus en vue sortis depuis moins de 4 mois.
    recent: Vec<String>,
    /// Jeux à venir les plus en vue (Fable, Metro…).
    anticipated: Vec<String>,
    /// Meilleures ventes de la semaine en France.
    top_sellers: Vec<String>,
    /// Pic de joueurs simultanés sur Steam.
    most_played: Vec<String>,
    /// Offres Steam : repli quand IsThereAnyDeal n'est pas configuré.
    specials: Vec<String>,
}

/// Jeux de chaque liste, tels que renvoyés par Steam.
#[derive(Default)]
struct FetchedLists {
    popular: Vec<StoreGame>,
    anticipated: Vec<StoreGame>,
    top_sellers: Vec<StoreGame>,
    most_played: Vec<StoreGame>,
    specials: Vec<StoreGame>,
}

/// Interroge chaque classement ; chacun peut échouer seul. Erreur
/// seulement si aucun ne répond.
fn fetch_lists() -> Result<FetchedLists, Unreachable> {
    let mut first_error = None;
    let mut keep = |result: Result<Vec<StoreGame>, Unreachable>| match result {
        Ok(games) => games,
        Err(error) => {
            first_error.get_or_insert(error);
            Vec::new()
        }
    };
    let lists = FetchedLists {
        popular: keep(steam::popular(false, POPULAR_COUNT)),
        anticipated: keep(steam::popular(true, RAIL_COUNT as u32)),
        top_sellers: keep(steam::weekly_top_sellers(RAIL_COUNT as u32)),
        most_played: keep(steam::most_played(RAIL_COUNT)),
        specials: keep(steam::specials()),
    };
    let empty = lists.popular.is_empty() && lists.anticipated.is_empty() && lists.top_sellers.is_empty() && lists.most_played.is_empty();
    match (empty, first_error) {
        (true, Some(error)) => Err(error),
        _ => Ok(lists),
    }
}

/// Enregistre les jeux des listes avec leur rang de popularité.
fn save_lists(conn: &Connection, lists: FetchedLists, now: i64) -> AppResult<HomeLists> {
    let save = |games: &[StoreGame], base: i64| -> AppResult<Vec<String>> {
        let mut ids = Vec::new();
        for (rank, game) in games.iter().enumerate() {
            let mut game = game.clone();
            game.popularity = base + rank as i64;
            catalog::upsert_listed(conn, &game, now)?;
            if !ids.contains(&game.id) {
                ids.push(game.id);
            }
        }
        Ok(ids)
    };
    let recent_since = (chrono::Utc::now() - chrono::Duration::days(RECENT_DAYS)).format("%Y-%m-%d").to_string();
    let recent: Vec<StoreGame> = lists
        .popular
        .iter()
        .filter(|game| !game.coming_soon && game.release_date.as_deref().is_some_and(|date| date >= recent_since.as_str()))
        .take(RAIL_COUNT)
        .cloned()
        .collect();
    let saved = HomeLists {
        top_sellers: save(&lists.top_sellers, 1)?,
        trending: save(&lists.popular, 30)?.into_iter().take(RAIL_COUNT).collect(),
        recent: recent.iter().map(|game| game.id.clone()).collect(),
        most_played: save(&lists.most_played, 120)?,
        anticipated: save(&lists.anticipated, 160)?,
        specials: save(&lists.specials, 200)?,
    };
    cache::put(conn, HOME_KEY, &saved, now, HOME_TTL)?;
    cache::prune(conn, now)?;
    Ok(saved)
}

/// Entrelace plusieurs listes (variété de la mise en avant), sans doublon.
fn interleave(lists: &[&[String]]) -> Vec<String> {
    let mut result: Vec<String> = Vec::new();
    let longest = lists.iter().map(|list| list.len()).max().unwrap_or(0);
    for index in 0..longest {
        for list in lists {
            if let Some(id) = list.get(index) {
                if !result.contains(id) {
                    result.push(id.clone());
                }
            }
        }
    }
    result
}

fn games_of(conn: &Connection, ids: &[String]) -> Vec<StoreGame> {
    ids.iter()
        .filter_map(|id| catalog::get(conn, id).ok().flatten())
        .filter(|entry| entry.kind.as_deref().is_none_or(|kind| kind == "game"))
        .map(|entry| entry.game)
        .filter(|game| !steam::looks_like_extra(&game.title))
        .collect()
}

/// Genres de la bibliothèque (fiches Steam en anglais) → genres du Store (français).
fn store_genre(genre: &str) -> &str {
    match genre {
        "Adventure" => "Aventure",
        "Strategy" => "Stratégie",
        "Racing" => "Course",
        "Indie" => "Indépendant",
        "Casual" => "Occasionnel",
        "Massively Multiplayer" => "Massivement multijoueur",
        "Free to Play" | "Free To Play" => "Free-to-play",
        "Early Access" => "Accès anticipé",
        other => other,
    }
}

#[tauri::command(async)]
pub fn store_home(app: AppHandle, state: State<'_, AppState>, profile: LibraryProfile) -> AppResult<StoreHome> {
    let home = build_home(&state, &profile)?;
    if !home.cached {
        spawn_enrich(&app);
    }
    Ok(home)
}

fn build_home(state: &AppState, profile: &LibraryProfile) -> AppResult<StoreHome> {
    let now = db::now();
    let previous: Option<cache::Cached<HomeLists>> = cache::get(&lock(state), HOME_KEY, now)?;
    let (lists, cached) = match previous {
        Some(previous) if previous.fresh => (previous.value, false),
        previous => match fetch_lists() {
            Ok(fetched) => (save_lists(&lock(state), fetched, now)?, false),
            Err(error) => match previous {
                Some(previous) => (previous.value, true),
                None => return Err(offline(&error)),
            },
        },
    };

    // Promotions populaires toutes boutiques (IsThereAnyDeal, si configuré).
    let shop_deals: Vec<String> = prices::trending_deals(state).unwrap_or_default().into_iter().take(DEALS_RAIL).collect();
    // Repli sur les offres Steam : ces listes mêlent jeux et DLC, la fiche
    // de chacun (type) est lue avant affichage.
    if shop_deals.is_empty() && !cached {
        let missing: Vec<String> = {
            let conn = lock(state);
            lists
                .specials
                .iter()
                .filter(|id| catalog::get(&conn, id).ok().flatten().is_none_or(|entry| !entry.detailed))
                .filter_map(|id| steam::appid_of(id).map(str::to_string))
                .collect()
        };
        fetch_many(state, &missing);
    }

    let conn = lock(state);
    // Mise en avant : meilleures ventes, tendances et jeux attendus, avec un
    // grand visuel exact et une description.
    let featured: Vec<StoreGame> = games_of(&conn, &interleave(&[&lists.top_sellers, &lists.trending, &lists.anticipated]))
        .into_iter()
        .filter(|game| !game.short_description.is_empty() && game.hero_url.as_deref().is_some_and(steam::is_exact_art))
        .take(6)
        .collect();
    let catalog = catalog::all_games(&conn)?;
    let owned: HashSet<&str> = profile.owned_steam_ids.iter().map(String::as_str).collect();
    let liked: Vec<&str> = profile.genres.iter().take(5).map(|g| store_genre(g)).collect();
    let mut for_you: Vec<(usize, StoreGame)> = catalog
        .iter()
        .filter(|game| !game.steam_app_id.as_deref().is_some_and(|id| owned.contains(id)) && !game.coming_soon)
        .map(|game| (game.genres.iter().filter(|g| liked.contains(&g.as_str())).count(), game.clone()))
        .filter(|(score, _)| *score > 0)
        .collect();
    for_you.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.popularity.cmp(&b.1.popularity)));

    // Toutes boutiques si possible (ordre de popularité d'ITAD), sinon les
    // offres Steam, des plus fortes réductions aux plus faibles.
    let (deals, deals_subtitle) = if shop_deals.is_empty() {
        let mut deals = games_of(&conn, &lists.specials);
        deals.sort_by_key(|game| -game.price.as_ref().map_or(0, |p| p.cut));
        (deals, None)
    } else {
        let deals = games_of(&conn, &shop_deals).into_iter().filter(|g| g.price.as_ref().is_some_and(|p| p.cut > 0)).take(RAIL_COUNT).collect();
        (deals, Some("Toutes boutiques, d’après IsThereAnyDeal".to_string()))
    };
    let pick = |filter: &dyn Fn(&StoreGame) -> bool| catalog.iter().filter(|g| filter(g)).take(RAIL_COUNT).cloned().collect::<Vec<_>>();
    let rail = |id: &str, title: &str, subtitle: Option<&str>, games: Vec<StoreGame>| StoreRail {
        id: id.into(),
        title: title.into(),
        subtitle: subtitle.map(str::to_string),
        games,
    };
    let rails: Vec<StoreRail> = vec![
        rail("trending", "Tendances du moment", Some("Les jeux les plus en vue sur Steam"), games_of(&conn, &lists.trending)),
        // Sans les jeux déjà visibles en tête des tendances juste au-dessus.
        rail(
            "recent",
            "Sorties récentes à ne pas manquer",
            Some("Les plus populaires des 4 derniers mois"),
            games_of(&conn, &lists.recent).into_iter().filter(|g| !lists.trending.iter().take(VISIBLE_CARDS).any(|id| id == &g.id)).collect(),
        ),
        StoreRail { subtitle: deals_subtitle, ..rail("deals", "Meilleures promotions", None, deals) },
        rail("anticipated", "Les plus attendus", Some("Prochaines sorties les plus suivies"), games_of(&conn, &lists.anticipated)),
        rail("top-sellers", "Meilleures ventes", Some("Cette semaine en France"), games_of(&conn, &lists.top_sellers)),
        rail("most-played", "Les plus joués", Some("Pic de joueurs simultanés sur Steam"), games_of(&conn, &lists.most_played)),
        rail("free", "Jeux gratuits", None, pick(&|g| g.free && !g.coming_soon)),
        rail("indie", "Jeux indépendants", None, pick(&|g| g.genres.iter().any(|x| x == "Indépendant") && !g.coming_soon)),
        StoreRail {
            subtitle: (!liked.is_empty()).then(|| format!("D’après vos genres : {}", liked.iter().take(3).copied().collect::<Vec<_>>().join(", "))),
            ..rail("for-you", "Recommandés pour vous", None, for_you.into_iter().take(RAIL_COUNT).map(|(_, game)| game).collect())
        },
    ]
    .into_iter()
    .filter(|rail| !rail.games.is_empty())
    .collect();
    Ok(StoreHome { featured, rails, cached })
}

/* ---------------- Catalogue et recherche ---------------- */

#[tauri::command(async)]
pub fn store_facets(state: State<'_, AppState>) -> AppResult<StoreFacets> {
    let games = catalog::all_games(&lock(&state))?;
    let mut genres: HashMap<String, usize> = HashMap::new();
    let mut publishers: HashSet<String> = HashSet::new();
    for game in &games {
        for genre in &game.genres {
            *genres.entry(genre.clone()).or_default() += 1;
        }
        if let Some(publisher) = &game.publisher {
            publishers.insert(publisher.clone());
        }
    }
    let mut genres: Vec<(String, usize)> = genres.into_iter().collect();
    genres.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    let mut publishers: Vec<String> = publishers.into_iter().collect();
    publishers.sort_by_key(|p| p.to_lowercase());
    Ok(StoreFacets { genres: genres.into_iter().map(|(g, _)| g).collect(), publishers })
}

#[tauri::command(async)]
pub fn store_search(app: AppHandle, state: State<'_, AppState>, query: StoreQuery) -> AppResult<StoreResults> {
    let results = run_search(&state, &query)?;
    if query.text.trim().chars().count() >= 2 {
        spawn_enrich(&app);
    }
    Ok(results)
}

fn run_search(state: &AppState, query: &StoreQuery) -> AppResult<StoreResults> {
    let now = db::now();
    let text = query.text.trim().to_string();
    let mut boosted = HashSet::new();
    let mut cached = false;
    // Promotions : celles de toutes les boutiques rejoignent le catalogue.
    if query.deals_only || query.min_cut.is_some() {
        let _ = prices::trending_deals(state);
    }
    if text.chars().count() >= 2 {
        let key = format!("steam:search:{}", catalog::normalize(&text));
        let previous: Option<cache::Cached<Vec<String>>> = cache::get(&lock(state), &key, now)?;
        let ids = match previous {
            Some(previous) if previous.fresh => previous.value,
            previous => match steam::search(&text) {
                Ok(results) => {
                    let conn = lock(state);
                    let mut ids = Vec::new();
                    for (rank, mut game) in results.into_iter().enumerate() {
                        game.popularity = 500 + rank as i64;
                        catalog::upsert_listed(&conn, &game, now)?;
                        ids.push(game.id);
                    }
                    cache::put(&conn, &key, &ids, now, SEARCH_TTL)?;
                    // Le type de chaque résultat (jeu, DLC…) vient de sa fiche.
                    let missing: Vec<String> = ids
                        .iter()
                        .filter(|id| catalog::get(&conn, id).ok().flatten().is_none_or(|entry| !entry.detailed))
                        .filter_map(|id| steam::appid_of(id).map(str::to_string))
                        .collect();
                    drop(conn);
                    fetch_many(state, &missing);
                    ids
                }
                Err(_) => {
                    cached = true;
                    previous.map(|p| p.value).unwrap_or_default()
                }
            },
        };
        boosted.extend(ids);
    }
    let catalog = catalog::all_games(&lock(state))?;
    let today = chrono::Utc::now().format("%Y-%m-%d").to_string();
    let year_ago = (chrono::Utc::now() - chrono::Duration::days(365)).format("%Y-%m-%d").to_string();
    let all = catalog::apply_query(catalog, query, &boosted, &today, &year_ago);
    let limit = if query.limit == 0 { 24 } else { query.limit.min(200) };
    let total = all.len();
    let items = all.into_iter().skip(query.offset).take(limit).collect();
    Ok(StoreResults { items, total, cached })
}

/// Jeux demandés (wishlist) : fiche lue si besoin, prix rafraîchis par lot.
#[tauri::command(async)]
pub fn store_games(state: State<'_, AppState>, ids: Vec<String>) -> AppResult<Vec<StoreGame>> {
    let now = db::now();
    let entries: Vec<(String, Option<catalog::Entry>)> = {
        let conn = lock(&state);
        ids.iter().map(|id| (id.clone(), catalog::get(&conn, id).ok().flatten())).collect()
    };
    let mut fetched = 0;
    let mut stale_prices = Vec::new();
    for (id, entry) in &entries {
        let Some(appid) = steam::appid_of(id) else { continue };
        match entry {
            Some(entry) if entry.detailed => {
                if entry.price_checked_at.is_none_or(|at| now - at > PRICE_TTL) {
                    stale_prices.push(appid.to_string());
                }
            }
            _ if fetched < DETAILS_PER_CALL => {
                fetched += 1;
                if fetch_details(&state, appid).is_err() {
                    break;
                }
            }
            _ => {}
        }
    }
    // Prix Steam par lot, puis toutes boutiques (hors ligne : prix connus).
    let _ = prices::refresh_current(&state, &stale_prices);
    let conn = lock(&state);
    Ok(ids.iter().filter_map(|id| catalog::get(&conn, id).ok().flatten()).map(|entry| entry.game).collect())
}

/* ---------------- Wishlist ---------------- */

#[tauri::command(async)]
pub fn store_wishlist(state: State<'_, AppState>) -> AppResult<Vec<WishlistEntry>> {
    wishlist::list(&lock(&state))
}

#[tauri::command(async)]
pub fn store_wishlist_add(state: State<'_, AppState>, id: String) -> AppResult<Vec<WishlistEntry>> {
    if steam::appid_of(&id).is_none() {
        return Err(AppError::msg("Ce jeu ne peut pas être ajouté à la wishlist."));
    }
    let conn = lock(&state);
    wishlist::add(&conn, &id, db::now())?;
    wishlist::list(&conn)
}

#[tauri::command(async)]
pub fn store_wishlist_remove(state: State<'_, AppState>, id: String) -> AppResult<Vec<WishlistEntry>> {
    let conn = lock(&state);
    wishlist::remove(&conn, &id)?;
    wishlist::list(&conn)
}

#[tauri::command(async)]
pub fn store_wishlist_set_target(state: State<'_, AppState>, id: String, price: Option<f64>) -> AppResult<Vec<WishlistEntry>> {
    let conn = lock(&state);
    if !wishlist::contains(&conn, &id)? {
        return Err(AppError::msg("Ce jeu n’est pas dans la wishlist."));
    }
    wishlist::set_target(&conn, &id, price)?;
    wishlist::list(&conn)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn interleave_mixes_lists_without_duplicates() {
        let a = vec!["1".to_string(), "2".to_string()];
        let b = vec!["2".to_string(), "3".to_string(), "4".to_string()];
        assert_eq!(interleave(&[&a, &b]), vec!["1", "2", "3", "4"]);
    }

    #[test]
    fn library_genres_map_to_store_genres() {
        assert_eq!(store_genre("Indie"), "Indépendant");
        assert_eq!(store_genre("Action"), "Action");
        assert_eq!(store_genre("RPG"), "RPG");
    }

    #[test]
    fn listed_games_keep_details_and_lowest_price() {
        let conn = db::open_in_memory().unwrap();
        let mut detailed = providers::steam::tests_support::game("steam:9", "Jeu");
        detailed.description = "Fiche complète".into();
        detailed.genres = vec!["Action".into()];
        detailed.popularity = 5_000;
        catalog::upsert_details(&conn, &detailed, "game", 10).unwrap();

        let mut listed = providers::steam::tests_support::game("steam:9", "Jeu");
        listed.popularity = 3;
        listed.price = Some(PriceSummary {
            current: Money { amount: 9.99, currency: "EUR".into() },
            regular: Some(Money { amount: 19.99, currency: "EUR".into() }),
            cut: 50,
            store: "Steam".into(),
            lowest: None,
            deal_ends_at: Some("2026-11-30".into()),
        });
        catalog::upsert_listed(&conn, &listed, 20).unwrap();

        let entry = catalog::get(&conn, "steam:9").unwrap().unwrap();
        assert!(entry.detailed);
        assert_eq!(entry.game.description, "Fiche complète", "la liste n'efface pas la fiche");
        assert_eq!(entry.game.popularity, 3);
        assert_eq!(entry.game.price.unwrap().cut, 50);
    }

    #[test]
    fn offers_are_replaced_per_shop() {
        let conn = db::open_in_memory().unwrap();
        let offer = |edition: &str, amount: f64| StoreOffer {
            store: "Steam".into(),
            edition: edition.into(),
            price: Money { amount, currency: "EUR".into() },
            regular: None,
            cut: 0,
            region: "FR".into(),
            url: "https://store.steampowered.com/app/1/".into(),
            checked_at: 1,
            drm: Some("Steam".into()),
        };
        catalog::replace_offers(&conn, "steam:1", "Steam", &[offer("Standard", 59.99), offer("Deluxe Edition", 79.99)]).unwrap();
        catalog::replace_offers(&conn, "steam:1", "Steam", &[offer("Standard", 39.99)]).unwrap();
        let offers = catalog::offers(&conn, "steam:1").unwrap();
        assert_eq!(offers.len(), 1, "une édition retirée de la vente disparaît");
        assert_eq!(offers[0].price.amount, 39.99);
    }

    fn test_state() -> AppState {
        AppState {
            db: std::sync::Mutex::new(db::open_in_memory().unwrap()),
            launches: std::sync::Mutex::new(HashMap::new()),
            metadata_running: AtomicBool::new(false),
            sizes_running: AtomicBool::new(false),
            tracking: std::sync::Mutex::new(HashMap::new()),
            monitor: std::sync::Mutex::new(crate::system::Monitor::default()),
            prompt_is_test: AtomicBool::new(false),
        }
    }

    fn price_text(game: &StoreGame) -> String {
        match (&game.price, game.free) {
            (_, true) => "gratuit".into(),
            (Some(p), _) if p.cut > 0 => format!("{:.2} € (-{} %)", p.current.amount, p.cut),
            (Some(p), _) => format!("{:.2} €", p.current.amount),
            (None, _) => "—".into(),
        }
    }

    /// Parcours complet sur le vrai Steam, base en mémoire :
    /// `cargo test -- --ignored --nocapture prints_live_store`.
    #[test]
    #[ignore]
    fn prints_live_store() {
        let state = test_state();
        let started = std::time::Instant::now();
        let profile = LibraryProfile { genres: vec!["Action".into(), "Indie".into()], owned_steam_ids: vec![] };
        let home = build_home(&state, &profile).expect("Steam injoignable");
        println!("accueil en {:?} (premier chargement)", started.elapsed());
        println!("à la une : {}", home.featured.iter().map(|g| g.title.as_str()).collect::<Vec<_>>().join(", "));
        for rail in &home.rails {
            println!("{} ({}) : {}", rail.title, rail.games.len(), rail.games.iter().take(6).map(|g| format!("{} [{}]", g.title, price_text(g))).collect::<Vec<_>>().join(", "));
        }
        {
            let conn = lock(&state);
            for game in home.rails.iter().flat_map(|rail| &rail.games) {
                let kind = catalog::get(&conn, &game.id).unwrap().unwrap().kind;
                assert!(kind.as_deref().is_none_or(|k| k == "game"), "{} est un {kind:?}", game.title);
            }
        }
        let started = std::time::Instant::now();
        let again = build_home(&state, &profile).unwrap();
        println!("accueil depuis le cache en {:?} ({} rangées)", started.elapsed(), again.rails.len());

        for text in ["elden ring", "eldn rign", "hollow knight"] {
            let query = StoreQuery { text: text.into(), limit: 5, ..Default::default() };
            let results = run_search(&state, &query).unwrap();
            println!("recherche « {text} » : {}", results.items.iter().map(|g| format!("{} [{}]", g.title, price_text(g))).collect::<Vec<_>>().join(", "));
        }

        let started = std::time::Instant::now();
        let details = load_details(&state, "steam:1245620").unwrap();
        println!("\nfiche {} en {:?} — sources {:?}", details.game.title, started.elapsed(), details.sources);
        println!("meilleur prix : {}  ·  plus bas : {:?}", price_text(&details.game), details.game.price.as_ref().and_then(|p| p.lowest.as_ref()));
        for offer in &details.offers {
            println!("  {:<22} {:<38} {:>7.2} {} (-{} %) drm {:?}", offer.store, offer.edition, offer.price.amount, offer.price.currency, offer.cut, offer.drm);
        }
        println!("historique : {} points, de {:?} à {:?}", details.history.len(), details.history.first(), details.history.last());
        let best = details.game.price.as_ref().unwrap().current.amount;
        let cheapest = details.offers.iter().filter(|o| o.edition == "Standard").map(|o| o.price.amount).fold(f64::MAX, f64::min);
        if prices::available() {
            assert!((best - cheapest).abs() < 0.001, "le prix affiché est la meilleure offre Standard");
        }
        let deals = run_search(&state, &StoreQuery { deals_only: true, limit: 8, sort: StoreSort::Popularity, ..Default::default() }).unwrap();
        println!("\npromotions ({}) : {}", deals.total, deals.items.iter().map(|g| format!("{} [{} chez {}]", g.title, price_text(g), g.price.as_ref().map_or("?", |p| p.store.as_str()))).collect::<Vec<_>>().join(", "));
    }
}
