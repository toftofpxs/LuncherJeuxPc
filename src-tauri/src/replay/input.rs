//! Déclencheurs de la sauvegarde, actifs même quand le jeu est au premier
//! plan : raccourci clavier global (`RegisterHotKey`, traité par Windows
//! avant le jeu) et combinaison de boutons lue par XInput (lecture de l'état
//! de la manette, indépendante du focus).

use std::sync::atomic::{AtomicU32, Ordering};
use std::thread;
use std::time::{Duration, Instant};

/// Fil du raccourci clavier (pour lui demander de se réinscrire).
static HOTKEY_THREAD: AtomicU32 = AtomicU32::new(0);
const RELOAD: u32 = 0x8000 + 1; // WM_APP + 1
const HOTKEY_ID: i32 = 0x4748; // « GH » : sauvegarde
const TOGGLE_ID: i32 = 0x4749; // activation / arrêt

const MOD_ALT: u32 = 0x1;
const MOD_CONTROL: u32 = 0x2;
const MOD_SHIFT: u32 = 0x4;
const MOD_WIN: u32 = 0x8;
const MOD_NOREPEAT: u32 = 0x4000;

/// « Ctrl+Shift+S », « Alt+F10 »… → (modificateurs, code de touche).
pub fn parse_hotkey(text: &str) -> Result<(u32, u32), String> {
    let mut modifiers = 0;
    let mut key = None;
    for part in text.split('+').map(str::trim).filter(|part| !part.is_empty()) {
        match part.to_ascii_lowercase().as_str() {
            "ctrl" | "control" => modifiers |= MOD_CONTROL,
            "alt" => modifiers |= MOD_ALT,
            "shift" | "maj" => modifiers |= MOD_SHIFT,
            "win" | "meta" => modifiers |= MOD_WIN,
            other => {
                if key.is_some() {
                    return Err(format!("Raccourci invalide : « {text} »."));
                }
                key = Some(virtual_key(other).ok_or_else(|| format!("Touche non prise en charge : « {part} »."))?);
            }
        }
    }
    let key = key.ok_or_else(|| format!("Raccourci sans touche : « {text} »."))?;
    // Une touche seule n'est permise que pour les touches de fonction et
    // Impr. écran (sinon, la frappe normale déclencherait des clips).
    let standalone = (0x70..=0x87).contains(&key) || matches!(key, 0x2C | 0x13 | 0x91);
    if modifiers == 0 && !standalone {
        return Err("Ajoutez Ctrl, Alt ou Maj à cette touche.".into());
    }
    Ok((modifiers, key))
}

fn virtual_key(name: &str) -> Option<u32> {
    let bytes = name.as_bytes();
    if bytes.len() == 1 && (bytes[0].is_ascii_alphanumeric()) {
        return Some(u32::from(bytes[0].to_ascii_uppercase()));
    }
    if let Some(number) = name.strip_prefix('f').and_then(|n| n.parse::<u32>().ok()) {
        if (1..=24).contains(&number) {
            return Some(0x70 + number - 1);
        }
    }
    Some(match name {
        "printscreen" | "print" | "impr" => 0x2C,
        "pause" => 0x13,
        "scrolllock" => 0x91,
        "insert" => 0x2D,
        "delete" => 0x2E,
        "home" => 0x24,
        "end" => 0x23,
        "pageup" => 0x21,
        "pagedown" => 0x22,
        "space" => 0x20,
        _ => return None,
    })
}

/// Combinaison de boutons XInput.
pub fn pad_mask(combo: &str) -> Option<u16> {
    const START: u16 = 0x0010;
    const BACK: u16 = 0x0020;
    const LEFT_THUMB: u16 = 0x0040;
    const RIGHT_THUMB: u16 = 0x0080;
    const LEFT_SHOULDER: u16 = 0x0100;
    const RIGHT_SHOULDER: u16 = 0x0200;
    match combo {
        "view_rb" => Some(BACK | RIGHT_SHOULDER),
        "view_lb" => Some(BACK | LEFT_SHOULDER),
        "l3_r3" => Some(LEFT_THUMB | RIGHT_THUMB),
        "view_menu" => Some(BACK | START),
        _ => None,
    }
}

pub fn spawn() {
    thread::Builder::new().name("replay-hotkey".into()).spawn(hotkey_loop).ok();
    thread::Builder::new().name("replay-pad".into()).spawn(pad_loop).ok();
}

/// Réinscrit le raccourci après un changement de réglage.
pub fn reload_hotkey() {
    #[cfg(windows)]
    {
        let thread = HOTKEY_THREAD.load(Ordering::SeqCst);
        if thread != 0 {
            unsafe { windows_sys::Win32::UI::WindowsAndMessaging::PostThreadMessageW(thread, RELOAD, 0, 0) };
        }
    }
}

#[cfg(windows)]
fn hotkey_loop() {
    use windows_sys::Win32::System::Threading::GetCurrentThreadId;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{RegisterHotKey, UnregisterHotKey};
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetMessageW, PeekMessageW, MSG, PM_NOREMOVE, WM_HOTKEY};

    let register_one = |id: i32, text: &str| -> Option<String> {
        unsafe { UnregisterHotKey(std::ptr::null_mut(), id) };
        if text.trim().is_empty() {
            return None;
        }
        match parse_hotkey(text) {
            Ok((modifiers, key)) => {
                let ok = unsafe { RegisterHotKey(std::ptr::null_mut(), id, modifiers | MOD_NOREPEAT, key) } != 0;
                (!ok).then(|| {
                    format!("« {text} » est déjà utilisé par une autre application (AMD Adrenalin, Xbox Game Bar…).")
                })
            }
            Err(error) => Some(error),
        }
    };
    let register = || {
        let (save, toggle) = super::hotkeys();
        let errors: Vec<String> =
            [register_one(HOTKEY_ID, &save), register_one(TOGGLE_ID, &toggle)].into_iter().flatten().collect();
        super::set_hotkey_error((!errors.is_empty()).then(|| errors.join(" ")));
    };

    unsafe {
        let mut msg: MSG = std::mem::zeroed();
        // Crée la file de messages du fil avant de publier son identifiant.
        PeekMessageW(&mut msg, std::ptr::null_mut(), 0, 0, PM_NOREMOVE);
        HOTKEY_THREAD.store(GetCurrentThreadId(), Ordering::SeqCst);
        register();
        while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
            if msg.message == WM_HOTKEY && msg.wParam == HOTKEY_ID as usize {
                super::trigger("keyboard", Instant::now());
            } else if msg.message == WM_HOTKEY && msg.wParam == TOGGLE_ID as usize {
                super::toggle("keyboard");
            } else if msg.message == RELOAD {
                register();
            }
        }
    }
}

#[cfg(not(windows))]
fn hotkey_loop() {}

#[cfg(windows)]
fn pad_loop() {
    use windows_sys::Win32::UI::Input::XboxController::{XInputGetState, XINPUT_STATE};

    const POLL: Duration = Duration::from_millis(16);
    /// Interroger un emplacement vide est lent : rarement.
    const RESCAN: Duration = Duration::from_secs(2);
    let mut connected = [false; 4];
    let mut held = [false; 4];
    let mut scanned = Instant::now() - RESCAN;
    loop {
        thread::sleep(POLL);
        let Some(mask) = pad_mask(&super::pad_combo()) else {
            thread::sleep(Duration::from_millis(500));
            continue;
        };
        let rescan = scanned.elapsed() >= RESCAN;
        if rescan {
            scanned = Instant::now();
        }
        for index in 0..4 {
            if !connected[index] && !rescan {
                continue;
            }
            let mut state: XINPUT_STATE = unsafe { std::mem::zeroed() };
            connected[index] = unsafe { XInputGetState(index as u32, &mut state) } == 0;
            let pressed = connected[index] && state.Gamepad.wButtons & mask == mask;
            if pressed && !held[index] {
                super::trigger("controller", Instant::now());
            }
            held[index] = pressed;
        }
        super::set_pad_connected(connected.iter().any(|&c| c));
    }
}

#[cfg(not(windows))]
fn pad_loop() {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_common_shortcuts() {
        assert_eq!(parse_hotkey("Alt+F10"), Ok((MOD_ALT, 0x79)));
        assert_eq!(parse_hotkey("Ctrl+Shift+S"), Ok((MOD_CONTROL | MOD_SHIFT, u32::from(b'S'))));
        assert_eq!(parse_hotkey("F9"), Ok((0, 0x78)));
        assert!(parse_hotkey("S").is_err());
        assert!(parse_hotkey("Ctrl+Shift").is_err());
        assert!(parse_hotkey("Ctrl+A+B").is_err());
    }
}
