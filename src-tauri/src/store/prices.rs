//! Comparateur de prix : offres de toutes les boutiques (IsThereAnyDeal) en
//! plus de celles de Steam, plus bas historique, historique du meilleur prix
//! et promotions du moment.
//!
//! Règles :
//! - les offres d'ITAD sont celles du jeu de base (édition Standard) ; les
//!   autres éditions viennent de la fiche Steam, chacune à part ;
//! - l'offre Steam vient de l'API Steam (jamais en double depuis ITAD) ;
//! - une boutique qui ne propose plus le jeu disparaît à l'actualisation ;
//! - sans clé ou sans réponse d'ITAD, seuls les prix Steam sont affichés.

use std::collections::HashMap;

use crate::db;
use crate::store::model::{LowestPrice, PricePoint, PriceSummary, StoreOffer};
use crate::store::providers::itad::{self, ShopDeal};
use crate::store::providers::steam::{self, Unreachable};
use crate::store::{cache, catalog, lock};
use crate::AppState;

/// Correspondance Steam → ITAD : stable, gardée 30 jours (7 si inconnue).
const ID_TTL: i64 = 30 * 86_400;
const UNKNOWN_ID_TTL: i64 = 7 * 86_400;
/// Offres de toutes les boutiques : 1 h.
pub const PRICES_TTL: i64 = 3600;
/// Historique du meilleur prix : 12 h.
const HISTORY_TTL: i64 = 12 * 3600;
/// Promotions du moment : 1 h.
const DEALS_TTL: i64 = 3600;
const DEALS_KEY: &str = "itad:deals";
const DEALS_COUNT: usize = 150;

pub fn available() -> bool {
    itad::api_key().is_some()
}

/// Identifiants ITAD des jeux Steam (seulement ceux qu'ITAD connaît).
fn itad_ids(state: &AppState, appids: &[String]) -> Result<HashMap<String, String>, Unreachable> {
    let now = db::now();
    let mut found = HashMap::new();
    let mut unknown = Vec::new();
    {
        let conn = lock(state);
        for appid in appids {
            match cache::get::<Option<String>>(&conn, &format!("itad:id:{appid}"), now).ok().flatten() {
                Some(cached) if cached.fresh => {
                    if let Some(id) = cached.value {
                        found.insert(appid.clone(), id);
                    }
                }
                _ => unknown.push(appid.clone()),
            }
        }
    }
    if !unknown.is_empty() {
        let looked_up = itad::ids_for_steam(&unknown)?;
        let conn = lock(state);
        for (appid, id) in looked_up {
            let ttl = if id.is_some() { ID_TTL } else { UNKNOWN_ID_TTL };
            let _ = cache::put(&conn, &format!("itad:id:{appid}"), &id, now, ttl);
            if let Some(id) = id {
                found.insert(appid, id);
            }
        }
    }
    Ok(found)
}

fn offer_of(deal: &ShopDeal, now: i64) -> StoreOffer {
    StoreOffer {
        store: deal.shop.clone(),
        edition: "Standard".into(),
        price: deal.price.clone(),
        regular: deal.regular.clone(),
        cut: deal.cut,
        region: "FR".into(),
        url: deal.url.clone(),
        checked_at: now,
        drm: deal.drm.clone(),
    }
}

/// Meilleure offre de l'édition Standard, toutes boutiques confondues.
pub fn summarize(offers: &[StoreOffer], lowest: Option<LowestPrice>, ends_at: &HashMap<String, String>) -> Option<PriceSummary> {
    let best = offers
        .iter()
        .filter(|offer| offer.edition == "Standard" && offer.price.amount > 0.0)
        .min_by(|a, b| a.price.amount.total_cmp(&b.price.amount).then(b.cut.cmp(&a.cut)))?;
    Some(PriceSummary {
        current: best.price.clone(),
        regular: best.regular.clone(),
        cut: best.cut,
        store: best.store.clone(),
        lowest,
        deal_ends_at: ends_at.get(&best.store).cloned().filter(|_| best.cut > 0),
    })
}

/// Actualise les offres de toutes les boutiques et le résumé de prix des
/// jeux donnés (identifiants Steam). Les jeux à jour (moins d'une heure)
/// sont ignorés sauf `force`. Renvoie le nombre de jeux actualisés.
pub fn refresh(state: &AppState, appids: &[String], force: bool) -> Result<usize, Unreachable> {
    if !available() || appids.is_empty() {
        return Ok(0);
    }
    let now = db::now();
    let stale: Vec<String> = {
        let conn = lock(state);
        appids
            .iter()
            .filter(|appid| force || !cache::is_fresh(&conn, &format!("itad:prices:{appid}"), now).unwrap_or(false))
            .cloned()
            .collect()
    };
    if stale.is_empty() {
        return Ok(0);
    }
    let ids = itad_ids(state, &stale)?;
    let itad_ids: Vec<String> = ids.values().cloned().collect();
    let deals = if itad_ids.is_empty() { HashMap::new() } else { itad::prices(&itad_ids)? };
    let lows = if itad_ids.is_empty() { HashMap::new() } else { itad::lowest(&itad_ids).unwrap_or_default() };

    let conn = lock(state);
    for appid in &stale {
        let game_id = steam::game_id(appid);
        if let Some(itad_id) = ids.get(appid) {
            let shop_deals = deals.get(itad_id).cloned().unwrap_or_default();
            let offers: Vec<StoreOffer> = shop_deals
                .iter()
                .filter(|deal| deal.shop_id != itad::STEAM_SHOP_ID)
                .map(|deal| offer_of(deal, now))
                .collect();
            let _ = catalog::replace_offers_except(&conn, &game_id, steam::SHOP, &offers);
            let ends_at: HashMap<String, String> = shop_deals
                .iter()
                .filter_map(|deal| deal.expiry.clone().map(|end| (deal.shop.clone(), end)))
                .collect();
            let all = catalog::offers(&conn, &game_id).unwrap_or_default();
            let is_free = catalog::get(&conn, &game_id).ok().flatten().is_some_and(|entry| entry.game.free);
            if !is_free {
                if let Some(summary) = summarize(&all, lows.get(itad_id).cloned(), &ends_at) {
                    let _ = catalog::set_price(&conn, &game_id, Some(summary), now);
                }
            }
        }
        let _ = cache::touch(&conn, &format!("itad:prices:{appid}"), now, PRICES_TTL);
    }
    Ok(stale.len())
}

/// Prix actuels des jeux donnés (wishlist, alertes) : prix Steam par lot,
/// puis toutes les boutiques. Erreur seulement si Steam est injoignable.
pub fn refresh_current(state: &AppState, appids: &[String]) -> Result<(), Unreachable> {
    if appids.is_empty() {
        return Ok(());
    }
    let now = db::now();
    let steam_prices = steam::prices(appids)?;
    {
        let conn = lock(state);
        for (appid, price) in &steam_prices {
            let id = steam::game_id(appid);
            if let Some(price) = price {
                let _ = catalog::update_offer_price(&conn, &id, steam::SHOP, "Standard", price, now);
            }
            let _ = catalog::set_price(&conn, &id, price.clone(), now);
        }
    }
    // Le prix Steam vient d'être réécrit : le meilleur prix est recalculé.
    let _ = refresh(state, appids, true);
    Ok(())
}

/// Historique du meilleur prix (toutes boutiques) sur 12 mois. Vide si
/// ITAD n'est pas disponible ; la dernière version connue hors ligne.
pub fn history(state: &AppState, appid: &str, current: Option<f64>) -> Vec<PricePoint> {
    if !available() {
        return Vec::new();
    }
    let now = db::now();
    let key = format!("itad:history:{appid}");
    let previous: Option<cache::Cached<Vec<PricePoint>>> = cache::get(&lock(state), &key, now).ok().flatten();
    if let Some(previous) = &previous {
        if previous.fresh {
            return previous.value.clone();
        }
    }
    let fetched = (|| {
        let id = itad_ids(state, &[appid.to_string()])?.remove(appid);
        let Some(id) = id else { return Ok(Vec::new()) };
        let start = now - 365 * 86_400;
        // Une année de plus, pour connaître le prix de chaque boutique au
        // début de la fenêtre.
        let since = chrono::DateTime::from_timestamp(start - 365 * 86_400, 0)
            .map(|date| date.format("%Y-%m-%dT00:00:00Z").to_string())
            .unwrap_or_default();
        let events = itad::history(&id, &since)?;
        Ok::<_, Unreachable>(itad::best_price_series(&events, start, now, current))
    })();
    match fetched {
        Ok(points) => {
            let _ = cache::put(&lock(state), &key, &points, now, HISTORY_TTL);
            points
        }
        Err(_) => previous.map(|p| p.value).unwrap_or_default(),
    }
}

/// Promotions populaires du moment (ITAD), ajoutées au catalogue quand le
/// jeu existe sur Steam. Renvoie leurs identifiants, dans l'ordre d'ITAD.
pub fn trending_deals(state: &AppState) -> Result<Vec<String>, Unreachable> {
    if !available() {
        return Ok(Vec::new());
    }
    let now = db::now();
    let previous: Option<cache::Cached<Vec<String>>> = cache::get(&lock(state), DEALS_KEY, now).ok().flatten();
    if let Some(previous) = &previous {
        if previous.fresh {
            return Ok(previous.value.clone());
        }
    }
    let fetched = (|| {
        let listings = itad::trending_deals(DEALS_COUNT)?;
        let ids: Vec<String> = listings.iter().map(|listing| listing.id.clone()).collect();
        let steam_ids = itad::steam_for_ids(&ids)?;
        Ok::<_, Unreachable>((listings, steam_ids))
    })();
    let (listings, steam_ids) = match fetched {
        Ok(result) => result,
        Err(error) => return previous.map(|p| p.value).ok_or(error),
    };
    let conn = lock(state);
    let mut game_ids = Vec::new();
    for (rank, listing) in listings.iter().enumerate() {
        let Some(appid) = steam_ids.get(&listing.id) else { continue };
        let _ = cache::put(&conn, &format!("itad:id:{appid}"), &Some(listing.id.clone()), now, ID_TTL);
        let mut game = steam::listed_game(appid, &listing.title);
        game.popularity = 300 + rank as i64;
        game.price = Some(PriceSummary {
            current: listing.deal.price.clone(),
            regular: listing.deal.regular.clone(),
            cut: listing.deal.cut,
            store: listing.deal.shop.clone(),
            lowest: None,
            deal_ends_at: listing.deal.expiry.clone(),
        });
        if catalog::upsert_listed(&conn, &game, now).is_ok() && !game_ids.contains(&game.id) {
            game_ids.push(game.id);
        }
    }
    let _ = cache::put(&conn, DEALS_KEY, &game_ids, now, DEALS_TTL);
    Ok(game_ids)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::model::Money;

    fn offer(store: &str, edition: &str, amount: f64, cut: i64) -> StoreOffer {
        StoreOffer {
            store: store.into(),
            edition: edition.into(),
            price: Money { amount, currency: "EUR".into() },
            regular: Some(Money { amount: 59.99, currency: "EUR".into() }),
            cut,
            region: "FR".into(),
            url: String::new(),
            checked_at: 0,
            drm: None,
        }
    }

    #[test]
    fn best_offer_ignores_other_editions() {
        let offers = vec![
            offer("Steam", "Standard", 59.99, 0),
            offer("Fanatical", "Standard", 53.88, 10),
            // Moins chère mais d'une autre édition : jamais comparée.
            offer("Steam", "Deluxe Edition", 19.99, 0),
        ];
        let ends = HashMap::from([("Fanatical".to_string(), "2026-11-27".to_string())]);
        let summary = summarize(&offers, None, &ends).unwrap();
        assert_eq!(summary.store, "Fanatical");
        assert_eq!(summary.current.amount, 53.88);
        assert_eq!(summary.deal_ends_at.as_deref(), Some("2026-11-27"));
        assert!(summarize(&[offer("Steam", "Deluxe Edition", 9.99, 0)], None, &ends).is_none());
    }
}
