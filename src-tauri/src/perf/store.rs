//! Stockage local des sessions analysées et des optimisations appliquées
//! (tables `perf_sessions` et `perf_optimizations`, voir `db::migrate`).

use rusqlite::{params, Connection, OptionalExtension, Row};

use super::model::{ConfigChange, Optimization, Report, SessionDetail, SessionRow, Timeline};
use crate::error::{AppError, AppResult};

const ROW: &str = "id, game_id, title, started_at, duration_seconds, mode, score, fps_avg, low1, freezes, \
     fps_drops, gpu_temp_max, gpu_watts_avg, limiter, advice_status, optimization_id";

fn row(row: &Row) -> rusqlite::Result<SessionRow> {
    Ok(SessionRow {
        id: row.get(0)?,
        game_id: row.get(1)?,
        title: row.get(2)?,
        started_at: row.get(3)?,
        duration_seconds: row.get(4)?,
        mode: row.get(5)?,
        score: row.get(6)?,
        fps_avg: row.get(7)?,
        low1: row.get(8)?,
        freezes: row.get(9)?,
        fps_drops: row.get(10)?,
        gpu_temp_max: row.get(11)?,
        gpu_watts_avg: row.get(12)?,
        limiter: row.get(13)?,
        advice_status: row.get(14)?,
        optimization_id: row.get(15)?,
    })
}

/// Ouvre une session ; elle n'apparaît dans l'historique qu'une fois terminée.
pub fn begin(conn: &Connection, game_id: &str, title: &str, started_at: i64, mode: &str) -> AppResult<i64> {
    // Optimisation en place au moment de jouer, pour comparer avant / après.
    let optimization: Option<i64> = conn
        .query_row(
            "SELECT id FROM perf_optimizations WHERE game_id = ?1 AND restored_at IS NULL ORDER BY applied_at DESC LIMIT 1",
            params![game_id],
            |row| row.get(0),
        )
        .optional()?;
    conn.execute(
        "INSERT INTO perf_sessions (game_id, title, started_at, mode, optimization_id) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![game_id, title, started_at, mode, optimization],
    )?;
    Ok(conn.last_insert_rowid())
}

pub fn finish(conn: &Connection, id: i64, report: &Report, timeline: &Timeline) -> AppResult<()> {
    let summary = &report.summary;
    conn.execute(
        "UPDATE perf_sessions SET finished = 1, duration_seconds = ?2, score = ?3, fps_avg = ?4, low1 = ?5,
            freezes = ?6, fps_drops = ?7, gpu_temp_max = ?8, gpu_watts_avg = ?9, limiter = ?10, report = ?11, timeline = ?12
         WHERE id = ?1",
        params![
            id,
            summary.duration_seconds,
            summary.score,
            summary.fps_avg,
            summary.low1,
            summary.freezes + summary.micro_freezes,
            summary.fps_drops,
            summary.gpu_temp_max,
            summary.gpu_watts_avg,
            report.limiter,
            serde_json::to_string(report).unwrap_or_else(|_| "{}".into()),
            serde_json::to_string(timeline).unwrap_or_else(|_| "{}".into()),
        ],
    )?;
    Ok(())
}

pub fn discard(conn: &Connection, id: i64) -> AppResult<()> {
    conn.execute("DELETE FROM perf_sessions WHERE id = ?1", params![id])?;
    Ok(())
}

/// Sessions restées ouvertes (Hub fermé en cours de jeu) : sans rapport,
/// elles sont supprimées au démarrage.
pub fn discard_unfinished(conn: &Connection) {
    let _ = conn.execute("DELETE FROM perf_sessions WHERE finished = 0", []);
}

pub fn list(conn: &Connection, game_id: Option<&str>, limit: i64) -> AppResult<Vec<SessionRow>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {ROW} FROM perf_sessions WHERE finished = 1 AND (?1 IS NULL OR game_id = ?1)
         ORDER BY started_at DESC LIMIT ?2"
    ))?;
    let rows = stmt.query_map(params![game_id, limit], row)?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

pub fn get(conn: &Connection, id: i64) -> AppResult<SessionRow> {
    conn.query_row(&format!("SELECT {ROW} FROM perf_sessions WHERE id = ?1 AND finished = 1"), params![id], row)
        .optional()?
        .ok_or_else(|| AppError::msg("Session introuvable."))
}

pub fn report(conn: &Connection, id: i64) -> AppResult<Report> {
    let json: String = conn
        .query_row("SELECT report FROM perf_sessions WHERE id = ?1 AND finished = 1", params![id], |row| row.get(0))
        .optional()?
        .ok_or_else(|| AppError::msg("Session introuvable."))?;
    serde_json::from_str(&json).map_err(|e| AppError::msg(format!("Rapport illisible ({e}).")))
}

pub fn detail(conn: &Connection, id: i64) -> AppResult<SessionDetail> {
    let timeline: String =
        conn.query_row("SELECT timeline FROM perf_sessions WHERE id = ?1", params![id], |row| row.get(0)).optional()?.unwrap_or_default();
    Ok(SessionDetail {
        session: get(conn, id)?,
        report: report(conn, id)?,
        timeline: serde_json::from_str(&timeline).unwrap_or(serde_json::Value::Null),
    })
}

pub fn set_advice_status(conn: &Connection, id: i64, status: &str) -> AppResult<()> {
    conn.execute("UPDATE perf_sessions SET advice_status = ?2 WHERE id = ?1", params![id, status])?;
    Ok(())
}

pub fn clear(conn: &Connection) -> AppResult<()> {
    conn.execute("DELETE FROM perf_sessions", [])?;
    Ok(())
}

/* ------------------------------------------------------------------ */
/* Optimisations                                                       */
/* ------------------------------------------------------------------ */

pub fn add_optimization(
    conn: &Connection,
    game_id: &str,
    session_id: i64,
    file_path: &str,
    backup_path: &str,
    changes: &[ConfigChange],
) -> AppResult<i64> {
    conn.execute(
        "INSERT INTO perf_optimizations (game_id, session_id, applied_at, file_path, backup_path, changes)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![game_id, session_id, crate::db::now(), file_path, backup_path, serde_json::to_string(changes).unwrap_or_default()],
    )?;
    Ok(conn.last_insert_rowid())
}

pub fn optimizations(conn: &Connection, game_id: Option<&str>) -> AppResult<Vec<Optimization>> {
    let mut stmt = conn.prepare(
        "SELECT id, game_id, session_id, applied_at, restored_at, file_path, changes FROM perf_optimizations
         WHERE ?1 IS NULL OR game_id = ?1 ORDER BY applied_at DESC LIMIT 200",
    )?;
    let rows = stmt
        .query_map(params![game_id], |row| {
            let changes: String = row.get(6)?;
            Ok(Optimization {
                id: row.get(0)?,
                game_id: row.get(1)?,
                session_id: row.get(2)?,
                applied_at: row.get(3)?,
                restored_at: row.get(4)?,
                file_path: row.get(5)?,
                changes: serde_json::from_str(&changes).unwrap_or_default(),
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

/// (jeu, fichier modifié, sauvegarde) d'une optimisation encore en place.
pub fn optimization_files(conn: &Connection, id: i64) -> AppResult<(String, String, String)> {
    conn.query_row(
        "SELECT game_id, file_path, backup_path FROM perf_optimizations WHERE id = ?1 AND restored_at IS NULL",
        params![id],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    )
    .optional()?
    .ok_or_else(|| AppError::msg("Cette optimisation a déjà été annulée."))
}

pub fn mark_restored(conn: &Connection, id: i64) -> AppResult<()> {
    conn.execute("UPDATE perf_optimizations SET restored_at = ?2 WHERE id = ?1", params![id, crate::db::now()])?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::perf::model::Summary;

    #[test]
    fn stores_and_lists_finished_sessions_only() {
        let conn = crate::db::open_in_memory().unwrap();
        let open = begin(&conn, "steam:1", "Jeu", 100, "auto").unwrap();
        let done = begin(&conn, "steam:1", "Jeu", 200, "manual").unwrap();
        let report = Report {
            summary: Summary { duration_seconds: 600, score: Some(82), fps_avg: Some(97.5), freezes: 1, micro_freezes: 2, ..Summary::default() },
            limiter: "gpu".into(),
            ..Report::default()
        };
        finish(&conn, done, &report, &Timeline::default()).unwrap();

        let sessions = list(&conn, Some("steam:1"), 10).unwrap();
        assert_eq!(sessions.len(), 1);
        assert_eq!((sessions[0].id, sessions[0].score, sessions[0].freezes), (done, Some(82), 3));
        assert_eq!(sessions[0].advice_status, "pending");
        assert_eq!(detail(&conn, done).unwrap().report.limiter, "gpu");
        assert!(get(&conn, open).is_err());
        discard_unfinished(&conn);
        assert_eq!(list(&conn, None, 10).unwrap().len(), 1);

        // Une optimisation en place est rattachée aux sessions suivantes.
        let optimization = add_optimization(&conn, "steam:1", done, "a.ini", "b.ini", &[]).unwrap();
        let next = begin(&conn, "steam:1", "Jeu", 300, "auto").unwrap();
        finish(&conn, next, &report, &Timeline::default()).unwrap();
        assert_eq!(get(&conn, next).unwrap().optimization_id, Some(optimization));
        mark_restored(&conn, optimization).unwrap();
        assert!(optimization_files(&conn, optimization).is_err());
    }
}

/// `cargo test --lib dump_perf -- --ignored --nocapture` : sessions et temps de jeu réels (lecture seule).
#[cfg(test)]
#[test]
#[ignore]
fn dump_perf() {
    let path = std::path::Path::new(&std::env::var("APPDATA").unwrap()).join("com.gaminghub.launcher").join("library.db");
    let conn = Connection::open(path).unwrap();
    let mut stmt = conn.prepare("SELECT id, platform, title, playtime_minutes, amd_minutes, tracked_seconds, play_count FROM games WHERE title LIKE '%fortnite%' OR title LIKE '%rocket%'").unwrap();
    let rows = stmt.query_map([], |r| Ok(format!("{:?} {:?} {:?} steam/plat={:?} amd={:?} tracked_s={:?} launches={:?}", r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, i64>(3)?, r.get::<_, i64>(4)?, r.get::<_, i64>(5)?, r.get::<_, i64>(6)?))).unwrap();
    for row in rows { println!("{}", row.unwrap()); }
    for s in list(&conn, None, 20).unwrap() {
        let r = report(&conn, s.id).unwrap();
        let m = &r.summary;
        println!("\n#{} {} {}s score={:?} avg={:?} min={:?} max={:?} low1={:?} low01={:?} ft={:?} p99={:?} stutters={} micro={} freezes={} drops={} limiter={} refresh={:?}",
            s.id, s.title, m.duration_seconds, m.score, m.fps_avg, m.fps_min, m.fps_max, m.low1, m.low01, m.frametime_avg, m.frametime_p99, m.stutters, m.micro_freezes, m.freezes, m.fps_drops, r.limiter, r.refresh_hz);
        for e in r.events.iter().take(12) { println!("   {} t={} {}ms {} x{} : {}", e.kind, e.t, e.duration_ms, e.severity, e.count, e.detected); }
    }
}

/// Met à jour les rapports déjà enregistrés quand les règles de l'analyse
/// changent (voir `analysis::revise`).
pub fn rescore_all(conn: &Connection) -> AppResult<usize> {
    let ids: Vec<i64> = conn
        .prepare("SELECT id FROM perf_sessions WHERE finished = 1")?
        .query_map([], |row| row.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    for id in &ids {
        let mut report = report(conn, *id)?;
        let timeline: String = conn.query_row("SELECT COALESCE(timeline, '') FROM perf_sessions WHERE id = ?1", params![id], |row| row.get(0))?;
        let timeline = serde_json::from_str::<serde_json::Value>(&timeline).unwrap_or_default();
        let column = |name: &str| -> Vec<Option<f32>> { serde_json::from_value(timeline[name].clone()).unwrap_or_default() };
        super::analysis::revise(&mut report, &column("fps"), &column("frametimeMax"));
        let summary = &report.summary;
        conn.execute(
            "UPDATE perf_sessions SET score = ?2, freezes = ?3, fps_drops = ?4, report = ?5 WHERE id = ?1",
            params![
                id,
                summary.score,
                summary.freezes + summary.micro_freezes,
                summary.fps_drops,
                serde_json::to_string(&report).unwrap_or_default()
            ],
        )?;
    }
    Ok(ids.len())
}

/// `cargo test --lib preview_rescore -- --ignored --nocapture` : nouvelles
/// notes calculées sur une copie de la base (l'originale n'est pas modifiée).
#[cfg(test)]
#[test]
#[ignore]
fn preview_rescore() {
    let source = std::path::Path::new(&std::env::var("APPDATA").unwrap()).join("com.gaminghub.launcher").join("library.db");
    let copy = std::env::temp_dir().join("gaminghub-rescore-preview.db");
    std::fs::copy(&source, &copy).unwrap();
    let conn = Connection::open(&copy).unwrap();
    let before: Vec<_> = list(&conn, None, 50).unwrap();
    rescore_all(&conn).unwrap();
    for (old, new) in before.iter().zip(list(&conn, None, 50).unwrap()) {
        let r = report(&conn, new.id).unwrap();
        let s = &r.summary;
        println!(
            "{} : {:?} → {:?} | freezes {} → {} | chutes {} → {} | min {:?} | chargement {} s",
            new.title, old.score, new.score, old.freezes, new.freezes, old.fps_drops, new.fps_drops, s.fps_min, s.loading_seconds
        );
        println!("   {}", r.diagnosis);
    }
    drop(conn);
    let _ = std::fs::remove_file(copy);
}

