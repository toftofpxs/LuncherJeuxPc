//! Détection des jeux installés. Chaque scanner est en lecture seule et
//! renvoie simplement une liste vide si la plateforme n'est pas installée.

pub(crate) mod amd;
mod ea;
pub(crate) mod epic;
mod rockstar;
pub(crate) mod steam;
mod steam_stats;
mod ubisoft;
mod xbox;

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use crate::models::{DetectedGame, Platform};

pub(crate) use steam::art_urls as steam_art_urls;
pub(crate) use steam_stats::scan as steam_stats;

pub fn scan_all() -> Vec<DetectedGame> {
    // L'ordre fixe la priorité en cas de doublon : le premier trouvé gagne.
    let mut all = Vec::new();
    all.extend(steam::scan());
    all.extend(epic::scan());
    all.extend(xbox::scan());
    all.extend(rockstar::scan());
    all.extend(ubisoft::scan());
    all.extend(ea::scan());
    dedupe(all)
}

/// Un même jeu peut être vu par deux scanners (ex. un jeu Ubisoft ou EA acheté
/// sur Steam s'enregistre aussi auprès de son launcher éditeur).
fn dedupe(games: Vec<DetectedGame>) -> Vec<DetectedGame> {
    let mut ids = HashSet::new();
    let mut paths = HashSet::new();
    let mut titles = HashSet::new();
    let mut kept = Vec::new();

    for game in games {
        let path_key = game.install_path.as_deref().map(normalize_path);
        let title_key = normalize_title(&game.title);
        let publisher_launcher = matches!(game.platform, Platform::Ubisoft | Platform::Ea);

        if !ids.insert(game.id()) {
            continue;
        }
        if path_key.as_ref().is_some_and(|p| paths.contains(p)) {
            continue;
        }
        if publisher_launcher && titles.contains(&title_key) {
            continue;
        }
        if let Some(p) = path_key {
            paths.insert(p);
        }
        titles.insert(title_key);
        kept.push(game);
    }
    kept
}

fn normalize_path(path: &Path) -> String {
    path.to_string_lossy()
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_lowercase()
}

pub(crate) fn normalize_title(title: &str) -> String {
    title
        .chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

/// Devine l'exécutable principal d'un dossier de jeu : le plus gros .exe à la
/// racine qui ne ressemble pas à un installeur ou un outil annexe.
pub(crate) fn find_main_executable(dir: &Path) -> Option<PathBuf> {
    const IGNORED: [&str; 9] = [
        "unins", "setup", "install", "crash", "redist", "cleanup", "touchup", "report", "helper",
    ];
    std::fs::read_dir(dir)
        .ok()?
        .flatten()
        .filter_map(|entry| {
            let path = entry.path();
            let is_exe = path
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("exe"));
            let name = path.file_stem()?.to_string_lossy().to_lowercase();
            if !is_exe || IGNORED.iter().any(|word| name.contains(word)) {
                return None;
            }
            let size = entry.metadata().ok()?.len();
            Some((size, path))
        })
        .max_by_key(|(size, _)| *size)
        .map(|(_, path)| path)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn game(platform: Platform, id: &str, title: &str, path: &str) -> DetectedGame {
        DetectedGame {
            platform,
            platform_id: id.into(),
            title: title.into(),
            install_path: Some(PathBuf::from(path)),
            executable: None,
            launch_uri: None,
            cover_url: None,
            backdrop_url: None,
            size_bytes: None,
            version: None,
            last_updated: None,
        }
    }

    #[test]
    fn dedupes_same_folder_and_publisher_launcher_copies() {
        let kept = dedupe(vec![
            game(Platform::Steam, "1", "Some Game", r"D:\Steam\common\Some Game"),
            game(Platform::Epic, "x", "Other", "d:/steam/common/some game/"),
            game(Platform::Ubisoft, "42", "Some Game", r"E:\Ubi\Some Game"),
            game(Platform::Epic, "y", "Third Game", r"E:\Epic\Third"),
        ]);
        let ids: Vec<String> = kept.iter().map(DetectedGame::id).collect();
        assert_eq!(ids, vec!["steam:1", "epic:y"]);
    }

    /// Diagnostic : affiche ce que le scan trouve réellement sur cette machine.
    /// `cargo test -- --ignored --nocapture prints_detected_games`
    #[test]
    #[ignore]
    fn prints_detected_games() {
        for game in scan_all() {
            println!(
                "{:8} | {} | {:?} | uri={:?} exe={:?} cover={:?} backdrop={:?}",
                game.platform.as_str(),
                game.title,
                game.install_path,
                game.launch_uri,
                game.executable,
                game.cover_url,
                game.backdrop_url
            );
        }
    }
}
