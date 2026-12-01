use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
use winreg::RegKey;

use crate::models::{DetectedGame, Platform};

const ART_BASE: &str = "https://cdn.cloudflare.steamstatic.com/steam/apps";

/// (jaquette verticale, visuel panoramique) d'une fiche Steam.
pub(crate) fn art_urls(appid: &str) -> (String, String) {
    (
        format!("{ART_BASE}/{appid}/library_600x900.jpg"),
        format!("{ART_BASE}/{appid}/library_hero.jpg"),
    )
}

pub fn scan() -> Vec<DetectedGame> {
    let Some(root) = steam_root() else {
        return Vec::new();
    };

    let mut seen = HashSet::new();
    let mut games = Vec::new();
    for library in library_folders(&root) {
        let steamapps = library.join("steamapps");
        let Ok(entries) = fs::read_dir(&steamapps) else {
            continue;
        };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if !name.starts_with("appmanifest_") || !name.ends_with(".acf") {
                continue;
            }
            if let Some(game) = parse_manifest(&entry.path(), &steamapps) {
                if seen.insert(game.platform_id.clone()) {
                    games.push(game);
                }
            }
        }
    }
    games
}

pub(super) fn steam_root() -> Option<PathBuf> {
    let candidates = [
        (HKEY_CURRENT_USER, "Software\\Valve\\Steam", "SteamPath"),
        (HKEY_LOCAL_MACHINE, "SOFTWARE\\WOW6432Node\\Valve\\Steam", "InstallPath"),
        (HKEY_LOCAL_MACHINE, "SOFTWARE\\Valve\\Steam", "InstallPath"),
    ];
    candidates.into_iter().find_map(|(hive, key, value)| {
        let path: String = RegKey::predef(hive).open_subkey(key).ok()?.get_value(value).ok()?;
        let path = PathBuf::from(path);
        path.is_dir().then_some(path)
    })
}

/// Le dossier Steam lui-même, plus les bibliothèques déclarées sur d'autres disques.
fn library_folders(root: &Path) -> Vec<PathBuf> {
    let mut folders = vec![root.to_path_buf()];
    if let Ok(content) = fs::read_to_string(root.join("steamapps").join("libraryfolders.vdf")) {
        for line in content.lines() {
            let tokens = quoted_tokens(line);
            if tokens.len() == 2 && tokens[0].eq_ignore_ascii_case("path") {
                let path = PathBuf::from(&tokens[1]);
                let known = folders
                    .iter()
                    .any(|f| f.to_string_lossy().eq_ignore_ascii_case(&path.to_string_lossy()));
                if !known {
                    folders.push(path);
                }
            }
        }
    }
    folders
}

fn parse_manifest(manifest: &Path, steamapps: &Path) -> Option<DetectedGame> {
    let content = fs::read_to_string(manifest).ok()?;
    let (mut appid, mut name, mut install_dir) = (None, None, None);
    let (mut size, mut build, mut updated) = (None, None, None);
    for line in content.lines() {
        let tokens = quoted_tokens(line);
        if tokens.len() != 2 {
            continue;
        }
        let slot = match tokens[0].to_ascii_lowercase().as_str() {
            "appid" => &mut appid,
            "name" => &mut name,
            "installdir" => &mut install_dir,
            "sizeondisk" => &mut size,
            "buildid" => &mut build,
            "lastupdated" => &mut updated,
            _ => continue,
        };
        // Première occurrence seulement : les mêmes clés existent dans des blocs imbriqués.
        if slot.is_none() {
            *slot = Some(tokens[1].clone());
        }
    }

    let (appid, name) = (appid?, name?);
    if is_tool(&appid, &name) {
        return None;
    }
    let install_path = steamapps.join("common").join(install_dir?);
    if !install_path.is_dir() {
        return None;
    }

    let (cover_url, backdrop_url) = art_urls(&appid);
    Some(DetectedGame {
        platform: Platform::Steam,
        title: name,
        install_path: Some(install_path),
        executable: None,
        launch_uri: Some(format!("steam://rungameid/{appid}")),
        cover_url: Some(cover_url),
        backdrop_url: Some(backdrop_url),
        size_bytes: size.and_then(|s| s.parse().ok()).filter(|s| *s > 0),
        version: build.filter(|b| b != "0").map(|b| format!("Build {b}")),
        last_updated: updated.and_then(|t| t.parse().ok()).filter(|t| *t > 0),
        platform_id: appid,
    })
}

/// Runtimes et outils que Steam installe comme des "apps".
fn is_tool(appid: &str, name: &str) -> bool {
    appid == "228980"
        || name.starts_with("Steamworks Common")
        || name.starts_with("Steam Linux Runtime")
        || name.starts_with("Proton ")
        || name == "SteamVR"
}

/// Extrait les chaînes entre guillemets d'une ligne VDF (`"clé"  "valeur"`).
pub(crate) fn quoted_tokens(line: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut chars = line.chars();
    while let Some(c) = chars.next() {
        if c != '"' {
            continue;
        }
        let mut token = String::new();
        while let Some(c) = chars.next() {
            match c {
                '\\' => {
                    if let Some(escaped) = chars.next() {
                        token.push(escaped);
                    }
                }
                '"' => break,
                _ => token.push(c),
            }
        }
        tokens.push(token);
    }
    tokens
}

#[cfg(test)]
mod tests {
    use super::quoted_tokens;

    #[test]
    fn parses_key_value_with_escaped_path() {
        assert_eq!(
            quoted_tokens("\t\t\"path\"\t\t\"D:\\\\SteamLibrary\""),
            vec!["path", "D:\\SteamLibrary"]
        );
    }

    #[test]
    fn ignores_braces_and_blank_lines() {
        assert!(quoted_tokens("\t{").is_empty());
        assert_eq!(quoted_tokens("\"AppState\""), vec!["AppState"]);
    }
}
