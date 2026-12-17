//! Jeu en pause pendant le Quick Menu.
//!
//! La manette est lue par le jeu quel que soit le focus (XInput, HID) : sans
//! rien faire, les boutons pressés pour naviguer dans le menu font aussi
//! bouger le personnage derrière. Deux protections, au choix du joueur
//! (`QuickMenuConfig::game_input`) :
//!
//! - « pause » : les processus du jeu au premier plan sont suspendus à
//!   l'ouverture et repris à la fermeture. Le jeu ne lit plus rien et
//!   s'arrête net (image figée sous le menu). Jamais quand un anti-triche
//!   tourne (un jeu en ligne suspendu peut être exclu de la partie) : on se
//!   rabat alors sur le blocage ; un processus protégé refuse d'ailleurs
//!   d'être suspendu ;
//! - « block » : la manette virtuelle du Hub (remapping) envoie un état
//!   neutre tant que le menu est ouvert. Sans remapping actif, le jeu lit la
//!   manette physique directement et rien ne peut l'en empêcher.
//!
//! Garde-fous : seuls les processus d'un jeu de la bibliothèque sont
//! suspendus (jamais le Hub, l'explorateur ni un lanceur), la reprise a lieu
//! à chaque fermeture du menu et à la sortie du Hub.

use std::sync::Mutex;

/// Processus suspendus (pid), repris à la fermeture.
static SUSPENDED: Mutex<Vec<u32>> = Mutex::new(Vec::new());

/// Services d'anti-triche : leur présence interdit la suspension.
pub const ANTI_CHEAT: [&str; 12] = [
    "EasyAntiCheat.exe",
    "EasyAntiCheat_EOS.exe",
    "EasyAntiCheat_x64.exe",
    "BEService.exe",
    "BEService_x64.exe",
    "vgc.exe",
    "vgtray.exe",
    "FACEIT.exe",
    "faceitservice.exe",
    "EAAntiCheat.GameService.exe",
    "EAAntiCheat.GameServiceLauncher.exe",
    "PnkBstrA.exe",
];

/// Suspend les processus donnés ; renvoie le nombre de réussites. `still_open`
/// est relu sous le verrou : un menu déjà refermé ne suspend plus rien.
pub fn suspend(pids: &[u32], still_open: impl Fn() -> bool) -> usize {
    let mut suspended = SUSPENDED.lock().unwrap_or_else(|p| p.into_inner());
    if !still_open() {
        return 0;
    }
    let own = std::process::id();
    let mut count = 0;
    for &pid in pids {
        if pid == 0 || pid == own || suspended.contains(&pid) {
            continue;
        }
        if native::suspend(pid) {
            suspended.push(pid);
            count += 1;
        }
    }
    count
}

/// Reprend tout ce qui a été suspendu (fermeture du menu, sortie du Hub).
pub fn resume_all() {
    let mut suspended = SUSPENDED.lock().unwrap_or_else(|p| p.into_inner());
    for pid in suspended.drain(..) {
        native::resume(pid);
    }
}

pub fn is_paused() -> bool {
    !SUSPENDED.lock().unwrap_or_else(|p| p.into_inner()).is_empty()
}

#[cfg(windows)]
mod native {
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::System::LibraryLoader::{GetModuleHandleW, GetProcAddress};
    use windows_sys::Win32::System::Threading::{OpenProcess, PROCESS_SUSPEND_RESUME};

    type NtProcessCall = unsafe extern "system" fn(HANDLE) -> i32;

    /// `NtSuspendProcess` / `NtResumeProcess` (ntdll, non documentées mais
    /// stables depuis Windows XP ; utilisées par le Gestionnaire des tâches
    /// et Process Explorer).
    fn function(name: &[u8]) -> Option<NtProcessCall> {
        let module: Vec<u16> = "ntdll.dll\0".encode_utf16().collect();
        unsafe {
            let ntdll = GetModuleHandleW(module.as_ptr());
            if ntdll.is_null() {
                return None;
            }
            GetProcAddress(ntdll, name.as_ptr()).map(|f| std::mem::transmute::<_, NtProcessCall>(f))
        }
    }

    fn call(pid: u32, name: &[u8]) -> bool {
        let Some(function) = function(name) else { return false };
        unsafe {
            let process = OpenProcess(PROCESS_SUSPEND_RESUME, 0, pid);
            if process.is_null() {
                return false;
            }
            let status = function(process);
            CloseHandle(process);
            status >= 0
        }
    }

    pub fn suspend(pid: u32) -> bool {
        call(pid, b"NtSuspendProcess\0")
    }

    pub fn resume(pid: u32) {
        call(pid, b"NtResumeProcess\0");
    }
}

#[cfg(not(windows))]
mod native {
    pub fn suspend(_pid: u32) -> bool {
        false
    }

    pub fn resume(_pid: u32) {}
}
