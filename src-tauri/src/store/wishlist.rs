//! Wishlist persistante (table `wishlist`) et prix cibles (`price_alerts`).

use rusqlite::{params, Connection};

use crate::error::AppResult;
use crate::store::model::WishlistEntry;

pub fn list(conn: &Connection) -> AppResult<Vec<WishlistEntry>> {
    let mut statement = conn.prepare(
        "SELECT w.game_id, w.added_at, a.target_price, a.alerted_price IS NOT NULL
         FROM wishlist w LEFT JOIN price_alerts a ON a.game_id = w.game_id
         ORDER BY w.added_at DESC",
    )?;
    let rows = statement.query_map([], |row| {
        Ok(WishlistEntry {
            game_id: row.get(0)?,
            added_at: row.get(1)?,
            target_price: row.get(2)?,
            alerted: row.get(3)?,
        })
    })?;
    Ok(rows.filter_map(Result::ok).collect())
}

/// Ajout idempotent : un jeu déjà présent garde sa date d'ajout.
pub fn add(conn: &Connection, game_id: &str, now: i64) -> AppResult<()> {
    conn.execute(
        "INSERT OR IGNORE INTO wishlist (game_id, added_at) VALUES (?1, ?2)",
        params![game_id, now],
    )?;
    Ok(())
}

pub fn remove(conn: &Connection, game_id: &str) -> AppResult<()> {
    conn.execute("DELETE FROM price_alerts WHERE game_id = ?1", [game_id])?;
    conn.execute("DELETE FROM wishlist WHERE game_id = ?1", [game_id])?;
    Ok(())
}

/// Prix cible en euros ; `None` retire l'alerte. Changer le seuil réarme
/// l'alerte (une nouvelle notification pourra partir).
pub fn set_target(conn: &Connection, game_id: &str, target: Option<f64>) -> AppResult<()> {
    match target.filter(|t| t.is_finite() && *t >= 0.0) {
        Some(target) => {
            conn.execute(
                "INSERT INTO price_alerts (game_id, target_price, currency) VALUES (?1, ?2, 'EUR')
                 ON CONFLICT(game_id) DO UPDATE SET target_price = ?2, alerted_price = NULL, alerted_at = NULL",
                params![game_id, (target * 100.0).round() / 100.0],
            )?;
        }
        None => {
            conn.execute("DELETE FROM price_alerts WHERE game_id = ?1", [game_id])?;
        }
    }
    Ok(())
}

pub fn contains(conn: &Connection, game_id: &str) -> AppResult<bool> {
    Ok(conn
        .query_row("SELECT 1 FROM wishlist WHERE game_id = ?1", [game_id], |_| Ok(()))
        .is_ok())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wishlist_and_targets() {
        let conn = crate::db::open_in_memory().unwrap();
        add(&conn, "steam:1", 100).unwrap();
        add(&conn, "steam:2", 200).unwrap();
        add(&conn, "steam:1", 300).unwrap();
        let entries = list(&conn).unwrap();
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[1].added_at, 100, "un nouvel ajout ne change pas la date");

        set_target(&conn, "steam:1", Some(19.999)).unwrap();
        let entry = list(&conn).unwrap().into_iter().find(|e| e.game_id == "steam:1").unwrap();
        assert_eq!(entry.target_price, Some(20.0));
        assert!(!entry.alerted);

        set_target(&conn, "steam:1", Some(-5.0)).unwrap();
        assert_eq!(list(&conn).unwrap().iter().find(|e| e.game_id == "steam:1").unwrap().target_price, None);

        set_target(&conn, "steam:2", Some(10.0)).unwrap();
        remove(&conn, "steam:2").unwrap();
        assert!(!contains(&conn, "steam:2").unwrap());
        let alerts: i64 = conn.query_row("SELECT COUNT(*) FROM price_alerts", [], |r| r.get(0)).unwrap();
        assert_eq!(alerts, 0, "l'alerte part avec le jeu");
    }
}
