//! Retour haptique de la manette dans l'interface du Hub :
//! - XInput : manettes Xbox (et toute manette présentée comme telle par
//!   DS4Windows ou Steam Input) ;
//! - HID : manette Sony DualSense (PS5), en USB ou en Bluetooth (`dualsense`).
//!
//! Une impulsion = les deux moteurs réglés pendant une courte durée, puis
//! arrêtés. Une nouvelle impulsion remplace la précédente (compteur de
//! génération) : l'arrêt programmé d'une ancienne ne coupe jamais la suivante.

#[cfg(windows)]
mod dualsense;

use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use serde::Serialize;

/// Manettes qui ont reçu une impulsion.
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RumbleReport {
    /// Emplacements XInput (0–3).
    pub xinput: Vec<u32>,
    /// Nombre de manettes DualSense.
    pub dualsense: usize,
}

impl RumbleReport {
    fn reached(&self) -> bool {
        !self.xinput.is_empty() || self.dualsense > 0
    }
}

static GENERATION: AtomicU64 = AtomicU64::new(0);
/// Plafond de durée : une vibration d'interface reste brève.
const MAX_DURATION_MS: u64 = 400;

/// Vitesse d'un moteur (0–65535) depuis une intensité 0–1.
fn speed(level: f64) -> u16 {
    (level.clamp(0.0, 1.0) * f64::from(u16::MAX)).round() as u16
}

/// Règle les moteurs de toutes les manettes (XInput et DualSense).
#[cfg(windows)]
fn set_motors(strong: u16, weak: u16) -> RumbleReport {
    use windows_sys::Win32::UI::Input::XboxController::{XInputSetState, XINPUT_VIBRATION};
    let vibration = XINPUT_VIBRATION { wLeftMotorSpeed: strong, wRightMotorSpeed: weak };
    RumbleReport {
        // Les 4 emplacements XInput : une manette absente renvoie une erreur
        // (ERROR_DEVICE_NOT_CONNECTED), on ne garde que les autres.
        // La manette virtuelle du Hub (remapping) est exclue : elle renvoie ses
        // vibrations à la manette physique, qui vibrerait deux fois.
        xinput: (0..4)
            .filter(|index| !crate::controller::is_virtual_slot(*index))
            .filter(|index| unsafe { XInputSetState(*index, &vibration) } == 0)
            .collect(),
        // Moteurs de la DualSense sur 8 bits.
        dualsense: dualsense::set_motors((strong >> 8) as u8, (weak >> 8) as u8),
    }
}

/// Moteurs (0–255) des DualSense seules : vibrations d'un jeu renvoyées par
/// la manette virtuelle du remapping. Renvoie combien les ont reçues.
#[cfg(windows)]
pub fn dualsense_motors(strong: u8, weak: u8) -> usize {
    dualsense::set_motors(strong, weak)
}

#[cfg(not(windows))]
fn set_motors(_strong: u16, _weak: u16) -> RumbleReport {
    RumbleReport::default()
}

/// Impulsion : moteur fort (gauche, basse fréquence) et faible (droit).
/// Renvoie les manettes qui l'ont reçue (aucune : l'interface essaie alors
/// l'API Gamepad du moteur web).
#[tauri::command(async)]
pub fn pad_rumble(strong: f64, weak: f64, duration_ms: u64) -> RumbleReport {
    let generation = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    let (strong, weak) = (speed(strong), speed(weak));
    if strong == 0 && weak == 0 {
        return set_motors(0, 0);
    }
    let reached = set_motors(strong, weak);
    if !reached.reached() {
        return reached;
    }
    let duration = Duration::from_millis(duration_ms.clamp(10, MAX_DURATION_MS));
    std::thread::spawn(move || {
        std::thread::sleep(duration);
        if GENERATION.load(Ordering::SeqCst) == generation {
            set_motors(0, 0);
        }
    });
    reached
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Diagnostic sur la machine : `cargo test -- --ignored --nocapture xinput_diagnostic`.
    /// Liste les emplacements XInput et fait vibrer 1 s ceux qui sont branchés.
    #[cfg(windows)]
    #[test]
    #[ignore]
    fn xinput_diagnostic() {
        use windows_sys::Win32::UI::Input::XboxController::{XInputGetState, XInputSetState, XINPUT_STATE, XINPUT_VIBRATION};
        for index in 0..4u32 {
            let mut state: XINPUT_STATE = unsafe { std::mem::zeroed() };
            let get = unsafe { XInputGetState(index, &mut state) };
            let on = XINPUT_VIBRATION { wLeftMotorSpeed: 40_000, wRightMotorSpeed: 40_000 };
            let set = unsafe { XInputSetState(index, &on) };
            println!("emplacement {index} : GetState={get} ({}) SetState={set}", if get == 0 { "branchée" } else { "absente" });
        }
        std::thread::sleep(std::time::Duration::from_millis(1000));
        let off = XINPUT_VIBRATION { wLeftMotorSpeed: 0, wRightMotorSpeed: 0 };
        for index in 0..4u32 {
            unsafe { XInputSetState(index, &off) };
        }
    }

    #[test]
    fn speeds_are_clamped() {
        assert_eq!(speed(0.0), 0);
        assert_eq!(speed(1.0), u16::MAX);
        assert_eq!(speed(2.0), u16::MAX);
        assert_eq!(speed(-1.0), 0);
        assert_eq!(speed(0.5), 32768);
    }
}
