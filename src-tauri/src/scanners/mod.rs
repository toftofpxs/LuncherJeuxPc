//! Détection des jeux installés. Chaque scanner est en lecture seule et
//! renvoie simplement une liste vide si la plateforme n'est pas installée.

pub(crate) mod amd;
mod ea;
pub(crate) mod nvidia;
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
    let mut kept = dedupe(all);
    let others = graphics_software_games(&kept, nvidia::read(), amd::read());
    kept.extend(others);
    kept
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

/// Exécutables de launchers et d'outils que le logiciel de la carte
/// graphique peut prendre pour des jeux.
const NOT_GAMES: [&str; 12] = [
    "steam", "epicgameslauncher", "battle.net", "battlenet", "eadesktop", "origin", "upc", "ubisoftconnect",
    "rockstarservice", "launcher", "galaxyclient", "riotclientservices",
];

/// Dossiers de logiciels, jamais de jeux : `AppData` (clients et caches,
/// comme les processus de FiveM), Office, lecteurs, outils de création.
const NOT_APP_FOLDERS: [&str; 9] = [
    "\\appdata\\",
    "\\microsoft office\\",
    "\\windows media player\\",
    "\\windows\\",
    "\\python",
    "\\adobe\\",
    "\\maxon",
    "\\blender",
    "\\nvidia corporation\\",
];

/// Jeux installés hors des launchers reconnus (Riot, Battle.net, GOG,
/// jeux autonomes…), tels que les voient NVIDIA App et AMD Software. Un jeu
/// déjà trouvé par un launcher (même dossier, sous-dossier ou même titre)
/// n'est pas repris.
fn graphics_software_games(known: &[DetectedGame], nvidia: Vec<nvidia::NvidiaEntry>, amd: Vec<amd::AmdEntry>) -> Vec<DetectedGame> {
    let known_dirs: Vec<String> = known.iter().filter_map(|game| game.install_path.as_deref()).map(normalize_path).collect();
    let mut titles: HashSet<String> = known.iter().map(|game| normalize_title(&game.title)).collect();
    let mut dirs: Vec<String> = Vec::new();

    let candidates = nvidia
        .into_iter()
        .map(|entry| {
            let exe = entry.executable.clone().or_else(|| find_main_executable(&entry.install_dir));
            (entry.title, entry.install_dir, exe)
        })
        // AMD Software liste tout programme qui utilise la carte graphique
        // (Office, Python, lecteurs…), mais ne mesure des FPS que pour les
        // jeux : seules ces entrées sont reprises.
        .chain(amd.into_iter().filter(|entry| !entry.exe_path.is_empty() && entry.average_fps.is_some()).filter_map(|entry| {
            let exe = PathBuf::from(&entry.exe_path);
            let dir = exe.parent()?.to_path_buf();
            Some((entry.title, dir, exe.is_file().then_some(exe)))
        }));

    let mut found = Vec::new();
    for (title, dir, exe) in candidates {
        let Some(exe) = exe else { continue };
        let dir_key = normalize_path(&dir);
        let title_key = normalize_title(&title);
        let exe_name = exe.file_stem().map(|s| s.to_string_lossy().to_lowercase()).unwrap_or_default();
        let inside = |a: &str, b: &str| a == b || a.starts_with(&format!("{b}\\"));
        if title_key.is_empty()
            || dir.components().count() < 3 // racine d'un disque ou dossier trop général
            || dir_key.contains("\\windowsapps\\")
            || NOT_APP_FOLDERS.iter().any(|folder| dir_key.contains(folder))
            || NOT_GAMES.iter().any(|name| exe_name == *name)
            || titles.contains(&title_key)
            || known_dirs.iter().chain(dirs.iter()).any(|other| inside(&dir_key, other) || inside(other, &dir_key))
        {
            continue;
        }
        titles.insert(title_key.clone());
        dirs.push(dir_key);
        found.push(DetectedGame {
            platform: Platform::Other,
            platform_id: title_key,
            title,
            install_path: Some(dir),
            executable: Some(exe),
            launch_uri: None,
            cover_url: None,
            backdrop_url: None,
            size_bytes: None,
            version: None,
            last_updated: None,
        });
    }
    found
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

    #[test]
    fn adds_games_seen_only_by_graphics_software() {
        // Hors du dossier temporaire de Windows, qui est dans AppData (écarté).
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(format!("target/gh-gpu-games-{}", std::process::id()));
        let make = |relative: &str| {
            let path = root.join(relative);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(&path, b"MZ").unwrap();
            path
        };
        let deathloop = make("Games/Deathloop/Deathloop.exe");
        let steam_game = make("Steam/common/Some Game/Binaries/Win64/Game.exe");
        let valorant = make("Riot/VALORANT/live/VALORANT.exe");
        let launcher = make("Riot/Client/RiotClientServices.exe");
        let excel = make("Office/EXCEL.EXE");

        let known = vec![game(Platform::Steam, "1", "Some Game", root.join("Steam/common/Some Game").to_str().unwrap())];
        let nvidia = vec![
            nvidia::NvidiaEntry { title: "DEATHLOOP".into(), install_dir: root.join("Games/Deathloop"), executable: None },
            // Déjà connu de Steam (même dossier).
            nvidia::NvidiaEntry { title: "Some Game".into(), install_dir: root.join("Steam/common/Some Game"), executable: None },
        ];
        let amd_entry = |title: &str, exe: &Path| amd::AmdEntry {
            title: title.into(),
            exe_path: exe.to_string_lossy().into_owned(),
            steam_id: None,
            uplay_id: None,
            minutes: 10,
            average_fps: (title != "Microsoft Excel").then_some(60.0),
            last_launch: None,
        };
        let amd = vec![
            amd_entry("SomeGame", &steam_game),   // sous-dossier d'un jeu Steam
            amd_entry("VALORANT", &valorant),
            amd_entry("Riot Client", &launcher),  // launcher, pas un jeu
            amd_entry("Deathloop", &deathloop),   // déjà trouvé par NVIDIA
            amd_entry("Gone", &root.join("Gone/gone.exe")),
            amd_entry("Microsoft Excel", &excel), // logiciel : aucun FPS mesuré
        ];

        let found = graphics_software_games(&known, nvidia, amd);
        let ids: Vec<String> = found.iter().map(DetectedGame::id).collect();
        assert_eq!(ids, vec!["other:deathloop", "other:valorant"]);
        assert_eq!(found[0].executable.as_deref(), Some(deathloop.as_path()), "exécutable principal deviné");
        let _ = std::fs::remove_dir_all(root);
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
