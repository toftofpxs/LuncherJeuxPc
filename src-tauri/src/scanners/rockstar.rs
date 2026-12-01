use std::path::PathBuf;

use winreg::enums::HKEY_LOCAL_MACHINE;
use winreg::RegKey;

use super::find_main_executable;
use crate::models::{DetectedGame, Platform};

/// Le Rockstar Games Launcher enregistre chaque jeu sous une clé à son nom,
/// avec une valeur "InstallFolder".
const ROOT_KEYS: [&str; 2] = [
    "SOFTWARE\\WOW6432Node\\Rockstar Games",
    "SOFTWARE\\Rockstar Games",
];

/// Clés du launcher lui-même, pas des jeux.
const NOT_GAMES: [&str; 3] = ["Launcher", "Rockstar Games Social Club", "Social Club"];

pub fn scan() -> Vec<DetectedGame> {
    let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
    let mut games = Vec::new();

    for root in ROOT_KEYS {
        let Ok(rockstar) = hklm.open_subkey(root) else {
            continue;
        };
        for name in rockstar.enum_keys().flatten() {
            if NOT_GAMES.iter().any(|skip| name.eq_ignore_ascii_case(skip)) {
                continue;
            }
            // Une clé sans dossier (ex. réglages DirectX d'un jeu désinstallé) est ignorée.
            let Ok(key) = rockstar.open_subkey(&name) else {
                continue;
            };
            let Ok(folder) = key.get_value::<String, _>("InstallFolder") else {
                continue;
            };
            let version = key.get_value::<String, _>("Version").ok().filter(|v| !v.is_empty());
            let install_path = PathBuf::from(folder.trim_end_matches(['/', '\\']));
            if !install_path.is_dir() {
                continue;
            }
            let Some(executable) = launch_executable(&install_path) else {
                continue;
            };
            // Le nom du dossier (« Grand Theft Auto V Enhanced ») est plus lisible
            // que celui de la clé (« GTAV Enhanced »).
            let title = install_path
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| name.clone());

            games.push(DetectedGame {
                platform: Platform::Rockstar,
                platform_id: name,
                title,
                install_path: Some(install_path),
                executable: Some(executable),
                launch_uri: None,
                cover_url: None,
                backdrop_url: None,
                size_bytes: None,
                version,
                last_updated: None,
            });
        }
    }
    games
}

/// Les jeux récents fournissent un `Play<Jeu>.exe` qui passe par le Rockstar
/// Games Launcher (connexion, mises à jour) : on le préfère à l'exécutable du jeu.
fn launch_executable(dir: &std::path::Path) -> Option<PathBuf> {
    let bootstrap = std::fs::read_dir(dir).ok()?.flatten().find_map(|entry| {
        let path = entry.path();
        let name = path.file_name()?.to_string_lossy().to_lowercase();
        (name.starts_with("play") && name.ends_with(".exe")).then_some(path)
    });
    bootstrap.or_else(|| find_main_executable(dir))
}
