//! Manettes, lues en arrière-plan (indépendamment du focus) :
//! - XInput (manettes Xbox, et toute manette passée par Steam Input ou
//!   DS4Windows) ; la touche Xbox n'est visible que par `XInputGetStateEx`
//!   (ordinal 100 de xinput1_4.dll, non documenté mais stable depuis
//!   Windows 8 et utilisé par Steam, SDL…) ;
//! - HID pour les manettes PlayStation (voir `hid`).
//!
//! La touche Xbox / PS ouvre et ferme le Quick Menu. Pendant qu'il est
//! ouvert, les autres boutons sont traduits en événements de navigation
//! envoyés à sa fenêtre (avec répétition quand une direction est tenue) :
//! il n'a ainsi pas à dépendre de l'API Gamepad du moteur web.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;

use super::hid;

// Disposition XInput (`XINPUT_GAMEPAD_*`), plus la touche Xbox (0x0400).
pub const UP: u16 = 0x0001;
pub const DOWN: u16 = 0x0002;
pub const LEFT: u16 = 0x0004;
pub const RIGHT: u16 = 0x0008;
pub const START: u16 = 0x0010;
pub const BACK: u16 = 0x0020;
pub const LS: u16 = 0x0040;
pub const RS: u16 = 0x0080;
pub const LB: u16 = 0x0100;
pub const RB: u16 = 0x0200;
pub const GUIDE: u16 = 0x0400;
pub const A: u16 = 0x1000;
pub const B: u16 = 0x2000;
pub const X: u16 = 0x4000;
pub const Y: u16 = 0x8000;

#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct PadState {
    pub buttons: u16,
    /// Stick gauche, -1…1 ; `ly` positif vers le bas (comme le web).
    pub lx: f32,
    pub ly: f32,
    /// Stick droit, même convention.
    pub rx: f32,
    pub ry: f32,
    /// Gâchettes, 0…1.
    pub lt: f32,
    pub rt: f32,
    /// Boutons absents de XInput (voir `EXTRA_*`).
    pub extra: u8,
}

/// Pavé tactile cliqué (DualSense, DualShock 4).
pub const EXTRA_TOUCHPAD: u8 = 0x01;
/// Bouton micro (DualSense).
pub const EXTRA_MUTE: u8 = 0x02;

/// Événement de navigation envoyé à la fenêtre du Quick Menu.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PadEvent {
    /// « direction », « button » ou « stick » (stick droit : volume).
    pub kind: &'static str,
    /// up / down / left / right, ou south / east / west / north / lb / rb /
    /// lt / rt / start / select (mêmes noms que `useGamepad`), ou
    /// rs_up / rs_down pour le stick droit.
    pub value: &'static str,
    /// Famille de la manette qui l'a produit (symboles affichés).
    pub pad: &'static str,
}

/// Combinaisons de secours (touche Xbox interceptée par la Xbox Game Bar
/// ou Steam).
pub fn combo_mask(combo: &str) -> Option<u16> {
    match combo {
        "view_menu" => Some(BACK | START),
        "l3_r3" => Some(LS | RS),
        "lb_rb_view" => Some(LB | RB | BACK),
        _ => None,
    }
}

const STICK: f32 = 0.5;
const REPEAT_DELAY: Duration = Duration::from_millis(380);
const REPEAT_INTERVAL: Duration = Duration::from_millis(120);

/// Traduit l'état combiné des manettes en événements (fronts montants et
/// répétition des directions).
/// Gâchette enfoncée au-delà de ce seuil, relâchée sous `TRIGGER_RELEASE`.
const TRIGGER_PRESS: f32 = 0.6;
const TRIGGER_RELEASE: f32 = 0.3;

#[derive(Default)]
pub struct Navigator {
    previous: u16,
    held: Option<&'static str>,
    next_repeat: Option<Instant>,
    lt: bool,
    rt: bool,
    stick: Option<&'static str>,
    stick_repeat: Option<Instant>,
}

/// Stick droit vertical (volume de la musique).
fn stick_of(state: &PadState) -> Option<&'static str> {
    if state.ry < -STICK {
        Some("rs_up")
    } else if state.ry > STICK {
        Some("rs_down")
    } else {
        None
    }
}

fn direction_of(state: &PadState) -> Option<&'static str> {
    let b = state.buttons;
    if b & UP != 0 || state.ly < -STICK {
        Some("up")
    } else if b & DOWN != 0 || state.ly > STICK {
        Some("down")
    } else if b & LEFT != 0 || state.lx < -STICK {
        Some("left")
    } else if b & RIGHT != 0 || state.lx > STICK {
        Some("right")
    } else {
        None
    }
}

impl Navigator {
    pub fn step(&mut self, state: PadState, now: Instant) -> Vec<(&'static str, &'static str)> {
        let mut events = Vec::new();
        let direction = direction_of(&state);
        if direction != self.held {
            self.held = direction;
            self.next_repeat = Some(now + REPEAT_DELAY);
            if let Some(direction) = direction {
                events.push(("direction", direction));
            }
        } else if let (Some(direction), Some(at)) = (direction, self.next_repeat) {
            if now >= at {
                self.next_repeat = Some(now + REPEAT_INTERVAL);
                events.push(("direction", direction));
            }
        }
        let pressed = state.buttons & !self.previous;
        for (bit, name) in
            [(A, "south"), (B, "east"), (X, "west"), (Y, "north"), (LB, "lb"), (RB, "rb"), (START, "start"), (BACK, "select")]
        {
            if pressed & bit != 0 {
                events.push(("button", name));
            }
        }
        self.previous = state.buttons;
        // Gâchettes : un appui à chaque enfoncement (avec hystérésis).
        for (value, held, name) in [(state.lt, &mut self.lt, "lt"), (state.rt, &mut self.rt, "rt")] {
            if !*held && value > TRIGGER_PRESS {
                *held = true;
                events.push(("button", name));
            } else if *held && value < TRIGGER_RELEASE {
                *held = false;
            }
        }
        // Stick droit : comme une direction tenue (répétition).
        let stick = stick_of(&state);
        if stick != self.stick {
            self.stick = stick;
            self.stick_repeat = Some(now + REPEAT_DELAY);
            if let Some(stick) = stick {
                events.push(("stick", stick));
            }
        } else if let (Some(stick), Some(at)) = (stick, self.stick_repeat) {
            if now >= at {
                self.stick_repeat = Some(now + REPEAT_INTERVAL * 2);
                events.push(("stick", stick));
            }
        }
        events
    }
}

/* ---------------------------------------------------------------- */
/* XInput                                                            */
/* ---------------------------------------------------------------- */

use windows_sys::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
use windows_sys::Win32::UI::Input::XboxController::{
    XInputGetBatteryInformation, XInputGetState, BATTERY_DEVTYPE_GAMEPAD, XINPUT_BATTERY_INFORMATION, XINPUT_STATE,
};

type GetStateEx = unsafe extern "system" fn(u32, *mut XINPUT_STATE) -> u32;

/// `XINPUT_STATE` suivi d'une marge : certaines versions de
/// `XInputGetStateEx` écrivent un mot de plus.
#[repr(C)]
struct StateEx {
    state: XINPUT_STATE,
    _reserved: [u32; 2],
}

pub struct XInput {
    ex: Option<GetStateEx>,
}

impl XInput {
    pub fn load() -> Self {
        let name: Vec<u16> = "xinput1_4.dll\0".encode_utf16().collect();
        unsafe {
            let library = LoadLibraryW(name.as_ptr());
            if library.is_null() {
                return XInput { ex: None };
            }
            // Import par numéro d'ordre (100).
            let function = GetProcAddress(library, 100usize as *const u8);
            XInput { ex: function.map(|f| std::mem::transmute::<_, GetStateEx>(f)) }
        }
    }

    pub fn get(&self, index: u32) -> Option<PadState> {
        let mut raw: StateEx = unsafe { std::mem::zeroed() };
        let result = match self.ex {
            Some(get) => unsafe { get(index, &mut raw.state) },
            None => unsafe { XInputGetState(index, &mut raw.state) },
        };
        if result != 0 {
            return None;
        }
        Some(from_xinput(&raw.state.Gamepad))
    }
}

/// État XInput brut → `PadState` (axes -1…1, vertical positif vers le bas).
pub fn from_xinput(pad: &windows_sys::Win32::UI::Input::XboxController::XINPUT_GAMEPAD) -> PadState {
    let axis = |value: i16| (f32::from(value) / 32767.0).clamp(-1.0, 1.0);
    PadState {
        buttons: pad.wButtons,
        lx: axis(pad.sThumbLX),
        ly: -axis(pad.sThumbLY),
        rx: axis(pad.sThumbRX),
        ry: -axis(pad.sThumbRY),
        lt: f32::from(pad.bLeftTrigger) / 255.0,
        rt: f32::from(pad.bRightTrigger) / 255.0,
        extra: 0,
    }
}

static XINPUT_CONNECTED: Mutex<[bool; 4]> = Mutex::new([false; 4]);
static GUIDE_SUPPORTED: AtomicBool = AtomicBool::new(false);

/// La touche Xbox est lisible (XInputGetStateEx disponible).
pub fn guide_supported() -> bool {
    GUIDE_SUPPORTED.load(Ordering::Relaxed)
}

/* ---------------------------------------------------------------- */
/* Boucle                                                            */
/* ---------------------------------------------------------------- */

pub fn spawn() {
    thread::Builder::new().name("quick-menu-pad".into()).spawn(pad_loop).ok();
}

fn pad_loop() {
    const RESCAN: Duration = Duration::from_secs(2);
    let xinput = XInput::load();
    GUIDE_SUPPORTED.store(xinput.ex.is_some(), Ordering::Relaxed);
    let mut connected = [false; 4];
    let mut scanned: Option<Instant> = None;
    let mut trigger_held = false;
    let mut navigator = Navigator::default();
    let mut last_pad = "xbox";

    loop {
        let open = super::is_open();
        thread::sleep(Duration::from_millis(if open { 16 } else { 30 }));
        let config = super::trigger_config();

        let rescan = scanned.is_none_or(|at| at.elapsed() >= RESCAN);
        if rescan {
            scanned = Some(Instant::now());
        }
        let mut xbox = PadState::default();
        for index in 0..4 {
            // La manette virtuelle du Hub (remapping) recopie la manette
            // physique : la lire ferait doublon.
            if crate::controller::is_virtual_slot(index as u32) {
                connected[index] = false;
                continue;
            }
            if !connected[index] && !rescan {
                continue;
            }
            match xinput.get(index as u32) {
                Some(state) => {
                    connected[index] = true;
                    merge(&mut xbox, state);
                }
                None => connected[index] = false,
            }
        }
        *XINPUT_CONNECTED.lock().unwrap() = connected;
        let mut sony = PadState::default();
        for state in hid::states() {
            merge(&mut sony, state);
        }

        let combo = combo_mask(&config.pad_combo);
        let triggered = config.enabled
            && ((config.guide_button && xbox.buttons & GUIDE != 0)
                || (config.ps_button && sony.buttons & GUIDE != 0)
                || combo.is_some_and(|mask| xbox.buttons & mask == mask || sony.buttons & mask == mask));
        if triggered && !trigger_held {
            last_pad = if sony.buttons & GUIDE != 0 { "playstation" } else { "xbox" };
            super::toggle_from_thread("controller");
        }
        trigger_held = triggered;

        // Famille de la dernière manette utilisée (symboles des boutons).
        if sony.buttons != 0 {
            last_pad = "playstation";
        } else if xbox.buttons != 0 {
            last_pad = "xbox";
        }
        let mut combined = xbox;
        merge(&mut combined, sony);
        // La touche Xbox / PS et la combinaison ne naviguent pas.
        combined.buttons &= !GUIDE;
        if let Some(mask) = combo.filter(|mask| combined.buttons & mask == *mask) {
            combined.buttons &= !mask;
        }
        let events = navigator.step(combined, Instant::now());
        if open {
            for (kind, value) in events {
                super::emit_pad(PadEvent { kind, value, pad: last_pad });
            }
        }
    }
}

fn merge(into: &mut PadState, state: PadState) {
    into.buttons |= state.buttons;
    for (to, from) in [(&mut into.lx, state.lx), (&mut into.ly, state.ly), (&mut into.rx, state.rx), (&mut into.ry, state.ry)] {
        if from.abs() > to.abs() {
            *to = from;
        }
    }
    into.lt = into.lt.max(state.lt);
    into.rt = into.rt.max(state.rt);
}

/* ---------------------------------------------------------------- */
/* Périphériques                                                     */
/* ---------------------------------------------------------------- */

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceInfo {
    /// « xbox » ou « playstation ».
    pub kind: &'static str,
    pub name: String,
    /// usb / bluetooth / wireless / unknown.
    pub connection: &'static str,
    /// Pourcentage, quand la manette le donne.
    pub battery_percent: Option<u8>,
    /// Niveau approximatif (XInput : vide, faible, moyen, plein).
    pub battery_level: Option<&'static str>,
    pub charging: bool,
}

pub fn devices() -> Vec<DeviceInfo> {
    let mut list = Vec::new();
    let connected = *XINPUT_CONNECTED.lock().unwrap();
    for (index, on) in connected.iter().enumerate() {
        if !on {
            continue;
        }
        let mut info: XINPUT_BATTERY_INFORMATION = unsafe { std::mem::zeroed() };
        let ok = unsafe { XInputGetBatteryInformation(index as u32, BATTERY_DEVTYPE_GAMEPAD as _, &mut info) } == 0;
        // BatteryType : 0 déconnectée, 1 filaire, 2 alcaline, 3 NiMH, 0xFF inconnue.
        let kind = if ok { info.BatteryType as u8 } else { 0xFF };
        let (connection, level) = match kind {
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
        };
        list.push(DeviceInfo {
            kind: "xbox",
            name: format!("Manette XInput n° {}", index + 1),
            connection,
            battery_percent: None,
            battery_level: level,
            charging: false,
        });
    }
    for device in hid::devices() {
        list.push(DeviceInfo {
            kind: "playstation",
            name: match device.model {
                hid::Model::DualSense => "DualSense (PS5)".into(),
                hid::Model::DualShock4 => "DualShock 4 (PS4)".into(),
            },
            connection: if device.bluetooth { "bluetooth" } else { "usb" },
            battery_percent: device.battery.map(|battery| battery.percent),
            battery_level: None,
            charging: device.battery.is_some_and(|battery| battery.charging),
        });
    }
    list
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn navigator_emits_edges_and_repeats() {
        let mut nav = Navigator::default();
        let start = Instant::now();
        let a = PadState { buttons: A, ..Default::default() };
        assert_eq!(nav.step(a, start), vec![("button", "south")]);
        // Maintenu : pas de nouvel appui.
        assert!(nav.step(a, start + Duration::from_millis(16)).is_empty());
        let down = PadState { buttons: DOWN, ..Default::default() };
        assert_eq!(nav.step(down, start + Duration::from_millis(32)), vec![("direction", "down")]);
        assert!(nav.step(down, start + Duration::from_millis(200)).is_empty());
        assert_eq!(nav.step(down, start + Duration::from_millis(420)), vec![("direction", "down")]);
        assert_eq!(nav.step(down, start + Duration::from_millis(545)), vec![("direction", "down")]);
        // Stick gauche vers la gauche.
        let stick = PadState { lx: -0.9, ..Default::default() };
        assert_eq!(nav.step(stick, start + Duration::from_millis(600)), vec![("direction", "left")]);
    }

    #[test]
    fn triggers_and_right_stick() {
        let mut nav = Navigator::default();
        let start = Instant::now();
        let pressed = PadState { rt: 0.9, ..Default::default() };
        assert_eq!(nav.step(pressed, start), vec![("button", "rt")]);
        // Toujours enfoncée, puis à peine relâchée : pas de nouvel appui.
        assert!(nav.step(PadState { rt: 0.5, ..Default::default() }, start).is_empty());
        assert!(nav.step(pressed, start).is_empty());
        assert!(nav.step(PadState::default(), start).is_empty());
        assert_eq!(nav.step(PadState { lt: 1.0, ..Default::default() }, start), vec![("button", "lt")]);
        let up = PadState { ry: -0.9, ..Default::default() };
        let later = start + Duration::from_millis(10);
        assert_eq!(nav.step(up, later), vec![("stick", "rs_up")]);
        assert!(nav.step(up, later + Duration::from_millis(100)).is_empty());
        assert_eq!(nav.step(up, later + Duration::from_millis(400)), vec![("stick", "rs_up")]);
    }

    #[test]
    fn combos_are_known() {
        assert_eq!(combo_mask("view_menu"), Some(BACK | START));
        assert_eq!(combo_mask("off"), None);
    }
}
