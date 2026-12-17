//! Quick Menu : menu rapide façon console, ouvert par la touche PS / Xbox,
//! un raccourci clavier global ou le bouton du Hub, par-dessus le jeu en
//! cours ou par-dessus le Hub.
//!
//! - `window` : fenêtre transparente au-dessus du jeu, focus pris et rendu ;
//! - `hotkey` : raccourci clavier global ;
//! - `pad` / `hid` : manettes XInput et PlayStation lues en arrière-plan ;
//! - `media` : lecteur multimédia (contrôles multimédias de Windows) ;
//! - `audio` : volumes général et par application ;
//! - `power` : mode performances (mode d'alimentation de Windows) ;
//! - `pause` : jeu en pause (ou manette neutralisée) pendant le menu.
//!
//! Les données de la bibliothèque, des mises à jour et des notifications
//! sont celles du Hub (mêmes commandes, même base) : rien n'est dupliqué.

mod audio;
pub(crate) mod hid;
mod hotkey;
mod media;
pub(crate) mod pad;
mod pause;
mod power;
mod window;

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

use crate::error::{AppError, AppResult};
use crate::models::Game;
use crate::tracker::{self, RunningGame};
use crate::{db, launcher, replay, startup, updates, AppState};

pub const LABEL: &str = "quick-menu";
const MAIN: &str = "main";
const SETTING_KEY: &str = "quick_menu";
/// Vers la fenêtre du Quick Menu.
const OPENED: &str = "quick-menu-opened";
const CLOSING: &str = "quick-menu-closing";
const PAD_EVENT: &str = "quick-menu-pad";
/// Vers la fenêtre principale.
const NAVIGATE: &str = "quick-menu-navigate";
/// Durée de l'animation de fermeture (la fenêtre est masquée ensuite).
const CLOSE_ANIMATION: Duration = Duration::from_millis(200);
/// Deux bascules plus rapprochées : la seconde est ignorée (même appui vu
/// par XInput et par HID, rebond).
const TOGGLE_DEBOUNCE: Duration = Duration::from_millis(350);

pub const SECTIONS: [&str; 8] = ["game", "profile", "social", "music", "perf", "downloads", "settings", "power"];
const COMBOS: [&str; 4] = ["off", "view_menu", "l3_r3", "lb_rb_view"];
/// Jeu derrière le menu : en pause, manette neutralisée, ou rien.
const GAME_INPUTS: [&str; 3] = ["pause", "block", "keep"];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct QuickMenuConfig {
    pub enabled: bool,
    /// Raccourci clavier global (« Ctrl+Shift+Space »), vide : aucun.
    pub hotkey: String,
    /// Touche Xbox (XInput).
    pub guide_button: bool,
    /// Touche PS (DualSense, DualShock 4 en HID).
    pub ps_button: bool,
    /// Combinaison de secours (voir `pad::combo_mask`), « off » : aucune.
    pub pad_combo: String,
    /// Dernière section consultée, rouverte à l'ouverture suivante.
    pub last_section: String,
    /// Jeu derrière le menu (voir `pause`) : « pause », « block » ou « keep ».
    pub game_input: String,
}

impl Default for QuickMenuConfig {
    fn default() -> Self {
        QuickMenuConfig {
            enabled: true,
            hotkey: "Ctrl+Shift+Space".into(),
            guide_button: true,
            ps_button: true,
            pad_combo: "off".into(),
            last_section: "game".into(),
            game_input: "pause".into(),
        }
    }
}

impl QuickMenuConfig {
    fn sanitized(mut self) -> Self {
        if !COMBOS.contains(&self.pad_combo.as_str()) {
            self.pad_combo = "off".into();
        }
        if !GAME_INPUTS.contains(&self.game_input.as_str()) {
            self.game_input = "pause".into();
        }
        if !SECTIONS.contains(&self.last_section.as_str()) {
            self.last_section = "game".into();
        }
        self.hotkey = self.hotkey.trim().to_string();
        self
    }
}

/// Réglages lus par la boucle des manettes.
pub(crate) struct TriggerConfig {
    pub enabled: bool,
    pub guide_button: bool,
    pub ps_button: bool,
    pub pad_combo: String,
}

#[derive(Default)]
struct Runtime {
    /// Fenêtre au premier plan avant l'ouverture (rendue à la fermeture).
    previous: isize,
    /// Ouvert depuis le Hub (pas par-dessus un jeu).
    from_hub: bool,
    exclusive: bool,
    source: &'static str,
    last_toggle: Option<Instant>,
    /// Pourquoi le jeu n'a pas été mis en pause (anti-triche…), pour le menu.
    pause_note: Option<&'static str>,
}

struct QuickMenu {
    app: AppHandle,
    config: Mutex<QuickMenuConfig>,
    runtime: Mutex<Runtime>,
    hotkey_error: Mutex<Option<String>>,
}

static INSTANCE: OnceLock<QuickMenu> = OnceLock::new();
static OPEN: AtomicBool = AtomicBool::new(false);
/// Manette virtuelle du Hub neutralisée (menu ouvert par-dessus un jeu).
static BLOCK_PAD: AtomicBool = AtomicBool::new(false);

fn instance() -> AppResult<&'static QuickMenu> {
    INSTANCE.get().ok_or_else(|| AppError::msg("Quick Menu indisponible."))
}

pub(crate) fn is_open() -> bool {
    OPEN.load(Ordering::SeqCst)
}

/// Le moteur de remapping doit envoyer un état neutre au jeu.
pub(crate) fn blocks_game_pad() -> bool {
    BLOCK_PAD.load(Ordering::SeqCst)
}

/// Sortie du Hub : un jeu mis en pause ne doit jamais le rester.
pub fn shutdown() {
    BLOCK_PAD.store(false, Ordering::SeqCst);
    pause::resume_all();
}

pub(crate) fn trigger_config() -> TriggerConfig {
    match INSTANCE.get() {
        Some(menu) => {
            let config = menu.config.lock().unwrap();
            TriggerConfig {
                enabled: config.enabled,
                guide_button: config.guide_button,
                ps_button: config.ps_button,
                pad_combo: config.pad_combo.clone(),
            }
        }
        None => TriggerConfig { enabled: false, guide_button: false, ps_button: false, pad_combo: String::new() },
    }
}

pub(crate) fn hotkey_config() -> (bool, String) {
    INSTANCE
        .get()
        .map(|menu| {
            let config = menu.config.lock().unwrap();
            (config.enabled, config.hotkey.clone())
        })
        .unwrap_or((false, String::new()))
}

pub(crate) fn set_hotkey_error(error: Option<String>) {
    if let Some(menu) = INSTANCE.get() {
        *menu.hotkey_error.lock().unwrap() = error;
    }
}

pub(crate) fn emit_pad(event: pad::PadEvent) {
    if let Some(menu) = INSTANCE.get() {
        let _ = menu.app.emit_to(LABEL, PAD_EVENT, event);
    }
}

pub fn init(app: &AppHandle) {
    let config = {
        let state = app.state::<AppState>();
        let conn = state.db.lock().unwrap();
        db::get_setting(&conn, SETTING_KEY)
            .ok()
            .flatten()
            .and_then(|json| serde_json::from_str::<QuickMenuConfig>(&json).ok())
            .unwrap_or_default()
            .sanitized()
    };
    let menu = QuickMenu {
        app: app.clone(),
        config: Mutex::new(config),
        runtime: Mutex::new(Runtime::default()),
        hotkey_error: Mutex::new(None),
    };
    if INSTANCE.set(menu).is_err() {
        return;
    }
    hotkey::spawn();
    hid::spawn();
    pad::spawn();
    // Fenêtre créée (cachée) à l'avance : l'ouverture est alors immédiate,
    // sans attendre le chargement de WebView2.
    let app = app.clone();
    thread::spawn(move || {
        thread::sleep(Duration::from_secs(3));
        if let Err(error) = window::ensure(&app) {
            eprintln!("quick menu : fenêtre indisponible ({error})");
        }
    });
}

/// Bascule demandée par une manette ou le raccourci clavier.
pub(crate) fn toggle_from_thread(source: &'static str) {
    let Some(menu) = INSTANCE.get() else { return };
    {
        let mut runtime = menu.runtime.lock().unwrap();
        if runtime.last_toggle.is_some_and(|at| at.elapsed() < TOGGLE_DEBOUNCE) {
            return;
        }
        runtime.last_toggle = Some(Instant::now());
    }
    // Hors des fils d'entrée : ils doivent continuer de lire les manettes.
    thread::spawn(move || {
        if is_open() {
            close(menu, Target::Previous);
        } else {
            open(menu, source);
        }
    });
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Opened {
    source: &'static str,
    from_hub: bool,
    exclusive_fullscreen: bool,
    section: String,
}

fn open(menu: &QuickMenu, source: &'static str) {
    let foreground = window::foreground();
    let own = window::is_own(foreground);
    let window = match window::ensure(&menu.app) {
        Ok(window) => window,
        Err(error) => {
            eprintln!("quick menu : ouverture impossible ({error})");
            return;
        }
    };
    let overlay = window::hwnd_of(&window);
    // Un jeu en plein écran exclusif sera réduit par Windows dès que le
    // menu prendra le focus : comportement de secours, signalé.
    let exclusive = !own && window::exclusive_fullscreen();
    let (section, game_input) = {
        let config = menu.config.lock().unwrap();
        (config.last_section.clone(), config.game_input.clone())
    };
    {
        let mut runtime = menu.runtime.lock().unwrap();
        runtime.previous = if foreground == overlay { 0 } else { foreground };
        runtime.from_hub = own;
        runtime.exclusive = exclusive;
        runtime.source = source;
        runtime.last_toggle = Some(Instant::now());
        runtime.pause_note = None;
    }
    // Par-dessus un jeu : ses commandes ne doivent plus réagir à la manette.
    BLOCK_PAD.store(!own && game_input != "keep", Ordering::SeqCst);
    // Pas d'effet acrylique natif : il apparaissait d'un coup, sans fondu,
    // et clignotait avec les changements de focus. Le voile CSS en fondu suffit.
    OPEN.store(true, Ordering::SeqCst);
    let _ = menu.app.emit_to(
        LABEL,
        OPENED,
        Opened { source, from_hub: own, exclusive_fullscreen: exclusive, section },
    );
    // L'écran du jeu (ou du Hub), sinon l'écran principal.
    let rect = window::monitor_rect(if foreground != 0 && foreground != overlay { foreground } else { 0 });
    window::show(&window, rect);
    // Après l'affichage : repérer les processus du jeu prend quelques dizaines
    // de millisecondes. Plein écran exclusif : le jeu est réduit, rien à faire.
    if game_input == "pause" && !own && !exclusive && foreground != 0 && foreground != overlay {
        let note = pause_game(&menu.app, window::pid_of(foreground));
        menu.runtime.lock().unwrap().pause_note = note;
    }
}

/// Suspend le jeu au premier plan (processus `pid`) s'il fait partie de la
/// bibliothèque ; sinon, ou si un anti-triche tourne, dit pourquoi.
fn pause_game(app: &AppHandle, pid: u32) -> Option<&'static str> {
    let games = library(app).ok()?;
    let running = tracker::running_processes(&games);
    let game = running.iter().find(|running| running.pids().contains(&pid))?;
    if tracker::any_running(&pause::ANTI_CHEAT) {
        return Some("anti_cheat");
    }
    if pause::suspend(&game.pids(), is_open) == 0 {
        return Some("refused");
    }
    None
}

/// À qui rendre le focus à la fermeture.
enum Target {
    /// La fenêtre au premier plan avant l'ouverture (le jeu, en général).
    Previous,
    Window(isize),
    /// Personne (une autre fenêtre va s'ouvrir).
    None,
}

fn close(menu: &QuickMenu, target: Target) {
    if !OPEN.swap(false, Ordering::SeqCst) {
        return;
    }
    let previous = {
        let mut runtime = menu.runtime.lock().unwrap();
        runtime.last_toggle = Some(Instant::now());
        std::mem::take(&mut runtime.previous)
    };
    let _ = menu.app.emit_to(LABEL, CLOSING, ());
    // Le jeu reprend avant de retrouver le focus.
    BLOCK_PAD.store(false, Ordering::SeqCst);
    pause::resume_all();
    thread::sleep(CLOSE_ANIMATION);
    // Rendu du focus avant de masquer le menu : Windows n'autorise ce
    // transfert qu'à la fenêtre au premier plan.
    match target {
        Target::Previous => {
            window::give_focus(previous);
        }
        Target::Window(hwnd) => {
            window::give_focus(hwnd);
        }
        Target::None => {}
    }
    if let Some(overlay) = menu.app.get_webview_window(LABEL) {
        window::hide(&overlay);
    }
}

/* ---------------------------------------------------------------- */
/* Données                                                           */
/* ---------------------------------------------------------------- */

fn library(app: &AppHandle) -> AppResult<Vec<Game>> {
    db::list_games(&app.state::<AppState>().db.lock().unwrap())
}

fn running_game(app: &AppHandle, id: &str) -> AppResult<Option<RunningGame>> {
    let games: Vec<Game> = library(app)?.into_iter().filter(|game| game.id == id).collect();
    Ok(tracker::running_processes(&games).into_iter().next())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunningInfo {
    id: String,
    /// Démarrage du jeu (secondes Unix).
    started_at: Option<u64>,
    processes: usize,
    has_window: bool,
    /// La fenêtre du jeu ne répond plus (Windows).
    responding: bool,
    /// Le jeu était au premier plan à l'ouverture du menu.
    was_foreground: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickMenuContext {
    open: bool,
    source: &'static str,
    from_hub: bool,
    exclusive_fullscreen: bool,
    games: Vec<RunningInfo>,
    /// Jeu suspendu derrière le menu.
    game_paused: bool,
    /// Pause demandée mais impossible : « anti_cheat » ou « refused ».
    pause_note: Option<&'static str>,
}

#[tauri::command(async)]
pub fn quick_menu_context(app: AppHandle) -> AppResult<QuickMenuContext> {
    let menu = instance()?;
    let (previous, from_hub, exclusive, source, pause_note) = {
        let runtime = menu.runtime.lock().unwrap();
        (runtime.previous, runtime.from_hub, runtime.exclusive, runtime.source, runtime.pause_note)
    };
    let game_paused = pause::is_paused();
    let previous_pid = if previous != 0 { window::pid_of(previous) } else { 0 };
    let games = tracker::running_processes(&library(&app)?)
        .into_iter()
        .map(|running| {
            let pids = running.pids();
            let windows = window::windows_of(&pids);
            let was_foreground = previous_pid != 0 && pids.contains(&previous_pid);
            RunningInfo {
                started_at: running.started_at(),
                processes: pids.len(),
                has_window: !windows.is_empty(),
                // Un jeu mis en pause par le menu ne traite plus ses messages :
                // ce n'est pas un plantage.
                responding: (game_paused && was_foreground) || windows.first().is_none_or(|hwnd| !window::is_hung(*hwnd)),
                was_foreground,
                id: running.id,
            }
        })
        .collect();
    Ok(QuickMenuContext { open: is_open(), source, from_hub, exclusive_fullscreen: exclusive, games, game_paused, pause_note })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickMenuStatus {
    hotkey_error: Option<String>,
    /// La touche Xbox est lisible.
    guide_supported: bool,
    /// La Xbox Game Bar s'ouvre avec la touche Xbox (elle l'intercepte).
    game_bar_uses_guide: bool,
}

/// Paramètres › Jeux › Xbox Game Bar › « Ouvrir la Xbox Game Bar avec ce
/// bouton de la manette ». Absent : activé (valeur par défaut de Windows).
fn game_bar_uses_guide() -> bool {
    winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER)
        .open_subkey("Software\\Microsoft\\GameBar")
        .and_then(|key| key.get_value::<u32, _>("UseNexusForGameBarEnabled"))
        .map(|value| value != 0)
        .unwrap_or(true)
}

#[tauri::command(async)]
pub fn quick_menu_status() -> AppResult<QuickMenuStatus> {
    let menu = instance()?;
    Ok(QuickMenuStatus {
        hotkey_error: menu.hotkey_error.lock().unwrap().clone(),
        guide_supported: pad::guide_supported(),
        game_bar_uses_guide: game_bar_uses_guide(),
    })
}

#[tauri::command(async)]
pub fn get_quick_menu_config() -> AppResult<QuickMenuConfig> {
    Ok(instance()?.config.lock().unwrap().clone())
}

#[tauri::command(async)]
pub fn set_quick_menu_config(state: tauri::State<'_, AppState>, config: QuickMenuConfig) -> AppResult<QuickMenuConfig> {
    let menu = instance()?;
    let mut config = config.sanitized();
    if !config.hotkey.is_empty() {
        replay::input::parse_hotkey(&config.hotkey).map_err(AppError::msg)?;
        let (save, toggle) = replay::hotkeys();
        if [save, toggle].iter().any(|used| used.eq_ignore_ascii_case(&config.hotkey)) {
            return Err(AppError::msg("Ce raccourci est déjà utilisé par l'Instant Replay."));
        }
    }
    if config.pad_combo != "off" && config.pad_combo == replay::pad_combo() {
        return Err(AppError::msg("Cette combinaison est déjà utilisée par l'Instant Replay."));
    }
    let previous = {
        let mut current = menu.config.lock().unwrap();
        // La section mémorisée ne passe que par `quick_menu_set_section`.
        config.last_section = current.last_section.clone();
        std::mem::replace(&mut *current, config.clone())
    };
    db::save_setting(&state.db.lock().unwrap(), SETTING_KEY, &serde_json::to_string(&config).unwrap_or_default())?;
    if previous.hotkey != config.hotkey || previous.enabled != config.enabled {
        hotkey::reload();
    }
    Ok(config)
}

#[tauri::command(async)]
pub fn quick_menu_set_section(state: tauri::State<'_, AppState>, section: String) -> AppResult<()> {
    if !SECTIONS.contains(&section.as_str()) {
        return Err(AppError::msg("Section inconnue."));
    }
    let menu = instance()?;
    let config = {
        let mut config = menu.config.lock().unwrap();
        config.last_section = section;
        config.clone()
    };
    db::save_setting(&state.db.lock().unwrap(), SETTING_KEY, &serde_json::to_string(&config).unwrap_or_default())
}

/* ---------------------------------------------------------------- */
/* Ouverture, fermeture, jeu                                         */
/* ---------------------------------------------------------------- */

/// Bouton du Hub (ou de la page de réglages) : ouvre ou ferme le menu.
#[tauri::command(async)]
pub fn quick_menu_toggle() -> AppResult<()> {
    let menu = instance()?;
    if is_open() {
        close(menu, Target::Previous);
    } else {
        open(menu, "app");
    }
    Ok(())
}

/// Ferme le menu et rend le focus à ce qui était au premier plan.
#[tauri::command(async)]
pub fn quick_menu_close() -> AppResult<()> {
    close(instance()?, Target::Previous);
    Ok(())
}

/// Revenir au jeu : ferme le menu et met la fenêtre du jeu au premier plan.
#[tauri::command(async)]
pub fn quick_menu_focus_game(app: AppHandle, id: String) -> AppResult<()> {
    let menu = instance()?;
    let running = running_game(&app, &id)?.ok_or_else(|| AppError::msg("Le jeu n'est plus en cours."))?;
    let pids = running.pids();
    let previous = menu.runtime.lock().unwrap().previous;
    let target = if previous != 0 && pids.contains(&window::pid_of(previous)) {
        previous
    } else {
        *window::windows_of(&pids)
            .first()
            .ok_or_else(|| AppError::msg("Fenêtre du jeu introuvable (le jeu est peut-être en cours de démarrage)."))?
    };
    close(menu, Target::Window(target));
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloseResult {
    /// Fenêtres priées de se fermer (fermeture normale).
    asked: usize,
    /// Processus arrêtés (fermeture forcée).
    killed: usize,
}

/// Ferme le jeu : d'abord normalement (le jeu peut sauvegarder ou demander
/// confirmation), puis, à la demande, de force.
#[tauri::command(async)]
pub fn quick_menu_close_game(app: AppHandle, id: String, force: bool) -> AppResult<CloseResult> {
    let running = running_game(&app, &id)?.ok_or_else(|| AppError::msg("Le jeu n'est plus en cours."))?;
    let pids = running.pids();
    // Un jeu en pause ne traiterait pas la demande de fermeture.
    pause::resume_all();
    if force {
        let killed = pids.iter().filter(|pid| window::terminate(**pid)).count();
        if killed == 0 {
            return Err(AppError::msg("Windows a refusé d'arrêter le jeu (protection anti-triche ou droits administrateur)."));
        }
        return Ok(CloseResult { asked: 0, killed });
    }
    let asked = window::windows_of(&pids).into_iter().filter(|hwnd| window::post_close(*hwnd)).count();
    if asked == 0 {
        return Err(AppError::msg("Le jeu n'a pas de fenêtre à fermer : utilisez « Forcer la fermeture »."));
    }
    Ok(CloseResult { asked, killed: 0 })
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Navigate {
    view: Option<String>,
    section: Option<String>,
    game_id: Option<String>,
    action: Option<String>,
}

/// Ramène le Hub au premier plan sur une page (`view`, `section`), depuis
/// une autre fenêtre que le Quick Menu (notification flottante…).
pub fn open_hub_page(app: &AppHandle, view: &str, section: Option<String>) -> AppResult<()> {
    startup::open_main(app).map_err(|e| AppError::msg(e.to_string()))?;
    let _ = app.emit_to(MAIN, NAVIGATE, Navigate { view: Some(view.into()), section, game_id: None, action: None });
    Ok(())
}

/// Actions sur le Hub : accueil, page, fiche d'un jeu, réduire, plein
/// écran, quitter, redémarrer.
#[tauri::command(async)]
pub fn quick_menu_hub(app: AppHandle, action: String, section: Option<String>, game_id: Option<String>) -> AppResult<()> {
    let menu = instance()?;
    match action.as_str() {
        "home" | "settings" | "game" | "updates" | "profile" | "performance" | "friends" => {
            let view = match action.as_str() {
                "game" => "home",
                other => other,
            };
            startup::open_main(&app).map_err(|e| AppError::msg(e.to_string()))?;
            let _ = app.emit_to(
                MAIN,
                NAVIGATE,
                Navigate { view: Some(view.into()), section, game_id, action: None },
            );
            let main = app.get_webview_window(MAIN).map(|w| window::hwnd_of(&w)).unwrap_or(0);
            close(menu, Target::Window(main));
        }
        "fullscreen" => {
            let _ = app.emit_to(
                MAIN,
                NAVIGATE,
                Navigate { view: None, section: None, game_id: None, action: Some("toggle-fullscreen".into()) },
            );
        }
        "minimize" => {
            close(menu, Target::None);
            if let Some(main) = app.get_webview_window(MAIN) {
                let _ = main.minimize();
            }
        }
        "quit" => app.exit(0),
        "restart" => app.restart(),
        _ => return Err(AppError::msg("Action inconnue.")),
    }
    Ok(())
}

/// Pages de Windows utiles depuis le menu (le menu se ferme pour les
/// laisser apparaître).
#[tauri::command(async)]
pub fn quick_menu_open_system(page: String) -> AppResult<()> {
    let uri = match page.as_str() {
        "bluetooth" => "ms-settings:bluetooth",
        "sound" => "ms-settings:sound",
        "mixer" => "ms-settings:apps-volume",
        "gamebar" => "ms-settings:gaming-gamebar",
        "power" => "ms-settings:powersleep",
        "steam-downloads" => "steam://open/downloads",
        _ => return Err(AppError::msg("Page inconnue.")),
    };
    close(instance()?, Target::None);
    launcher::shell_open(uri).map_err(|e| AppError::msg(format!("Ouverture impossible ({e}).")))
}

/* ---------------------------------------------------------------- */
/* Musique, volumes, alimentation, manettes                          */
/* ---------------------------------------------------------------- */

#[tauri::command(async)]
pub fn quick_menu_media() -> AppResult<Option<media::MediaState>> {
    media::state().map_err(|e| AppError::msg(format!("Contrôles multimédias de Windows indisponibles ({e}).")))
}

#[tauri::command(async)]
pub fn quick_menu_media_control(action: String, position_ms: Option<u64>) -> AppResult<bool> {
    media::control(&action, position_ms).map_err(|e| AppError::msg(format!("Commande refusée par le lecteur ({e}).")))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioState {
    master: Option<audio::Level>,
    /// Volume du jeu dans le mélangeur de Windows (s'il a une session audio).
    game: Option<audio::Level>,
    /// Volume du lecteur de musique.
    player: Option<audio::Level>,
}

fn game_matcher(app: &AppHandle, game_id: Option<&str>) -> Option<Vec<u32>> {
    let id = game_id?;
    running_game(app, id).ok().flatten().map(|running| running.pids())
}

fn player_matcher(app_id: &str) -> impl Fn(u32) -> bool + '_ {
    move |pid| window::process_path(pid).is_some_and(|path| media::process_matches_player(app_id, &path))
}

#[tauri::command(async)]
pub fn quick_menu_audio(app: AppHandle, game_id: Option<String>, player: Option<String>) -> AppResult<AudioState> {
    let game = game_matcher(&app, game_id.as_deref()).and_then(|pids| audio::app_level(&|pid| pids.contains(&pid)));
    let player = player.as_deref().filter(|id| !id.is_empty()).and_then(|id| audio::app_level(&player_matcher(id)));
    Ok(AudioState { master: audio::master(), game, player })
}

#[tauri::command(async)]
pub fn quick_menu_set_volume(
    app: AppHandle,
    target: String,
    game_id: Option<String>,
    player: Option<String>,
    volume: Option<f32>,
    muted: Option<bool>,
) -> AppResult<()> {
    let ok = match target.as_str() {
        "master" => audio::set_master(volume, muted).is_ok(),
        "game" => game_matcher(&app, game_id.as_deref())
            .is_some_and(|pids| audio::set_app(&|pid| pids.contains(&pid), volume, muted)),
        "player" => player.as_deref().is_some_and(|id| audio::set_app(&player_matcher(id), volume, muted)),
        _ => false,
    };
    if ok {
        Ok(())
    } else {
        Err(AppError::msg("Volume inaccessible (aucune session audio pour cette application)."))
    }
}

#[tauri::command(async)]
pub fn quick_menu_power() -> power::PowerState {
    power::state()
}

#[tauri::command(async)]
pub fn quick_menu_set_power(performance: bool) -> AppResult<power::PowerState> {
    power::set(performance).map_err(AppError::msg)
}

#[tauri::command(async)]
pub fn quick_menu_devices() -> Vec<pad::DeviceInfo> {
    pad::devices()
}

/* ---------------------------------------------------------------- */
/* Téléchargements                                                    */
/* ---------------------------------------------------------------- */

/// Transfert en cours publié par un launcher (Steam : octets du manifest).
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Transfer {
    game_id: String,
    /// download / install.
    phase: &'static str,
    done: u64,
    total: u64,
    /// Octets par seconde, mesurés entre deux relevés ; `None` tant que le
    /// launcher n'a rien publié de nouveau.
    speed: Option<f64>,
}

struct Sample {
    phase: &'static str,
    bytes: u64,
    at: Instant,
    changed_at: Instant,
    speed: Option<f64>,
}

static SAMPLES: Mutex<Option<HashMap<String, Sample>>> = Mutex::new(None);
/// Sans nouvelle publication depuis : vitesse inconnue (pause, attente).
const STALLED: Duration = Duration::from_secs(20);

fn measure(id: &str, phase: &'static str, bytes: u64, now: Instant) -> Option<f64> {
    let mut guard = SAMPLES.lock().unwrap();
    let samples = guard.get_or_insert_with(HashMap::new);
    let sample = samples.entry(id.to_string()).or_insert(Sample { phase, bytes, at: now, changed_at: now, speed: None });
    if sample.phase != phase || bytes < sample.bytes {
        *sample = Sample { phase, bytes, at: now, changed_at: now, speed: None };
        return None;
    }
    if bytes > sample.bytes {
        let seconds = now.duration_since(sample.at).as_secs_f64().max(0.001);
        let instant = (bytes - sample.bytes) as f64 / seconds;
        sample.speed = Some(sample.speed.map_or(instant, |previous| previous * 0.4 + instant * 0.6));
        sample.bytes = bytes;
        sample.at = now;
        sample.changed_at = now;
    } else if now.duration_since(sample.changed_at) > STALLED {
        sample.speed = None;
    }
    sample.speed
}

#[tauri::command(async)]
pub fn quick_menu_downloads(app: AppHandle) -> AppResult<Vec<Transfer>> {
    let now = Instant::now();
    let mut transfers = Vec::new();
    for game in library(&app)? {
        let Some(transfer) = updates::steam_transfer(&game) else { continue };
        let (phase, done, total) = if transfer.to_download > 0 && transfer.downloaded < transfer.to_download {
            ("download", transfer.downloaded, transfer.to_download)
        } else if transfer.to_stage > 0 && transfer.staged < transfer.to_stage {
            ("install", transfer.staged, transfer.to_stage)
        } else {
            continue;
        };
        let speed = measure(&game.id, phase, done, now);
        transfers.push(Transfer { game_id: game.id, phase, done, total, speed });
    }
    Ok(transfers)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn config_is_sanitized() {
        let config = QuickMenuConfig {
            pad_combo: "nope".into(),
            last_section: "x".into(),
            hotkey: "  Alt+F2 ".into(),
            ..Default::default()
        }
        .sanitized();
        assert_eq!(config.pad_combo, "off");
        assert_eq!(config.last_section, "game");
        assert_eq!(config.hotkey, "Alt+F2");
        // Anciennes sauvegardes incomplètes : valeurs par défaut.
        let partial: QuickMenuConfig = serde_json::from_str(r#"{"hotkey":"Alt+F3"}"#).unwrap();
        assert!(partial.enabled && partial.guide_button && partial.ps_button);
    }

    #[test]
    fn download_speed_follows_published_bytes() {
        let start = Instant::now();
        assert_eq!(measure("t1", "download", 1_000, start), None);
        // Rien de nouveau : pas de vitesse inventée.
        assert_eq!(measure("t1", "download", 1_000, start + Duration::from_secs(1)), None);
        let speed = measure("t1", "download", 11_000, start + Duration::from_secs(2)).unwrap();
        assert!((speed - 5_000.0).abs() < 1.0);
        // Changement de phase : nouvelle mesure.
        assert_eq!(measure("t1", "install", 0, start + Duration::from_secs(3)), None);
    }
}
