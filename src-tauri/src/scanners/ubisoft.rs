use std::path::PathBuf;

use winreg::enums::HKEY_LOCAL_MACHINE;
use winreg::RegKey;

use crate::models::{DetectedGame, Platform};

const INSTALLS_KEYS: [&str; 2] = [
    "SOFTWARE\\WOW6432Node\\Ubisoft\\Launcher\\Installs",
    "SOFTWARE\\Ubisoft\\Launcher\\Installs",
];

pub fn scan() -> Vec<DetectedGame> {
    let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
    let mut games = Vec::new();

    for key_path in INSTALLS_KEYS {
        let Ok(installs) = hklm.open_subkey(key_path) else {
            continue;
        };
        for game_id in installs.enum_keys().flatten() {
            let Ok(install_dir) = installs
                .open_subkey(&game_id)
                .and_then(|key| key.get_value::<String, _>("InstallDir"))
            else {
                continue;
            };
            let install_path = PathBuf::from(install_dir.trim_end_matches(['/', '\\']));
            if !install_path.is_dir() {
                continue;
            }
            // Le registre ne stocke pas le nom du jeu : on prend celui du dossier.
            let Some(title) = install_path.file_name().map(|n| n.to_string_lossy().into_owned())
            else {
                continue;
            };
            games.push(DetectedGame {
                platform: Platform::Ubisoft,
                launch_uri: Some(format!("uplay://launch/{game_id}/0")),
                platform_id: game_id,
                title,
                install_path: Some(install_path),
                executable: None,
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
