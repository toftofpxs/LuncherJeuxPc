//! Raccourci clavier global du Quick Menu (`RegisterHotKey` : traité par
//! Windows avant le jeu, même en plein écran). Même analyse des
//! combinaisons que l'Instant Replay.

use std::sync::atomic::{AtomicU32, Ordering};
use std::thread;

use crate::replay::input::parse_hotkey;

static THREAD: AtomicU32 = AtomicU32::new(0);
const RELOAD: u32 = 0x8000 + 2; // WM_APP + 2
const HOTKEY_ID: i32 = 0x474B; // « GK »
const MOD_NOREPEAT: u32 = 0x4000;

pub fn spawn() {
    thread::Builder::new().name("quick-menu-hotkey".into()).spawn(hotkey_loop).ok();
}

/// Réinscrit le raccourci après un changement de réglage.
pub fn reload() {
    let thread = THREAD.load(Ordering::SeqCst);
    if thread != 0 {
        unsafe { windows_sys::Win32::UI::WindowsAndMessaging::PostThreadMessageW(thread, RELOAD, 0, 0) };
    }
}

fn hotkey_loop() {
    use windows_sys::Win32::System::Threading::GetCurrentThreadId;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{RegisterHotKey, UnregisterHotKey};
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetMessageW, PeekMessageW, MSG, PM_NOREMOVE, WM_HOTKEY};

    let register = || {
        unsafe { UnregisterHotKey(std::ptr::null_mut(), HOTKEY_ID) };
        let (enabled, text) = super::hotkey_config();
        let error = if !enabled || text.trim().is_empty() {
            None
        } else {
            match parse_hotkey(&text) {
                Ok((modifiers, key)) => {
                    let ok = unsafe { RegisterHotKey(std::ptr::null_mut(), HOTKEY_ID, modifiers | MOD_NOREPEAT, key) } != 0;
                    (!ok).then(|| format!("« {text} » est déjà utilisé par une autre application. Choisissez un autre raccourci."))
                }
                Err(error) => Some(error),
            }
        };
        super::set_hotkey_error(error);
    };

    unsafe {
        let mut msg: MSG = std::mem::zeroed();
        // Crée la file de messages du fil avant de publier son identifiant.
        PeekMessageW(&mut msg, std::ptr::null_mut(), 0, 0, PM_NOREMOVE);
        THREAD.store(GetCurrentThreadId(), Ordering::SeqCst);
        register();
        while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
            if msg.message == WM_HOTKEY && msg.wParam == HOTKEY_ID as usize {
                super::toggle_from_thread("keyboard");
            } else if msg.message == RELOAD {
                register();
            }
        }
    }
}
