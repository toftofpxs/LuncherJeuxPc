//! Gaming Wrapped : données locales du bilan mensuel et annuel.
//!
//! Le calcul lui-même est fait par l'interface (heure locale, regroupements),
//! à partir de ce que le Hub sait réellement :
//! - les sessions chronométrées par le Hub (`sessions`), jeu par jeu ;
//! - le premier relevé de chaque mois du temps fourni par les plateformes et
//!   AMD Software (`playtime_marks`), qui révèle le temps joué hors du Hub ;
//! - les captures d'écran présentes sur le PC (Steam, Xbox Game Bar, dossier
//!   des clips), datées par leur fichier.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::Serialize;
use tauri::{AppHandle, Manager, State};

use crate::error::{AppError, AppResult};
use crate::models::GameSession;
use crate::replay::gallery::game_label;
use crate::{db, AppState};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WrappedGame {
    id: String,
    title: String,
    platform: String,
    cover_url: Option<String>,
    header_url: Option<String>,
    steam_app_id: Option<String>,
    installed: bool,
    genres: Vec<String>,
    added_at: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaytimeMark {
    /// « AAAA-MM », ou « now » pour la valeur actuelle.
    month: String,
    game_id: String,
    minutes: i64,
    observed_at: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WrappedHistory {
    sessions: Vec<GameSession>,
    games: Vec<WrappedGame>,
    marks: Vec<PlaytimeMark>,
}

/// Mois au format « AAAA-MM » (fourni par l'interface, en heure locale).
fn valid_month(month: &str) -> bool {
    let bytes = month.as_bytes();
    bytes.len() == 7
        && bytes[4] == b'-'
        && bytes.iter().enumerate().all(|(i, b)| i == 4 || b.is_ascii_digit())
        && matches!(month[5..].parse::<u8>(), Ok(1..=12))
}

/// Relevé du mois en cours (une seule fois par mois), puis tout l'historique.
#[tauri::command]
pub fn wrapped_history(state: State<'_, AppState>, month: String) -> AppResult<WrappedHistory> {
    if !valid_month(&month) {
        return Err(AppError::msg("Mois invalide."));
    }
    let conn = state.db.lock().unwrap();
    db::mark_playtime(&conn, &month)?;
    let sessions = db::all_sessions(&conn)?;
    let games = db::wrapped_games(&conn)?
        .into_iter()
        .map(|(id, title, platform, cover_url, header_url, steam_app_id, installed, genres, added_at)| WrappedGame {
            id,
            title,
            platform,
            cover_url,
            header_url,
            steam_app_id,
            installed,
            genres: serde_json::from_str(&genres).unwrap_or_default(),
            added_at,
        })
        .collect();
    let marks = db::playtime_marks(&conn)?
        .into_iter()
        .map(|(month, game_id, minutes, observed_at)| PlaytimeMark { month, game_id, minutes, observed_at })
        .collect();
    Ok(WrappedHistory { sessions, games, marks })
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Screenshot {
    path: String,
    /// Miniature fournie par la source (Steam), sinon `null`.
    thumb: Option<String>,
    game: String,
    game_id: Option<String>,
    taken_at: i64,
    source: &'static str,
}

const IMAGE_EXTENSIONS: [&str; 4] = ["png", "jpg", "jpeg", "webp"];
/// Au plus, par période (les plus récentes).
const MAX_SCREENSHOTS: usize = 240;

fn is_image(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| IMAGE_EXTENSIONS.contains(&ext.to_ascii_lowercase().as_str()))
}

fn modified_secs(path: &Path) -> i64 {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_secs() as i64)
}

fn images_in(dir: &Path) -> Vec<PathBuf> {
    fs::read_dir(dir)
        .map(|entries| entries.flatten().map(|e| e.path()).filter(|p| p.is_file() && is_image(p)).collect())
        .unwrap_or_default()
}

/// Captures prises entre `from` et `to` (secondes Unix) : Steam (dossier
/// `userdata/<compte>/760/remote/<appid>/screenshots`), Xbox Game Bar
/// (`Vidéos/Captures`) et images du dossier des clips. Les dossiers trouvés
/// deviennent lisibles par l'interface (protocole asset).
#[tauri::command(async)]
pub fn list_screenshots(app: AppHandle, state: State<'_, AppState>, from: i64, to: i64) -> AppResult<Vec<Screenshot>> {
    if to <= from {
        return Ok(Vec::new());
    }
    let games = db::list_games(&state.db.lock().unwrap()).unwrap_or_default();
    let scope = app.asset_protocol_scope();
    let mut found: Vec<Screenshot> = Vec::new();
    let in_range = |at: i64| at >= from && at < to;

    // Steam.
    if let Some(root) = crate::scanners::steam::steam_root() {
        for account in fs::read_dir(root.join("userdata")).into_iter().flatten().flatten() {
            let remote = account.path().join("760").join("remote");
            for app_dir in fs::read_dir(&remote).into_iter().flatten().flatten() {
                let appid = app_dir.file_name().to_string_lossy().into_owned();
                let shots = app_dir.path().join("screenshots");
                let files: Vec<PathBuf> = images_in(&shots).into_iter().filter(|p| in_range(modified_secs(p))).collect();
                if files.is_empty() {
                    continue;
                }
                let _ = scope.allow_directory(&shots, true);
                let game = games.iter().find(|g| {
                    (g.platform == "steam" && g.platform_id == appid) || g.steam_app_id.as_deref() == Some(appid.as_str())
                });
                for path in files {
                    let thumb = path.file_name().map(|name| shots.join("thumbnails").join(name)).filter(|p| p.is_file());
                    found.push(Screenshot {
                        taken_at: modified_secs(&path),
                        path: path.to_string_lossy().into_owned(),
                        thumb: thumb.map(|p| p.to_string_lossy().into_owned()),
                        game: game.map_or_else(|| format!("Jeu Steam {appid}"), |g| g.title.clone()),
                        game_id: game.map(|g| g.id.clone()),
                        source: "steam",
                    });
                }
            }
        }
    }

    // Xbox Game Bar, puis images rangées avec les clips (un sous-dossier par jeu).
    let mut folders: Vec<(PathBuf, &'static str)> = Vec::new();
    if let Ok(videos) = app.path().video_dir() {
        folders.push((videos.join("Captures"), "windows"));
    }
    if let Some(clips) = crate::replay::clips_folder() {
        folders.push((clips, "hub"));
    }
    for (folder, source) in folders {
        let mut files: Vec<(PathBuf, Option<String>)> = images_in(&folder).into_iter().map(|p| (p, None)).collect();
        for entry in fs::read_dir(&folder).into_iter().flatten().flatten() {
            if entry.path().is_dir() {
                let name = entry.file_name().to_string_lossy().into_owned();
                files.extend(images_in(&entry.path()).into_iter().map(|p| (p, Some(name.clone()))));
            }
        }
        files.retain(|(path, _)| in_range(modified_secs(path)));
        if files.is_empty() {
            continue;
        }
        let _ = scope.allow_directory(&folder, true);
        for (path, subfolder) in files {
            let stem = path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
            let title = game_label(&stem, subfolder.as_deref(), &games);
            found.push(Screenshot {
                taken_at: modified_secs(&path),
                game_id: games.iter().find(|g| g.title == title).map(|g| g.id.clone()),
                path: path.to_string_lossy().into_owned(),
                thumb: None,
                game: title,
                source,
            });
        }
    }

    found.sort_by_key(|shot| std::cmp::Reverse(shot.taken_at));
    found.truncate(MAX_SCREENSHOTS);
    Ok(found)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn months_are_checked() {
        assert!(valid_month("2026-12"));
        assert!(valid_month("2027-01"));
        assert!(!valid_month("2026-13"));
        assert!(!valid_month("2026-1"));
        assert!(!valid_month("26-12-01"));
        assert!(!valid_month("abcd-ef"));
    }

    #[test]
    fn marks_keep_the_first_reading_of_the_month() {
        let conn = db::open_in_memory().unwrap();
        conn.execute(
            "INSERT INTO games (id, title, platform, platform_id, installed, playtime_minutes, added_at) VALUES ('steam:1', 'A', 'steam', '1', 1, 100, 0)",
            [],
        )
        .unwrap();
        db::mark_playtime(&conn, "2026-12").unwrap();
        conn.execute("UPDATE games SET playtime_minutes = 160", []).unwrap();
        db::mark_playtime(&conn, "2026-12").unwrap();
        let marks = db::playtime_marks(&conn).unwrap();
        let month = marks.iter().find(|m| m.0 == "2026-12").unwrap();
        let now = marks.iter().find(|m| m.0 == "now").unwrap();
        assert_eq!(month.2, 100, "le relevé du mois n'est pas remplacé");
        assert_eq!(now.2, 160, "la valeur actuelle suit la plateforme");
    }
}
