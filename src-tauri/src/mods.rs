//! Outils de mods et de multijoueur communautaire, gérés depuis le Hub :
//!
//! - Content Manager (Assetto Corsa) : lancement, contenu installé (voitures
//!   et circuits, officiels ou mods) ;
//! - BeamMP (BeamNG.drive) : lancement, mods de BeamNG (activation lue et
//!   écrite dans `mods/db.json`, le fichier du gestionnaire de mods du jeu) ;
//! - FiveM (GTA V) : lancement, connexion directe à un serveur, cache.
//!
//! Tout est détecté sur le PC (registre, dossiers d'installation), rien n'est
//! codé en dur pour une machine. Les fichiers ne sont modifiés que sur une
//! action explicite, jeu fermé, après sauvegarde.

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use serde::Serialize;
use serde_json::Value;
use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System};
use tauri::State;

use crate::error::{AppError, AppResult};
use crate::models::Game;
use crate::{db, launcher, AppState};

pub const CONTENT_MANAGER: &str = "content_manager";
pub const BEAMMP: &str = "beammp";
pub const FIVEM: &str = "fivem";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModTool {
    pub id: &'static str,
    pub name: &'static str,
    /// Jeu concerné.
    pub game_name: &'static str,
    pub description: &'static str,
    pub installed: bool,
    pub exe: Option<String>,
    /// Jeu correspondant dans la bibliothèque du Hub.
    pub game_id: Option<String>,
    /// Dossier du jeu (ou du contenu) utilisé par l'outil.
    pub game_dir: Option<String>,
    pub mods_dir: Option<String>,
}

fn local_app_data() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA").map(PathBuf::from)
}

fn app_data() -> Option<PathBuf> {
    std::env::var_os("APPDATA").map(PathBuf::from)
}

fn existing(path: PathBuf) -> Option<PathBuf> {
    path.exists().then_some(path)
}

fn text(path: &Path) -> Option<String> {
    path.to_str().map(str::to_string)
}

/// Programme associé au lien `acmanager://` (inscrit par Content Manager).
#[cfg(windows)]
fn content_manager_exe() -> Option<PathBuf> {
    use winreg::enums::{HKEY_CLASSES_ROOT, HKEY_CURRENT_USER};
    use winreg::RegKey;
    let read = |root, path: &str| RegKey::predef(root).open_subkey(path).ok()?.get_value::<String, _>("").ok();
    let command = read(HKEY_CURRENT_USER, r"Software\Classes\acmanager\shell\open\command")
        .or_else(|| read(HKEY_CLASSES_ROOT, r"acmanager\shell\open\command"))?;
    existing(PathBuf::from(command_exe(&command)?))
}

#[cfg(not(windows))]
fn content_manager_exe() -> Option<PathBuf> {
    None
}

/// Exécutable d'une ligne de commande du registre : `"C:\…\x.exe" "%1"`.
fn command_exe(command: &str) -> Option<String> {
    let command = command.trim();
    let exe = match command.strip_prefix('"') {
        Some(rest) => rest.split('"').next()?,
        None => command.split(" \"").next()?.split(" %").next()?,
    };
    (!exe.is_empty()).then(|| exe.trim().to_string())
}

/// Jeu de la bibliothèque : par identifiant de plateforme, sinon par dossier.
fn library_game<'a>(games: &'a [Game], ids: &[&str], dir: Option<&Path>) -> Option<&'a Game> {
    let same_dir = |game: &&Game| {
        dir.zip(game.install_path.as_deref())
            .is_some_and(|(dir, install)| dir.to_string_lossy().trim_end_matches('\\').eq_ignore_ascii_case(install.trim_end_matches('\\')))
    };
    games.iter().find(|game| ids.contains(&game.id.as_str())).or_else(|| games.iter().find(same_dir))
}

/// Dossier d'installation de GTA V utilisé par FiveM (`CitizenFX.ini`).
fn fivem_game_dir(app: &Path) -> Option<PathBuf> {
    let ini = fs::read_to_string(app.join("CitizenFX.ini")).ok()?;
    ini.lines()
        .find_map(|line| line.trim().strip_prefix("IVPath="))
        .map(|path| PathBuf::from(path.trim()))
        .filter(|path| !path.as_os_str().is_empty())
}

/// Dossier utilisateur de BeamNG.drive (mods, réglages).
fn beamng_user_dir() -> Option<PathBuf> {
    let local = local_app_data()?;
    existing(local.join("BeamNG").join("BeamNG.drive").join("current"))
        .or_else(|| existing(local.join("BeamNG.drive").join("current")))
}

/// Dossier d'installation de BeamNG.drive, d'après son lanceur.
fn beamng_install_dir() -> Option<PathBuf> {
    let ini = fs::read_to_string(local_app_data()?.join("BeamNG").join("BeamNG.drive.ini")).ok()?;
    ini.lines()
        .find_map(|line| line.trim().trim_start_matches('\u{feff}').strip_prefix("installPath"))
        .map(|rest| PathBuf::from(rest.trim_start_matches([' ', '=']).trim()))
}

pub fn detect(games: &[Game]) -> Vec<ModTool> {
    let assetto = library_game(games, &["steam:244210"], None);
    let cm = content_manager_exe();
    let ac_dir = assetto.and_then(|game| game.install_path.clone());

    let beamng_dir = beamng_install_dir();
    let beamng = library_game(games, &["steam:284160"], beamng_dir.as_deref());
    let beammp = app_data().and_then(|dir| existing(dir.join("BeamMP-Launcher").join("BeamMP-Launcher.exe")));

    let fivem_root = local_app_data().map(|dir| dir.join("FiveM"));
    let fivem = fivem_root.as_ref().and_then(|dir| existing(dir.join("FiveM.exe")));
    let gta_dir = fivem_root.as_ref().and_then(|dir| fivem_game_dir(&dir.join("FiveM.app")));
    let gta = library_game(games, &[], gta_dir.as_deref());

    vec![
        ModTool {
            id: CONTENT_MANAGER,
            name: "Content Manager",
            game_name: "Assetto Corsa",
            description: "Lanceur alternatif d’Assetto Corsa : sessions, serveurs en ligne, voitures et circuits de la communauté.",
            installed: cm.is_some(),
            exe: cm.as_deref().and_then(text),
            game_id: assetto.map(|game| game.id.clone()),
            mods_dir: ac_dir.as_ref().map(|dir| format!("{}\\content", dir.trim_end_matches('\\'))),
            game_dir: ac_dir,
        },
        ModTool {
            id: BEAMMP,
            name: "BeamMP",
            game_name: "BeamNG.drive",
            description: "Multijoueur de BeamNG.drive : serveurs de la communauté, mods téléchargés à la connexion.",
            installed: beammp.is_some(),
            exe: beammp.as_deref().and_then(text),
            game_id: beamng.map(|game| game.id.clone()),
            game_dir: beamng.and_then(|game| game.install_path.clone()).or(beamng_dir.as_deref().and_then(text)),
            mods_dir: beamng_user_dir().map(|dir| dir.join("mods")).as_deref().and_then(text),
        },
        ModTool {
            id: FIVEM,
            name: "FiveM",
            game_name: "Grand Theft Auto V",
            description: "Serveurs multijoueurs modifiés de GTA V (roleplay, courses…), sur la version Legacy du jeu.",
            installed: fivem.is_some(),
            exe: fivem.as_deref().and_then(text),
            game_id: gta.map(|game| game.id.clone()),
            game_dir: gta_dir.as_deref().and_then(text),
            mods_dir: fivem_root.map(|dir| dir.join("FiveM.app")).and_then(existing).as_deref().and_then(text),
        },
    ]
}

fn tool(state: &AppState, id: &str) -> AppResult<ModTool> {
    let games = db::list_games(&state.db.lock().unwrap())?;
    detect(&games)
        .into_iter()
        .find(|tool| tool.id == id)
        .ok_or_else(|| AppError::msg("Outil inconnu."))
}

fn installed_exe(tool: &ModTool) -> AppResult<PathBuf> {
    tool.exe
        .as_deref()
        .map(PathBuf::from)
        .filter(|exe| exe.is_file())
        .ok_or_else(|| AppError::msg(format!("{} n’est pas installé sur ce PC.", tool.name)))
}

fn start(exe: &Path, args: &[&str]) -> AppResult<()> {
    let mut command = Command::new(exe);
    command.args(args);
    if let Some(dir) = exe.parent() {
        command.current_dir(dir);
    }
    command.spawn().map_err(|e| AppError::msg(format!("Impossible de lancer {} ({e}).", exe.display())))?;
    Ok(())
}

/// Lancement d'un jeu par son outil, quand l'utilisateur l'a choisi
/// (préférence `launchVia`). `false` : lancement habituel.
pub fn launch_override(conn: &rusqlite::Connection, game: &Game) -> AppResult<bool> {
    let tool_id = db::get_setting(conn, "preferences")?
        .and_then(|json| serde_json::from_str::<Value>(&json).ok())
        .and_then(|preferences| preferences["launchVia"][&game.id].as_str().map(str::to_string));
    let Some(tool_id) = tool_id else { return Ok(false) };
    let games = [game.clone()];
    let Some(tool) = detect(&games).into_iter().find(|tool| tool.id == tool_id && tool.game_id.as_deref() == Some(&game.id)) else {
        return Ok(false);
    };
    start(&installed_exe(&tool)?, &[])?;
    Ok(true)
}

/// Processus en cours dont le nom commence par l'un des préfixes.
fn running(prefixes: &[&str]) -> bool {
    let mut system = System::new();
    system.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::nothing());
    system.processes().values().any(|process| {
        let name = process.name().to_string_lossy().to_lowercase();
        prefixes.iter().any(|prefix| name.starts_with(prefix))
    })
}

/* ------------------------------------------------------------------ */
/* Assetto Corsa                                                       */
/* ------------------------------------------------------------------ */

/// Voitures et circuits d'origine (avant le préfixe `ks_` de Kunos).
const KUNOS_CARS: [&str; 61] = [
    "abarth500", "abarth500_s1", "alfa_romeo_giulietta_qv", "alfa_romeo_giulietta_qv_le", "bmw_1m", "bmw_1m_s3",
    "bmw_m3_e30", "bmw_m3_e30_drift", "bmw_m3_e30_dtm", "bmw_m3_e30_gra", "bmw_m3_e30_s1", "bmw_m3_e92",
    "bmw_m3_e92_drift", "bmw_m3_e92_s1", "bmw_m3_gt2", "bmw_z4", "bmw_z4_drift", "bmw_z4_gt3", "bmw_z4_s1",
    "ferrari_312t", "ferrari_458", "ferrari_458_gt2", "ferrari_458_s3", "ferrari_599xxevo", "ferrari_f40",
    "ferrari_f40_s3", "ferrari_laferrari", "ktm_xbow_r", "lotus_2_eleven", "lotus_2_eleven_gt4", "lotus_49",
    "lotus_98t", "lotus_elise_sc", "lotus_elise_sc_s1", "lotus_elise_sc_s2", "lotus_evora_gtc", "lotus_evora_gte",
    "lotus_evora_gte_carbon", "lotus_evora_gx", "lotus_evora_s", "lotus_evora_s_s2", "lotus_exige_240",
    "lotus_exige_240_s3", "lotus_exige_s", "lotus_exige_s_roadster", "lotus_exige_scura", "lotus_exige_v6_cup",
    "lotus_exos_125", "lotus_exos_125_s1", "mclaren_mp412c", "mclaren_mp412c_gt3", "mercedes_sls",
    "mercedes_sls_gt3", "p4-5_2011", "pagani_huayra", "pagani_zonda_r", "ruf_yellowbird", "shelby_cobra_427sc",
    "tatuusfa1", "audi_sport_quattro", "audi_sport_quattro_s1",
];
const KUNOS_TRACKS: [&str; 8] = ["drift", "imola", "magione", "monza", "mugello", "spa", "trento-bondone", "vallelunga"];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AcItem {
    /// Nom du dossier.
    pub id: String,
    pub name: String,
    /// Marque (voitures) ou pays (circuits).
    pub detail: Option<String>,
    pub author: Option<String>,
    /// Contenu Kunos (jeu de base et DLC officiels).
    pub official: bool,
    /// Nombre de configurations (circuits).
    pub layouts: u32,
    pub path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AcContent {
    pub cars: Vec<AcItem>,
    pub tracks: Vec<AcItem>,
}

/// Champ texte d'un fichier `ui_*.json`. Beaucoup sont mal formés (virgules
/// en trop, retours à la ligne dans les chaînes) : lecture tolérante.
fn ui_field(json: &str, parsed: Option<&Value>, key: &str) -> Option<String> {
    if let Some(value) = parsed.and_then(|value| value[key].as_str()) {
        return Some(value.trim().to_string()).filter(|v| !v.is_empty());
    }
    let start = json.find(&format!("\"{key}\""))? + key.len() + 2;
    let rest = json[start..].trim_start().strip_prefix(':')?.trim_start();
    let rest = rest.strip_prefix('"')?;
    let value: String = rest.chars().take_while(|c| *c != '"').collect();
    Some(value.trim().to_string()).filter(|v| !v.is_empty())
}

fn read_ui(path: &Path) -> Option<(String, Option<Value>)> {
    let bytes = fs::read(path).ok()?;
    let text = String::from_utf8_lossy(&bytes).trim_start_matches('\u{feff}').to_string();
    let parsed = serde_json::from_str::<Value>(&text).ok();
    Some((text, parsed))
}

fn ac_cars(content: &Path) -> Vec<AcItem> {
    let mut cars: Vec<AcItem> = subdirs(&content.join("cars"))
        .into_iter()
        .map(|dir| {
            let id = file_name(&dir);
            let ui = read_ui(&dir.join("ui").join("ui_car.json"));
            let field = |key| ui.as_ref().and_then(|(text, parsed)| ui_field(text, parsed.as_ref(), key));
            AcItem {
                name: field("name").unwrap_or_else(|| id.clone()),
                detail: field("brand"),
                author: field("author"),
                official: id.starts_with("ks_") || KUNOS_CARS.contains(&id.to_lowercase().as_str()),
                layouts: 0,
                path: dir.to_string_lossy().into_owned(),
                id,
            }
        })
        .collect();
    cars.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    cars
}

fn ac_tracks(content: &Path) -> Vec<AcItem> {
    let mut tracks: Vec<AcItem> = subdirs(&content.join("tracks"))
        .into_iter()
        .map(|dir| {
            let id = file_name(&dir);
            // Circuit à une configuration : ui/ui_track.json ; sinon un
            // sous-dossier de ui/ par configuration.
            let single = read_ui(&dir.join("ui").join("ui_track.json"));
            let layouts: Vec<_> = subdirs(&dir.join("ui"))
                .into_iter()
                .filter_map(|layout| read_ui(&layout.join("ui_track.json")))
                .collect();
            let ui = single.as_ref().or(layouts.first());
            let field = |key| ui.and_then(|(text, parsed)| ui_field(text, parsed.as_ref(), key));
            let name = field("name").map(|name| {
                // « Spa - GP » pour une configuration : on garde le circuit.
                if single.is_none() && layouts.len() > 1 { name.split(" - ").next().unwrap_or(&name).trim().to_string() } else { name }
            });
            AcItem {
                name: name.unwrap_or_else(|| id.clone()),
                detail: field("country"),
                author: field("author"),
                official: id.starts_with("ks_") || KUNOS_TRACKS.contains(&id.to_lowercase().as_str()),
                layouts: layouts.len().max(usize::from(single.is_some())) as u32,
                path: dir.to_string_lossy().into_owned(),
                id,
            }
        })
        .collect();
    tracks.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    tracks
}

fn subdirs(dir: &Path) -> Vec<PathBuf> {
    fs::read_dir(dir).into_iter().flatten().flatten().map(|entry| entry.path()).filter(|path| path.is_dir()).collect()
}

fn file_name(path: &Path) -> String {
    path.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default()
}

/* ------------------------------------------------------------------ */
/* BeamNG.drive                                                        */
/* ------------------------------------------------------------------ */

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BeamMod {
    /// Clé dans `db.json`.
    pub key: String,
    pub name: String,
    pub file: String,
    pub active: bool,
    /// `vehicle`, `terrain`, `app`… (`unknown` si BeamNG ne l'a pas classé).
    pub kind: String,
    pub size: u64,
    pub added_at: Option<i64>,
    /// `manual` (dossier mods), `repository` (dépôt officiel) ou
    /// `multiplayer` (téléchargé par BeamMP depuis un serveur).
    pub origin: &'static str,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BeamContent {
    pub mods: Vec<BeamMod>,
    /// Mods en cache de BeamMP (serveurs déjà visités).
    pub beammp_cache: u32,
    pub game_running: bool,
}

fn beam_db(user: &Path) -> PathBuf {
    user.join("mods").join("db.json")
}

pub fn parse_beam_db(json: &str) -> Vec<BeamMod> {
    let Ok(value) = serde_json::from_str::<Value>(json.trim_start_matches('\u{feff}')) else {
        return Vec::new();
    };
    let Some(mods) = value["mods"].as_object() else { return Vec::new() };
    let mut list: Vec<BeamMod> = mods
        .iter()
        .map(|(key, entry)| {
            let file = entry["filename"].as_str().unwrap_or(key).to_string();
            let dir = entry["dirname"].as_str().unwrap_or("").to_lowercase();
            let title = entry["modData"]["title"].as_str().map(str::trim).filter(|t| !t.is_empty());
            BeamMod {
                key: key.clone(),
                name: title.map(str::to_string).unwrap_or_else(|| file.trim_end_matches(".zip").replace('_', " ")),
                active: entry["active"].as_bool().unwrap_or(false),
                kind: entry["modType"].as_str().unwrap_or("unknown").to_string(),
                size: entry["stat"]["filesize"].as_u64().unwrap_or(0),
                added_at: entry["dateAdded"].as_i64(),
                origin: if dir.contains("multiplayer") {
                    "multiplayer"
                } else if dir.contains("repo") {
                    "repository"
                } else {
                    "manual"
                },
                file,
            }
        })
        .collect();
    list.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    list
}

/// Active ou désactive un mod dans `db.json` ; renvoie le fichier réécrit.
pub fn set_beam_mod_active(json: &str, key: &str, active: bool) -> Option<String> {
    let mut value = serde_json::from_str::<Value>(json.trim_start_matches('\u{feff}')).ok()?;
    let entry = value["mods"].get_mut(key)?;
    if entry["dirname"].as_str().is_some_and(|dir| dir.to_lowercase().contains("multiplayer")) {
        return None;
    }
    entry["active"] = Value::Bool(active);
    serde_json::to_string_pretty(&value).ok()
}

const BEAMNG_PROCESSES: [&str; 2] = ["beamng.drive", "beamng.x64"];

/* ------------------------------------------------------------------ */
/* FiveM                                                               */
/* ------------------------------------------------------------------ */

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FiveMInfo {
    /// Build de GTA V choisie par FiveM.
    pub game_build: Option<String>,
    pub game_dir: Option<String>,
    pub game_dir_found: bool,
    pub running: bool,
}

const FIVEM_CACHES: [&str; 3] = ["cache", "server-cache", "server-cache-priv"];

/// Adresse de serveur acceptée : `ip:port`, nom d'hôte, `cfx.re/join/xxxx`.
pub fn valid_server_address(address: &str) -> bool {
    !address.is_empty()
        && address.len() <= 120
        && !address.starts_with(['-', '+'])
        && address.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | ':' | '/' | '-' | '_'))
}

/* ------------------------------------------------------------------ */
/* Commandes                                                           */
/* ------------------------------------------------------------------ */

#[tauri::command(async)]
pub fn mods_tools(state: State<'_, AppState>) -> AppResult<Vec<ModTool>> {
    let games = db::list_games(&state.db.lock().unwrap())?;
    Ok(detect(&games))
}

#[tauri::command(async)]
pub fn mods_launch_tool(state: State<'_, AppState>, id: String) -> AppResult<()> {
    let tool = tool(&state, &id)?;
    start(&installed_exe(&tool)?, &[])
}

#[tauri::command(async)]
pub fn mods_assetto_content(state: State<'_, AppState>) -> AppResult<AcContent> {
    let tool = tool(&state, CONTENT_MANAGER)?;
    let content = tool
        .mods_dir
        .map(PathBuf::from)
        .filter(|dir| dir.is_dir())
        .ok_or_else(|| AppError::msg("Dossier d’Assetto Corsa introuvable : le jeu n’est pas dans la bibliothèque."))?;
    Ok(AcContent { cars: ac_cars(&content), tracks: ac_tracks(&content) })
}

#[tauri::command(async)]
pub fn mods_beamng_content() -> AppResult<BeamContent> {
    let user = beamng_user_dir().ok_or_else(|| AppError::msg("Dossier utilisateur de BeamNG.drive introuvable."))?;
    let json = fs::read_to_string(beam_db(&user)).unwrap_or_default();
    let cache = app_data()
        .map(|dir| dir.join("BeamMP-Launcher").join("Resources"))
        .map(|dir| fs::read_dir(dir).into_iter().flatten().flatten().filter(|e| e.path().extension().is_some_and(|x| x == "zip")).count())
        .unwrap_or(0);
    Ok(BeamContent { mods: parse_beam_db(&json), beammp_cache: cache as u32, game_running: running(&BEAMNG_PROCESSES) })
}

/// Active ou désactive un mod de BeamNG.drive (pris en compte au prochain
/// lancement). Jeu fermé obligatoire ; `db.json` est sauvegardé avant.
#[tauri::command(async)]
pub fn mods_beamng_set_active(key: String, active: bool) -> AppResult<BeamContent> {
    if running(&BEAMNG_PROCESSES) {
        return Err(AppError::msg("Fermez BeamNG.drive avant de changer ses mods : il réécrit la liste en quittant."));
    }
    let user = beamng_user_dir().ok_or_else(|| AppError::msg("Dossier utilisateur de BeamNG.drive introuvable."))?;
    let path = beam_db(&user);
    let json = fs::read_to_string(&path)?;
    let rewritten = set_beam_mod_active(&json, &key, active)
        .ok_or_else(|| AppError::msg("Ce mod ne peut pas être modifié ici (mod de serveur BeamMP, ou absent de la liste)."))?;
    fs::copy(&path, path.with_extension("json.gaminghub-backup"))?;
    fs::write(&path, rewritten)?;
    mods_beamng_content()
}

#[tauri::command(async)]
pub fn mods_fivem_info(state: State<'_, AppState>) -> AppResult<FiveMInfo> {
    let tool = tool(&state, FIVEM)?;
    let ini = tool.mods_dir.as_ref().and_then(|dir| fs::read_to_string(Path::new(dir).join("CitizenFX.ini")).ok());
    let build = ini.and_then(|ini| ini.lines().find_map(|l| l.trim().strip_prefix("SavedBuildNumber=").map(|b| b.trim().to_string())));
    Ok(FiveMInfo {
        game_build: build.filter(|b| !b.is_empty()),
        game_dir_found: tool.game_dir.as_deref().is_some_and(|dir| Path::new(dir).is_dir()),
        game_dir: tool.game_dir,
        running: running(&["fivem"]),
    })
}

/// Rejoint directement un serveur FiveM.
#[tauri::command(async)]
pub fn mods_fivem_connect(state: State<'_, AppState>, address: String) -> AppResult<()> {
    let address = address.trim().trim_start_matches("fivem://connect/").trim_start_matches("https://").to_string();
    if !valid_server_address(&address) {
        return Err(AppError::msg("Adresse de serveur invalide (exemples : 51.75.12.3:30120, cfx.re/join/abc123)."));
    }
    let tool = tool(&state, FIVEM)?;
    start(&installed_exe(&tool)?, &["+connect", &address])
}

/// Vide les caches de FiveM (fichiers téléchargés des serveurs). Correctif
/// courant des plantages au chargement ; ils sont retéléchargés au besoin.
#[tauri::command(async)]
pub fn mods_fivem_clear_cache(state: State<'_, AppState>) -> AppResult<()> {
    if running(&["fivem"]) {
        return Err(AppError::msg("Fermez FiveM avant de vider son cache."));
    }
    let tool = tool(&state, FIVEM)?;
    let data = tool
        .mods_dir
        .map(|dir| PathBuf::from(dir).join("data"))
        .filter(|dir| dir.is_dir())
        .ok_or_else(|| AppError::msg("Dossier de FiveM introuvable."))?;
    for name in FIVEM_CACHES {
        let dir = data.join(name);
        if dir.is_dir() {
            fs::remove_dir_all(&dir).map_err(|e| AppError::msg(format!("Impossible de vider {name} ({e}).")))?;
        }
    }
    Ok(())
}

/// Ouvre un dossier de l'outil (ou de l'un de ses mods) dans l'Explorateur.
/// Seuls les dossiers situés dans ceux de l'outil sont acceptés.
#[tauri::command(async)]
pub fn mods_open_folder(state: State<'_, AppState>, id: String, path: Option<String>) -> AppResult<()> {
    let tool = tool(&state, &id)?;
    let roots: HashSet<String> = [tool.mods_dir.clone(), tool.game_dir.clone(), tool.exe.as_deref().and_then(|e| Path::new(e).parent()).and_then(text)]
        .into_iter()
        .flatten()
        .map(|root| root.to_lowercase().trim_end_matches('\\').to_string())
        .collect();
    let target = match path {
        Some(path) => path,
        None => tool.mods_dir.or(tool.game_dir).ok_or_else(|| AppError::msg("Dossier introuvable."))?,
    };
    let normalized = target.replace('/', "\\").to_lowercase();
    let inside = !normalized.contains("..") && roots.iter().any(|root| normalized == *root || normalized.starts_with(&format!("{root}\\")));
    if !inside || !Path::new(&target).is_dir() {
        return Err(AppError::msg("Dossier introuvable."));
    }
    launcher::shell_open(&target).map_err(|e| AppError::msg(format!("Impossible d’ouvrir le dossier ({e}).")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_registry_commands() {
        assert_eq!(
            command_exe(r#""C:\Users\x\Desktop\latest\Content Manager.exe" "%1""#).as_deref(),
            Some(r"C:\Users\x\Desktop\latest\Content Manager.exe")
        );
        assert_eq!(command_exe(r"C:\Tools\cm.exe %1").as_deref(), Some(r"C:\Tools\cm.exe"));
        assert!(command_exe("").is_none());
    }

    #[test]
    fn reads_malformed_ui_files() {
        let text = "{\n\t\"name\": \"Peugeot 406\",\n\t\"brand\": \"Street\",\n\t\"author\": \"Fox\",\n\t\"tags\": [\"a\",],\n}";
        assert!(serde_json::from_str::<Value>(text).is_err());
        assert_eq!(ui_field(text, None, "name").as_deref(), Some("Peugeot 406"));
        assert_eq!(ui_field(text, None, "author").as_deref(), Some("Fox"));
        assert!(ui_field("{\"author\": null}", None, "author").is_none());
    }

    const DB: &str = r#"{"header":{"version":1.1},"mods":{
        "multiplayerbeammp":{"active":false,"dirname":"/mods/multiplayer/","filename":"BeamMP.zip","modType":"unknown","stat":{"filesize":1573547},"dateAdded":1764358163},
        "my_car":{"active":true,"dirname":"/mods/","filename":"my_car.zip","modType":"vehicle","stat":{"filesize":2048}},
        "repo_map":{"active":false,"dirname":"/mods/repo/","filename":"repo_map.zip","modType":"terrain","modData":{"title":"Super Map"},"stat":{"filesize":10}}}}"#;

    #[test]
    fn reads_and_toggles_beamng_mods() {
        let mods = parse_beam_db(DB);
        assert_eq!(mods.iter().map(|m| (m.name.as_str(), m.origin, m.active)).collect::<Vec<_>>(), vec![
            ("BeamMP", "multiplayer", false),
            ("my car", "manual", true),
            ("Super Map", "repository", false),
        ]);
        let rewritten = set_beam_mod_active(DB, "my_car", false).unwrap();
        assert!(!parse_beam_db(&rewritten).iter().find(|m| m.key == "my_car").unwrap().active);
        // Les mods de serveur sont gérés par BeamMP.
        assert!(set_beam_mod_active(DB, "multiplayerbeammp", true).is_none());
        assert!(set_beam_mod_active(DB, "absent", true).is_none());
    }

    #[test]
    fn accepts_only_server_addresses() {
        assert!(valid_server_address("51.75.12.3:30120"));
        assert!(valid_server_address("cfx.re/join/abc123"));
        assert!(!valid_server_address("+exec evil.cfg"));
        assert!(!valid_server_address("a b"));
        assert!(!valid_server_address("x;calc"));
    }

    /// `cargo test --lib mods_live -- --ignored --nocapture` : outils et contenu réels.
    #[test]
    #[ignore]
    fn mods_live() {
        let path = Path::new(&std::env::var("APPDATA").unwrap()).join("com.gaminghub.launcher").join("library.db");
        let conn = rusqlite::Connection::open(path).unwrap();
        let tools = detect(&db::list_games(&conn).unwrap());
        for tool in &tools {
            println!("{tool:?}");
        }
        if let Some(content) = tools[0].mods_dir.as_deref().map(Path::new) {
            let (cars, tracks) = (ac_cars(content), ac_tracks(content));
            println!("AC : {} voitures ({} mods), {} circuits ({} mods)", cars.len(), cars.iter().filter(|c| !c.official).count(), tracks.len(), tracks.iter().filter(|t| !t.official).count());
            for track in tracks.iter().take(8) {
                println!("  {} [{}] {:?} officiel={} configs={}", track.name, track.id, track.author, track.official, track.layouts);
            }
        }
        if let Some(user) = beamng_user_dir() {
            println!("BeamNG : {:?}", parse_beam_db(&fs::read_to_string(beam_db(&user)).unwrap_or_default()));
        }
    }
}
