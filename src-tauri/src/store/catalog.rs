//! Catalogue local du Store (table `store_games`) : tous les jeux vus dans
//! les listes, recherches et fiches des fournisseurs. Les filtres, tris et la
//! recherche approximative portent sur ce catalogue.

use std::collections::HashSet;

use rusqlite::{params, Connection, OptionalExtension};

use crate::error::{AppError, AppResult};
use crate::store::model::{PriceSummary, ReleaseFilter, StoreGame, StoreOffer, StoreQuery, StoreSort};

fn to_json<T: serde::Serialize>(value: &T) -> AppResult<String> {
    serde_json::to_string(value).map_err(|e| AppError::msg(e.to_string()))
}

pub struct Entry {
    pub game: StoreGame,
    pub detailed: bool,
    pub kind: Option<String>,
    pub price_checked_at: Option<i64>,
}

pub fn get(conn: &Connection, id: &str) -> AppResult<Option<Entry>> {
    let row = conn
        .query_row(
            "SELECT data, detailed, kind, price_checked_at FROM store_games WHERE id = ?1",
            [id],
            |row| Ok((row.get::<_, String>(0)?, row.get::<_, bool>(1)?, row.get(2)?, row.get(3)?)),
        )
        .optional()?;
    Ok(row.and_then(|(data, detailed, kind, price_checked_at)| {
        serde_json::from_str(&data).ok().map(|game| Entry { game, detailed, kind, price_checked_at })
    }))
}

/// Jeux du catalogue (les DLC, bandes-son et matériels identifiés sont exclus).
pub fn all_games(conn: &Connection) -> AppResult<Vec<StoreGame>> {
    let mut statement =
        conn.prepare("SELECT data FROM store_games WHERE kind IS NULL OR kind = 'game' ORDER BY popularity")?;
    let rows = statement.query_map([], |row| row.get::<_, String>(0))?;
    Ok(rows.filter_map(Result::ok).filter_map(|data| serde_json::from_str(&data).ok()).collect())
}


/// Jeux dont la fiche complète n'a pas encore été lue, les plus en vue d'abord.
pub fn undetailed(conn: &Connection, limit: i64) -> AppResult<Vec<String>> {
    let mut statement =
        conn.prepare("SELECT id FROM store_games WHERE detailed = 0 ORDER BY popularity LIMIT ?1")?;
    let rows = statement.query_map([limit], |row| row.get::<_, String>(0))?;
    Ok(rows.filter_map(Result::ok).collect())
}

/// Jeu vu dans une liste ou une recherche : informations partielles. Une
/// fiche déjà complète garde son contenu ; seuls le prix (plus récent) et
/// le rang de popularité sont mis à jour.
pub fn upsert_listed(conn: &Connection, listed: &StoreGame, now: i64) -> AppResult<()> {
    match get(conn, &listed.id)? {
        Some(mut entry) => {
            let game = &mut entry.game;
            let mut price_checked = None;
            if let Some(price) = listed.price.clone() {
                let (chosen, replaced) = prefer_price(game.price.take(), entry.price_checked_at, price, now);
                game.price = Some(chosen);
                price_checked = replaced.then_some(now);
            }
            if game.header_url.is_none() {
                game.header_url = listed.header_url.clone();
            }
            keep_exact_art(game, listed);
            // Fiche pas encore lue : les classements donnent déjà ces champs.
            if !entry.detailed {
                if game.short_description.is_empty() {
                    game.short_description = listed.short_description.clone();
                }
                game.developer = game.developer.take().or_else(|| listed.developer.clone());
                game.publisher = game.publisher.take().or_else(|| listed.publisher.clone());
                game.release_date = game.release_date.take().or_else(|| listed.release_date.clone());
                game.free |= listed.free;
            }
            game.popularity = game.popularity.min(listed.popularity);
            if !entry.detailed {
                game.coming_soon = listed.coming_soon;
            }
            conn.execute(
                "UPDATE store_games SET data = ?2, popularity = ?3, price_checked_at = COALESCE(?4, price_checked_at), updated_at = ?5 WHERE id = ?1",
                params![game.id, to_json(game)?, game.popularity, price_checked, now],
            )?;
        }
        None => {
            conn.execute(
                "INSERT INTO store_games (id, steam_appid, title, kind, data, detailed, popularity, price_checked_at, updated_at)
                 VALUES (?1, ?2, ?3, NULL, ?4, 0, ?5, ?6, ?7)",
                params![
                    listed.id,
                    listed.steam_app_id,
                    listed.title,
                    to_json(listed)?,
                    listed.popularity,
                    listed.price.as_ref().map(|_| now),
                    now
                ],
            )?;
        }
    }
    Ok(())
}

/// Nouveau prix : garde le plus bas historique et la fin de promotion déjà
/// connus quand la nouvelle source ne les donne pas (même réduction).
fn merge_price(old: Option<PriceSummary>, new: Option<PriceSummary>) -> Option<PriceSummary> {
    let mut new = new?;
    if let Some(old) = old {
        if new.lowest.is_none() {
            new.lowest = old.lowest;
        }
        if new.deal_ends_at.is_none() && new.cut > 0 && new.cut == old.cut {
            new.deal_ends_at = old.deal_ends_at;
        }
    }
    Some(new)
}

/// Visuels : une adresse exacte (avec empreinte, donnée par Steam) l'emporte
/// sur une adresse reconstituée, absente pour les jeux récents.
fn keep_exact_art(game: &mut StoreGame, other: &StoreGame) {
    use crate::store::providers::steam::is_exact_art;
    for (slot, candidate) in [
        (&mut game.cover_url, &other.cover_url),
        (&mut game.hero_url, &other.hero_url),
        (&mut game.header_url, &other.header_url),
    ] {
        let better = candidate.as_deref().is_some_and(is_exact_art) && !slot.as_deref().is_some_and(is_exact_art);
        if better {
            *slot = candidate.clone();
        }
    }
}

/// Un prix moins cher d'une autre boutique, vérifié depuis moins de 6 h,
/// n'est pas écrasé par le prix plus élevé d'une liste ou d'une fiche Steam
/// (le comparateur l'a trouvé plus récemment). Au-delà, le nouveau prix
/// l'emporte : une offre ancienne n'est jamais présentée comme actuelle.
const OTHER_SHOP_HOLD: i64 = 6 * 3600;

/// Prix retenu, et `true` si c'est le nouveau.
fn prefer_price(existing: Option<PriceSummary>, checked_at: Option<i64>, new: PriceSummary, now: i64) -> (PriceSummary, bool) {
    if let Some(old) = &existing {
        let recent = checked_at.is_some_and(|at| now - at < OTHER_SHOP_HOLD);
        if recent && old.store != new.store && old.current.amount < new.current.amount {
            return (old.clone(), false);
        }
    }
    (merge_price(existing, Some(new.clone())).unwrap_or(new), true)
}

/// Fiche complète lue chez le fournisseur.
pub fn upsert_details(conn: &Connection, details: &StoreGame, kind: &str, now: i64) -> AppResult<StoreGame> {
    let mut game = details.clone();
    let mut price_checked = now;
    if let Some(existing) = get(conn, &game.id)? {
        // Le rang tiré des listes (meilleures ventes…) prime sur l'estimation.
        game.popularity = game.popularity.min(existing.game.popularity);
        keep_exact_art(&mut game, &existing.game);
        game.price = match game.price.take() {
            Some(price) => {
                let (chosen, replaced) = prefer_price(existing.game.price, existing.price_checked_at, price, now);
                if !replaced {
                    price_checked = existing.price_checked_at.unwrap_or(now);
                }
                Some(chosen)
            }
            None => None,
        };
    }
    conn.execute(
        "INSERT INTO store_games (id, steam_appid, title, kind, data, detailed, popularity, price_checked_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6, ?8, ?7)
         ON CONFLICT(id) DO UPDATE SET title = ?3, kind = ?4, data = ?5, detailed = 1, popularity = ?6,
             price_checked_at = ?8, updated_at = ?7",
        params![game.id, game.steam_app_id, game.title, kind, to_json(&game)?, game.popularity, now, price_checked],
    )?;
    Ok(game)
}

/// Fiche introuvable chez le fournisseur : le jeu sort du catalogue.
pub fn mark_unavailable(conn: &Connection, id: &str, now: i64) -> AppResult<()> {
    conn.execute(
        "UPDATE store_games SET kind = 'unavailable', detailed = 1, updated_at = ?2 WHERE id = ?1",
        params![id, now],
    )?;
    Ok(())
}

pub fn set_price(conn: &Connection, id: &str, price: Option<PriceSummary>, now: i64) -> AppResult<()> {
    if let Some(mut entry) = get(conn, id)? {
        entry.game.price = match price {
            Some(price) => merge_price(entry.game.price, Some(price)),
            None => None,
        };
        conn.execute(
            "UPDATE store_games SET data = ?2, price_checked_at = ?3 WHERE id = ?1",
            params![id, to_json(&entry.game)?, now],
        )?;
    }
    Ok(())
}

pub fn offers(conn: &Connection, id: &str) -> AppResult<Vec<StoreOffer>> {
    let mut statement = conn.prepare(
        "SELECT shop, edition, price, regular, cut, currency, region, url, drm, checked_at
         FROM store_offers WHERE game_id = ?1 ORDER BY edition = 'Standard' DESC, price",
    )?;
    let rows = statement.query_map([id], |row| {
        let currency: String = row.get(5)?;
        Ok(StoreOffer {
            store: row.get(0)?,
            edition: row.get(1)?,
            price: crate::store::model::Money { amount: row.get(2)?, currency: currency.clone() },
            regular: row
                .get::<_, Option<f64>>(3)?
                .map(|amount| crate::store::model::Money { amount, currency }),
            cut: row.get(4)?,
            region: row.get(6)?,
            url: row.get(7)?,
            drm: row.get(8)?,
            checked_at: row.get(9)?,
        })
    })?;
    Ok(rows.filter_map(Result::ok).collect())
}

/// Remplace les offres d'une boutique : une offre qui n'est plus proposée
/// disparaît (jamais d'offre périmée présentée comme disponible).
pub fn replace_offers(conn: &Connection, id: &str, shop: &str, list: &[StoreOffer]) -> AppResult<()> {
    conn.execute("DELETE FROM store_offers WHERE game_id = ?1 AND shop = ?2", params![id, shop])?;
    for offer in list.iter().filter(|offer| offer.store == shop) {
        insert_offer(conn, id, offer)?;
    }
    Ok(())
}

fn insert_offer(conn: &Connection, id: &str, offer: &StoreOffer) -> AppResult<()> {
    conn.execute(
        "INSERT OR REPLACE INTO store_offers (game_id, shop, edition, price, regular, cut, currency, region, url, drm, checked_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![
            id,
            offer.store,
            offer.edition,
            offer.price.amount,
            offer.regular.as_ref().map(|r| r.amount),
            offer.cut,
            offer.price.currency,
            offer.region,
            offer.url,
            offer.drm,
            offer.checked_at
        ],
    )?;
    Ok(())
}

/// Prix d'une offre relu à part (prix groupés Steam), sans toucher aux autres.
pub fn update_offer_price(conn: &Connection, id: &str, shop: &str, edition: &str, price: &PriceSummary, now: i64) -> AppResult<()> {
    conn.execute(
        "UPDATE store_offers SET price = ?4, regular = ?5, cut = ?6, currency = ?7, checked_at = ?8
         WHERE game_id = ?1 AND shop = ?2 AND edition = ?3",
        params![
            id,
            shop,
            edition,
            price.current.amount,
            price.regular.as_ref().map(|r| r.amount),
            price.cut,
            price.current.currency,
            now
        ],
    )?;
    Ok(())
}

/// Remplace les offres de toutes les boutiques sauf `keep_shop` (dont les
/// offres viennent d'une autre source).
pub fn replace_offers_except(conn: &Connection, id: &str, keep_shop: &str, list: &[StoreOffer]) -> AppResult<()> {
    conn.execute("DELETE FROM store_offers WHERE game_id = ?1 AND shop <> ?2", params![id, keep_shop])?;
    for offer in list.iter().filter(|offer| offer.store != keep_shop) {
        insert_offer(conn, id, offer)?;
    }
    Ok(())
}

/* ---------------- Recherche approximative ---------------- */

/// Minuscules, sans accents, ponctuation ni marques (™ ®).
pub fn normalize(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars().flat_map(char::to_lowercase) {
        let base = match c {
            'à' | 'â' | 'ä' | 'á' | 'ã' | 'å' => 'a',
            'é' | 'è' | 'ê' | 'ë' => 'e',
            'î' | 'ï' | 'í' | 'ì' => 'i',
            'ô' | 'ö' | 'ó' | 'ò' | 'õ' => 'o',
            'ù' | 'û' | 'ü' | 'ú' => 'u',
            'ç' => 'c',
            'ñ' => 'n',
            '’' | '\'' => continue,
            c if c.is_ascii_alphanumeric() => c,
            _ => ' ',
        };
        out.push(base);
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Distance d'édition bornée ; deux lettres inversées comptent pour une faute.
pub fn distance(a: &str, b: &str, max: usize) -> usize {
    let a: Vec<char> = a.chars().collect();
    let b: Vec<char> = b.chars().collect();
    if a.len().abs_diff(b.len()) > max {
        return max + 1;
    }
    let mut before: Vec<usize> = Vec::new();
    let mut previous: Vec<usize> = (0..=b.len()).collect();
    for i in 1..=a.len() {
        let mut current = vec![i; b.len() + 1];
        let mut best = i;
        for j in 1..=b.len() {
            let mut cost = (previous[j] + 1)
                .min(current[j - 1] + 1)
                .min(previous[j - 1] + usize::from(a[i - 1] != b[j - 1]));
            if i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1] {
                cost = cost.min(before[j - 2] + 1);
            }
            current[j] = cost;
            best = best.min(cost);
        }
        if best > max {
            return max + 1;
        }
        before = previous;
        previous = current;
    }
    previous[b.len()]
}

/// Pertinence d'un titre (0 : aucun rapport). Une faute tolérée par mot de
/// 4 lettres et plus, deux à partir de 8.
pub fn match_score(title: &str, query: &str) -> u32 {
    let needle = normalize(query);
    if needle.is_empty() {
        return 1;
    }
    let haystack = normalize(title);
    if haystack == needle {
        return 100;
    }
    if haystack.starts_with(&needle) {
        return 90;
    }
    if haystack.contains(&needle) {
        return 75;
    }
    let words: Vec<&str> = haystack.split(' ').collect();
    let mut total = 0;
    for token in needle.split(' ') {
        let mut best = 0;
        for word in &words {
            if word.starts_with(token) {
                best = best.max(10);
            } else if token.chars().count() >= 4 {
                let tolerance = if token.chars().count() >= 8 { 2 } else { 1 };
                let prefix: String = word.chars().take(token.chars().count()).collect();
                let d = distance(token, word, tolerance).min(distance(token, &prefix, tolerance));
                if d <= tolerance {
                    best = best.max(7 - d as u32 * 2);
                }
            }
        }
        if best == 0 {
            return 0;
        }
        total += best;
    }
    (total * 2).min(70)
}

fn sort_price(game: &StoreGame) -> Option<f64> {
    if game.free {
        Some(0.0)
    } else {
        game.price.as_ref().map(|p| p.current.amount)
    }
}

/// Filtres et tri d'une requête. `boosted` : jeux renvoyés par la recherche
/// du fournisseur, gardés même si l'orthographe diffère trop.
pub fn apply_query(catalog: Vec<StoreGame>, query: &StoreQuery, boosted: &HashSet<String>, today: &str, year_ago: &str) -> Vec<StoreGame> {
    let mut scored: Vec<(u32, StoreGame)> = catalog
        .into_iter()
        .filter_map(|game| {
            let mut score = match_score(&game.title, &query.text);
            if score == 0 && boosted.contains(&game.id) {
                score = 50;
            }
            if score == 0 {
                return None;
            }
            if !query.genres.iter().all(|genre| game.genres.contains(genre)) {
                return None;
            }
            if query.publisher.as_ref().is_some_and(|p| game.publisher.as_deref() != Some(p.as_str())) {
                return None;
            }
            if query.free_only && !game.free {
                return None;
            }
            let cut = game.price.as_ref().map_or(0, |p| p.cut);
            if query.deals_only && cut == 0 {
                return None;
            }
            if query.min_cut.is_some_and(|min| cut < min) {
                return None;
            }
            let price = sort_price(&game);
            if query.min_price.is_some_and(|min| price.is_none_or(|p| p < min)) {
                return None;
            }
            if query.max_price.is_some_and(|max| price.is_none_or(|p| p > max)) {
                return None;
            }
            let date = game.release_date.as_deref();
            let keep = match query.release {
                ReleaseFilter::Any => true,
                ReleaseFilter::Upcoming => game.coming_soon,
                ReleaseFilter::Released => !game.coming_soon,
                ReleaseFilter::Recent => !game.coming_soon && date.is_some_and(|d| d >= year_ago && d <= today),
            };
            keep.then_some((score, game))
        })
        .collect();
    let by_relevance = !query.text.trim().is_empty() && query.sort == StoreSort::Popularity;
    scored.sort_by(|(score_a, a), (score_b, b)| {
        if by_relevance && score_a != score_b {
            return score_b.cmp(score_a);
        }
        let order = match query.sort {
            StoreSort::PriceAsc => sort_price(a).unwrap_or(f64::MAX).total_cmp(&sort_price(b).unwrap_or(f64::MAX)),
            StoreSort::PriceDesc => sort_price(b).unwrap_or(-1.0).total_cmp(&sort_price(a).unwrap_or(-1.0)),
            StoreSort::Cut => {
                let cut = |g: &StoreGame| g.price.as_ref().map_or(0, |p| p.cut);
                cut(b).cmp(&cut(a))
            }
            StoreSort::Release => b.release_date.as_deref().unwrap_or("9999").cmp(a.release_date.as_deref().unwrap_or("9999")),
            StoreSort::Popularity => std::cmp::Ordering::Equal,
        };
        order.then(a.popularity.cmp(&b.popularity))
    });
    scored.into_iter().map(|(_, game)| game).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fuzzy_search_tolerates_typos() {
        assert_eq!(match_score("ELDEN RING", "elden ring"), 100);
        assert!(match_score("ELDEN RING", "eldn rign") > 0, "faute + lettres inversées");
        assert!(match_score("Hollow Knight: Silksong", "holow") > 0);
        assert!(match_score("Baldur's Gate 3", "baldurs") > 0);
        assert_eq!(match_score("Stardew Valley", "cyberpunk"), 0);
        assert_eq!(match_score("Hades", "had"), 90);
    }

    #[test]
    fn normalize_strips_accents_and_marks() {
        assert_eq!(normalize("Pokémon™ Légendes : Z-A"), "pokemon legendes z a");
        assert_eq!(normalize("Assassin’s Creed"), "assassins creed");
    }

    fn game(id: &str, title: &str, price: Option<f64>, cut: i64) -> StoreGame {
        let mut game = crate::store::providers::steam::tests_support::game(id, title);
        game.price = price.map(|amount| PriceSummary {
            current: crate::store::model::Money { amount, currency: "EUR".into() },
            regular: None,
            cut,
            store: "Steam".into(),
            lowest: None,
            deal_ends_at: None,
        });
        game
    }

    fn summary(store: &str, amount: f64) -> PriceSummary {
        PriceSummary {
            current: crate::store::model::Money { amount, currency: "EUR".into() },
            regular: None,
            cut: 0,
            store: store.into(),
            lowest: None,
            deal_ends_at: None,
        }
    }

    #[test]
    fn cheaper_shop_price_is_kept_only_while_recent() {
        let now = 100_000;
        // Fanatical moins cher, vérifié il y a 1 h : la liste Steam ne l'écrase pas.
        let (kept, replaced) = prefer_price(Some(summary("Fanatical", 40.0)), Some(now - 3600), summary("Steam", 60.0), now);
        assert_eq!((kept.store.as_str(), replaced), ("Fanatical", false));
        // Vérifié il y a 7 h : il n'est plus présenté comme actuel.
        let (kept, replaced) = prefer_price(Some(summary("Fanatical", 40.0)), Some(now - 7 * 3600), summary("Steam", 60.0), now);
        assert_eq!((kept.store.as_str(), replaced), ("Steam", true));
        // Même boutique : le nouveau prix l'emporte toujours (fin de promo).
        let (kept, _) = prefer_price(Some(summary("Steam", 30.0)), Some(now), summary("Steam", 60.0), now);
        assert_eq!(kept.current.amount, 60.0);
    }

    #[test]
    fn filters_and_sorts() {
        let catalog = vec![
            game("a", "Alpha", Some(30.0), 0),
            game("b", "Bravo", Some(10.0), 50),
            game("c", "Charlie", None, 0),
        ];
        let query = StoreQuery { deals_only: true, ..Default::default() };
        let result = apply_query(catalog.clone(), &query, &HashSet::new(), "2026-11-14", "2025-11-14");
        assert_eq!(result.iter().map(|g| g.id.as_str()).collect::<Vec<_>>(), ["b"]);

        // Un jeu sans prix connu n'entre jamais dans une fourchette de prix.
        let query = StoreQuery { max_price: Some(100.0), sort: StoreSort::PriceAsc, ..Default::default() };
        let result = apply_query(catalog.clone(), &query, &HashSet::new(), "2026-11-14", "2025-11-14");
        assert_eq!(result.iter().map(|g| g.id.as_str()).collect::<Vec<_>>(), ["b", "a"]);

        // Tri par prix décroissant : les prix inconnus en dernier.
        let query = StoreQuery { sort: StoreSort::PriceDesc, ..Default::default() };
        let result = apply_query(catalog, &query, &HashSet::new(), "2026-11-14", "2025-11-14");
        assert_eq!(result.iter().map(|g| g.id.as_str()).collect::<Vec<_>>(), ["a", "b", "c"]);
    }
}
