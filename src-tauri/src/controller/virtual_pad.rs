//! Manette Xbox 360 virtuelle, créée par le pilote ViGEmBus (Nefarius) :
//! c'est elle que voient les jeux quand un profil change le comportement
//! de la manette. Le client parle directement au pilote (`vigem-client`,
//! sans DLL).
//!
//! Le Hub retient son emplacement XInput (`VIRTUAL_SLOT`) pour ne jamais la
//! relire lui-même (Quick Menu, vibrations, moteur) : la relire créerait une
//! boucle ou des doubles appuis.

use std::sync::atomic::{AtomicU32, Ordering};
use std::thread;
use std::time::{Duration, Instant};

use vigem_client::{Client, TargetId, XButtons, XGamepad, Xbox360Wired};

use super::mapping::Output;

const NO_SLOT: u32 = u32::MAX;
static VIRTUAL_SLOT: AtomicU32 = AtomicU32::new(NO_SLOT);

/// Emplacement XInput occupé par la manette virtuelle du Hub.
pub fn slot() -> Option<u32> {
    match VIRTUAL_SLOT.load(Ordering::Relaxed) {
        NO_SLOT => None,
        slot => Some(slot),
    }
}

fn describe(error: vigem_client::Error) -> String {
    use vigem_client::Error;
    match error {
        Error::BusNotFound => "Le pilote ViGEmBus n'est pas installé : il est nécessaire pour appliquer les profils dans les jeux.".into(),
        Error::BusAccessFailed(code) => format!("Le pilote ViGEmBus refuse l'accès (erreur {code})."),
        Error::BusVersionMismatch => "Version du pilote ViGEmBus incompatible : installez la dernière version.".into(),
        Error::NoFreeSlot => "Plus d'emplacement libre pour une manette virtuelle (4 manettes XInput au maximum).".into(),
        other => format!("Manette virtuelle indisponible ({other})."),
    }
}

/// Le pilote ViGEmBus répond (installé et démarré).
pub fn driver_available() -> Result<(), String> {
    Client::connect().map(|_| ()).map_err(describe)
}

fn to_axis(value: f32) -> i16 {
    (value.clamp(-1.0, 1.0) * 32767.0).round() as i16
}

fn to_trigger(value: f32) -> u8 {
    (value.clamp(0.0, 1.0) * 255.0).round() as u8
}

/// Sortie d'un profil → rapport XInput (vertical positif vers le haut).
pub fn to_report(output: &Output) -> XGamepad {
    XGamepad {
        buttons: XButtons { raw: output.buttons },
        left_trigger: to_trigger(output.lt),
        right_trigger: to_trigger(output.rt),
        thumb_lx: to_axis(output.lx),
        thumb_ly: to_axis(-output.ly),
        thumb_rx: to_axis(output.rx),
        thumb_ry: to_axis(-output.ry),
    }
}

pub struct VirtualPad {
    target: Xbox360Wired<Client>,
    last: Option<XGamepad>,
    last_sent: Instant,
    /// Envois refusés d'affilée (manette pas encore prête).
    failures: u32,
}

impl VirtualPad {
    /// Branche la manette virtuelle. `is_connected` lit un emplacement
    /// XInput : la manette du Hub est celle qui apparaît sur un emplacement
    /// libre juste avant. `on_rumble(grave, aigu)` reçoit les vibrations
    /// demandées par le jeu.
    pub fn plug(
        is_connected: impl Fn(u32) -> bool,
        on_rumble: Option<Box<dyn FnMut(u8, u8) + Send>>,
    ) -> Result<VirtualPad, String> {
        let connected_before = [0, 1, 2, 3].map(&is_connected);
        // Juste après un débranchement, le pilote refuse parfois un nouveau
        // branchement (erreur 483) : quelques essais espacés.
        let mut attempt = 0;
        let mut target = loop {
            attempt += 1;
            let client = Client::connect().map_err(describe)?;
            let mut target = Xbox360Wired::new(client, TargetId::XBOX360_WIRED);
            let plugged = target.plugin().and_then(|()| target.wait_ready());
            match plugged {
                Ok(()) => break target,
                Err(error) => {
                    let _ = target.unplug();
                    if attempt >= 4 || matches!(error, vigem_client::Error::BusNotFound | vigem_client::Error::BusVersionMismatch) {
                        return Err(describe(error));
                    }
                    thread::sleep(Duration::from_millis(250));
                }
            }
        };
        if let Some(mut callback) = on_rumble {
            if let Ok(notification) = target.request_notification() {
                // Le fil s'arrête seul quand la manette est débranchée.
                notification.spawn_thread(move |_, data| callback(data.large_motor, data.small_motor));
            }
        }
        // Emplacement XInput : un emplacement libre avant le branchement, qui
        // répond maintenant. Le pilote annonce parfois un emplacement trop tôt
        // (celui d'une autre manette) : son indication n'est retenue que si
        // elle désigne un emplacement libre auparavant.
        let started = Instant::now();
        let mut slot = None;
        while slot.is_none() && started.elapsed() < Duration::from_millis(1500) {
            let fresh = |index: u32| index < 4 && !connected_before[index as usize] && is_connected(index);
            slot = match target.get_user_index() {
                Ok(index) if fresh(index) => Some(index),
                _ => (0..4u32).find(|index| fresh(*index)),
            };
            if slot.is_none() {
                thread::sleep(Duration::from_millis(30));
            }
        }
        match slot {
            Some(slot) => VIRTUAL_SLOT.store(slot, Ordering::Relaxed),
            None => {
                // Sans son emplacement, le Hub risquerait de relire sa propre
                // sortie : on renonce plutôt.
                let _ = target.unplug();
                return Err("La manette virtuelle n'a pas reçu d'emplacement XInput.".into());
            }
        }
        Ok(VirtualPad { target, last: None, last_sent: Instant::now(), failures: 0 })
    }

    /// Envoie l'état au jeu (seulement s'il a changé, et au moins toutes les
    /// 500 ms par sécurité).
    pub fn update(&mut self, output: &Output) -> Result<(), String> {
        let report = to_report(output);
        if self.last == Some(report) && self.last_sent.elapsed() < Duration::from_millis(500) {
            return Ok(());
        }
        match self.target.update(&report) {
            Ok(()) => {
                self.last = Some(report);
                self.last_sent = Instant::now();
                self.failures = 0;
                Ok(())
            }
            // Les premiers envois après le branchement peuvent être refusés le
            // temps que Windows installe la manette : on réessaie au tour
            // suivant, et on n'abandonne qu'après ~1 s de refus.
            Err(error) => {
                self.failures += 1;
                if self.failures > 500 {
                    Err(describe(error))
                } else {
                    Ok(())
                }
            }
        }
    }
}

impl Drop for VirtualPad {
    fn drop(&mut self) {
        // État neutre avant de débrancher : aucun bouton ne reste « tenu ».
        let _ = self.target.update(&XGamepad::default());
        let _ = self.target.unplug();
        VIRTUAL_SLOT.store(NO_SLOT, Ordering::Relaxed);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reports_use_xinput_conventions() {
        let output = Output { buttons: 0x1000, lt: 1.0, rt: 0.5, lx: -1.0, ly: -1.0, rx: 0.0, ry: 1.0 };
        let report = to_report(&output);
        assert_eq!(report.buttons.raw, 0x1000);
        assert_eq!((report.left_trigger, report.right_trigger), (255, 128));
        assert_eq!(report.thumb_lx, -32767);
        assert_eq!(report.thumb_ly, 32767, "haut = positif en XInput");
        assert_eq!(report.thumb_ry, -32767);
    }

    /// Sur une machine avec ViGEmBus : `cargo test -- --ignored --nocapture virtual_pad_end_to_end`.
    /// Branche la manette virtuelle, lui envoie A + stick gauche en haut +
    /// RT, relit l'état par XInput, puis la débranche.
    #[test]
    #[ignore]
    fn virtual_pad_end_to_end() {
        use windows_sys::Win32::UI::Input::XboxController::{XInputGetState, XINPUT_STATE};
        let get = |index: u32| {
            let mut state: XINPUT_STATE = unsafe { std::mem::zeroed() };
            (unsafe { XInputGetState(index, &mut state) } == 0).then_some(state)
        };
        let mut pad = VirtualPad::plug(|index| get(index).is_some(), None).expect("ViGEmBus");
        let slot = slot().expect("emplacement");
        println!("manette virtuelle sur l'emplacement XInput {slot}");
        let output = Output { buttons: 0x1000, rt: 1.0, ly: -1.0, ..Default::default() };
        // Comme le moteur : envois répétés jusqu'à ce que XInput relise l'état.
        let started = Instant::now();
        let state = loop {
            pad.update(&output).unwrap();
            thread::sleep(Duration::from_millis(5));
            if let Some(state) = get(slot).filter(|s| s.Gamepad.wButtons != 0) {
                break state.Gamepad;
            }
            assert!(started.elapsed() < Duration::from_secs(2), "état jamais relu");
        };
        println!("relu : boutons {:#06x}, LY {}, RT {}", state.wButtons, state.sThumbLY, state.bRightTrigger);
        assert_eq!(state.wButtons, 0x1000);
        assert_eq!(state.sThumbLY, 32767);
        assert_eq!(state.bRightTrigger, 255);
        drop(pad);
        thread::sleep(Duration::from_millis(300));
        assert!(get(slot).is_none(), "débranchée");
        assert_eq!(super::slot(), None);
    }

    /// Chaîne complète, comme en jeu : profil (A ↔ B, gâchettes inversées)
    /// appliqué à un état physique, envoyé à la manette virtuelle, relu par
    /// XInput. `cargo test -- --ignored --nocapture profile_reaches_xinput`.
    #[test]
    #[ignore]
    fn profile_reaches_xinput() {
        use crate::controller::mapping::apply;
        use crate::controller::profile::{Control, PadSettings};
        use crate::quickmenu::pad::{self, PadState};
        use windows_sys::Win32::UI::Input::XboxController::{XInputGetState, XINPUT_STATE};
        let get = |index: u32| {
            let mut state: XINPUT_STATE = unsafe { std::mem::zeroed() };
            (unsafe { XInputGetState(index, &mut state) } == 0).then_some(state)
        };
        let mut settings = PadSettings::default();
        settings.buttons.insert(Control::A, Control::B);
        settings.buttons.insert(Control::B, Control::A);
        settings.buttons.insert(Control::Lt, Control::Rt);
        settings.buttons.insert(Control::Rt, Control::Lt);
        // Manette physique : A enfoncé, LT à 40 %.
        let physical = PadState { buttons: pad::A, lt: 0.4, ..Default::default() };
        let output = apply(&settings, &physical, false);

        let mut virtual_pad = VirtualPad::plug(|index| get(index).is_some(), None).expect("ViGEmBus");
        let slot = slot().expect("emplacement");
        let started = Instant::now();
        let seen = loop {
            virtual_pad.update(&output).unwrap();
            thread::sleep(Duration::from_millis(5));
            if let Some(state) = get(slot).filter(|s| s.Gamepad.wButtons != 0) {
                break state.Gamepad;
            }
            assert!(started.elapsed() < Duration::from_secs(2), "état jamais relu");
        };
        println!("le jeu voit : boutons {:#06x}, LT {}, RT {}", seen.wButtons, seen.bLeftTrigger, seen.bRightTrigger);
        assert_eq!(seen.wButtons, pad::B, "A physique → B pour le jeu");
        assert_eq!(seen.bLeftTrigger, 0);
        assert_eq!(seen.bRightTrigger, 102, "LT physique (40 %) → RT");
    }
}
