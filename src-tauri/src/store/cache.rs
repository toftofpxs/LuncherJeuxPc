//! Cache des réponses des fournisseurs (table `store_cache`). Une entrée
//! expirée reste lisible : elle sert de repli quand la source est
//! injoignable (hors ligne), et l'interface l'indique.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{de::DeserializeOwned, Serialize};

use crate::error::AppResult;

pub struct Cached<T> {
    pub value: T,
    pub fresh: bool,
}

pub fn get<T: DeserializeOwned>(conn: &Connection, key: &str, now: i64) -> AppResult<Option<Cached<T>>> {
    let row: Option<(String, i64)> = conn
        .query_row("SELECT payload, expires_at FROM store_cache WHERE key = ?1", [key], |row| {
            Ok((row.get(0)?, row.get(1)?))
        })
        .optional()?;
    Ok(row.and_then(|(payload, expires_at)| {
        serde_json::from_str(&payload).ok().map(|value| Cached { value, fresh: expires_at > now })
    }))
}

pub fn put<T: Serialize>(conn: &Connection, key: &str, value: &T, now: i64, ttl_seconds: i64) -> AppResult<()> {
    let payload = serde_json::to_string(value).map_err(|e| crate::error::AppError::msg(e.to_string()))?;
    conn.execute(
        "INSERT INTO store_cache (key, fetched_at, expires_at, payload) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(key) DO UPDATE SET fetched_at = ?2, expires_at = ?3, payload = ?4",
        params![key, now, now + ttl_seconds, payload],
    )?;
    Ok(())
}

pub fn is_fresh(conn: &Connection, key: &str, now: i64) -> AppResult<bool> {
    Ok(conn
        .query_row("SELECT expires_at FROM store_cache WHERE key = ?1", [key], |row| row.get::<_, i64>(0))
        .optional()?
        .is_some_and(|expires_at| expires_at > now))
}

/// Marque une réponse comme récente sans contenu (ex. fiche à jour).
pub fn touch(conn: &Connection, key: &str, now: i64, ttl_seconds: i64) -> AppResult<()> {
    put(conn, key, &(), now, ttl_seconds)
}

/// Supprime les entrées expirées depuis plus d'une semaine.
pub fn prune(conn: &Connection, now: i64) -> AppResult<()> {
    conn.execute("DELETE FROM store_cache WHERE expires_at < ?1", [now - 7 * 86_400])?;
    Ok(())
}
