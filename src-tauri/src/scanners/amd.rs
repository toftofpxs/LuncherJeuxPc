//! Statistiques d'AMD Software: Adrenalin Edition. Le pilote chronomètre
//! chaque jeu lancé, quelle que soit sa plateforme, et garde le résultat dans
//! `%LOCALAPPDATA%\AMD\CN\gmdb.blb` (JSON) : temps de jeu, dernière session,
//! FPS moyen. C'est la seule source de temps de jeu pour Epic, Xbox, Rockstar…

use std::env;
use std::fs;
use std::path::PathBuf;

use chrono::{Local, NaiveDateTime, TimeZone};
use serde_json::Value;

use super::normalize_title;
use crate::models::Game;

#[derive(Debug, Clone, PartialEq)]
pub struct AmdEntry {
    pub title: String,
    pub exe_path: String,
    pub steam_id: Option<String>,
    pub uplay_id: Option<String>,
    pub minutes: i64,
    pub average_fps: Option<f64>,
    pub last_launch: Option<i64>,
}

#[derive(Debug, Default, PartialEq)]
pub struct AmdStats {
    pub minutes: i64,
    pub average_fps: Option<f64>,
    pub last_launch: Option<i64>,
}

/// Entrées d'AMD, ou liste vide si le logiciel n'est pas installé (ou si son
/// fichier est en cours d'écriture : on retentera au prochain scan).
pub fn read() -> Vec<AmdEntry> {
    let Some(dir) = env::var_os("LOCALAPPDATA").map(PathBuf::from) else {
        return Vec::new();
    };
    fs::read_to_string(dir.join("AMD\\CN\\gmdb.blb"))
        .ok()
        .and_then(|content| parse(&content))
        .unwrap_or_default()
}

fn parse(content: &str) -> Option<Vec<AmdEntry>> {
    let root: Value = serde_json::from_str(content).ok()?;
    let entries = root
        .get("games")?
        .as_array()?
        .iter()
        .filter(|game| text(game, "uninstalled") != Some("TRUE"))
        .filter_map(|game| {
            let id = |key: &str| {
                game.get(key)
                    .and_then(Value::as_i64)
                    .filter(|id| *id > 0)
                    .map(|id| id.to_string())
            };
            Some(AmdEntry {
                title: text(game, "title")?.to_string(),
                exe_path: text(game, "exe_path").unwrap_or_default().to_string(),
                steam_id: id("steam_id"),
                uplay_id: id("uplay_id"),
                minutes: game.get("total_played_mins").and_then(Value::as_i64).unwrap_or(0),
                average_fps: game
                    .get("averageFPS")
                    .and_then(Value::as_f64)
                    .filter(|fps| *fps > 0.0),
                last_launch: text(game, "lastlaunchtime").and_then(parse_launch_time),
            })
        })
        .collect();
    Some(entries)
}

fn text<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value.get(key).and_then(Value::as_str).filter(|s| !s.is_empty())
}

/// "Sat Oct 31 11:50:57 2026" (heure locale) → timestamp Unix.
fn parse_launch_time(text: &str) -> Option<i64> {
    let normalized = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let naive = NaiveDateTime::parse_from_str(&normalized, "%a %b %d %H:%M:%S %Y").ok()?;
    Some(Local.from_local_datetime(&naive).earliest()?.timestamp())
}

/// Statistiques AMD d'un jeu de la bibliothèque. Un même jeu peut avoir
/// plusieurs entrées (lanceur + jeu, ou détection manuelle + automatique) qui
/// comptent les mêmes sessions : on garde le maximum, sans additionner.
pub fn stats_for(game: &Game, entries: &[AmdEntry]) -> Option<AmdStats> {
    let install_dir = game
        .install_path
        .as_deref()
        .map(|dir| format!("{}\\", normalize_path(dir)));
    let package_marker = (game.platform == "xbox")
        .then(|| format!("\\windowsapps\\{}_", game.platform_id.to_lowercase()));
    let title = normalize_title(&game.title);

    let matching: Vec<&AmdEntry> = entries
        .iter()
        .filter(|entry| {
            let exe = normalize_path(&entry.exe_path);
            let same_id = match game.platform.as_str() {
                "steam" => entry.steam_id.as_deref() == Some(game.platform_id.as_str()),
                "ubisoft" => entry.uplay_id.as_deref() == Some(game.platform_id.as_str()),
                _ => false,
            };
            same_id
                || (!exe.is_empty()
                    && (install_dir.as_deref().is_some_and(|dir| exe.starts_with(dir))
                        || package_marker.as_deref().is_some_and(|m| exe.contains(m))))
                || normalize_title(&entry.title) == title
        })
        .collect();

    let busiest = matching.iter().max_by_key(|entry| entry.minutes)?;
    Some(AmdStats {
        minutes: busiest.minutes,
        average_fps: busiest
            .average_fps
            .or_else(|| matching.iter().find_map(|entry| entry.average_fps)),
        last_launch: matching.iter().filter_map(|entry| entry.last_launch).max(),
    })
}

fn normalize_path(path: &str) -> String {
    path.replace('/', "\\")
        .replace("\\\\", "\\")
        .trim_end_matches('\\')
        .to_lowercase()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn game(platform: &str, platform_id: &str, title: &str, dir: Option<&str>) -> Game {
        Game {
            id: format!("{platform}:{platform_id}"),
            title: title.into(),
            platform: platform.into(),
            platform_id: platform_id.into(),
            install_path: dir.map(str::to_string),
            executable: None,
            launch_uri: None,
            cover_url: None,
            backdrop_url: None,
            steam_app_id: None,
            header_url: None,
            description: None,
            publisher: None,
            release_year: None,
            genres: Vec::new(),
            favorite: false,
            last_played: None,
            play_count: 0,
            added_at: 0,
            playtime_minutes: 0,
            achievements: None,
            average_fps: None,
            developer: None,
            release_date: None,
            size_bytes: None,
            installed_version: None,
            last_updated: None,
            playtime_adjusted: false,
        }
    }

    const SAMPLE: &str = r#"{ "games": [
      { "title": "AssettoCorsaEVO", "exe_path": "D:\\Steam\\common\\Assetto Corsa EVO\\AssettoCorsaEVO.exe",
        "steam_id": -1, "uplay_id": -1, "total_played_mins": 434, "averageFPS": 88.2,
        "lastlaunchtime": "Sun Oct 25 13:43:14 2026", "uninstalled": "FALSE" },
      { "title": "Assetto Corsa EVO", "exe_path": "", "steam_id": 3058630, "uplay_id": -1,
        "total_played_mins": 31, "averageFPS": -1, "lastlaunchtime": "Mon Aug  3 19:33:47 2026",
        "uninstalled": "FALSE" },
      { "title": "VALORANT", "exe_path": "C:\\Riot Games\\VALORANT\\live\\VALORANT.exe",
        "steam_id": -1, "uplay_id": -1, "total_played_mins": 1612, "averageFPS": 477.0,
        "lastlaunchtime": "", "uninstalled": "FALSE" },
      { "title": "Forza Horizon 6", "exe_path": "C:\\Program Files\\WindowsApps\\Microsoft.ForteBaseGame_3.4_x64__8wekyb3d8bbwe\\forzahorizon6.exe",
        "steam_id": -1, "uplay_id": -1, "total_played_mins": 35, "averageFPS": 69.0,
        "lastlaunchtime": "", "uninstalled": "FALSE" },
      { "title": "Old Game", "exe_path": "", "steam_id": 1, "uplay_id": -1,
        "total_played_mins": 900, "uninstalled": "TRUE" }
    ]}"#;

    #[test]
    fn skips_uninstalled_entries() {
        let entries = parse(SAMPLE).unwrap();
        assert_eq!(entries.len(), 4);
        assert_eq!(entries[1].steam_id.as_deref(), Some("3058630"));
        assert_eq!(entries[1].average_fps, None);
        assert!(entries[1].last_launch.is_some(), "double espace du jour accepté");
    }

    #[test]
    fn keeps_the_busiest_entry_without_adding_duplicates() {
        let entries = parse(SAMPLE).unwrap();
        let evo = game("steam", "3058630", "Assetto Corsa EVO", Some("D:/Steam/common/Assetto Corsa EVO"));
        let stats = stats_for(&evo, &entries).unwrap();
        assert_eq!(stats.minutes, 434);
        assert_eq!(stats.average_fps, Some(88.2));
        assert_eq!(stats.last_launch, entries[0].last_launch);
    }

    #[test]
    fn matches_by_title_and_store_package() {
        let entries = parse(SAMPLE).unwrap();
        // Installé par Epic, mais le jeu tourne depuis le dossier de Riot.
        let valorant = game("epic", "x", "VALORANT", Some("C:\\Program Files\\Epic Games\\VALORANT"));
        assert_eq!(stats_for(&valorant, &entries).unwrap().minutes, 1612);
        let forza = game("xbox", "Microsoft.ForteBaseGame", "Forza Horizon 6", Some("C:\\XboxGames\\Forza Horizon 6\\Content"));
        assert_eq!(stats_for(&forza, &entries).unwrap().minutes, 35);
        let other = game("epic", "y", "Unrelated", Some("C:\\Games\\Unrelated"));
        assert_eq!(stats_for(&other, &entries), None);
    }
}
