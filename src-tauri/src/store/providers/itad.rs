//! Prix multi-boutiques : API officielle d'IsThereAnyDeal (v2), pour la
//! France en euros. Seules les boutiques autorisées suivies par ITAD sont
//! renvoyées (pas de revendeurs de clés « marché gris »).
//!
//! La clé API reste côté Rust : lue dans `%APPDATA%\com.gaminghub.launcher\
//! itad-key.txt` (ou la variable `GAMINGHUB_ITAD_KEY`), jamais dans le dépôt
//! ni envoyée à l'interface. Sans clé, le Store se contente des prix Steam.

use std::collections::HashMap;
use std::time::Duration;

use serde_json::Value;

use crate::store::model::{LowestPrice, Money, PricePoint};
use crate::store::providers::steam::Unreachable;

pub const SOURCE: &str = "IsThereAnyDeal";
const API: &str = "https://api.isthereanydeal.com";
const COUNTRY: &str = "FR";
/// Identifiant ITAD de la boutique Steam (ses offres viennent de l'API Steam).
pub const STEAM_SHOP_ID: i64 = 61;
/// Taille des lots acceptés par les points d'accès groupés.
const BATCH: usize = 100;

/// Clé API, relue à chaque usage (elle peut être ajoutée sans redémarrer).
pub fn api_key() -> Option<String> {
    let from_env = std::env::var("GAMINGHUB_ITAD_KEY").ok();
    let from_file = || {
        let dir = std::env::var_os("APPDATA")?;
        let path = std::path::Path::new(&dir).join("com.gaminghub.launcher").join("itad-key.txt");
        std::fs::read_to_string(path).ok()
    };
    from_env
        .or_else(from_file)
        .map(|key| key.trim_start_matches('\u{feff}').trim().to_string())
        .filter(|key| !key.is_empty() && key.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'))
}

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(12))
        .user_agent("GamingHub/0.1 (launcher personnel)")
        .build()
}

fn error(e: ureq::Error) -> Unreachable {
    match e {
        // Le message de l'API, jamais l'adresse (elle contient la clé).
        ureq::Error::Status(code, response) => {
            let reason = response.into_string().unwrap_or_default();
            Unreachable(format!("IsThereAnyDeal a répondu {code} {}", reason.chars().take(120).collect::<String>()))
        }
        ureq::Error::Transport(transport) => Unreachable(format!("IsThereAnyDeal injoignable ({})", transport.kind())),
    }
}

fn get(path: &str, query: &[(&str, &str)]) -> Result<Value, Unreachable> {
    let key = api_key().ok_or_else(|| Unreachable("clé IsThereAnyDeal absente".into()))?;
    let mut request = agent().get(&format!("{API}{path}")).query("key", &key);
    for (name, value) in query {
        request = request.query(name, value);
    }
    request.call().map_err(error)?.into_json().map_err(|e| Unreachable(e.to_string()))
}

fn post(path: &str, query: &[(&str, &str)], body: &Value) -> Result<Value, Unreachable> {
    let key = api_key().ok_or_else(|| Unreachable("clé IsThereAnyDeal absente".into()))?;
    let mut request = agent().post(&format!("{API}{path}")).query("key", &key);
    for (name, value) in query {
        request = request.query(name, value);
    }
    request.send_json(body.clone()).map_err(error)?.into_json().map_err(|e| Unreachable(e.to_string()))
}

fn money(value: Option<&Value>) -> Option<Money> {
    let value = value?;
    Some(Money {
        amount: value.get("amount")?.as_f64()?,
        currency: value.get("currency").and_then(Value::as_str).unwrap_or("EUR").to_string(),
    })
}

fn timestamp(value: Option<&Value>) -> Option<i64> {
    chrono::DateTime::parse_from_rfc3339(value?.as_str()?).ok().map(|date| date.timestamp())
}

fn day(value: Option<&Value>) -> Option<String> {
    value?.as_str().map(|text| text.chars().take(10).collect())
}

/* ---------------- Correspondance avec Steam ---------------- */

/// Identifiants ITAD des jeux Steam (`None` : jeu inconnu d'ITAD).
pub fn ids_for_steam(appids: &[String]) -> Result<HashMap<String, Option<String>>, Unreachable> {
    let mut result = HashMap::new();
    for chunk in appids.chunks(BATCH) {
        let body = Value::from(chunk.iter().map(|appid| format!("app/{appid}")).collect::<Vec<_>>());
        let response = post(&format!("/lookup/id/shop/{STEAM_SHOP_ID}/v1"), &[], &body)?;
        for appid in chunk {
            let id = response.get(format!("app/{appid}")).and_then(Value::as_str).map(str::to_string);
            result.insert(appid.clone(), id);
        }
    }
    Ok(result)
}

/// Identifiant Steam (application) des jeux ITAD, quand il en existe un.
pub fn steam_for_ids(ids: &[String]) -> Result<HashMap<String, String>, Unreachable> {
    let mut result = HashMap::new();
    for chunk in ids.chunks(BATCH) {
        let response = post(&format!("/lookup/shop/{STEAM_SHOP_ID}/id/v1"), &[], &Value::from(chunk.to_vec()))?;
        for id in chunk {
            let appid = response
                .get(id)
                .and_then(Value::as_array)
                .and_then(|list| list.iter().filter_map(Value::as_str).find_map(|entry| entry.strip_prefix("app/")))
                .map(str::to_string);
            if let Some(appid) = appid {
                result.insert(id.clone(), appid);
            }
        }
    }
    Ok(result)
}

/* ---------------- Prix ---------------- */

#[derive(Debug, Clone, PartialEq)]
pub struct ShopDeal {
    pub shop: String,
    pub shop_id: i64,
    pub price: Money,
    pub regular: Option<Money>,
    pub cut: i64,
    pub url: String,
    pub drm: Option<String>,
    /// Fin de la promotion (AAAA-MM-JJ), si la boutique la donne.
    pub expiry: Option<String>,
}

pub fn parse_deal(deal: &Value) -> Option<ShopDeal> {
    let shop = deal.get("shop")?;
    Some(ShopDeal {
        shop: shop.get("name")?.as_str()?.to_string(),
        shop_id: shop.get("id").and_then(Value::as_i64).unwrap_or(0),
        price: money(deal.get("price"))?,
        regular: money(deal.get("regular")),
        cut: deal.get("cut").and_then(Value::as_i64).unwrap_or(0),
        url: deal.get("url")?.as_str()?.to_string(),
        drm: deal
            .get("drm")
            .and_then(Value::as_array)
            .map(|list| list.iter().filter_map(|d| d.get("name")?.as_str()).collect::<Vec<_>>().join(", "))
            .filter(|s| !s.is_empty()),
        expiry: day(deal.get("expiry")),
    })
}

/// Offres actuelles de chaque jeu, toutes boutiques (France, euros).
pub fn prices(ids: &[String]) -> Result<HashMap<String, Vec<ShopDeal>>, Unreachable> {
    let mut result = HashMap::new();
    for chunk in ids.chunks(BATCH) {
        let response = post("/games/prices/v3", &[("country", COUNTRY)], &Value::from(chunk.to_vec()))?;
        for entry in response.as_array().into_iter().flatten() {
            let Some(id) = entry.get("id").and_then(Value::as_str) else { continue };
            let deals = entry
                .get("deals")
                .and_then(Value::as_array)
                .map(|list| list.iter().filter_map(parse_deal).collect())
                .unwrap_or_default();
            result.insert(id.to_string(), deals);
        }
    }
    Ok(result)
}

/// Plus bas prix jamais relevé, avec sa boutique et sa date.
pub fn lowest(ids: &[String]) -> Result<HashMap<String, LowestPrice>, Unreachable> {
    let mut result = HashMap::new();
    for chunk in ids.chunks(BATCH) {
        let response = post("/games/historylow/v1", &[("country", COUNTRY)], &Value::from(chunk.to_vec()))?;
        for entry in response.as_array().into_iter().flatten() {
            let (Some(id), Some(low)) = (entry.get("id").and_then(Value::as_str), entry.get("low")) else { continue };
            let (Some(price), Some(store), Some(date)) = (
                money(low.get("price")),
                low.pointer("/shop/name").and_then(Value::as_str),
                day(low.get("timestamp")),
            ) else {
                continue;
            };
            result.insert(id.to_string(), LowestPrice { price, store: store.to_string(), date });
        }
    }
    Ok(result)
}

/* ---------------- Historique ---------------- */

/// Changement de prix dans une boutique (`None` : l'offre a disparu).
#[derive(Debug, Clone, PartialEq)]
pub struct PriceEvent {
    pub at: i64,
    pub shop_id: i64,
    pub price: Option<f64>,
}

pub fn history(id: &str, since: &str) -> Result<Vec<PriceEvent>, Unreachable> {
    let response = get("/games/history/v2", &[("id", id), ("country", COUNTRY), ("since", since)])?;
    Ok(response
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|event| {
            Some(PriceEvent {
                at: timestamp(event.get("timestamp"))?,
                shop_id: event.pointer("/shop/id").and_then(Value::as_i64)?,
                price: event.pointer("/deal/price/amount").and_then(Value::as_f64),
            })
        })
        .collect())
}

/// Meilleur prix toutes boutiques, jour par jour, de `start` à `end`
/// (timestamps). Les événements sont rejoués dans l'ordre : chaque boutique
/// garde son dernier prix connu. Un point n'est émis qu'au changement ; le
/// dernier point vaut le meilleur prix actuel quand il est connu.
pub fn best_price_series(events: &[PriceEvent], start: i64, end: i64, current: Option<f64>) -> Vec<PricePoint> {
    let mut sorted: Vec<&PriceEvent> = events.iter().collect();
    sorted.sort_by_key(|event| event.at);
    let mut shops: HashMap<i64, f64> = HashMap::new();
    let mut points: Vec<PricePoint> = Vec::new();
    let best = |shops: &HashMap<i64, f64>| shops.values().copied().reduce(f64::min);
    let date = |at: i64| chrono::DateTime::from_timestamp(at, 0).map(|d| d.format("%Y-%m-%d").to_string()).unwrap_or_default();
    let push = |points: &mut Vec<PricePoint>, at: i64, price: f64| {
        let day = date(at);
        if points.last().is_some_and(|last| (last.price - price).abs() < 0.005) {
            return;
        }
        // Plusieurs changements le même jour : seul le dernier compte.
        if points.last().is_some_and(|last| last.date == day) {
            points.pop();
            if points.last().is_some_and(|last| (last.price - price).abs() < 0.005) {
                return;
            }
        }
        points.push(PricePoint { date: day, price: (price * 100.0).round() / 100.0 });
    };
    let mut index = 0;
    // État au début de la fenêtre.
    while index < sorted.len() && sorted[index].at < start {
        let event = sorted[index];
        match event.price {
            Some(price) => shops.insert(event.shop_id, price),
            None => shops.remove(&event.shop_id),
        };
        index += 1;
    }
    if let Some(price) = best(&shops) {
        push(&mut points, start, price);
    }
    for event in &sorted[index..] {
        if event.at > end {
            break;
        }
        match event.price {
            Some(price) => shops.insert(event.shop_id, price),
            None => shops.remove(&event.shop_id),
        };
        if let Some(price) = best(&shops) {
            push(&mut points, event.at, price);
        }
    }
    if let Some(price) = current.or_else(|| best(&shops)) {
        push(&mut points, end, price);
        // Le graphique a besoin d'un point final à la date du jour.
        if points.last().is_some_and(|last| last.date != date(end)) {
            points.push(PricePoint { date: date(end), price: (price * 100.0).round() / 100.0 });
        }
    }
    points
}

/* ---------------- Promotions ---------------- */

#[derive(Debug, Clone)]
pub struct DealListing {
    pub id: String,
    pub title: String,
    pub deal: ShopDeal,
}

/// Promotions populaires du moment (jeux uniquement, sans contenu adulte).
pub fn trending_deals(limit: usize) -> Result<Vec<DealListing>, Unreachable> {
    let mut list = Vec::new();
    let mut offset = 0;
    while list.len() < limit {
        let page = (limit - list.len()).min(200).to_string();
        let offset_text = offset.to_string();
        let response = get(
            "/deals/v2",
            &[("country", COUNTRY), ("sort", "-trending"), ("mature", "false"), ("limit", &page), ("offset", &offset_text)],
        )?;
        let items = response.get("list").and_then(Value::as_array).cloned().unwrap_or_default();
        if items.is_empty() {
            break;
        }
        offset += items.len();
        list.extend(items.iter().filter_map(|item| {
            if item.get("type").and_then(Value::as_str) != Some("game") {
                return None;
            }
            Some(DealListing {
                id: item.get("id")?.as_str()?.to_string(),
                title: item.get("title")?.as_str()?.to_string(),
                deal: parse_deal(item.get("deal")?)?,
            })
        }));
        if response.get("hasMore").and_then(Value::as_bool) != Some(true) {
            break;
        }
    }
    Ok(list)
}

#[cfg(test)]
mod tests {
    use super::*;

    const DAY: i64 = 86_400;

    fn event(day: i64, shop: i64, price: Option<f64>) -> PriceEvent {
        PriceEvent { at: 1_700_000_000 + day * DAY, shop_id: shop, price }
    }

    #[test]
    fn best_price_replays_each_shop() {
        let events = vec![
            event(-30, 1, Some(60.0)), // avant la fenêtre : état initial
            event(-10, 2, Some(55.0)),
            event(5, 1, Some(30.0)),   // promo boutique 1
            event(9, 1, Some(60.0)),   // fin de promo
            event(12, 2, None),        // boutique 2 retire l'offre
        ];
        let start = 1_700_000_000;
        let points = best_price_series(&events, start, start + 20 * DAY, Some(60.0));
        let prices: Vec<f64> = points.iter().map(|p| p.price).collect();
        assert_eq!(prices, vec![55.0, 30.0, 55.0, 60.0, 60.0], "dernier point répété à la date du jour");
        assert_eq!(points.first().unwrap().date, "2023-11-14");
        assert_eq!(points.last().unwrap().date, "2023-12-04", "dernier point à la date de fin");
    }

    #[test]
    fn same_day_changes_keep_the_last_one() {
        let start = 1_700_000_000;
        let events = vec![event(0, 1, Some(40.0)), event(3, 1, Some(20.0)), PriceEvent { at: start + 3 * DAY + 600, shop_id: 1, price: Some(40.0) }];
        let points = best_price_series(&events, start, start + 5 * DAY, None);
        assert_eq!(points.iter().map(|p| p.price).collect::<Vec<_>>(), vec![40.0, 40.0]);
    }

    #[test]
    fn deals_parse_with_drm_and_expiry() {
        let deal: Value = serde_json::json!({
            "shop": {"id": 6, "name": "Fanatical"},
            "price": {"amount": 53.88, "currency": "EUR"},
            "regular": {"amount": 59.99, "currency": "EUR"},
            "cut": 10, "drm": [{"id": 61, "name": "Steam"}],
            "expiry": "2026-11-27T18:00:00+01:00",
            "url": "https://itad.link/x/"
        });
        let parsed = parse_deal(&deal).unwrap();
        assert_eq!(parsed.shop, "Fanatical");
        assert_eq!(parsed.drm.as_deref(), Some("Steam"));
        assert_eq!(parsed.expiry.as_deref(), Some("2026-11-27"));
        assert!(parse_deal(&serde_json::json!({"shop": {"name": "X"}})).is_none(), "pas de prix : pas d'offre");
    }
}
