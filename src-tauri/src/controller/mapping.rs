//! Transformation d'un état de manette physique par un profil : zones
//! mortes, courbes, sensibilité, inversions, réaffectation des boutons.
//! Fonctions pures, appelées à chaque lecture par le moteur et testées ici.
//!
//! Conventions : axes -1…1, vertical positif vers le bas (`PadState`),
//! gâchettes 0…1. La conversion vers XInput se fait dans `virtual_pad`.

use super::profile::{Control, Curve, PadSettings, StickSettings, TriggerSettings};
use crate::quickmenu::pad::{self, PadState};

/// Sortie d'un profil : ce que la manette virtuelle doit présenter au jeu.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Output {
    /// Disposition XInput (`XINPUT_GAMEPAD_*`).
    pub buttons: u16,
    pub lt: f32,
    pub rt: f32,
    pub lx: f32,
    pub ly: f32,
    pub rx: f32,
    pub ry: f32,
}

/// Bit XInput d'une commande (les gâchettes sont analogiques).
pub fn xinput_bit(control: Control) -> Option<u16> {
    Some(match control {
        Control::A => pad::A,
        Control::B => pad::B,
        Control::X => pad::X,
        Control::Y => pad::Y,
        Control::Lb => pad::LB,
        Control::Rb => pad::RB,
        Control::Back => pad::BACK,
        Control::Start => pad::START,
        Control::Ls => pad::LS,
        Control::Rs => pad::RS,
        Control::Up => pad::UP,
        Control::Down => pad::DOWN,
        Control::Left => pad::LEFT,
        Control::Right => pad::RIGHT,
        Control::Guide => pad::GUIDE,
        Control::Lt | Control::Rt | Control::Touchpad | Control::Mute | Control::None => return None,
    })
}

/// Courbe de réponse sur une course normalisée 0…1.
pub fn curve(settings: &StickSettings, n: f32) -> f32 {
    let n = n.clamp(0.0, 1.0);
    match settings.curve {
        Curve::Linear => n,
        Curve::Exponential => n.powf(settings.curve_exponent),
        Curve::Custom => {
            let [a, b, c] = settings.curve_points;
            let points = [(0.0, 0.0), (0.25, a), (0.5, b), (0.75, c), (1.0, 1.0)];
            let segment = ((n / 0.25) as usize).min(3);
            let (x0, y0) = points[segment];
            let (x1, y1) = points[segment + 1];
            y0 + (y1 - y0) * (n - x0) / (x1 - x0)
        }
    }
}

/// Stick : zone morte radiale (intérieure et extérieure), courbe,
/// sensibilité, inversion et échelle de chaque axe.
pub fn process_stick(settings: &StickSettings, x: f32, y: f32) -> (f32, f32) {
    let x = if settings.invert_x { -x } else { x };
    let y = if settings.invert_y { -y } else { y };
    if settings.is_identity() {
        return (x, y);
    }
    let magnitude = x.hypot(y);
    if magnitude <= settings.inner_deadzone || magnitude == 0.0 {
        return (0.0, 0.0);
    }
    let span = (1.0 - settings.inner_deadzone - settings.outer_deadzone).max(0.05);
    let travel = ((magnitude - settings.inner_deadzone) / span).min(1.0);
    let amount = (curve(settings, travel) * settings.sensitivity).min(1.0);
    let (ux, uy) = (x / magnitude, y / magnitude);
    ((ux * amount * settings.scale_x).clamp(-1.0, 1.0), (uy * amount * settings.scale_y).clamp(-1.0, 1.0))
}

/// Gâchette : zone morte, point de saturation, sensibilité.
pub fn process_trigger(settings: &TriggerSettings, value: f32) -> f32 {
    let value = value.clamp(0.0, 1.0);
    if settings.is_identity() {
        return value;
    }
    let travel = ((value - settings.deadzone) / (settings.saturation - settings.deadzone).max(0.01)).clamp(0.0, 1.0);
    (travel * settings.sensitivity).min(1.0)
}

/// Applique un profil à l'état d'une manette physique.
///
/// `forward_guide` : la touche Xbox / PS est recopiée sur la manette
/// virtuelle. À éviter pour une manette Xbox : Windows et Steam voient déjà
/// la vraie, ils réagiraient deux fois.
pub fn apply(settings: &PadSettings, raw: &PadState, forward_guide: bool) -> Output {
    let lt = process_trigger(&settings.left_trigger, raw.lt);
    let rt = process_trigger(&settings.right_trigger, raw.rt);
    let pressed = |source: Control| -> bool {
        match source {
            Control::Lt => lt > 0.0 && lt >= settings.left_trigger.threshold,
            Control::Rt => rt > 0.0 && rt >= settings.right_trigger.threshold,
            Control::Touchpad => raw.extra & pad::EXTRA_TOUCHPAD != 0,
            Control::Mute => raw.extra & pad::EXTRA_MUTE != 0,
            other => xinput_bit(other).is_some_and(|bit| raw.buttons & bit != 0),
        }
    };
    let analog = |source: Control| -> f32 {
        match source {
            Control::Lt => lt,
            Control::Rt => rt,
            other => f32::from(u8::from(pressed(other))),
        }
    };

    let mut out = Output::default();
    for source in Control::SOURCES {
        let target = if source == Control::Guide && !forward_guide && !settings.buttons.contains_key(&Control::Guide) {
            Control::None
        } else {
            settings.target(source)
        };
        match target {
            Control::None | Control::Touchpad | Control::Mute => {}
            Control::Lt => out.lt = out.lt.max(analog(source)),
            Control::Rt => out.rt = out.rt.max(analog(source)),
            button => {
                if pressed(source) {
                    out.buttons |= xinput_bit(button).unwrap_or(0);
                }
            }
        }
    }

    let left = process_stick(&settings.left_stick, raw.lx, raw.ly);
    let right = process_stick(&settings.right_stick, raw.rx, raw.ry);
    let (left, right) = if settings.swap_sticks { (right, left) } else { (left, right) };
    (out.lx, out.ly) = left;
    (out.rx, out.ry) = right;
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn raw(buttons: u16) -> PadState {
        PadState { buttons, ..Default::default() }
    }

    #[test]
    fn a_neutral_profile_changes_nothing() {
        let state = PadState {
            buttons: pad::A | pad::LB | pad::UP,
            lx: 0.31,
            ly: -0.72,
            rx: 1.0,
            ry: 1.0, // coin d'une grille carrée : au-delà du cercle, conservé
            lt: 0.4,
            rt: 0.004,
            extra: 0,
        };
        let out = apply(&PadSettings::default(), &state, false);
        assert_eq!(out.buttons, state.buttons);
        assert_eq!((out.lx, out.ly, out.rx, out.ry), (state.lx, state.ly, state.rx, state.ry));
        assert_eq!((out.lt, out.rt), (state.lt, state.rt));
    }

    #[test]
    fn buttons_can_be_swapped_and_disabled() {
        let mut settings = PadSettings::default();
        settings.buttons.insert(Control::A, Control::B);
        settings.buttons.insert(Control::B, Control::A);
        settings.buttons.insert(Control::Y, Control::None);
        assert_eq!(apply(&settings, &raw(pad::A), false).buttons, pad::B);
        assert_eq!(apply(&settings, &raw(pad::B), false).buttons, pad::A);
        assert_eq!(apply(&settings, &raw(pad::Y), false).buttons, 0);
        assert_eq!(apply(&settings, &raw(pad::A | pad::B), false).buttons, pad::A | pad::B);
    }

    #[test]
    fn triggers_and_bumpers_can_be_exchanged() {
        let mut settings = PadSettings::default();
        settings.buttons.insert(Control::Lt, Control::Lb);
        settings.buttons.insert(Control::Lb, Control::Lt);
        // Gâchette sous le seuil d'activation : rien ; au-dessus : LB.
        let light = PadState { lt: 0.05, ..Default::default() };
        assert_eq!(apply(&settings, &light, false).buttons, 0);
        let firm = PadState { lt: 0.5, ..Default::default() };
        let out = apply(&settings, &firm, false);
        assert_eq!(out.buttons, pad::LB);
        assert_eq!(out.lt, 0.0, "la pression ne part plus vers LT");
        // LB enfoncé : LT à fond.
        assert_eq!(apply(&settings, &raw(pad::LB), false).lt, 1.0);
    }

    #[test]
    fn swapped_triggers_keep_their_pressure() {
        let mut settings = PadSettings::default();
        settings.buttons.insert(Control::Lt, Control::Rt);
        settings.buttons.insert(Control::Rt, Control::Lt);
        let out = apply(&settings, &PadState { lt: 0.3, rt: 0.9, ..Default::default() }, false);
        assert_eq!((out.lt, out.rt), (0.9, 0.3));
    }

    #[test]
    fn trigger_threshold_is_configurable() {
        let mut settings = PadSettings::default();
        settings.buttons.insert(Control::Rt, Control::A);
        settings.right_trigger.threshold = 0.8;
        assert_eq!(apply(&settings, &PadState { rt: 0.7, ..Default::default() }, false).buttons, 0);
        assert_eq!(apply(&settings, &PadState { rt: 0.85, ..Default::default() }, false).buttons, pad::A);
    }

    #[test]
    fn trigger_deadzone_and_saturation() {
        let settings = TriggerSettings { deadzone: 0.2, saturation: 0.6, ..Default::default() };
        assert_eq!(process_trigger(&settings, 0.15), 0.0);
        assert!((process_trigger(&settings, 0.4) - 0.5).abs() < 1e-5);
        assert_eq!(process_trigger(&settings, 0.7), 1.0);
        let sensitive = TriggerSettings { sensitivity: 2.0, ..Default::default() };
        assert!((process_trigger(&sensitive, 0.3) - 0.6).abs() < 1e-5);
    }

    #[test]
    fn stick_deadzones_are_radial() {
        let settings = StickSettings { inner_deadzone: 0.1, outer_deadzone: 0.1, ..Default::default() };
        // Dérive légère : supprimée.
        assert_eq!(process_stick(&settings, 0.06, -0.05), (0.0, 0.0));
        // Bord extérieur : déjà 100 %, direction conservée.
        let (x, y) = process_stick(&settings, 0.0, -0.92);
        assert!(x.abs() < 1e-6 && (y + 1.0).abs() < 1e-5);
        // Milieu de course utile : 50 %.
        let (x, _) = process_stick(&settings, 0.5, 0.0);
        assert!((x - 0.5).abs() < 1e-5);
    }

    #[test]
    fn stick_curves() {
        let exponential = StickSettings { curve: Curve::Exponential, curve_exponent: 2.0, ..Default::default() };
        let (x, _) = process_stick(&exponential, 0.5, 0.0);
        assert!((x - 0.25).abs() < 1e-5);
        let custom = StickSettings { curve: Curve::Custom, curve_points: [0.1, 0.2, 0.9], ..Default::default() };
        assert!((curve(&custom, 0.5) - 0.2).abs() < 1e-6);
        assert!((curve(&custom, 0.625) - 0.55).abs() < 1e-6);
        assert_eq!(curve(&custom, 1.0), 1.0);
        let fast = StickSettings { sensitivity: 2.0, ..Default::default() };
        assert_eq!(process_stick(&fast, 0.8, 0.0).0, 1.0, "plafonné à 100 %");
    }

    #[test]
    fn axes_can_be_inverted_scaled_and_sticks_swapped() {
        let mut settings = PadSettings::default();
        settings.right_stick.invert_y = true;
        settings.left_stick.scale_x = 0.5;
        settings.swap_sticks = true;
        let state = PadState { lx: 0.8, ly: 0.0, rx: 0.0, ry: -0.6, ..Default::default() };
        let out = apply(&settings, &state, false);
        // Stick droit (inversé) sorti à gauche, stick gauche (réduit) à droite.
        assert!((out.ly - 0.6).abs() < 1e-5 && out.lx.abs() < 1e-6);
        assert!((out.rx - 0.4).abs() < 1e-5);
    }

    #[test]
    fn guide_is_forwarded_only_when_asked() {
        let settings = PadSettings::default();
        assert_eq!(apply(&settings, &raw(pad::GUIDE), false).buttons, 0);
        assert_eq!(apply(&settings, &raw(pad::GUIDE), true).buttons, pad::GUIDE);
    }

    #[test]
    fn touchpad_can_become_a_button() {
        let mut settings = PadSettings::default();
        let touch = PadState { extra: pad::EXTRA_TOUCHPAD, ..Default::default() };
        assert_eq!(apply(&settings, &touch, false).buttons, 0, "désactivé par défaut");
        settings.buttons.insert(Control::Touchpad, Control::Back);
        assert_eq!(apply(&settings, &touch, false).buttons, pad::BACK);
    }
}
