use std::path::PathBuf;

use winreg::enums::HKEY_LOCAL_MACHINE;
use winreg::RegKey;

use super::find_main_executable;
use crate::models::{DetectedGame, Platform};

/// Les jeux EA s'enregistrent sous une clé à leur nom avec une valeur "Install Dir".
const PUBLISHER_KEYS: [&str; 4] = [
    "SOFTWARE\\WOW6432Node\\EA Games",
    "SOFTWARE\\EA Games",
    "SOFTWARE\\WOW6432Node\\Electronic Arts",
    "SOFTWARE\\Electronic Arts",
];

pub fn scan() -> Vec<DetectedGame> {
    let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
    let mut games = Vec::new();

    for key_path in PUBLISHER_KEYS {
        let Ok(publisher) = hklm.open_subkey(key_path) else {
            continue;
        };
        for name in publisher.enum_keys().flatten() {
            // Composants du launcher lui-même, pas des jeux.
            if name.starts_with("EA Desktop") || name.starts_with("EA Core") || name == "EADM" {
                continue;
            }
            let Ok(key) = publisher.open_subkey(&name) else {
                continue;
            };
            let Ok(install_dir) = key.get_value::<String, _>("Install Dir") else {
                continue;
            };
            let install_path = PathBuf::from(install_dir.trim_end_matches(['/', '\\']));
            if !install_path.is_dir() {
                continue;
            }
            // Pas d'URI de lancement fiable sans l'identifiant d'offre EA :
            // on lance l'exécutable, qui démarre l'EA App si nécessaire.
            let Some(executable) = find_main_executable(&install_path) else {
                continue;
            };
            let title = key
                .get_value::<String, _>("DisplayName")
                .ok()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| name.clone());

            games.push(DetectedGame {
                platform: Platform::Ea,
                platform_id: name,
                title,
                install_path: Some(install_path),
                executable: Some(executable),
                launch_uri: None,
                cover_url: None,
                backdrop_url: None,
                size_bytes: None,
                version: None,
                last_updated: None,
            });
        }
    }
    games
}
