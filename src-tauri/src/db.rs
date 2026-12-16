use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{params, Connection, OptionalExtension, Row};

use crate::error::AppResult;
use crate::models::{DetectedGame, Game, GameSession, Metadata, Notification, PlatformStats, Session};
use crate::scanners::amd::AmdStats;

pub fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

pub fn open(path: &Path) -> AppResult<Connection> {
    init(Connection::open(path)?)
}

/// Base complète en mémoire, pour les tests des autres modules.
#[cfg(test)]
pub fn open_in_memory() -> AppResult<Connection> {
    init(Connection::open_in_memory()?)
}

fn init(conn: Connection) -> AppResult<Connection> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS games (
            id               TEXT PRIMARY KEY,
            title            TEXT NOT NULL,
            platform         TEXT NOT NULL,
            platform_id      TEXT NOT NULL,
            install_path     TEXT,
            executable       TEXT,
            launch_uri       TEXT,
            cover_url        TEXT,
            backdrop_url     TEXT,
            description      TEXT,
            publisher        TEXT,
            release_year     INTEGER,
            genres           TEXT NOT NULL DEFAULT '[]',
            favorite         INTEGER NOT NULL DEFAULT 0,
            installed        INTEGER NOT NULL DEFAULT 1,
            metadata_fetched INTEGER NOT NULL DEFAULT 0,
            last_played      INTEGER,
            play_count       INTEGER NOT NULL DEFAULT 0,
            added_at         INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS settings (
            key   TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );",
    )?;
    migrate(&conn)?;
    Ok(conn)
}

/// Version du schéma, stockée dans `PRAGMA user_version`.
const SCHEMA_VERSION: i64 = 16;

fn migrate(conn: &Connection) -> AppResult<()> {
    let version: i64 = conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    if version >= SCHEMA_VERSION {
        return Ok(());
    }
    // Les colonnes peuvent déjà exister (base créée par une version
    // intermédiaire) : l'erreur "duplicate column" est alors attendue.
    if version < 3 {
        let _ = conn.execute("ALTER TABLE games ADD COLUMN steam_appid TEXT", []);
        let _ = conn.execute("ALTER TABLE games ADD COLUMN header_url TEXT", []);
        // La recherche de métadonnées a changé : on la refait pour tous les jeux.
        conn.execute("UPDATE games SET metadata_fetched = 0", [])?;
    }
    if version < 4 {
        for column in [
            "playtime_minutes INTEGER NOT NULL DEFAULT 0",
            "tracked_seconds INTEGER NOT NULL DEFAULT 0",
            "achievements TEXT",
        ] {
            let _ = conn.execute(&format!("ALTER TABLE games ADD COLUMN {column}"), []);
        }
    }
    if version < 5 {
        let _ = conn.execute("ALTER TABLE games ADD COLUMN amd_minutes INTEGER NOT NULL DEFAULT 0", []);
        let _ = conn.execute("ALTER TABLE games ADD COLUMN average_fps REAL", []);
    }
    if version < 6 {
        for column in [
            "developer TEXT",
            "release_date TEXT",
            "size_bytes INTEGER",
            "size_source TEXT",
            "installed_version TEXT",
            "last_updated INTEGER",
        ] {
            let _ = conn.execute(&format!("ALTER TABLE games ADD COLUMN {column}"), []);
        }
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS sessions (
                id               INTEGER PRIMARY KEY,
                game_id          TEXT NOT NULL,
                started_at       INTEGER NOT NULL,
                duration_seconds INTEGER
            );
            CREATE INDEX IF NOT EXISTS sessions_by_game ON sessions (game_id, started_at);
            CREATE TABLE IF NOT EXISTS news_cache (
                appid      TEXT PRIMARY KEY,
                fetched_at INTEGER NOT NULL,
                items      TEXT NOT NULL
            );",
        )?;
        // Développeur et date de sortie complète : nouvelle recherche.
        conn.execute("UPDATE games SET metadata_fetched = 0", [])?;
    }
    if version < 7 {
        // Jeux masqués de la bibliothèque sans être désinstallés.
        let _ = conn.execute("ALTER TABLE games ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0", []);
    }
    if version < 8 {
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS notifications (
                id         INTEGER PRIMARY KEY,
                kind       TEXT NOT NULL,
                title      TEXT NOT NULL,
                body       TEXT,
                game_id    TEXT,
                url        TEXT,
                created_at INTEGER NOT NULL,
                read       INTEGER NOT NULL DEFAULT 0,
                -- Empêche de notifier deux fois le même événement.
                dedupe     TEXT UNIQUE
            );
            -- Date de l'annonce la plus récente déjà vue, par fiche Steam.
            CREATE TABLE IF NOT EXISTS news_seen (
                appid  TEXT PRIMARY KEY,
                latest INTEGER NOT NULL
            );",
        )?;
    }
    if version < 9 {
        // Nouvelle source : le catalogue du Microsoft Store, pour les jeux
        // Xbox absents de Steam (Minecraft, Roblox…).
        conn.execute(
            "UPDATE games SET metadata_fetched = 0 WHERE platform = 'xbox' AND steam_appid IS NULL",
            [],
        )?;
    }
    if version < 10 {
        // État des mises à jour (lu dans les fichiers des launchers) et
        // demandes faites aux launchers, pour ne jamais les répéter.
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS update_state (
                game_id           TEXT PRIMARY KEY,
                status            TEXT NOT NULL,
                installed_version TEXT,
                available_version TEXT,
                progress          REAL,
                detail            TEXT,
                checked_at        INTEGER NOT NULL,
                requested_at      INTEGER,
                requested_version TEXT,
                completed_at      INTEGER
            );",
        )?;
    }
    if version < 11 {
        // Gaming Hub Store : catalogue, offres par boutique et par édition,
        // wishlist, prix cibles et cache des réponses des fournisseurs.
        // Aucune table existante n'est modifiée.
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS store_games (
                id               TEXT PRIMARY KEY,          -- « steam:<appid> »
                steam_appid      TEXT,
                title            TEXT NOT NULL,
                kind             TEXT,                      -- game, dlc, music… (NULL : inconnu)
                data             TEXT NOT NULL,             -- fiche normalisée (JSON)
                detailed         INTEGER NOT NULL DEFAULT 0,
                popularity       INTEGER NOT NULL DEFAULT 100000,
                price_checked_at INTEGER,
                updated_at       INTEGER NOT NULL
            );
            CREATE UNIQUE INDEX IF NOT EXISTS store_games_by_steam ON store_games (steam_appid)
                WHERE steam_appid IS NOT NULL;
            CREATE INDEX IF NOT EXISTS store_games_by_detail ON store_games (detailed, popularity);
            CREATE INDEX IF NOT EXISTS store_games_by_title ON store_games (title COLLATE NOCASE);
            CREATE TABLE IF NOT EXISTS store_offers (
                game_id    TEXT NOT NULL,
                shop       TEXT NOT NULL,
                edition    TEXT NOT NULL,
                price      REAL NOT NULL,
                regular    REAL,
                cut        INTEGER NOT NULL DEFAULT 0,
                currency   TEXT NOT NULL,
                region     TEXT NOT NULL,
                url        TEXT NOT NULL,
                drm        TEXT,
                checked_at INTEGER NOT NULL,
                PRIMARY KEY (game_id, shop, edition)
            );
            CREATE TABLE IF NOT EXISTS wishlist (
                game_id  TEXT PRIMARY KEY,
                added_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS price_alerts (
                game_id       TEXT PRIMARY KEY,
                target_price  REAL NOT NULL,
                currency      TEXT NOT NULL DEFAULT 'EUR',
                last_price    REAL,
                alerted_price REAL,                         -- prix déjà signalé
                alerted_at    INTEGER
            );
            CREATE TABLE IF NOT EXISTS store_cache (
                key        TEXT PRIMARY KEY,
                fetched_at INTEGER NOT NULL,
                expires_at INTEGER NOT NULL,
                payload    TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS store_cache_by_expiry ON store_cache (expires_at);",
        )?;
    }
    if version < 12 {
        // Game Performance Analyzer : sessions analysées (résumé en colonnes
        // pour l'historique, rapport et courbes en JSON) et optimisations
        // appliquées aux fichiers de configuration des jeux.
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS perf_sessions (
                id               INTEGER PRIMARY KEY,
                game_id          TEXT NOT NULL,
                title            TEXT NOT NULL,
                started_at       INTEGER NOT NULL,
                duration_seconds INTEGER NOT NULL DEFAULT 0,
                mode             TEXT NOT NULL,
                finished         INTEGER NOT NULL DEFAULT 0,
                score            INTEGER,
                fps_avg          REAL,
                low1             REAL,
                freezes          INTEGER NOT NULL DEFAULT 0,
                fps_drops        INTEGER NOT NULL DEFAULT 0,
                gpu_temp_max     REAL,
                gpu_watts_avg    REAL,
                limiter          TEXT NOT NULL DEFAULT 'unknown',
                advice_status    TEXT NOT NULL DEFAULT 'pending',
                optimization_id  INTEGER,
                report           TEXT,
                timeline         TEXT
            );
            CREATE INDEX IF NOT EXISTS perf_sessions_by_game ON perf_sessions (game_id, started_at);
            CREATE TABLE IF NOT EXISTS perf_optimizations (
                id          INTEGER PRIMARY KEY,
                game_id     TEXT NOT NULL,
                session_id  INTEGER,
                applied_at  INTEGER NOT NULL,
                restored_at INTEGER,
                file_path   TEXT NOT NULL,
                backup_path TEXT NOT NULL,
                changes     TEXT NOT NULL
            );",
        )?;
    }
    if version < 13 {
        // Temps de jeu corrigé à la main (plateformes qui ne l'exposent pas
        // sur le PC, comme Epic Games) : valeur saisie, puis ce que les autres
        // sources ont mesuré depuis la saisie.
        for column in [
            "manual_minutes INTEGER",
            "manual_base_tracked INTEGER NOT NULL DEFAULT 0",
            "manual_base_amd INTEGER NOT NULL DEFAULT 0",
            "manual_base_platform INTEGER NOT NULL DEFAULT 0",
        ] {
            let _ = conn.execute(&format!("ALTER TABLE games ADD COLUMN {column}"), []);
        }
    }
    if version < 14 {
        // Date de la dernière recherche de métadonnées : les visuels changent
        // (nouvelle saison, refonte) et sont revérifiés périodiquement.
        let _ = conn.execute("ALTER TABLE games ADD COLUMN metadata_at INTEGER", []);
    }
    if version < 15 {
        // Gaming Wrapped : premier relevé du mois (heure locale) du temps de
        // jeu fourni par les plateformes et AMD Software, pour estimer le
        // temps joué hors du Hub pendant le mois.
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS playtime_marks (
                month       TEXT NOT NULL,
                game_id     TEXT NOT NULL,
                minutes     INTEGER NOT NULL,
                observed_at INTEGER NOT NULL,
                PRIMARY KEY (month, game_id)
            );",
        )?;
    }
    if version < 16 {
        // Centre de configuration des manettes : profils (réglages en JSON),
        // un seul profil par jeu.
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS controller_profiles (
                id         TEXT PRIMARY KEY,
                name       TEXT NOT NULL,
                game_id    TEXT,
                family     TEXT NOT NULL DEFAULT 'any',
                favorite   INTEGER NOT NULL DEFAULT 0,
                settings   TEXT NOT NULL,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );
            CREATE UNIQUE INDEX IF NOT EXISTS controller_profiles_by_game
                ON controller_profiles (game_id) WHERE game_id IS NOT NULL;",
        )?;
    }
    conn.execute_batch(&format!("PRAGMA user_version = {SCHEMA_VERSION}"))?;
    Ok(())
}

const GAME_COLUMNS: &str = "id, title, platform, platform_id, install_path, executable, launch_uri, \
     cover_url, backdrop_url, description, publisher, release_year, genres, favorite, \
     last_played, play_count, added_at, steam_appid, header_url, \n     CASE WHEN manual_minutes IS NULL THEN MAX(playtime_minutes, amd_minutes, tracked_seconds / 60) \
     ELSE manual_minutes + MAX((tracked_seconds - manual_base_tracked) / 60, amd_minutes - manual_base_amd, \
     playtime_minutes - manual_base_platform, 0) END, achievements, \
     COALESCE(average_fps, (SELECT SUM(p.fps_avg * p.duration_seconds) / SUM(p.duration_seconds) \
       FROM perf_sessions p WHERE p.game_id = games.id AND p.finished = 1 \
       AND p.fps_avg IS NOT NULL AND p.duration_seconds > 0)), \
     developer, release_date, size_bytes, installed_version, last_updated, manual_minutes IS NOT NULL";

fn row_to_game(row: &Row) -> rusqlite::Result<Game> {
    let genres: String = row.get(12)?;
    let achievements: Option<String> = row.get(20)?;
    Ok(Game {
        id: row.get(0)?,
        title: row.get(1)?,
        platform: row.get(2)?,
        platform_id: row.get(3)?,
        install_path: row.get(4)?,
        executable: row.get(5)?,
        launch_uri: row.get(6)?,
        cover_url: row.get(7)?,
        backdrop_url: row.get(8)?,
        description: row.get(9)?,
        publisher: row.get(10)?,
        release_year: row.get(11)?,
        genres: serde_json::from_str(&genres).unwrap_or_default(),
        favorite: row.get(13)?,
        last_played: row.get(14)?,
        play_count: row.get(15)?,
        added_at: row.get(16)?,
        steam_app_id: row.get(17)?,
        header_url: row.get(18)?,
        playtime_minutes: row.get(19)?,
        achievements: achievements.and_then(|json| serde_json::from_str(&json).ok()),
        average_fps: row.get(21)?,
        developer: row.get(22)?,
        release_date: row.get(23)?,
        size_bytes: row.get(24)?,
        installed_version: row.get(25)?,
        last_updated: row.get(26)?,
        playtime_adjusted: row.get(27)?,
    })
}

/// Jeux installés : les plus récemment joués d'abord, puis par titre.
pub fn list_games(conn: &Connection) -> AppResult<Vec<Game>> {
    let sql = format!(
        "SELECT {GAME_COLUMNS} FROM games WHERE installed = 1 AND hidden = 0
         ORDER BY last_played IS NULL, last_played DESC, title COLLATE NOCASE"
    );
    let mut stmt = conn.prepare(&sql)?;
    let games = stmt
        .query_map([], row_to_game)?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(games)
}

pub fn get_game(conn: &Connection, id: &str) -> AppResult<Option<Game>> {
    let sql = format!("SELECT {GAME_COLUMNS} FROM games WHERE id = ?1");
    Ok(conn.query_row(&sql, [id], row_to_game).optional()?)
}

/// Fusionne le résultat d'un scan avec la base : les jeux disparus sont marqués
/// désinstallés (favoris et historique conservés), les jeux ajoutés à la main
/// ne sont pas touchés.
/// Ce qu'une analyse a changé dans la bibliothèque (pour les notifications).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LibraryChange {
    Added { id: String, title: String },
    Updated { id: String, title: String, from: String, to: String },
}

pub fn sync_detected(conn: &mut Connection, detected: &[DetectedGame]) -> AppResult<Vec<LibraryChange>> {
    // État avant l'analyse : (version installée, installé, masqué) par jeu.
    type Before = (Option<String>, bool, bool);
    let before: std::collections::HashMap<String, Before> = {
        let mut stmt = conn.prepare("SELECT id, installed_version, installed, hidden FROM games")?;
        let rows = stmt.query_map([], |row| {
            Ok((row.get::<_, String>(0)?, (row.get(1)?, row.get(2)?, row.get(3)?)))
        })?;
        rows.collect::<Result<_, _>>()?
    };
    // Première analyse : tout est nouveau, rien à signaler.
    let first_scan = !before.keys().any(|id| !id.starts_with("custom:"));
    let mut changes = Vec::new();
    for game in detected {
        let id = game.id();
        match before.get(&id) {
            None if !first_scan => changes.push(LibraryChange::Added { id, title: game.title.clone() }),
            Some((Some(from), true, false)) => {
                if let Some(to) = game.version.as_ref().filter(|to| *to != from) {
                    changes.push(LibraryChange::Updated {
                        id,
                        title: game.title.clone(),
                        from: from.clone(),
                        to: to.clone(),
                    });
                }
            }
            _ => {}
        }
    }

    let tx = conn.transaction()?;
    tx.execute("UPDATE games SET installed = 0 WHERE platform != 'custom'", [])?;
    {
        let mut stmt = tx.prepare(
            "INSERT INTO games (id, title, platform, platform_id, install_path, executable,
                                launch_uri, cover_url, backdrop_url, installed, added_at,
                                size_bytes, size_source, installed_version, last_updated)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 1, ?10,
                     ?11, CASE WHEN ?11 IS NOT NULL THEN 'platform' END, ?12, ?13)
             ON CONFLICT(id) DO UPDATE SET
                size_bytes   = COALESCE(excluded.size_bytes, games.size_bytes),
                -- Taille fournie par la plateforme, sinon calculée (voir sizes.rs).
                size_source  = CASE WHEN excluded.size_bytes IS NOT NULL THEN 'platform'
                                    WHEN games.size_source = 'platform' THEN NULL
                                    ELSE games.size_source END,
                -- Version inconnue pendant une mise à jour : la dernière est gardée.
                installed_version = COALESCE(excluded.installed_version, games.installed_version),
                last_updated = excluded.last_updated,
                title        = excluded.title,
                install_path = excluded.install_path,
                executable   = excluded.executable,
                launch_uri   = excluded.launch_uri,
                -- Epic : visuels officiels du catalogue local, tenus à jour par
                -- le launcher (nouvelle saison…) : les derniers l'emportent.
                -- Ailleurs, ceux des métadonnées (meilleurs) sont gardés.
                cover_url    = CASE WHEN excluded.platform = 'epic' AND excluded.cover_url IS NOT NULL
                                    THEN excluded.cover_url
                                    ELSE COALESCE(games.cover_url, excluded.cover_url) END,
                backdrop_url = CASE WHEN excluded.platform = 'epic' AND excluded.backdrop_url IS NOT NULL
                                    THEN excluded.backdrop_url
                                    ELSE COALESCE(games.backdrop_url, excluded.backdrop_url) END,
                installed    = 1",
        )?;
        let added_at = now();
        for game in detected {
            let path = |p: &Option<std::path::PathBuf>| {
                p.as_ref().map(|p| p.to_string_lossy().into_owned())
            };
            stmt.execute(params![
                game.id(),
                game.title,
                game.platform.as_str(),
                game.platform_id,
                path(&game.install_path),
                path(&game.executable),
                game.launch_uri,
                game.cover_url,
                game.backdrop_url,
                added_at,
                game.size_bytes.map(|s| s as i64),
                game.version,
                game.last_updated,
            ])?;
        }
    }
    // Jeu réinstallé (connu mais désinstallé avant l'analyse) : il redevient
    // « nouveau » pour être mis en avant dans la bibliothèque.
    {
        let mut stmt = tx.prepare("UPDATE games SET added_at = ?2 WHERE id = ?1")?;
        let added_at = now();
        for game in detected {
            let id = game.id();
            if matches!(before.get(&id), Some((_, false, _))) {
                stmt.execute(params![id, added_at])?;
            }
        }
    }
    tx.commit()?;
    Ok(changes)
}

pub fn set_favorite(conn: &Connection, id: &str, favorite: bool) -> AppResult<()> {
    conn.execute(
        "UPDATE games SET favorite = ?2 WHERE id = ?1",
        params![id, favorite],
    )?;
    Ok(())
}

/// Reporte ce que la plateforme sait déjà du jeu. La date de dernière session
/// n'est avancée que si elle est plus récente que celle du launcher.
pub fn save_platform_stats(conn: &Connection, id: &str, stats: &PlatformStats) -> AppResult<()> {
    let achievements = stats
        .achievements
        .as_ref()
        .and_then(|a| serde_json::to_string(a).ok());
    conn.execute(
        "UPDATE games SET playtime_minutes = ?2, achievements = ?3,
                          last_played = CASE WHEN ?4 IS NOT NULL
                                              AND (last_played IS NULL OR ?4 > last_played)
                                             THEN ?4 ELSE last_played END
         WHERE id = ?1",
        params![id, stats.playtime_minutes, achievements, stats.last_played],
    )?;
    Ok(())
}

/// Statistiques d'AMD Software. Le temps de jeu retenu est le plus grand des
/// trois compteurs (plateforme, AMD, launcher) : ils mesurent les mêmes
/// sessions, les additionner compterait certaines heures deux fois.
pub fn save_amd_stats(conn: &Connection, id: &str, stats: &AmdStats) -> AppResult<()> {
    conn.execute(
        "UPDATE games SET amd_minutes = ?2, average_fps = ?3,
                          last_played = CASE WHEN ?4 IS NOT NULL
                                              AND (last_played IS NULL OR ?4 > last_played)
                                             THEN ?4 ELSE last_played END
         WHERE id = ?1",
        params![id, stats.minutes, stats.average_fps, stats.last_launch],
    )?;
    Ok(())
}

/// Ajoute du temps mesuré par le launcher (voir `tracker`), au jeu et à la
/// session en cours.
pub fn add_tracked_seconds(conn: &Connection, id: &str, session: i64, seconds: i64) -> AppResult<()> {
    conn.execute(
        "UPDATE games SET tracked_seconds = tracked_seconds + ?2, last_played = ?3 WHERE id = ?1",
        params![id, seconds, now()],
    )?;
    conn.execute(
        "UPDATE sessions SET duration_seconds = COALESCE(duration_seconds, 0) + ?2 WHERE id = ?1",
        params![session, seconds],
    )?;
    Ok(())
}

/// Enregistre un lancement et ouvre une session ; renvoie son identifiant.
pub fn record_launch(conn: &Connection, id: &str) -> AppResult<i64> {
    let started_at = now();
    conn.execute(
        "UPDATE games SET last_played = ?2, play_count = play_count + 1 WHERE id = ?1",
        params![id, started_at],
    )?;
    conn.execute(
        "INSERT INTO sessions (game_id, started_at) VALUES (?1, ?2)",
        params![id, started_at],
    )?;
    Ok(conn.last_insert_rowid())
}

pub fn list_sessions(conn: &Connection, id: &str, limit: i64) -> AppResult<Vec<Session>> {
    let mut stmt = conn.prepare(
        "SELECT started_at, duration_seconds FROM sessions
         WHERE game_id = ?1 ORDER BY started_at DESC LIMIT ?2",
    )?;
    let sessions = stmt
        .query_map(params![id, limit], |row| {
            Ok(Session {
                started_at: row.get(0)?,
                duration_seconds: row.get(1)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(sessions)
}

/// Sessions de tous les jeux depuis `since` (timestamp Unix), plus récentes d'abord.
pub fn recent_sessions(conn: &Connection, since: i64, limit: i64) -> AppResult<Vec<GameSession>> {
    let mut stmt = conn.prepare(
        "SELECT game_id, started_at, duration_seconds FROM sessions
         WHERE started_at >= ?1 ORDER BY started_at DESC LIMIT ?2",
    )?;
    let sessions = stmt
        .query_map(params![since, limit], |row| {
            Ok(GameSession {
                game_id: row.get(0)?,
                started_at: row.get(1)?,
                duration_seconds: row.get(2)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(sessions)
}

/// Jeux dont la taille doit être calculée en parcourant leur dossier.
pub fn games_needing_size(conn: &Connection) -> AppResult<Vec<(String, String)>> {
    let mut stmt = conn.prepare(
        "SELECT id, install_path FROM games
         WHERE installed = 1 AND install_path IS NOT NULL
           AND (size_source IS NULL OR size_source = 'computed')",
    )?;
    let rows = stmt
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

pub fn save_computed_size(conn: &Connection, id: &str, size: u64) -> AppResult<()> {
    conn.execute(
        "UPDATE games SET size_bytes = ?2, size_source = 'computed'
         WHERE id = ?1 AND (size_source IS NULL OR size_source = 'computed')",
        params![id, size as i64],
    )?;
    Ok(())
}

/// Actualités en cache : (date de récupération, JSON des articles).
pub fn news_cache(conn: &Connection, appid: &str) -> AppResult<Option<(i64, String)>> {
    Ok(conn
        .query_row(
            "SELECT fetched_at, items FROM news_cache WHERE appid = ?1",
            [appid],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?)
}

pub fn save_news_cache(conn: &Connection, appid: &str, items: &str) -> AppResult<i64> {
    let fetched_at = now();
    conn.execute(
        "INSERT INTO news_cache (appid, fetched_at, items) VALUES (?1, ?2, ?3)
         ON CONFLICT(appid) DO UPDATE SET fetched_at = excluded.fetched_at, items = excluded.items",
        params![appid, fetched_at, items],
    )?;
    Ok(fetched_at)
}

pub fn insert_custom(conn: &Connection, id: &str, title: &str, executable: &str, install_path: &str) -> AppResult<()> {
    conn.execute(
        "INSERT INTO games (id, title, platform, platform_id, install_path, executable, installed, added_at)
         VALUES (?1, ?2, 'custom', ?3, ?4, ?3, 1, ?5)
         ON CONFLICT(id) DO UPDATE SET installed = 1",
        params![id, title, executable, install_path, now()],
    )?;
    Ok(())
}

pub fn delete_custom(conn: &Connection, id: &str) -> AppResult<usize> {
    Ok(conn.execute(
        "DELETE FROM games WHERE id = ?1 AND platform = 'custom'",
        [id],
    )?)
}

pub struct PendingMetadata {
    pub id: String,
    pub platform: String,
    pub platform_id: String,
    pub title: String,
    pub launch_uri: Option<String>,
}

/// Délai avant de revérifier les métadonnées (et visuels) d'un jeu.
const METADATA_MAX_AGE: i64 = 7 * 24 * 3600;

/// Jeux installés dont les métadonnées n'ont pas encore été cherchées, ou
/// l'ont été il y a plus d'une semaine (visuels d'une nouvelle saison…).
pub fn games_missing_metadata(conn: &Connection) -> AppResult<Vec<PendingMetadata>> {
    let mut stmt = conn.prepare(
        "SELECT id, platform, platform_id, title, launch_uri FROM games
         WHERE installed = 1
           AND (metadata_fetched = 0 OR metadata_at IS NULL OR metadata_at < ?1)
         ORDER BY metadata_fetched, metadata_at",
    )?;
    let rows = stmt
        .query_map([now() - METADATA_MAX_AGE], |row| {
            Ok(PendingMetadata {
                id: row.get(0)?,
                platform: row.get(1)?,
                platform_id: row.get(2)?,
                title: row.get(3)?,
                launch_uri: row.get(4)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

/// Visuels proposés par la source de métadonnées.
pub struct Artwork {
    pub cover_url: String,
    pub backdrop_url: String,
    /// `false` : ne remplit que les visuels manquants.
    pub replace_existing: bool,
}

/// Enregistre le résultat d'une recherche (même vide : le jeu ne sera pas
/// redemandé à chaque scan).
pub fn save_metadata(
    conn: &Connection,
    id: &str,
    meta: &Metadata,
    steam_appid: Option<&str>,
    artwork: Option<&Artwork>,
) -> AppResult<()> {
    conn.execute(
        "UPDATE games SET description = ?2, publisher = ?3, release_year = ?4, genres = ?5,
                          steam_appid = ?6, header_url = ?10, metadata_fetched = 1,
                          metadata_at = ?13,
                          developer = ?11, release_date = ?12,
                          cover_url = CASE WHEN ?7 IS NOT NULL AND (?9 OR cover_url IS NULL)
                                           THEN ?7 ELSE cover_url END,
                          backdrop_url = CASE WHEN ?8 IS NOT NULL AND (?9 OR backdrop_url IS NULL)
                                              THEN ?8 ELSE backdrop_url END
         WHERE id = ?1",
        params![
            id,
            meta.description,
            meta.publisher,
            meta.release_year,
            serde_json::to_string(&meta.genres).unwrap_or_else(|_| "[]".into()),
            steam_appid,
            artwork.map(|a| a.cover_url.as_str()),
            artwork.map(|a| a.backdrop_url.as_str()),
            artwork.is_some_and(|a| a.replace_existing),
            meta.header_url,
            meta.developer,
            meta.release_date,
            now(),
        ],
    )?;
    Ok(())
}

/// Jeux installés masqués par l'utilisateur : (id, titre, plateforme).
pub fn list_hidden(conn: &Connection) -> AppResult<Vec<(String, String, String)>> {
    let mut stmt = conn.prepare(
        "SELECT id, title, platform FROM games WHERE installed = 1 AND hidden = 1
         ORDER BY title COLLATE NOCASE",
    )?;
    let rows = stmt
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

/// Corrige le temps de jeu total d'un jeu (`None` : retour au calcul
/// automatique). Le temps mesuré ensuite par le Hub, AMD Software ou la
/// plateforme s'y ajoute.
pub fn set_manual_playtime(conn: &Connection, id: &str, minutes: Option<i64>) -> AppResult<()> {
    conn.execute(
        "UPDATE games SET manual_minutes = ?2, manual_base_tracked = tracked_seconds,
            manual_base_amd = amd_minutes, manual_base_platform = playtime_minutes
         WHERE id = ?1",
        params![id, minutes],
    )?;
    Ok(())
}

pub fn set_hidden(conn: &Connection, id: &str, hidden: bool) -> AppResult<()> {
    conn.execute("UPDATE games SET hidden = ?2 WHERE id = ?1", params![id, hidden])?;
    Ok(())
}

/// Gaming Wrapped : toutes les sessions mesurées, des plus anciennes aux plus récentes.
pub fn all_sessions(conn: &Connection) -> AppResult<Vec<GameSession>> {
    let mut stmt = conn.prepare("SELECT game_id, started_at, duration_seconds FROM sessions ORDER BY started_at")?;
    let sessions = stmt
        .query_map([], |row| {
            Ok(GameSession { game_id: row.get(0)?, started_at: row.get(1)?, duration_seconds: row.get(2)? })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(sessions)
}

/// Fiche minimale de chaque jeu connu, installé ou non (titre et visuels
/// des jeux joués puis désinstallés).
pub fn wrapped_games(conn: &Connection) -> AppResult<Vec<(String, String, String, Option<String>, Option<String>, Option<String>, bool, String, i64)>> {
    let mut stmt = conn.prepare(
        "SELECT id, title, platform, cover_url, header_url, steam_appid, installed = 1 AND hidden = 0, genres, added_at FROM games",
    )?;
    let rows = stmt
        .query_map([], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?, row.get(5)?, row.get(6)?, row.get(7)?, row.get(8)?))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

/// Premier relevé du mois `month` (« AAAA-MM », heure locale du PC) : temps
/// de jeu rapporté par la plateforme ou AMD Software, sans le temps
/// chronométré par le Hub. Un relevé existant n'est jamais remplacé.
pub fn mark_playtime(conn: &Connection, month: &str) -> AppResult<()> {
    conn.execute(
        "INSERT OR IGNORE INTO playtime_marks (month, game_id, minutes, observed_at)
         SELECT ?1, id, MAX(playtime_minutes, amd_minutes), ?2 FROM games WHERE installed = 1",
        params![month, now()],
    )?;
    Ok(())
}

/// Relevés mensuels (mois, jeu, minutes, date du relevé) ; et la valeur
/// actuelle de chaque jeu sous le mois « now ».
pub fn playtime_marks(conn: &Connection) -> AppResult<Vec<(String, String, i64, i64)>> {
    let mut stmt = conn.prepare(
        "SELECT month, game_id, minutes, observed_at FROM playtime_marks
         UNION ALL
         SELECT 'now', id, MAX(playtime_minutes, amd_minutes), ?1 FROM games WHERE installed = 1",
    )?;
    let rows = stmt
        .query_map(params![now()], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

/// Efface l'historique des sessions lancées depuis le Hub.
pub fn clear_sessions(conn: &Connection) -> AppResult<()> {
    conn.execute("DELETE FROM sessions", [])?;
    conn.execute("DELETE FROM playtime_marks", [])?;
    Ok(())
}

/// Remet à zéro ce que le Hub a lui-même mesuré (lancements, temps
/// chronométré, sessions). Les chiffres de Steam et d'AMD ne sont pas touchés.
pub fn reset_hub_statistics(conn: &Connection) -> AppResult<()> {
    conn.execute_batch(
        "UPDATE games SET play_count = 0, tracked_seconds = 0, manual_base_tracked = 0;
         DELETE FROM sessions;",
    )?;
    Ok(())
}

pub fn get_setting(conn: &Connection, key: &str) -> AppResult<Option<String>> {
    Ok(conn
        .query_row("SELECT value FROM settings WHERE key = ?1", [key], |row| row.get(0))
        .optional()?)
}

pub fn save_setting(conn: &Connection, key: &str, value: &str) -> AppResult<()> {
    conn.execute(
        "INSERT INTO settings (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )?;
    Ok(())
}

pub fn delete_setting(conn: &Connection, key: &str) -> AppResult<()> {
    conn.execute("DELETE FROM settings WHERE key = ?1", [key])?;
    Ok(())
}

/* ---------------------------------------------------------------- */
/* Notifications                                                      */
/* ---------------------------------------------------------------- */

/// Nombre de notifications conservées.
const NOTIFICATIONS_KEPT: i64 = 200;

pub struct NewNotification<'a> {
    pub kind: &'a str,
    pub title: String,
    pub body: Option<String>,
    pub game_id: Option<String>,
    pub url: Option<String>,
    pub dedupe: Option<String>,
    pub created_at: Option<i64>,
}

/// Ajoute une notification ; `false` si elle existait déjà (même `dedupe`).
pub fn add_notification(conn: &Connection, n: &NewNotification) -> AppResult<bool> {
    let inserted = conn.execute(
        "INSERT OR IGNORE INTO notifications (kind, title, body, game_id, url, created_at, dedupe)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![n.kind, n.title, n.body, n.game_id, n.url, n.created_at.unwrap_or_else(now), n.dedupe],
    )?;
    conn.execute(
        "DELETE FROM notifications WHERE id NOT IN
            (SELECT id FROM notifications ORDER BY created_at DESC, id DESC LIMIT ?1)",
        params![NOTIFICATIONS_KEPT],
    )?;
    Ok(inserted > 0)
}

pub fn list_notifications(conn: &Connection) -> AppResult<Vec<Notification>> {
    let mut stmt = conn.prepare(
        "SELECT id, kind, title, body, game_id, url, created_at, read FROM notifications
         ORDER BY created_at DESC, id DESC",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(Notification {
            id: row.get(0)?,
            kind: row.get(1)?,
            title: row.get(2)?,
            body: row.get(3)?,
            game_id: row.get(4)?,
            url: row.get(5)?,
            created_at: row.get(6)?,
            read: row.get(7)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// `id` absent : toutes les notifications.
pub fn mark_notifications_read(conn: &Connection, id: Option<i64>) -> AppResult<()> {
    match id {
        Some(id) => conn.execute("UPDATE notifications SET read = 1 WHERE id = ?1", params![id])?,
        None => conn.execute("UPDATE notifications SET read = 1", [])?,
    };
    Ok(())
}

pub fn clear_notifications(conn: &Connection) -> AppResult<()> {
    conn.execute("DELETE FROM notifications", [])?;
    Ok(())
}

pub fn news_seen(conn: &Connection, appid: &str) -> AppResult<Option<i64>> {
    Ok(conn
        .query_row("SELECT latest FROM news_seen WHERE appid = ?1", params![appid], |row| row.get(0))
        .optional()?)
}

pub fn save_news_seen(conn: &Connection, appid: &str, latest: i64) -> AppResult<()> {
    conn.execute(
        "INSERT INTO news_seen (appid, latest) VALUES (?1, ?2)
         ON CONFLICT(appid) DO UPDATE SET latest = MAX(latest, excluded.latest)",
        params![appid, latest],
    )?;
    Ok(())
}

/// Jeux dont on surveille les annonces : favoris et joués ces 30 derniers
/// jours, associés à une fiche Steam. (id, titre, appid)
pub fn games_to_watch_news(conn: &Connection, limit: i64) -> AppResult<Vec<(String, String, String)>> {
    let mut stmt = conn.prepare(
        "SELECT id, title, COALESCE(steam_appid, CASE WHEN platform = 'steam' THEN platform_id END) AS appid
         FROM games
         WHERE installed = 1 AND hidden = 0 AND appid IS NOT NULL
           AND (favorite = 1 OR last_played > ?1)
         ORDER BY favorite DESC, last_played DESC
         LIMIT ?2",
    )?;
    let rows = stmt.query_map(params![now() - 30 * 86_400, limit], |row| {
        Ok((row.get(0)?, row.get(1)?, row.get(2)?))
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::Platform;

    fn temp_db(name: &str) -> (std::path::PathBuf, Connection) {
        let path = std::env::temp_dir().join(format!("gaming-hub-{name}-{}.db", std::process::id()));
        let _ = std::fs::remove_file(&path);
        let conn = open(&path).unwrap();
        (path, conn)
    }

    fn detected(id: &str) -> DetectedGame {
        DetectedGame {
            platform: Platform::Epic,
            platform_id: id.into(),
            title: format!("Game {id}"),
            install_path: None,
            executable: None,
            launch_uri: Some("x://".into()),
            cover_url: None,
            backdrop_url: None,
            size_bytes: Some(10),
            version: None,
            last_updated: None,
        }
    }

    #[test]
    fn settings_round_trip_and_delete() {
        let (path, conn) = temp_db("settings");
        assert_eq!(get_setting(&conn, "profile").unwrap(), None);
        save_setting(&conn, "profile", r#"{"name":"A"}"#).unwrap();
        save_setting(&conn, "profile", r#"{"name":"B"}"#).unwrap();
        assert_eq!(get_setting(&conn, "profile").unwrap().as_deref(), Some(r#"{"name":"B"}"#));
        delete_setting(&conn, "profile").unwrap();
        assert_eq!(get_setting(&conn, "profile").unwrap(), None);
        drop(conn);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn reinstalled_games_become_new_again() {
        let (path, mut conn) = temp_db("reinstall");
        sync_detected(&mut conn, &[detected("a"), detected("b")]).unwrap();
        conn.execute("UPDATE games SET added_at = 5", []).unwrap();
        sync_detected(&mut conn, &[detected("a")]).unwrap(); // b désinstallé
        sync_detected(&mut conn, &[detected("a"), detected("b")]).unwrap(); // b réinstallé
        let added = |id: &str| get_game(&conn, id).unwrap().unwrap().added_at;
        assert_eq!(added("epic:a"), 5, "un jeu resté installé garde sa date");
        assert!(added("epic:b") > 5, "un jeu réinstallé est daté de nouveau");
        drop(conn);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn hidden_games_survive_a_rescan() {
        let (path, mut conn) = temp_db("hidden");
        sync_detected(&mut conn, &[detected("a"), detected("b")]).unwrap();
        set_hidden(&conn, "epic:a", true).unwrap();
        sync_detected(&mut conn, &[detected("a"), detected("b")]).unwrap();
        let visible: Vec<String> = list_games(&conn).unwrap().into_iter().map(|g| g.id).collect();
        assert_eq!(visible, vec!["epic:b"]);
        assert_eq!(list_hidden(&conn).unwrap().len(), 1);
        set_hidden(&conn, "epic:a", false).unwrap();
        assert_eq!(list_games(&conn).unwrap().len(), 2);
        drop(conn);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn rescan_reports_new_and_updated_games() {
        let (path, mut conn) = temp_db("changes");
        let versioned = |id: &str, version: &str| DetectedGame { version: Some(version.into()), ..detected(id) };
        // Première analyse : rien à signaler.
        assert!(sync_detected(&mut conn, &[versioned("a", "1.0")]).unwrap().is_empty());
        let changes = sync_detected(&mut conn, &[versioned("a", "1.1"), detected("b")]).unwrap();
        assert_eq!(
            changes,
            vec![
                LibraryChange::Updated { id: "epic:a".into(), title: "Game a".into(), from: "1.0".into(), to: "1.1".into() },
                LibraryChange::Added { id: "epic:b".into(), title: "Game b".into() },
            ]
        );
        // Jeu masqué : pas de notification de mise à jour.
        set_hidden(&conn, "epic:a", true).unwrap();
        assert!(sync_detected(&mut conn, &[versioned("a", "1.2"), detected("b")]).unwrap().is_empty());
        drop(conn);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn notifications_are_deduplicated_and_marked_read() {
        let (path, conn) = temp_db("notifications");
        let n = |dedupe: &str| NewNotification {
            kind: "update",
            title: "Mise à jour".into(),
            body: None,
            game_id: None,
            url: None,
            dedupe: Some(dedupe.into()),
            created_at: None,
        };
        assert!(add_notification(&conn, &n("x")).unwrap());
        assert!(!add_notification(&conn, &n("x")).unwrap(), "doublon ignoré");
        assert!(add_notification(&conn, &n("y")).unwrap());
        let list = list_notifications(&conn).unwrap();
        assert_eq!(list.len(), 2);
        mark_notifications_read(&conn, Some(list[0].id)).unwrap();
        assert_eq!(list_notifications(&conn).unwrap().iter().filter(|n| !n.read).count(), 1);
        mark_notifications_read(&conn, None).unwrap();
        assert!(list_notifications(&conn).unwrap().iter().all(|n| n.read));
        clear_notifications(&conn).unwrap();
        assert!(list_notifications(&conn).unwrap().is_empty());

        save_news_seen(&conn, "10", 50).unwrap();
        save_news_seen(&conn, "10", 40).unwrap();
        assert_eq!(news_seen(&conn, "10").unwrap(), Some(50), "la date ne recule pas");
        drop(conn);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn reset_clears_only_hub_statistics() {
        let (path, mut conn) = temp_db("reset");
        sync_detected(&mut conn, &[detected("a")]).unwrap();
        let session = record_launch(&conn, "epic:a").unwrap();
        add_tracked_seconds(&conn, "epic:a", session, 600).unwrap();
        save_platform_stats(&conn, "epic:a", &PlatformStats { playtime_minutes: 90, ..Default::default() }).unwrap();
        assert_eq!(list_sessions(&conn, "epic:a", 10).unwrap()[0].duration_seconds, Some(600));

        reset_hub_statistics(&conn).unwrap();
        let game = get_game(&conn, "epic:a").unwrap().unwrap();
        assert_eq!(game.play_count, 0);
        assert_eq!(game.playtime_minutes, 90, "le temps fourni par la plateforme reste");
        assert!(list_sessions(&conn, "epic:a", 10).unwrap().is_empty());
        drop(conn);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn a_corrected_playtime_keeps_growing() {
        let conn = open_in_memory().unwrap();
        insert_custom(&conn, "custom:a", "Jeu", "C:/a/a.exe", "C:/a").unwrap();
        conn.execute("UPDATE games SET amd_minutes = 1108, tracked_seconds = 17120 WHERE id = 'custom:a'", []).unwrap();
        let playtime = |conn: &Connection| get_game(conn, "custom:a").unwrap().unwrap();
        assert_eq!(playtime(&conn).playtime_minutes, 1108);
        assert!(!playtime(&conn).playtime_adjusted);

        // 83 h 49 saisis, puis 30 min mesurées par AMD et 20 min par le Hub.
        set_manual_playtime(&conn, "custom:a", Some(83 * 60 + 49)).unwrap();
        assert_eq!(playtime(&conn).playtime_minutes, 5029);
        assert!(playtime(&conn).playtime_adjusted);
        conn.execute("UPDATE games SET amd_minutes = amd_minutes + 30, tracked_seconds = tracked_seconds + 1200", []).unwrap();
        assert_eq!(playtime(&conn).playtime_minutes, 5059);
        // Statistiques du Hub remises à zéro : la correction tient toujours.
        reset_hub_statistics(&conn).unwrap();
        assert_eq!(playtime(&conn).playtime_minutes, 5059);

        set_manual_playtime(&conn, "custom:a", None).unwrap();
        assert_eq!(playtime(&conn).playtime_minutes, 1138);
    }
}
