//! Centre de configuration des manettes.
//!
//! - `profile`     : modèle des profils, nettoyage, format portable ;
//! - `mapping`     : transformations pures (zones mortes, courbes, remapping) ;
//! - `store`       : profils en base SQLite, réglages du moteur ;
//! - `virtual_pad` : manette Xbox 360 virtuelle (pilote ViGEmBus) ;
//! - `engine`      : lecture de la manette physique, profil du jeu lancé,
//!   alimentation de la manette virtuelle, vibrations renvoyées.
//!
//! Les jeux ne voient le remapping que par la manette virtuelle : sans le
//! pilote ViGEmBus, la page reste utilisable (test, réglages, profils) mais
//! rien n'est appliqué en jeu, et l'interface le dit.

mod engine;
mod mapping;
pub mod profile;
mod store;
mod virtual_pad;

use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::AppHandle;

use crate::error::{AppError, AppResult};
use crate::{db, AppState};
use engine::{DeviceInfo, EngineStatus, LiveState};
use profile::{PadSettings, PortableGame, PortableProfile, Profile};
use store::EngineConfig;

/// L'emplacement XInput appartient à la manette virtuelle du Hub : les
/// autres lecteurs (Quick Menu, vibrations) l'ignorent.
pub fn is_virtual_slot(slot: u32) -> bool {
    virtual_pad::slot() == Some(slot)
}

pub fn init(app: &AppHandle) {
    engine::spawn(app.clone());
}

/* ---------------------------------------------------------------- */
/* Pilotes et logiciels voisins                                      */
/* ---------------------------------------------------------------- */

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Drivers {
    /// ViGEmBus répond : la manette virtuelle peut être créée.
    pub vigem: bool,
    pub vigem_message: Option<String>,
    /// HidHide installé (masquage des manettes physiques aux jeux).
    pub hidhide: bool,
    /// Steam ouvert : Steam Input peut doubler les entrées.
    pub steam_running: bool,
}

#[cfg(windows)]
fn service_installed(name: &str) -> bool {
    winreg::RegKey::predef(winreg::enums::HKEY_LOCAL_MACHINE)
        .open_subkey(format!(r"SYSTEM\CurrentControlSet\Services\{name}"))
        .is_ok()
}

#[cfg(not(windows))]
fn service_installed(_name: &str) -> bool {
    false
}

static STEAM_CHECK: Mutex<Option<(Instant, bool)>> = Mutex::new(None);

fn steam_running() -> bool {
    let mut cache = STEAM_CHECK.lock().unwrap_or_else(|p| p.into_inner());
    if let Some((at, running)) = *cache {
        if at.elapsed() < Duration::from_secs(5) {
            return running;
        }
    }
    use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System};
    let mut system = System::new();
    system.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::nothing());
    let running = system.processes().values().any(|process| process.name().eq_ignore_ascii_case("steam.exe"));
    *cache = Some((Instant::now(), running));
    running
}

fn drivers() -> Drivers {
    let vigem = virtual_pad::driver_available();
    Drivers {
        vigem: vigem.is_ok(),
        vigem_message: vigem.err(),
        hidhide: service_installed("HidHide"),
        steam_running: steam_running(),
    }
}

/* ---------------------------------------------------------------- */
/* Commandes                                                         */
/* ---------------------------------------------------------------- */

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ControllerStatus {
    pub devices: Vec<DeviceInfo>,
    pub drivers: Drivers,
    pub engine: EngineStatus,
}

#[tauri::command(async)]
pub fn controller_status() -> ControllerStatus {
    ControllerStatus { devices: engine::devices(), drivers: drivers(), engine: engine::status() }
}

/// État en direct de la manette (test, visualiseurs). Tant que la page
/// l'appelle, la lecture tourne à ~120 Hz ; elle s'arrête ensuite.
#[tauri::command]
pub fn controller_live() -> LiveState {
    engine::live()
}

/// Réglages en cours d'édition, affichés en direct avant l'enregistrement.
#[tauri::command]
pub fn controller_set_preview(settings: Option<PadSettings>) {
    engine::set_preview(settings);
}

/// Manette lue par le moteur (vide : la dernière utilisée).
#[tauri::command]
pub fn controller_pin_device(id: Option<String>) {
    engine::pin_device(id);
}

#[tauri::command]
pub fn controller_get_config(state: tauri::State<'_, AppState>) -> AppResult<EngineConfig> {
    Ok(store::engine_config(&state.db.lock().unwrap()))
}

#[tauri::command]
pub fn controller_set_config(state: tauri::State<'_, AppState>, config: EngineConfig) -> AppResult<EngineConfig> {
    store::save_engine_config(&state.db.lock().unwrap(), &config)?;
    engine::invalidate();
    Ok(config)
}

#[tauri::command]
pub fn controller_list_profiles(state: tauri::State<'_, AppState>) -> AppResult<Vec<Profile>> {
    store::list(&state.db.lock().unwrap())
}

#[tauri::command]
pub fn controller_save_profile(state: tauri::State<'_, AppState>, profile: Profile) -> AppResult<Profile> {
    let saved = store::save(&mut state.db.lock().unwrap(), profile)?;
    engine::invalidate();
    Ok(saved)
}

#[tauri::command]
pub fn controller_delete_profile(state: tauri::State<'_, AppState>, id: String) -> AppResult<()> {
    let conn = state.db.lock().unwrap();
    store::delete(&conn, &id)?;
    // Profil par défaut supprimé : retour au profil global.
    let mut config = store::engine_config(&conn);
    if config.default_profile_id == id {
        config.default_profile_id = profile::GLOBAL_ID.into();
        store::save_engine_config(&conn, &config)?;
    }
    engine::invalidate();
    Ok(())
}

#[tauri::command]
pub fn controller_duplicate_profile(
    state: tauri::State<'_, AppState>,
    id: String,
    name: Option<String>,
) -> AppResult<Profile> {
    let copy = store::duplicate(&mut state.db.lock().unwrap(), &id, name)?;
    engine::invalidate();
    Ok(copy)
}

/// Écrit le profil dans un fichier `.ghpad.json` choisi par l'utilisateur.
#[tauri::command]
pub fn controller_export_profile(state: tauri::State<'_, AppState>, id: String, path: String) -> AppResult<()> {
    let conn = state.db.lock().unwrap();
    let profile = store::get(&conn, &id)?.ok_or_else(|| AppError::msg("Profil introuvable."))?;
    let game = match &profile.game_id {
        Some(game_id) => db::get_game(&conn, game_id)?.map(|game| PortableGame {
            title: game.title,
            steam_app_id: game.steam_app_id,
            platform: Some(game.platform),
        }),
        None => None,
    };
    drop(conn);
    let portable = PortableProfile::new(&profile, game, db::now());
    let text = serde_json::to_string_pretty(&portable).map_err(|error| AppError::msg(error.to_string()))?;
    std::fs::write(&path, text)?;
    Ok(())
}

/// Importe un profil exporté. Le jeu visé est retrouvé dans la bibliothèque
/// (fiche Steam, sinon titre) ; un profil importé n'en remplace jamais un
/// autre : sans jeu correspondant ou si ce jeu a déjà le sien, il est
/// importé sans jeu associé.
#[tauri::command]
pub fn controller_import_profile(state: tauri::State<'_, AppState>, path: String) -> AppResult<Profile> {
    let metadata = std::fs::metadata(&path)?;
    if metadata.len() > 512 * 1024 {
        return Err(AppError::msg("Fichier trop volumineux pour un profil de manette."));
    }
    let text = std::fs::read_to_string(&path)?;
    let portable = PortableProfile::parse(&text).map_err(AppError::msg)?;
    let mut conn = state.db.lock().unwrap();
    let game_id = portable.game.as_ref().and_then(|wanted| {
        let games = db::list_games(&conn).ok()?;
        let found = games
            .iter()
            .find(|game| wanted.steam_app_id.is_some() && game.steam_app_id == wanted.steam_app_id)
            .or_else(|| games.iter().find(|game| game.title.eq_ignore_ascii_case(wanted.title.trim())))?;
        let taken = store::for_game(&conn, &found.id).ok().flatten().is_some();
        (!taken).then(|| found.id.clone())
    });
    let imported = store::save(
        &mut conn,
        Profile {
            id: String::new(),
            name: portable.name,
            game_id,
            family: portable.family,
            favorite: false,
            created_at: 0,
            updated_at: 0,
            settings: portable.settings,
        },
    )?;
    engine::invalidate();
    Ok(imported)
}
