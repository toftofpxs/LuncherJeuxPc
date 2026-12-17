//! Moteur de remapping : lit la manette physique, lui applique le profil
//! actif et alimente la manette virtuelle que voient les jeux.
//!
//! - Manette source : une seule à la fois, la dernière utilisée (XInput ou
//!   PlayStation lue en HID). La manette virtuelle du Hub n'en est jamais une.
//! - Profil actif : celui du jeu lancé (suivi du temps de jeu du Hub), sinon
//!   le profil par défaut. Réévalué toutes les 2 s.
//! - Manette virtuelle : créée seulement si le profil change réellement
//!   quelque chose (ou si l'émulation Xbox des manettes PlayStation est
//!   demandée) ; un profil neutre laisse la manette telle quelle, sans
//!   doublon.
//! - Sans remapping actif, la lecture ne tourne que si la page Manette est
//!   ouverte (test en direct) : aucun coût en jeu.

use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Manager};

use super::mapping::{self, Output};
use super::profile::{Control, PadSettings, Profile};
use super::store::{self, EngineConfig};
use super::virtual_pad::{self, VirtualPad};
use crate::quickmenu::hid::{self, Model};
use crate::quickmenu::pad::{self, PadState, XInput};
use crate::AppState;

/* ---------------------------------------------------------------- */
/* Types exposés à l'interface                                       */
/* ---------------------------------------------------------------- */

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SourceKey {
    XInput(u32),
    Sony(String),
}

impl SourceKey {
    pub fn id(&self) -> String {
        match self {
            SourceKey::XInput(slot) => format!("xinput:{slot}"),
            SourceKey::Sony(path) => format!("hid:{path}"),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceInfo {
    pub id: String,
    /// xbox / playstation.
    pub kind: &'static str,
    /// xinput / dualsense / dualshock4.
    pub model: &'static str,
    pub name: String,
    /// usb / bluetooth / wireless / unknown.
    pub connection: &'static str,
    pub battery_percent: Option<u8>,
    /// XInput : vide / faible / moyen / plein.
    pub battery_level: Option<&'static str>,
    pub charging: bool,
    /// Manette lue par le moteur (source du remapping et du test).
    pub active: bool,
}

/// État d'une manette pour l'affichage (test, visualiseurs).
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PadView {
    pub pressed: Vec<Control>,
    pub lx: f32,
    pub ly: f32,
    pub rx: f32,
    pub ry: f32,
    pub lt: f32,
    pub rt: f32,
}

impl PadView {
    fn from_raw(state: &PadState) -> PadView {
        let mut pressed: Vec<Control> = Control::SOURCES
            .into_iter()
            .filter(|control| match control {
                Control::Lt => state.lt > 0.12,
                Control::Rt => state.rt > 0.12,
                Control::Touchpad => state.extra & pad::EXTRA_TOUCHPAD != 0,
                Control::Mute => state.extra & pad::EXTRA_MUTE != 0,
                other => mapping::xinput_bit(*other).is_some_and(|bit| state.buttons & bit != 0),
            })
            .collect();
        pressed.dedup();
        PadView { pressed, lx: state.lx, ly: state.ly, rx: state.rx, ry: state.ry, lt: state.lt, rt: state.rt }
    }

    fn from_output(output: &Output) -> PadView {
        let pressed = Control::SOURCES
            .into_iter()
            .filter(|control| match control {
                Control::Lt => output.lt > 0.12,
                Control::Rt => output.rt > 0.12,
                other => mapping::xinput_bit(*other).is_some_and(|bit| output.buttons & bit != 0),
            })
            .collect();
        PadView { pressed, lx: output.lx, ly: output.ly, rx: output.rx, ry: output.ry, lt: output.lt, rt: output.rt }
    }
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveState {
    /// Manette lue ; absente : aucune manette prise en charge branchée.
    pub device_id: Option<String>,
    pub raw: PadView,
    /// Sortie du profil en cours d'édition (aperçu), sinon du profil actif.
    pub output: PadView,
    /// Numéro de lecture, pour repérer une manette figée.
    pub sequence: u64,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineStatus {
    pub enabled: bool,
    pub virtual_active: bool,
    pub virtual_slot: Option<u32>,
    pub profile_id: Option<String>,
    pub profile_name: Option<String>,
    pub game_id: Option<String>,
    pub game_title: Option<String>,
    /// Le profil actif ne change rien : pas de manette virtuelle.
    pub profile_neutral: bool,
    /// Vibrations du jeu : xinput / dualsense / unsupported (DualShock 4).
    pub rumble: Option<&'static str>,
    pub error: Option<String>,
}

/* ---------------------------------------------------------------- */
/* État partagé                                                      */
/* ---------------------------------------------------------------- */

struct Shared {
    config: EngineConfig,
    profile: Option<Profile>,
    game: Option<(String, String)>,
    preview: Option<PadSettings>,
    /// Page Manette ouverte : lecture rapide jusqu'à cet instant.
    watched_until: Option<Instant>,
    /// Manette choisie à la main dans la page Manette.
    pinned: Option<String>,
    /// Profils ou réglages modifiés : nouvelle résolution immédiate.
    dirty: bool,
    devices: Vec<DeviceInfo>,
    live: LiveState,
    status: EngineStatus,
}

static SHARED: Mutex<Option<Shared>> = Mutex::new(None);

fn with<T>(f: impl FnOnce(&mut Shared) -> T) -> T {
    let mut guard = SHARED.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let shared = guard.get_or_insert_with(|| Shared {
        config: EngineConfig::default(),
        profile: None,
        game: None,
        preview: None,
        watched_until: None,
        pinned: None,
        dirty: true,
        devices: Vec::new(),
        live: LiveState::default(),
        status: EngineStatus::default(),
    });
    f(shared)
}

/// Profils ou réglages modifiés : le moteur les relit aussitôt.
pub fn invalidate() {
    with(|shared| shared.dirty = true);
}

pub fn set_preview(settings: Option<PadSettings>) {
    with(|shared| shared.preview = settings.map(|s| s.sanitized()));
}

pub fn pin_device(id: Option<String>) {
    with(|shared| shared.pinned = id);
}

/// Dernier état lu ; prolonge la lecture rapide (page Manette ouverte).
pub fn live() -> LiveState {
    with(|shared| {
        shared.watched_until = Some(Instant::now() + Duration::from_millis(1500));
        shared.live.clone()
    })
}

pub fn devices() -> Vec<DeviceInfo> {
    with(|shared| {
        shared.watched_until = Some(Instant::now() + Duration::from_millis(1500));
        shared.devices.clone()
    })
}

pub fn status() -> EngineStatus {
    with(|shared| shared.status.clone())
}

/* ---------------------------------------------------------------- */
/* Boucle                                                            */
/* ---------------------------------------------------------------- */

/// Réglages du moteur, profil à appliquer et jeu en cours. Fourni par
/// l'application (base de données, suivi des jeux) ; remplaçable en test.
pub type Resolver = Box<dyn Fn() -> (EngineConfig, Option<Profile>, Option<(String, String)>) + Send>;

pub fn spawn(app: AppHandle) {
    let resolver: Resolver = Box::new(move || {
        let config = {
            let state = app.state::<AppState>();
            let conn = state.db.lock();
            conn.map(|conn| store::engine_config(&conn)).unwrap_or_default()
        };
        let (profile, game) = resolve(&app, &config);
        (config, profile, game)
    });
    thread::Builder::new().name("controller-engine".into()).spawn(move || run(resolver)).ok();
}

/// Attente précise (minuterie haute résolution de Windows 10 1803+) : un
/// `sleep` ordinaire arrondit à ~15 ms, trop lent pour une manette.
struct Ticker {
    #[cfg(windows)]
    timer: windows_sys::Win32::Foundation::HANDLE,
}

impl Ticker {
    fn new() -> Ticker {
        #[cfg(windows)]
        {
            use windows_sys::Win32::System::Threading::{
                CreateWaitableTimerExW, CREATE_WAITABLE_TIMER_HIGH_RESOLUTION, TIMER_ALL_ACCESS,
            };
            let timer = unsafe {
                CreateWaitableTimerExW(
                    std::ptr::null(),
                    std::ptr::null(),
                    CREATE_WAITABLE_TIMER_HIGH_RESOLUTION,
                    TIMER_ALL_ACCESS,
                )
            };
            Ticker { timer }
        }
        #[cfg(not(windows))]
        Ticker {}
    }

    fn wait(&self, duration: Duration) {
        #[cfg(windows)]
        if !self.timer.is_null() {
            use windows_sys::Win32::System::Threading::{SetWaitableTimer, WaitForSingleObject, INFINITE};
            // Délai relatif, en centaines de nanosecondes (négatif).
            let due = -((duration.as_micros() as i64) * 10);
            if unsafe { SetWaitableTimer(self.timer, &due, 0, None, std::ptr::null(), 0) } != 0 {
                unsafe { WaitForSingleObject(self.timer, INFINITE) };
                return;
            }
        }
        thread::sleep(duration);
    }
}

impl Drop for Ticker {
    fn drop(&mut self) {
        #[cfg(windows)]
        if !self.timer.is_null() {
            unsafe { windows_sys::Win32::Foundation::CloseHandle(self.timer) };
        }
    }
}

/// Manette qui reçoit les vibrations du jeu.
static RUMBLE_TARGET: Mutex<Option<SourceKey>> = Mutex::new(None);

fn rumble_route(source: &SourceKey, model: Option<Model>) -> &'static str {
    match (source, model) {
        (SourceKey::XInput(_), _) => "xinput",
        (SourceKey::Sony(_), Some(Model::DualSense)) => "dualsense",
        _ => "unsupported",
    }
}

fn forward_rumble(large: u8, small: u8) {
    let target = RUMBLE_TARGET.lock().unwrap_or_else(|p| p.into_inner()).clone();
    match target {
        #[cfg(windows)]
        Some(SourceKey::XInput(slot)) => {
            use windows_sys::Win32::UI::Input::XboxController::{XInputSetState, XINPUT_VIBRATION};
            let vibration =
                XINPUT_VIBRATION { wLeftMotorSpeed: u16::from(large) * 257, wRightMotorSpeed: u16::from(small) * 257 };
            unsafe { XInputSetState(slot, &vibration) };
        }
        #[cfg(windows)]
        Some(SourceKey::Sony(_)) => {
            crate::haptics::dualsense_motors(large, small);
        }
        _ => {}
    }
}

fn stop_rumble(source: &SourceKey) {
    *RUMBLE_TARGET.lock().unwrap_or_else(|p| p.into_inner()) = Some(source.clone());
    forward_rumble(0, 0);
}

/// Profil à appliquer : celui d'un jeu en cours, sinon le profil par défaut.
fn resolve(app: &AppHandle, config: &EngineConfig) -> (Option<Profile>, Option<(String, String)>) {
    let state = app.state::<AppState>();
    let running: Vec<(String, String)> = state
        .tracking
        .lock()
        .map(|tracking| tracking.iter().map(|(id, tracked)| (id.clone(), tracked.title.clone())).collect())
        .unwrap_or_default();
    let Ok(conn) = state.db.lock() else { return (None, None) };
    if config.auto_switch {
        for (id, title) in &running {
            if let Ok(Some(profile)) = store::for_game(&conn, id) {
                return (Some(profile), Some((id.clone(), title.clone())));
            }
        }
    }
    let fallback = store::get(&conn, &config.default_profile_id)
        .ok()
        .flatten()
        .or_else(|| store::get(&conn, super::profile::GLOBAL_ID).ok().flatten());
    (fallback, running.into_iter().next())
}

fn xinput_device(slot: u32, active: bool) -> DeviceInfo {
    #[cfg(windows)]
    let (connection, level) = {
        use windows_sys::Win32::UI::Input::XboxController::{
            XInputGetBatteryInformation, BATTERY_DEVTYPE_GAMEPAD, XINPUT_BATTERY_INFORMATION,
        };
        let mut info: XINPUT_BATTERY_INFORMATION = unsafe { std::mem::zeroed() };
        let ok = unsafe { XInputGetBatteryInformation(slot, BATTERY_DEVTYPE_GAMEPAD as _, &mut info) } == 0;
        // BatteryType : 1 filaire, 2 alcaline, 3 NiMH, 0xFF inconnue.
        match if ok { info.BatteryType as u8 } else { 0xFF } {
            1 => ("usb", None),
            2 | 3 => (
                "wireless",
                Some(match info.BatteryLevel as u8 {
                    0 => "vide",
                    1 => "faible",
                    2 => "moyen",
                    _ => "plein",
                }),
            ),
            _ => ("unknown", None),
        }
    };
    #[cfg(not(windows))]
    let (connection, level) = ("unknown", None);
    DeviceInfo {
        id: SourceKey::XInput(slot).id(),
        kind: "xbox",
        model: "xinput",
        name: format!("Manette Xbox (XInput n° {})", slot + 1),
        connection,
        battery_percent: None,
        battery_level: level,
        charging: false,
        active,
    }
}

fn sony_device(path: &str, device: &hid::Device, active: bool) -> DeviceInfo {
    let (model, name) = match device.model {
        Model::DualSense => ("dualsense", "DualSense (PS5)"),
        Model::DualShock4 => ("dualshock4", "DualShock 4 (PS4)"),
    };
    DeviceInfo {
        id: SourceKey::Sony(path.to_string()).id(),
        kind: "playstation",
        model,
        name: name.into(),
        connection: if device.bluetooth { "bluetooth" } else { "usb" },
        battery_percent: device.battery.map(|battery| battery.percent),
        battery_level: None,
        charging: device.battery.is_some_and(|battery| battery.charging),
        active,
    }
}

fn is_moving(state: &PadState) -> bool {
    state.buttons != 0
        || state.extra != 0
        || state.lt > 0.3
        || state.rt > 0.3
        || state.lx.abs().max(state.ly.abs()).max(state.rx.abs()).max(state.ry.abs()) > 0.4
}

fn run(resolver: Resolver) {
    #[cfg(windows)]
    let xinput = XInput::load();
    let ticker = Ticker::new();
    let mut virtual_pad: Option<VirtualPad> = None;
    let mut source: Option<SourceKey> = None;
    let mut connected = [false; 4];
    let mut rescanned: Option<Instant> = None;
    let mut resolved: Option<Instant> = None;
    let mut retry_after: Option<Instant> = None;
    let mut sequence = 0u64;

    loop {
        let (config, watching, pinned, dirty) = with(|shared| {
            let dirty = std::mem::take(&mut shared.dirty);
            (shared.config.clone(), shared.watched_until.is_some_and(|until| until > Instant::now()), shared.pinned.clone(), dirty)
        });

        // Réglages et profil actif.
        if dirty || resolved.is_none_or(|at| at.elapsed() >= Duration::from_secs(2)) {
            resolved = Some(Instant::now());
            let (config, profile, game) = resolver();
            with(|shared| {
                shared.config = config;
                shared.profile = profile;
                shared.game = game;
            });
            if dirty {
                retry_after = None;
            }
            continue;
        }

        if !config.enabled && !watching {
            // Rien à faire : ni remapping, ni page Manette ouverte.
            if virtual_pad.take().is_some() {
                if let Some(source) = &source {
                    stop_rumble(source);
                }
            }
            with(|shared| {
                shared.status = EngineStatus { enabled: false, ..Default::default() };
            });
            ticker.wait(Duration::from_millis(400));
            continue;
        }

        // Lecture des manettes (la manette virtuelle exclue).
        let rescan = rescanned.is_none_or(|at| at.elapsed() >= Duration::from_secs(1));
        if rescan {
            rescanned = Some(Instant::now());
        }
        let mut states: Vec<(SourceKey, PadState)> = Vec::new();
        #[cfg(windows)]
        for slot in 0..4u32 {
            if virtual_pad::slot() == Some(slot) {
                connected[slot as usize] = false;
                continue;
            }
            // Interroger un emplacement vide est lent : seulement à la
            // nouvelle recherche.
            if !connected[slot as usize] && !rescan {
                continue;
            }
            match xinput.get(slot) {
                Some(state) => {
                    connected[slot as usize] = true;
                    states.push((SourceKey::XInput(slot), state));
                }
                None => connected[slot as usize] = false,
            }
        }
        let sony = hid::devices_by_path();
        for (path, device) in &sony {
            states.push((SourceKey::Sony(path.clone()), device.state));
        }

        // Manette source : celle choisie, sinon la dernière utilisée.
        let pinned_key = pinned.and_then(|id| states.iter().find(|(key, _)| key.id() == id).map(|(key, _)| key.clone()));
        let current_present = source.as_ref().is_some_and(|key| states.iter().any(|(k, _)| k == key));
        let next = match pinned_key {
            Some(key) => Some(key),
            None => {
                let current_idle = !current_present
                    || source.as_ref().is_some_and(|key| states.iter().any(|(k, s)| k == key && !is_moving(s)));
                let moving = states.iter().find(|(key, state)| Some(key) != source.as_ref() && is_moving(state));
                match (current_present, moving) {
                    (_, Some((key, _))) if current_idle => Some(key.clone()),
                    (true, _) => source.clone(),
                    (false, _) => states.first().map(|(key, _)| key.clone()),
                }
            }
        };
        if next != source {
            // Changement de manette : la virtuelle repart de zéro.
            if virtual_pad.take().is_some() {
                if let Some(old) = &source {
                    stop_rumble(old);
                }
            }
            source = next;
        }
        let raw = source
            .as_ref()
            .and_then(|key| states.iter().find(|(k, _)| k == key))
            .map(|(_, state)| *state)
            .unwrap_or_default();
        let sony_model = match &source {
            Some(SourceKey::Sony(path)) => sony.iter().find(|(p, _)| p == path).map(|(_, d)| d.model),
            _ => None,
        };

        // Manette virtuelle.
        let (profile, game, preview) = with(|shared| (shared.profile.clone(), shared.game.clone(), shared.preview.clone()));
        let neutral = profile.as_ref().is_none_or(|p| p.settings.is_identity());
        let is_sony = matches!(source, Some(SourceKey::Sony(_)));
        let wanted = config.enabled && source.is_some() && profile.is_some() && (!neutral || (is_sony && config.emulate_playstation));
        let mut error = None;
        if !wanted {
            if virtual_pad.take().is_some() {
                if let Some(source) = &source {
                    stop_rumble(source);
                }
            }
        } else if virtual_pad.is_none() && retry_after.is_none_or(|at| Instant::now() >= at) {
            let key = source.clone().expect("source présente");
            *RUMBLE_TARGET.lock().unwrap_or_else(|p| p.into_inner()) = Some(key.clone());
            let rumble: Option<Box<dyn FnMut(u8, u8) + Send>> =
                if config.forward_rumble { Some(Box::new(forward_rumble)) } else { None };
            #[cfg(windows)]
            let is_connected = |slot: u32| xinput.get(slot).is_some();
            #[cfg(not(windows))]
            let is_connected = |_slot: u32| false;
            match VirtualPad::plug(is_connected, rumble) {
                Ok(pad) => {
                    virtual_pad = Some(pad);
                    retry_after = None;
                }
                Err(message) => {
                    error = Some(message);
                    retry_after = Some(Instant::now() + Duration::from_secs(10));
                }
            }
        }
        if let (Some(pad), Some(profile)) = (virtual_pad.as_mut(), profile.as_ref()) {
            // La touche PS n'existe pas en XInput : recopiée sur la virtuelle.
            // Celle d'une manette Xbox est déjà vue par Windows et Steam.
            // Quick Menu ouvert par-dessus le jeu : la manette sert au menu, le
            // jeu reçoit une manette au repos.
            let output = if crate::quickmenu::blocks_game_pad() {
                mapping::Output::default()
            } else {
                mapping::apply(&profile.settings, &raw, is_sony)
            };
            if let Err(message) = pad.update(&output) {
                error = Some(message);
                virtual_pad = None;
                retry_after = Some(Instant::now() + Duration::from_secs(2));
            }
        }

        // État pour l'interface.
        sequence = sequence.wrapping_add(1);
        let shown = preview.as_ref().or(profile.as_ref().map(|p| &p.settings)).cloned().unwrap_or_default();
        let output = mapping::apply(&shown, &raw, is_sony);
        let source_id = source.as_ref().map(SourceKey::id);
        let devices: Vec<DeviceInfo> = if watching || rescan {
            let mut list: Vec<DeviceInfo> = connected
                .iter()
                .enumerate()
                .filter(|(_, on)| **on)
                .map(|(slot, _)| xinput_device(slot as u32, source == Some(SourceKey::XInput(slot as u32))))
                .collect();
            list.extend(
                sony.iter().map(|(path, device)| sony_device(path, device, source == Some(SourceKey::Sony(path.clone())))),
            );
            list
        } else {
            Vec::new()
        };
        let previous_error = with(|shared| shared.status.error.clone());
        with(|shared| {
            if watching || rescan {
                shared.devices = devices;
            }
            shared.live = LiveState {
                device_id: source_id,
                raw: PadView::from_raw(&raw),
                output: PadView::from_output(&output),
                sequence,
            };
            shared.status = EngineStatus {
                enabled: config.enabled,
                virtual_active: virtual_pad.is_some(),
                virtual_slot: virtual_pad::slot(),
                profile_id: profile.as_ref().map(|p| p.id.clone()),
                profile_name: profile.as_ref().map(|p| p.name.clone()),
                game_id: game.as_ref().map(|g| g.0.clone()),
                game_title: game.as_ref().map(|g| g.1.clone()),
                profile_neutral: neutral,
                rumble: if virtual_pad.is_some() && config.forward_rumble {
                    source.as_ref().map(|key| rumble_route(key, sony_model))
                } else {
                    None
                },
                // Une erreur reste affichée jusqu'à la prochaine tentative.
                error: error.or(if wanted && virtual_pad.is_none() { previous_error } else { None }),
            };
        });

        // Cadence : 2 ms pendant un remapping (latence ajoutée < 1 image),
        // 8 ms pour le test en direct, sinon une veille légère.
        let pause = if virtual_pad.is_some() {
            Duration::from_millis(2)
        } else if watching {
            Duration::from_millis(8)
        } else {
            Duration::from_millis(150)
        };
        ticker.wait(pause);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn source_ids_are_stable() {
        assert_eq!(SourceKey::XInput(2).id(), "xinput:2");
        assert!(SourceKey::Sony(r"\\?\hid#vid_054c".into()).id().starts_with("hid:"));
    }

    #[test]
    fn views_list_pressed_controls() {
        let state = PadState { buttons: pad::A | pad::UP, rt: 0.9, extra: pad::EXTRA_TOUCHPAD, ..Default::default() };
        let view = PadView::from_raw(&state);
        assert_eq!(view.pressed, vec![Control::A, Control::Rt, Control::Up, Control::Touchpad]);
        let output = Output { buttons: pad::B, lt: 1.0, ..Default::default() };
        assert_eq!(PadView::from_output(&output).pressed, vec![Control::B, Control::Lt]);
    }

    #[test]
    fn activity_detection_ignores_small_noise() {
        assert!(!is_moving(&PadState { lx: 0.08, ly: -0.05, ..Default::default() }));
        assert!(is_moving(&PadState { buttons: pad::X, ..Default::default() }));
        assert!(is_moving(&PadState { ry: 0.9, ..Default::default() }));
    }

    /// Moteur complet sur cette machine (pilote ViGEmBus requis) :
    /// `cargo test -- --ignored --nocapture engine_remaps_a_physical_pad`.
    /// Une première manette virtuelle joue la manette « physique » (A
    /// enfoncé, LT à 40 %) ; le moteur, avec un profil A → B et LT ↔ RT, doit
    /// créer sa propre manette sur un autre emplacement et y présenter B et
    /// RT, sans jamais se relire lui-même.
    #[test]
    #[ignore]
    fn engine_remaps_a_physical_pad() {
        use crate::controller::profile::{Family, GLOBAL_ID};
        use vigem_client::{Client, TargetId, XButtons, XGamepad, Xbox360Wired};
        use windows_sys::Win32::UI::Input::XboxController::{XInputGetState, XINPUT_STATE};
        let get = |index: u32| {
            let mut state: XINPUT_STATE = unsafe { std::mem::zeroed() };
            (unsafe { XInputGetState(index, &mut state) } == 0).then_some(state)
        };

        // Manette « physique » simulée.
        let mut physical = Xbox360Wired::new(Client::connect().expect("ViGEmBus"), TargetId::XBOX360_WIRED);
        physical.plugin().unwrap();
        physical.wait_ready().unwrap();
        let held = XGamepad { buttons: XButtons { raw: pad::A }, left_trigger: 102, ..Default::default() };
        let started = Instant::now();
        let physical_slot = loop {
            let _ = physical.update(&held);
            if let Ok(slot) = physical.get_user_index() {
                if get(slot).is_some_and(|s| s.Gamepad.wButtons == pad::A) {
                    break slot;
                }
            }
            assert!(started.elapsed() < Duration::from_secs(3), "manette simulée jamais lue");
            thread::sleep(Duration::from_millis(20));
        };
        println!("manette « physique » simulée : XInput {physical_slot}");

        let mut settings = PadSettings::default();
        settings.buttons.insert(Control::A, Control::B);
        settings.buttons.insert(Control::Lt, Control::Rt);
        settings.buttons.insert(Control::Rt, Control::Lt);
        let profile = Profile {
            id: GLOBAL_ID.into(),
            name: "Test".into(),
            game_id: None,
            family: Family::Any,
            favorite: false,
            created_at: 0,
            updated_at: 0,
            settings,
        };
        let resolver: Resolver = Box::new(move || {
            (EngineConfig { enabled: true, ..Default::default() }, Some(profile.clone()), None)
        });
        thread::spawn(move || run(resolver));

        let started = Instant::now();
        let (slot, seen) = loop {
            if let Some(slot) = virtual_pad::slot() {
                if let Some(state) = get(slot).filter(|s| s.Gamepad.wButtons != 0) {
                    break (slot, state.Gamepad);
                }
            }
            assert!(started.elapsed() < Duration::from_secs(5), "le moteur n'a pas créé sa manette : {:?}", status());
            let _ = physical.update(&held);
            thread::sleep(Duration::from_millis(10));
        };
        println!("manette du moteur : XInput {slot}, le jeu voit boutons {:#06x}, LT {}, RT {}", seen.wButtons, seen.bLeftTrigger, seen.bRightTrigger);
        println!("état : {:?}", status());
        assert_ne!(slot, physical_slot);
        assert_eq!(seen.wButtons, pad::B, "A physique → B");
        assert_eq!((seen.bLeftTrigger, seen.bRightTrigger), (0, 102), "LT physique → RT");
        assert!(crate::controller::is_virtual_slot(slot));
        assert!(!crate::controller::is_virtual_slot(physical_slot));
        assert_eq!(live().device_id, Some(SourceKey::XInput(physical_slot).id()), "source = la manette physique");

        // Relâchement : la manette du moteur suit.
        let _ = physical.update(&XGamepad::default());
        let started = Instant::now();
        while get(slot).is_some_and(|s| s.Gamepad.wButtons != 0) {
            assert!(started.elapsed() < Duration::from_secs(2), "relâchement jamais transmis");
            thread::sleep(Duration::from_millis(10));
        }
        let _ = physical.unplug();
    }
}
