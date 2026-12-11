//! Détection et suivi des mises à jour des jeux installés.
//!
//! Le Hub ne télécharge rien et ne modifie aucun fichier de jeu ni aucun
//! manifest : il lit l'état que chaque launcher officiel écrit sur le disque,
//! et peut seulement demander à ce launcher de s'en charger (ouverture de sa
//! file de téléchargement). Une mise à jour n'est dite « terminée » que
//! lorsque le launcher l'a confirmé dans ses propres fichiers.
//!
//! Aucune requête réseau : toutes les vérifications sont locales.

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, State};

use crate::db::{self, NewNotification};
use crate::error::{AppError, AppResult};
use crate::models::Game;
use crate::scanners::steam::quoted_tokens;
use crate::{launcher, notifications, AppState};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum UpdateStatus {
    UpToDate,
    Available,
    /// Demandée au launcher, qui ne l'a pas encore commencée.
    Pending,
    Downloading,
    Installing,
    /// Confirmée par le launcher (récemment).
    Done,
    Failed,
    /// Le launcher attend une action de l'utilisateur.
    ActionRequired,
    /// La plateforme ne permet pas de savoir s'il existe une mise à jour.
    Unavailable,
}

impl UpdateStatus {
    fn as_str(self) -> &'static str {
        match self {
            UpdateStatus::UpToDate => "up_to_date",
            UpdateStatus::Available => "available",
            UpdateStatus::Pending => "pending",
            UpdateStatus::Downloading => "downloading",
            UpdateStatus::Installing => "installing",
            UpdateStatus::Done => "done",
            UpdateStatus::Failed => "failed",
            UpdateStatus::ActionRequired => "action_required",
            UpdateStatus::Unavailable => "unavailable",
        }
    }

    fn parse(value: &str) -> Option<Self> {
        Some(match value {
            "up_to_date" => UpdateStatus::UpToDate,
            "available" => UpdateStatus::Available,
            "pending" => UpdateStatus::Pending,
            "downloading" => UpdateStatus::Downloading,
            "installing" => UpdateStatus::Installing,
            "done" => UpdateStatus::Done,
            "failed" => UpdateStatus::Failed,
            "action_required" => UpdateStatus::ActionRequired,
            "unavailable" => UpdateStatus::Unavailable,
            _ => return None,
        })
    }

    fn is_active(self) -> bool {
        matches!(self, UpdateStatus::Pending | UpdateStatus::Downloading | UpdateStatus::Installing)
    }
}

/// Ce que le Hub peut faire pour un jeu.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum UpdateAction {
    /// Demander la mise à jour au launcher (qui l'exécute lui-même).
    Request,
    /// Seulement ouvrir le launcher : il gère ses mises à jour seul.
    OpenLauncher,
    None,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub game_id: String,
    pub status: UpdateStatus,
    pub installed_version: Option<String>,
    pub available_version: Option<String>,
    /// Avancement 0–1, quand le launcher le publie.
    pub progress: Option<f64>,
    pub detail: Option<String>,
    pub action: UpdateAction,
    /// Le launcher sait déclencher la mise à jour sur demande (mise à jour
    /// automatique possible).
    pub can_auto: bool,
    pub checked_at: i64,
}

/* ---------------------------------------------------------------- */
/* Détection, plateforme par plateforme (lecture seule)               */
/* ---------------------------------------------------------------- */

/// Constat brut, avant prise en compte de l'historique.
#[derive(Debug, PartialEq)]
struct Observed {
    status: UpdateStatus,
    installed: Option<String>,
    available: Option<String>,
    progress: Option<f64>,
    detail: Option<String>,
}

impl Observed {
    fn unavailable(detail: &str, installed: Option<String>) -> Self {
        Observed { status: UpdateStatus::Unavailable, installed, available: None, progress: None, detail: Some(detail.into()) }
    }
}

// Indicateurs `StateFlags` des manifests Steam (EAppState).
const STEAM_UPDATE_REQUIRED: u64 = 2;
const STEAM_FULLY_INSTALLED: u64 = 4;
const STEAM_FILES_MISSING: u64 = 32;
const STEAM_FILES_CORRUPT: u64 = 128;
const STEAM_UPDATE_RUNNING: u64 = 256;
const STEAM_UPDATE_PAUSED: u64 = 512;
const STEAM_UPDATE_STARTED: u64 = 1024;
const STEAM_VALIDATING: u64 = 131_072;
const STEAM_PREALLOCATING: u64 = 524_288;
const STEAM_DOWNLOADING: u64 = 1_048_576;
const STEAM_STAGING: u64 = 2_097_152;
const STEAM_COMMITTING: u64 = 4_194_304;

/// Interprète un manifest `appmanifest_<appid>.acf`, tel que le client
/// Steam le tient à jour (il vérifie lui-même les nouvelles versions).
fn steam_observe(content: &str) -> Observed {
    let mut values: HashMap<String, String> = HashMap::new();
    for line in content.lines() {
        let tokens = quoted_tokens(line);
        if tokens.len() == 2 {
            // Première occurrence : les blocs imbriqués réutilisent ces clés.
            values.entry(tokens[0].to_ascii_lowercase()).or_insert_with(|| tokens[1].clone());
        }
    }
    let number = |key: &str| values.get(key).and_then(|v| v.parse::<u64>().ok()).unwrap_or(0);
    let flags = number("stateflags");
    let build = number("buildid");
    let target = number("targetbuildid");
    let installed = (build > 0).then(|| format!("Build {build}"));
    let available = (target > 0 && target != build).then(|| format!("Build {target}"));
    let ratio = |done: &str, total: &str| {
        let total = number(total);
        (total > 0).then(|| (number(done) as f64 / total as f64).clamp(0.0, 1.0))
    };
    let observed = |status, progress, detail: Option<&str>| Observed {
        status,
        installed: installed.clone(),
        available: available.clone(),
        progress,
        detail: detail.map(str::to_string),
    };

    if flags & (STEAM_FILES_MISSING | STEAM_FILES_CORRUPT) != 0 {
        return observed(
            UpdateStatus::Failed,
            None,
            Some("Steam signale des fichiers manquants ou corrompus : vérifiez l'intégrité du jeu dans Steam."),
        );
    }
    if flags & STEAM_UPDATE_PAUSED != 0 {
        return observed(UpdateStatus::ActionRequired, ratio("bytesdownloaded", "bytestodownload"), Some("Mise à jour en pause dans Steam."));
    }
    if flags & (STEAM_STAGING | STEAM_COMMITTING | STEAM_VALIDATING) != 0 {
        return observed(UpdateStatus::Installing, ratio("bytesstaged", "bytestostage"), Some("Steam installe la mise à jour."));
    }
    if flags & (STEAM_DOWNLOADING | STEAM_PREALLOCATING | STEAM_UPDATE_RUNNING) != 0 {
        return observed(UpdateStatus::Downloading, ratio("bytesdownloaded", "bytestodownload"), Some("Steam télécharge la mise à jour."));
    }
    // Commencée mais plus en cours (Steam fermé, téléchargement interrompu
    // ou mis en file) : Steam la reprendra quand on l'ouvrira.
    if flags & STEAM_UPDATE_STARTED != 0 {
        return observed(
            UpdateStatus::ActionRequired,
            ratio("bytesdownloaded", "bytestodownload"),
            Some("Mise à jour commencée puis interrompue : ouvrez Steam pour la reprendre."),
        );
    }
    if flags & STEAM_UPDATE_REQUIRED != 0 || available.is_some() {
        return observed(UpdateStatus::Available, None, Some("Signalée par le client Steam."));
    }
    if flags & STEAM_FULLY_INSTALLED != 0 {
        return observed(UpdateStatus::UpToDate, None, Some("À jour d'après le client Steam (dernière vérification de Steam)."));
    }
    observed(UpdateStatus::Unavailable, None, Some("État du jeu illisible dans le manifest Steam."))
}

fn steam_manifest(game: &Game) -> Option<PathBuf> {
    // <bibliothèque>\steamapps\common\<jeu> → <bibliothèque>\steamapps\appmanifest_<appid>.acf
    let steamapps = Path::new(game.install_path.as_deref()?).parent()?.parent()?;
    Some(steamapps.join(format!("appmanifest_{}.acf", game.platform_id)))
}

/// Octets d'un transfert Steam tels que le manifest les publie.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct SteamTransfer {
    pub downloaded: u64,
    pub to_download: u64,
    pub staged: u64,
    pub to_stage: u64,
}

pub(crate) fn steam_transfer_of(content: &str) -> SteamTransfer {
    let mut values: HashMap<String, u64> = HashMap::new();
    for line in content.lines() {
        let tokens = quoted_tokens(line);
        if tokens.len() == 2 {
            if let Ok(number) = tokens[1].parse::<u64>() {
                values.entry(tokens[0].to_ascii_lowercase()).or_insert(number);
            }
        }
    }
    let get = |key: &str| values.get(key).copied().unwrap_or(0);
    SteamTransfer {
        downloaded: get("bytesdownloaded"),
        to_download: get("bytestodownload"),
        staged: get("bytesstaged"),
        to_stage: get("bytestostage"),
    }
}

/// Quick Menu : octets du téléchargement en cours d'un jeu Steam.
pub(crate) fn steam_transfer(game: &Game) -> Option<SteamTransfer> {
    if game.platform != "steam" {
        return None;
    }
    let content = fs::read_to_string(steam_manifest(game)?).ok()?;
    Some(steam_transfer_of(&content))
}

fn epic_manifests_dir() -> PathBuf {
    std::env::var_os("PROGRAMDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("C:\\ProgramData"))
        .join("Epic\\EpicGamesLauncher\\Data\\Manifests")
}

/// Manifest Epic du jeu dans `dir` (`AppName` égal à `app_name`).
fn epic_item(dir: &Path, app_name: &str) -> Option<Value> {
    fs::read_dir(dir).ok()?.flatten().find_map(|entry| {
        if !entry.path().extension().is_some_and(|ext| ext == "item") {
            return None;
        }
        let item: Value = serde_json::from_str(&fs::read_to_string(entry.path()).ok()?).ok()?;
        (item.get("AppName").and_then(Value::as_str) == Some(app_name)).then_some(item)
    })
}

/// Epic ne publie pas localement la dernière version disponible : on ne
/// voit qu'une mise à jour déjà prise en charge par le launcher (manifest
/// déplacé dans `Pending`, installation marquée incomplète).
fn epic_observe(pending: Option<&Value>, main: Option<&Value>, installed: Option<String>) -> Observed {
    let version = |item: &Value| {
        item.get("AppVersionString").and_then(Value::as_str).filter(|v| !v.is_empty()).map(crate::scanners::epic::readable_version)
    };
    if let Some(item) = pending {
        return Observed {
            status: UpdateStatus::Downloading,
            installed,
            available: version(item),
            progress: None,
            detail: Some("Mise à jour en cours dans Epic Games Launcher.".into()),
        };
    }
    if let Some(item) = main.filter(|item| item.get("bIsIncompleteInstall").and_then(Value::as_bool) == Some(true)) {
        return Observed {
            status: UpdateStatus::Installing,
            installed,
            available: version(item),
            progress: None,
            detail: Some("Installation inachevée : Epic Games Launcher la reprendra.".into()),
        };
    }
    Observed::unavailable(
        "Epic Games Launcher ne publie pas localement les versions disponibles : il applique ses mises à jour lui-même.",
        main.and_then(version).or(installed),
    )
}

fn observe(game: &Game) -> Observed {
    let installed = game.installed_version.clone();
    match game.platform.as_str() {
        "steam" => match steam_manifest(game).and_then(|path| fs::read_to_string(path).ok()) {
            Some(content) => steam_observe(&content),
            None => Observed::unavailable("Manifest Steam introuvable.", installed),
        },
        "epic" => {
            let dir = epic_manifests_dir();
            let pending = epic_item(&dir.join("Pending"), &game.platform_id);
            let main = epic_item(&dir, &game.platform_id);
            epic_observe(pending.as_ref(), main.as_ref(), installed)
        }
        "xbox" => Observed::unavailable(
            "Le Microsoft Store et l'app Xbox gèrent leurs mises à jour ; Windows n'expose pas leur disponibilité aux autres applications.",
            installed,
        ),
        "ubisoft" => Observed::unavailable("Ubisoft Connect n'expose pas localement les versions disponibles.", installed),
        "ea" => Observed::unavailable("EA app n'expose pas localement les versions disponibles.", installed),
        "rockstar" => Observed::unavailable(
            "Rockstar Games Launcher n'expose pas localement les versions disponibles.",
            installed,
        ),
        "other" => Observed::unavailable("Jeu installé hors launcher : aucune source de mise à jour connue.", installed),
        _ => Observed::unavailable("Jeu ajouté à la main : aucune source de mise à jour configurée.", installed),
    }
}

fn action_for(platform: &str) -> UpdateAction {
    match platform {
        "steam" => UpdateAction::Request,
        "epic" | "xbox" | "ubisoft" | "ea" | "rockstar" => UpdateAction::OpenLauncher,
        _ => UpdateAction::None,
    }
}

/* ---------------------------------------------------------------- */
/* Historique et transitions                                          */
/* ---------------------------------------------------------------- */

/// Une demande au launcher restée sans effet au-delà : intervention nécessaire.
const REQUEST_TIMEOUT_SECS: i64 = 20 * 60;
/// Une seconde demande pour la même version est refusée pendant ce délai.
const REQUEST_COOLDOWN_SECS: i64 = 10 * 60;
/// Durée d'affichage de « Terminé » après confirmation du launcher.
const DONE_VISIBLE_SECS: i64 = 6 * 3600;

#[derive(Debug, Default, Clone)]
struct Stored {
    status: Option<UpdateStatus>,
    available: Option<String>,
    requested_at: Option<i64>,
    requested_version: Option<String>,
    completed_at: Option<i64>,
}

fn load(conn: &Connection, id: &str) -> AppResult<Stored> {
    Ok(conn
        .query_row(
            "SELECT status, available_version, requested_at, requested_version, completed_at
             FROM update_state WHERE game_id = ?1",
            [id],
            |row| {
                Ok(Stored {
                    status: row.get::<_, String>(0).ok().as_deref().and_then(UpdateStatus::parse),
                    available: row.get(1)?,
                    requested_at: row.get(2)?,
                    requested_version: row.get(3)?,
                    completed_at: row.get(4)?,
                })
            },
        )
        .optional()?
        .unwrap_or_default())
}

fn save(conn: &Connection, info: &UpdateInfo, stored: &Stored) -> AppResult<()> {
    conn.execute(
        "INSERT INTO update_state (game_id, status, installed_version, available_version, progress, detail,
                                   checked_at, requested_at, requested_version, completed_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
         ON CONFLICT(game_id) DO UPDATE SET
            status = excluded.status, installed_version = excluded.installed_version,
            available_version = excluded.available_version, progress = excluded.progress,
            detail = excluded.detail, checked_at = excluded.checked_at,
            requested_at = excluded.requested_at, requested_version = excluded.requested_version,
            completed_at = excluded.completed_at",
        params![
            info.game_id,
            info.status.as_str(),
            info.installed_version,
            info.available_version,
            info.progress,
            info.detail,
            info.checked_at,
            stored.requested_at,
            stored.requested_version,
            stored.completed_at,
        ],
    )?;
    Ok(())
}

/// Notification à émettre pour une transition (titre, corps, clé de dédoublonnage).
type Event = (String, String, String);

/// Combine le constat du moment et l'historique : statut final, nouvel
/// historique et événements à notifier. Fonction pure (testée).
fn resolve(game: &Game, observed: Observed, mut stored: Stored, now: i64) -> (UpdateInfo, Stored, Vec<Event>) {
    let previous = stored.status;
    let was_active = previous.is_some_and(UpdateStatus::is_active) || stored.requested_at.is_some();
    let mut status = observed.status;
    let mut detail = observed.detail;
    let mut events = Vec::new();
    let version_key = observed.available.clone().or_else(|| observed.installed.clone()).unwrap_or_default();

    match status {
        UpdateStatus::Available | UpdateStatus::ActionRequired => {
            if let Some(requested) = stored.requested_at {
                if now - requested < REQUEST_TIMEOUT_SECS {
                    status = UpdateStatus::Pending;
                    detail = Some("Demandée au launcher, en attente de son démarrage.".into());
                } else {
                    status = UpdateStatus::ActionRequired;
                    detail = Some("Le launcher n'a pas démarré la mise à jour : ouvrez-le pour la lancer.".into());
                }
            }
            if !matches!(previous, Some(UpdateStatus::Available | UpdateStatus::ActionRequired)) && !was_active {
                events.push((
                    format!("Mise à jour disponible : {}", game.title),
                    observed.available.clone().map_or_else(
                        || "Signalée par le launcher.".to_string(),
                        |v| format!("Nouvelle version : {v}"),
                    ),
                    format!("update-available:{}:{version_key}", game.id),
                ));
            }
        }
        UpdateStatus::Downloading | UpdateStatus::Installing => {
            if !previous.is_some_and(|p| matches!(p, UpdateStatus::Downloading | UpdateStatus::Installing)) {
                events.push((
                    format!("Téléchargement démarré : {}", game.title),
                    "La mise à jour est prise en charge par le launcher.".into(),
                    format!("update-started:{}:{version_key}", game.id),
                ));
            }
        }
        UpdateStatus::Failed => {
            if previous != Some(UpdateStatus::Failed) {
                events.push((
                    format!("Mise à jour échouée : {}", game.title),
                    detail.clone().unwrap_or_default(),
                    format!("update-failed:{}:{version_key}", game.id),
                ));
            }
            stored.requested_at = None;
        }
        UpdateStatus::UpToDate | UpdateStatus::Unavailable => {
            // Fin d'une mise à jour suivie : confirmée par le launcher (Steam :
            // build installé = build visé ; Epic : manifest sorti de `Pending`).
            if was_active && previous != Some(UpdateStatus::Failed) {
                stored.completed_at = Some(now);
                let installed = observed.installed.clone().unwrap_or_default();
                events.push((
                    format!("{} a été mis à jour", game.title),
                    if installed.is_empty() { "Mise à jour confirmée par le launcher.".into() } else { format!("Version {installed}") },
                    // Même clé que la notification d'analyse (`update:<id>:<version>`).
                    format!("update:{}:{installed}", game.id),
                ));
            }
            stored.requested_at = None;
            stored.requested_version = None;
            if stored.completed_at.is_some_and(|at| now - at < DONE_VISIBLE_SECS) {
                status = UpdateStatus::Done;
                detail = Some("Mise à jour confirmée par le launcher.".into());
            }
        }
        _ => {}
    }

    stored.status = Some(status);
    stored.available = observed.available.clone();
    let action = action_for(&game.platform);
    let info = UpdateInfo {
        game_id: game.id.clone(),
        status,
        installed_version: observed.installed,
        available_version: observed.available,
        progress: observed.progress,
        detail,
        action,
        can_auto: action == UpdateAction::Request,
        checked_at: now,
    };
    (info, stored, events)
}

fn check(app: &AppHandle, conn: &Connection, game: &Game) -> AppResult<UpdateInfo> {
    let stored = load(conn, &game.id)?;
    let (info, stored, events) = resolve(game, observe(game), stored, db::now());
    save(conn, &info, &stored)?;
    for (title, body, dedupe) in events {
        notifications::push(
            app,
            conn,
            &NewNotification {
                kind: "update",
                title,
                body: Some(body).filter(|b| !b.is_empty()),
                game_id: Some(game.id.clone()),
                url: None,
                dedupe: Some(dedupe),
                created_at: None,
            },
        );
    }
    Ok(info)
}

/* ---------------------------------------------------------------- */
/* Demande au launcher officiel                                       */
/* ---------------------------------------------------------------- */

/// Dernière ouverture de chaque launcher : une seule par vague de demandes.
static LAUNCHER_OPENED: Mutex<Option<HashMap<String, Instant>>> = Mutex::new(None);
const LAUNCHER_DEBOUNCE: Duration = Duration::from_secs(60);

fn registry_exe(key: &str, value: &str, file: Option<&str>) -> Option<PathBuf> {
    use winreg::enums::HKEY_LOCAL_MACHINE;
    let raw: String = winreg::RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey(key).ok()?.get_value(value).ok()?;
    let path = match file {
        Some(file) => PathBuf::from(raw).join(file),
        None => PathBuf::from(raw),
    };
    path.is_file().then_some(path)
}

/// Ouvre la page de téléchargements du launcher (ou le launcher lui-même).
fn open_launcher(platform: &str) -> AppResult<()> {
    let uri = match platform {
        "steam" => Some("steam://open/downloads"),
        "epic" => Some("com.epicgames.launcher://store/library"),
        "xbox" => Some("ms-windows-store://downloadsandupdates"),
        "ubisoft" => Some("uplay://"),
        _ => None,
    };
    let result = if let Some(uri) = uri {
        launcher::shell_open(uri).map_err(|e| e.to_string())
    } else {
        let exe = match platform {
            "ea" => registry_exe("SOFTWARE\\Electronic Arts\\EA Desktop", "DesktopAppPath", None)
                .or_else(|| registry_exe("SOFTWARE\\Electronic Arts\\EA Desktop", "ClientPath", None)),
            "rockstar" => registry_exe("SOFTWARE\\WOW6432Node\\Rockstar Games\\Launcher", "InstallFolder", Some("Launcher.exe")),
            _ => None,
        };
        match exe {
            Some(exe) => Command::new(exe).spawn().map(|_| ()).map_err(|e| e.to_string()),
            None => Err("launcher introuvable".into()),
        }
    };
    result.map_err(|e| AppError::msg(format!("Impossible d'ouvrir le launcher ({e}). Ouvrez-le manuellement.")))
}

/* ---------------------------------------------------------------- */
/* Commandes                                                          */
/* ---------------------------------------------------------------- */

/// Derniers états connus (affichage immédiat, sans nouvelle vérification).
#[tauri::command]
pub fn get_update_states(state: State<'_, AppState>) -> AppResult<Vec<UpdateInfo>> {
    let conn = state.db.lock().unwrap();
    let mut stmt = conn.prepare(
        "SELECT u.game_id, u.status, u.installed_version, u.available_version, u.progress, u.detail, u.checked_at, g.platform
         FROM update_state u JOIN games g ON g.id = u.game_id",
    )?;
    let rows = stmt.query_map([], |row| {
        let platform: String = row.get(7)?;
        let action = action_for(&platform);
        Ok(UpdateInfo {
            game_id: row.get(0)?,
            status: UpdateStatus::parse(&row.get::<_, String>(1)?).unwrap_or(UpdateStatus::Unavailable),
            installed_version: row.get(2)?,
            available_version: row.get(3)?,
            progress: row.get(4)?,
            detail: row.get(5)?,
            action,
            can_auto: action == UpdateAction::Request,
            checked_at: row.get(6)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// Vérifie un jeu (lecture locale des fichiers du launcher).
#[tauri::command(async)]
pub fn check_game_update(app: AppHandle, state: State<'_, AppState>, id: String) -> AppResult<UpdateInfo> {
    let conn = state.db.lock().unwrap();
    let game = db::get_game(&conn, &id)?.ok_or_else(|| AppError::msg("Jeu introuvable dans la bibliothèque."))?;
    check(&app, &conn, &game)
}

/// Demande la mise à jour au launcher officiel, une seule fois par version.
#[tauri::command(async)]
pub fn request_game_update(app: AppHandle, state: State<'_, AppState>, id: String) -> AppResult<UpdateInfo> {
    let game = db::get_game(&state.db.lock().unwrap(), &id)?
        .ok_or_else(|| AppError::msg("Jeu introuvable dans la bibliothèque."))?;
    let action = action_for(&game.platform);
    if action == UpdateAction::None {
        return Err(AppError::msg("Aucun launcher ne gère les mises à jour de ce jeu."));
    }
    let current = check(&app, &state.db.lock().unwrap(), &game)?;
    if action == UpdateAction::Request {
        if matches!(current.status, UpdateStatus::Downloading | UpdateStatus::Installing) {
            return Err(AppError::msg("La mise à jour est déjà en cours dans le launcher."));
        }
        let stored = load(&state.db.lock().unwrap(), &id)?;
        let recent = stored.requested_at.is_some_and(|at| db::now() - at < REQUEST_COOLDOWN_SECS);
        if recent && stored.requested_version == current.available_version {
            return Err(AppError::msg("Mise à jour déjà demandée au launcher : patientez quelques minutes."));
        }
    }

    // Un launcher n'est ouvert qu'une fois par vague (plusieurs jeux Steam → une seule fenêtre).
    let should_open = {
        let mut opened = LAUNCHER_OPENED.lock().unwrap();
        let map = opened.get_or_insert_with(HashMap::new);
        let fresh = map.get(&game.platform).is_none_or(|at| at.elapsed() > LAUNCHER_DEBOUNCE);
        if fresh {
            map.insert(game.platform.clone(), Instant::now());
        }
        fresh
    };
    if should_open {
        if let Err(error) = open_launcher(&game.platform) {
            LAUNCHER_OPENED.lock().unwrap().get_or_insert_with(HashMap::new).remove(&game.platform);
            return Err(error);
        }
    }
    if action != UpdateAction::Request || !matches!(current.status, UpdateStatus::Available | UpdateStatus::ActionRequired) {
        return Ok(current);
    }
    let conn = state.db.lock().unwrap();
    let mut stored = load(&conn, &id)?;
    stored.requested_at = Some(db::now());
    stored.requested_version = current.available_version.clone();
    stored.status = Some(UpdateStatus::Available);
    save(&conn, &current, &stored)?;
    check(&app, &conn, &game)
}

/// Fin d'une vague de mises à jour suivies par le Hub.
#[tauri::command]
pub fn notify_updates_finished(app: AppHandle, state: State<'_, AppState>, count: u32) {
    let conn = state.db.lock().unwrap();
    notifications::push(
        &app,
        &conn,
        &NewNotification {
            kind: "update",
            title: "Toutes les mises à jour sont terminées".into(),
            body: Some(format!("{count} jeu{} mis à jour par les launchers.", if count > 1 { "x" } else { "" })),
            game_id: None,
            url: None,
            dedupe: None,
            created_at: None,
        },
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    fn game(platform: &str) -> Game {
        Game {
            id: format!("{platform}:1"),
            title: "Jeu".into(),
            platform: platform.into(),
            platform_id: "1".into(),
            install_path: None,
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

    fn acf(flags: u64, build: u64, target: u64) -> String {
        format!(
            "\"AppState\"\n{{\n\t\"appid\"\t\t\"1\"\n\t\"StateFlags\"\t\t\"{flags}\"\n\t\"buildid\"\t\t\"{build}\"\n\t\"TargetBuildID\"\t\t\"{target}\"\n\t\"BytesToDownload\"\t\t\"200\"\n\t\"BytesDownloaded\"\t\t\"50\"\n}}"
        )
    }

    #[test]
    fn steam_states() {
        assert_eq!(steam_observe(&acf(4, 10, 10)).status, UpdateStatus::UpToDate);
        let available = steam_observe(&acf(6, 10, 12));
        assert_eq!(available.status, UpdateStatus::Available);
        assert_eq!(available.available.as_deref(), Some("Build 12"));
        let downloading = steam_observe(&acf(1_048_576 | 256 | 1024 | 2, 10, 12));
        assert_eq!(downloading.status, UpdateStatus::Downloading);
        assert_eq!(downloading.progress, Some(0.25));
        assert_eq!(steam_observe(&acf(4 | 2_097_152, 10, 12)).status, UpdateStatus::Installing);
        assert_eq!(steam_observe(&acf(4 | 128, 10, 10)).status, UpdateStatus::Failed);
        assert_eq!(steam_observe(&acf(4 | 512, 10, 12)).status, UpdateStatus::ActionRequired);
        // Commencée puis interrompue (cas réel : StateFlags 1030).
        assert_eq!(steam_observe(&acf(1030, 10, 12)).status, UpdateStatus::ActionRequired);
        // Build visé différent sans indicateur : le client a vu une nouvelle version.
        assert_eq!(steam_observe(&acf(4, 10, 11)).status, UpdateStatus::Available);
    }

    #[test]
    fn epic_only_reports_updates_taken_over_by_the_launcher() {
        let item = serde_json::json!({ "AppName": "x", "AppVersionString": "++Fortnite+Release-43.00-CL-1-Windows" });
        let pending = epic_observe(Some(&item), None, Some("42.00".into()));
        assert_eq!(pending.status, UpdateStatus::Downloading);
        assert_eq!(pending.available.as_deref(), Some("43.00"));
        assert_eq!(epic_observe(None, Some(&item), None).status, UpdateStatus::Unavailable);
    }

    fn observed(status: UpdateStatus, installed: &str, available: Option<&str>) -> Observed {
        Observed {
            status,
            installed: Some(installed.into()),
            available: available.map(str::to_string),
            progress: None,
            detail: None,
        }
    }

    #[test]
    fn notifies_each_step_once_and_confirms_completion() {
        let g = game("steam");
        let (info, stored, events) = resolve(&g, observed(UpdateStatus::Available, "Build 10", Some("Build 12")), Stored::default(), 1000);
        assert_eq!(info.status, UpdateStatus::Available);
        assert_eq!(events.len(), 1);
        assert!(events[0].2.starts_with("update-available:steam:1:Build 12"));
        // Même état : aucune nouvelle notification.
        let (_, stored, events) = resolve(&g, observed(UpdateStatus::Available, "Build 10", Some("Build 12")), stored, 1100);
        assert!(events.is_empty());
        let (info, stored, events) = resolve(&g, observed(UpdateStatus::Downloading, "Build 10", Some("Build 12")), stored, 1200);
        assert_eq!(info.status, UpdateStatus::Downloading);
        assert_eq!(events.len(), 1);
        let (info, stored, events) = resolve(&g, observed(UpdateStatus::UpToDate, "Build 12", None), stored, 1300);
        assert_eq!(info.status, UpdateStatus::Done);
        assert_eq!(events[0].2, "update:steam:1:Build 12");
        // Longtemps après : simplement à jour.
        let (info, _, events) = resolve(&g, observed(UpdateStatus::UpToDate, "Build 12", None), stored, 1300 + DONE_VISIBLE_SECS);
        assert_eq!(info.status, UpdateStatus::UpToDate);
        assert!(events.is_empty());
    }

    #[test]
    fn unanswered_request_needs_intervention() {
        let g = game("steam");
        let stored = Stored { status: Some(UpdateStatus::Available), requested_at: Some(0), ..Stored::default() };
        let (info, stored, _) = resolve(&g, observed(UpdateStatus::Available, "Build 10", Some("Build 12")), stored, 60);
        assert_eq!(info.status, UpdateStatus::Pending);
        let (info, _, _) = resolve(&g, observed(UpdateStatus::Available, "Build 10", Some("Build 12")), stored, REQUEST_TIMEOUT_SECS + 1);
        assert_eq!(info.status, UpdateStatus::ActionRequired);
    }

    #[test]
    fn request_history_survives_in_sqlite() {
        let path = std::env::temp_dir().join(format!("gaming-hub-updates-{}.db", std::process::id()));
        let _ = fs::remove_file(&path);
        let conn = db::open(&path).unwrap();
        let g = game("steam");
        let stored = Stored { requested_at: Some(42), requested_version: Some("Build 12".into()), ..Stored::default() };
        let (info, stored, _) = resolve(&g, observed(UpdateStatus::Available, "Build 10", Some("Build 12")), stored, 50);
        save(&conn, &info, &stored).unwrap();
        let back = load(&conn, &g.id).unwrap();
        assert_eq!(back.status, Some(UpdateStatus::Pending));
        assert_eq!(back.requested_at, Some(42));
        assert_eq!(back.requested_version.as_deref(), Some("Build 12"));
        drop(conn);
        let _ = fs::remove_file(&path);
    }

    /// `cargo test -- --ignored --nocapture prints_update_states` : état réel
    /// des jeux de cette machine (lecture seule).
    #[test]
    #[ignore]
    fn prints_update_states() {
        for detected in crate::scanners::scan_all() {
            let mut g = game(detected.platform.as_str());
            g.id = detected.id();
            g.title = detected.title.clone();
            g.platform_id = detected.platform_id.clone();
            g.install_path = detected.install_path.as_ref().map(|p| p.to_string_lossy().into_owned());
            g.installed_version = detected.version.clone();
            let o = observe(&g);
            println!("{:<9} {:<40} {:?} {:?} → {:?}", g.platform, g.title, o.status, o.installed, o.available);
        }
    }

    #[test]
    fn untracked_platforms_are_never_reported_up_to_date() {
        for platform in ["xbox", "ubisoft", "ea", "rockstar", "custom"] {
            let (info, _, events) = resolve(&game(platform), observe(&game(platform)), Stored::default(), 0);
            assert_eq!(info.status, UpdateStatus::Unavailable);
            assert!(events.is_empty());
        }
        assert_eq!(action_for("custom"), UpdateAction::None);
        assert_eq!(action_for("epic"), UpdateAction::OpenLauncher);
    }
}
