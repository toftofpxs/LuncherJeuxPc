//! Mesure du temps de jeu par le launcher lui-même, pour les plateformes qui
//! ne l'exposent pas localement (tout sauf Steam). Après un lancement, on
//! surveille les processus : tant qu'un exécutable du dossier du jeu tourne,
//! le temps s'accumule en base.

use std::path::Path;
use std::thread;
use std::time::{Duration, Instant};

use sysinfo::{ProcessesToUpdate, System};
use tauri::{AppHandle, Emitter, Manager};

use crate::metadata::LIBRARY_UPDATED;
use crate::models::Game;
use crate::system::Tracked;
use crate::{db, notifications, AppState};

const POLL_INTERVAL: Duration = Duration::from_secs(10);
/// Délai laissé au launcher de la plateforme pour démarrer réellement le jeu.
const START_TIMEOUT: Duration = Duration::from_secs(240);
/// Nombre de relevés sans processus avant de considérer la session terminée
/// (certains jeux redémarrent brièvement entre leur lanceur et le jeu).
const MISSES_BEFORE_STOP: u32 = 2;
/// Sessions plus courtes : pas de notification (lancement raté, menu…).
const SESSION_NOTICE_MIN_SECONDS: i64 = 120;

pub fn track(app: AppHandle, game: Game, session: i64) {
    let target = Target::of(&game);
    if target.is_empty() {
        return;
    }
    // Un seul suivi par jeu à la fois.
    {
        let state = app.state::<AppState>();
        let mut tracking = state.tracking.lock().unwrap();
        if tracking.contains_key(&game.id) {
            return;
        }
        tracking.insert(
            game.id.clone(),
            Tracked { title: game.title.clone(), target: target.clone() },
        );
    }

    thread::spawn(move || {
        let seconds = watch(&app, &game.id, session, &target);
        let state = app.state::<AppState>();
        state.tracking.lock().unwrap().remove(&game.id);
        if seconds >= SESSION_NOTICE_MIN_SECONDS {
            notifications::session_ended(&app, &game, seconds);
        }
        let _ = app.emit(LIBRARY_UPDATED, ());
    });
}

/// Intervalle de recherche des jeux lancés hors du Hub.
const DISCOVERY_INTERVAL: Duration = Duration::from_secs(20);

/// Jeux lancés hors du Hub (depuis Steam, un raccourci, NVIDIA App…) : leur
/// session est ouverte et chronométrée comme un lancement depuis le Hub, et
/// analysée si l'analyse automatique est activée. C'est la source du temps
/// de jeu et des FPS sur un PC sans AMD Software (NVIDIA, Intel).
pub fn spawn_discovery(app: AppHandle) {
    thread::spawn(move || loop {
        thread::sleep(DISCOVERY_INTERVAL);
        let state = app.state::<AppState>();
        let Ok(games) = db::list_games(&state.db.lock().unwrap()) else { continue };
        for running in running_processes(&games) {
            let already = state.tracking.lock().unwrap().contains_key(&running.id)
                || state.launches.lock().unwrap().get(&running.id).is_some_and(|at| at.elapsed() < START_TIMEOUT);
            if already {
                continue;
            }
            let Some(game) = games.iter().find(|game| game.id == running.id).cloned() else { continue };
            let Ok(session) = db::record_launch(&state.db.lock().unwrap(), &game.id) else { continue };
            crate::perf::on_launch(&app, &game);
            track(app.clone(), game, session);
            let _ = app.emit(LIBRARY_UPDATED, ());
        }
    });
}

/// Surveille la session ; renvoie le temps de jeu mesuré, en secondes.
fn watch(app: &AppHandle, id: &str, session: i64, target: &Target) -> i64 {
    let mut system = System::new();
    let mut total = 0;
    let launched = Instant::now();
    let mut running = false;
    let mut misses = 0;

    loop {
        thread::sleep(POLL_INTERVAL);
        system.refresh_processes(ProcessesToUpdate::All, true);
        let found = system.processes().values().any(|process| {
            target.matches(process.exe(), &process.name().to_string_lossy())
        });

        if found {
            if running {
                let state = app.state::<AppState>();
                let conn = state.db.lock().unwrap();
                let _ = db::add_tracked_seconds(&conn, id, session, POLL_INTERVAL.as_secs() as i64);
                total += POLL_INTERVAL.as_secs() as i64;
            }
            running = true;
            misses = 0;
        } else if running {
            misses += 1;
            if misses >= MISSES_BEFORE_STOP {
                return total;
            }
        } else if launched.elapsed() > START_TIMEOUT {
            return total;
        }
    }
}

/// Relevé des processus réutilisé d'un appel à l'autre (les chemins des
/// exécutables ne sont lus qu'une fois par processus).
static PROCESSES: std::sync::Mutex<Option<System>> = std::sync::Mutex::new(None);

pub(crate) const HELPERS: [&str; 4] = ["CrashReportClient.exe", "UnityCrashHandler64.exe", "UnityCrashHandler32.exe", "crashpad_handler.exe"];

/// Jeux de la bibliothèque dont un processus tourne, qu'ils aient été lancés
/// depuis le Hub ou non.
pub fn running_ids(games: &[Game]) -> Vec<String> {
    running_processes(games).into_iter().map(|running| running.id).collect()
}

/// Processus d'un jeu en cours (Quick Menu : durée de session, fenêtre,
/// fermeture, volume).
#[derive(Debug, Clone)]
pub struct RunningGame {
    pub id: String,
    /// (pid, démarrage en secondes Unix).
    pub processes: Vec<(u32, u64)>,
}

impl RunningGame {
    /// Démarrage du plus ancien processus du jeu.
    pub fn started_at(&self) -> Option<u64> {
        self.processes.iter().map(|(_, start)| *start).filter(|start| *start > 0).min()
    }

    pub fn pids(&self) -> Vec<u32> {
        self.processes.iter().map(|(pid, _)| *pid).collect()
    }
}

/// Même reconnaissance que `running_ids`, avec les processus de chaque jeu,
/// dans l'ordre de la bibliothèque.
pub fn running_processes(games: &[Game]) -> Vec<RunningGame> {
    use sysinfo::{ProcessRefreshKind, UpdateKind};
    let mut guard = PROCESSES.lock().unwrap();
    let system = guard.get_or_insert_with(System::new);
    system.refresh_processes_specifics(
        ProcessesToUpdate::All,
        true,
        ProcessRefreshKind::nothing().with_exe(UpdateKind::OnlyIfNotSet),
    );
    // Dossiers trop génériques (racine d'un disque) : jamais pris pour un jeu.
    let targets: Vec<_> = games
        .iter()
        .map(|game| (game, Target::of(game)))
        .filter(|(_, target)| !target.is_empty() && target.install_dir.as_deref().is_none_or(|dir| dir.len() > 4))
        .collect();
    let mut found: Vec<Vec<(u32, u64)>> = vec![Vec::new(); targets.len()];
    for (pid, process) in system.processes() {
        let name = process.name().to_string_lossy();
        // Rapporteurs de plantage : ils survivent parfois au jeu.
        if HELPERS.iter().any(|helper| name.eq_ignore_ascii_case(helper)) {
            continue;
        }
        for (index, (_, target)) in targets.iter().enumerate() {
            if target.matches(process.exe(), &name) {
                found[index].push((pid.as_u32(), process.start_time()));
            }
        }
    }
    targets
        .iter()
        .zip(found)
        .filter(|(_, processes)| !processes.is_empty())
        .map(|((game, _), processes)| RunningGame { id: game.id.clone(), processes })
        .collect()
}

/// Un des processus nommés tourne (liste relevée par le dernier
/// `running_processes`).
pub fn any_running(names: &[&str]) -> bool {
    let guard = PROCESSES.lock().unwrap();
    guard.as_ref().is_some_and(|system| {
        system.processes().values().any(|process| {
            let name = process.name().to_string_lossy();
            names.iter().any(|candidate| name.eq_ignore_ascii_case(candidate))
        })
    })
}

/// Ce qui permet de reconnaître les processus d'un jeu.
#[derive(Clone)]
pub struct Target {
    /// Dossier d'installation normalisé, terminé par `\`.
    install_dir: Option<String>,
    /// Nom de l'exécutable, utilisé quand Windows refuse de donner le chemin
    /// d'un processus (jeux protégés par un anti-triche).
    exe_name: Option<String>,
}

impl Target {
    pub fn of(game: &Game) -> Self {
        Target {
            install_dir: game
                .install_path
                .as_deref()
                .map(|dir| format!("{}\\", normalize(dir))),
            exe_name: game.executable.as_deref().and_then(|exe| {
                Path::new(exe)
                    .file_name()
                    .map(|name| name.to_string_lossy().to_lowercase())
            }),
        }
    }

    pub fn is_empty(&self) -> bool {
        self.install_dir.is_none() && self.exe_name.is_none()
    }

    pub fn matches(&self, exe: Option<&Path>, name: &str) -> bool {
        match exe {
            Some(path) => {
                let path = normalize(&path.to_string_lossy());
                if self.install_dir.as_deref().is_some_and(|dir| path.starts_with(dir)) {
                    return true;
                }
                // Jeu lancé hors de son dossier enregistré : jeux Xbox / Game
                // Pass installés sur un autre disque (le registre indique
                // WindowsApps, le processus tourne depuis D:\…\Content). Le
                // nom de l'exécutable suffit alors, s'il est assez distinctif.
                self.exe_name.as_deref().is_some_and(|exe| {
                    path.rsplit('\\').next() == Some(exe)
                        && (self.install_dir.is_none() || !GENERIC_EXE_NAMES.contains(&exe))
                })
            }
            None => self.exe_name.as_deref() == Some(name.to_lowercase().as_str()),
        }
    }
}

/// Noms d'exécutables partagés par trop de jeux pour identifier l'un d'eux
/// hors de son dossier.
const GENERIC_EXE_NAMES: [&str; 14] = [
    "game.exe", "launcher.exe", "start.exe", "play.exe", "client.exe", "main.exe", "app.exe",
    "setup.exe", "javaw.exe", "java.exe", "unitycrashhandler64.exe", "ue4game.exe", "shipping.exe", "gamelaunchhelper.exe",
];

fn normalize(path: &str) -> String {
    path.replace('/', "\\").trim_end_matches('\\').to_lowercase()
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::Target;

    #[test]
    fn matches_xbox_games_installed_on_another_drive() {
        let target = Target {
            install_dir: Some("c:\\program files\\windowsapps\\microsoft.minecraftuwp_1.26_x64__8wekyb3d8bbwe\\".into()),
            exe_name: Some("minecraft.windows.exe".into()),
        };
        assert!(target.matches(
            Some(Path::new("D:\\Among Us\\Minecraft for Windows\\Content\\Minecraft.Windows.exe")),
            "Minecraft.Windows.exe"
        ));
        assert!(!target.matches(Some(Path::new("D:\\Other\\Minecraft.Windows.exe.bak")), "x"));
    }

    #[test]
    fn matches_processes_inside_the_install_folder() {
        let target = Target {
            install_dir: Some("c:\\games\\some game\\".into()),
            exe_name: Some("game.exe".into()),
        };
        assert!(target.matches(Some(Path::new("C:/Games/Some Game/bin/Game.exe")), "Game.exe"));
        assert!(!target.matches(Some(Path::new("C:\\Games\\Some Game 2\\game.exe")), "game.exe"));
        // Chemin illisible : on se rabat sur le nom de l'exécutable.
        assert!(target.matches(None, "GAME.EXE"));
        assert!(!target.matches(None, "other.exe"));
    }
}

/// `cargo test -- --ignored --nocapture prints_running_games` : jeux de la
/// bibliothèque locale actuellement en cours (lecture seule).
#[cfg(test)]
#[test]
#[ignore]
fn prints_running_games() {
    let path = std::path::Path::new(&std::env::var("APPDATA").unwrap()).join("com.gaminghub.launcher").join("library.db");
    let conn = rusqlite::Connection::open(path).unwrap();
    let games = db::list_games(&conn).unwrap();
    let start = Instant::now();
    println!("{} jeux, en cours : {:?} ({:?})", games.len(), running_ids(&games), start.elapsed());
    let start = Instant::now();
    println!("second relevé : {:?} ({:?})", running_ids(&games), start.elapsed());
}
