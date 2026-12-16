//! Profils de manette : modèle, valeurs par défaut, nettoyage des valeurs
//! reçues de l'interface ou d'un fichier importé, et format portable
//! (export / import, et plus tard partage entre utilisateurs).
//!
//! Un profil ne stocke que ce qui diffère du comportement d'origine : un
//! profil neuf est « neutre » (la manette se comporte exactement comme sans
//! le Hub) et n'a pas besoin de manette virtuelle.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

/// Identifiant du profil global, toujours présent.
pub const GLOBAL_ID: &str = "global";

/// Commande d'une manette : source (bouton physique) ou cible (action
/// produite sur la manette virtuelle). `None` : désactivé.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Control {
    A,
    B,
    X,
    Y,
    Lb,
    Rb,
    Lt,
    Rt,
    Back,
    Start,
    Ls,
    Rs,
    Up,
    Down,
    Left,
    Right,
    Guide,
    /// Pavé tactile cliqué (PlayStation) : pas d'équivalent Xbox.
    Touchpad,
    /// Bouton micro (DualSense) : pas d'équivalent Xbox.
    Mute,
    None,
}

impl Control {
    /// Boutons physiques lus sur les manettes.
    pub const SOURCES: [Control; 19] = [
        Control::A,
        Control::B,
        Control::X,
        Control::Y,
        Control::Lb,
        Control::Rb,
        Control::Lt,
        Control::Rt,
        Control::Back,
        Control::Start,
        Control::Ls,
        Control::Rs,
        Control::Up,
        Control::Down,
        Control::Left,
        Control::Right,
        Control::Guide,
        Control::Touchpad,
        Control::Mute,
    ];

    /// Peut être produit par la manette virtuelle (Xbox 360).
    pub fn is_output(self) -> bool {
        !matches!(self, Control::Touchpad | Control::Mute)
    }

    /// Cible par défaut d'une source : elle-même, sauf les boutons sans
    /// équivalent Xbox.
    pub fn default_target(self) -> Control {
        if self.is_output() {
            self
        } else {
            Control::None
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum Curve {
    #[default]
    Linear,
    /// Plus précis au centre, plus rapide en bout de course.
    Exponential,
    /// Trois points libres (sorties à 25, 50 et 75 % de la course).
    Custom,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct StickSettings {
    /// Zone morte intérieure (0–0,9 de la course).
    pub inner_deadzone: f32,
    /// Zone morte extérieure : la fin de course (0–0,5) donne déjà 100 %.
    pub outer_deadzone: f32,
    /// Multiplicateur appliqué après la courbe (0,25–3).
    pub sensitivity: f32,
    pub curve: Curve,
    /// Exposant de la courbe exponentielle (1–4).
    pub curve_exponent: f32,
    /// Courbe personnalisée : sorties à 25, 50 et 75 % de la course.
    pub curve_points: [f32; 3],
    pub invert_x: bool,
    pub invert_y: bool,
    /// Réglage indépendant de chaque axe (0,25–2).
    pub scale_x: f32,
    pub scale_y: f32,
}

impl Default for StickSettings {
    fn default() -> Self {
        StickSettings {
            inner_deadzone: 0.0,
            outer_deadzone: 0.0,
            sensitivity: 1.0,
            curve: Curve::Linear,
            curve_exponent: 2.0,
            curve_points: [0.25, 0.5, 0.75],
            invert_x: false,
            invert_y: false,
            scale_x: 1.0,
            scale_y: 1.0,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct TriggerSettings {
    /// Zone morte (0–0,9) : en dessous, la gâchette ne compte pas.
    pub deadzone: f32,
    /// Point de saturation (0,1–1) : au-delà, la sortie vaut 100 %.
    pub saturation: f32,
    /// Multiplicateur de la pression (0,25–3).
    pub sensitivity: f32,
    /// Seuil d'activation (0,02–0,98) quand la gâchette déclenche un bouton.
    pub threshold: f32,
}

impl Default for TriggerSettings {
    fn default() -> Self {
        // Seuil d'activation : celui de XInput (XINPUT_GAMEPAD_TRIGGER_THRESHOLD = 30 / 255).
        TriggerSettings { deadzone: 0.0, saturation: 1.0, sensitivity: 1.0, threshold: 0.12 }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct PadSettings {
    /// Source → cible, seulement pour les boutons réaffectés.
    pub buttons: BTreeMap<Control, Control>,
    pub left_stick: StickSettings,
    pub right_stick: StickSettings,
    /// Intervertit les sticks gauche et droit.
    pub swap_sticks: bool,
    pub left_trigger: TriggerSettings,
    pub right_trigger: TriggerSettings,
}

/// Famille de manette à laquelle le profil est destiné.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum Family {
    #[default]
    Any,
    Xbox,
    Playstation,
}

impl Family {
    pub fn as_str(self) -> &'static str {
        match self {
            Family::Any => "any",
            Family::Xbox => "xbox",
            Family::Playstation => "playstation",
        }
    }

    pub fn parse(text: &str) -> Family {
        match text {
            "xbox" => Family::Xbox,
            "playstation" => Family::Playstation,
            _ => Family::Any,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    pub id: String,
    pub name: String,
    /// Jeu auquel le profil s'applique automatiquement.
    pub game_id: Option<String>,
    #[serde(default)]
    pub family: Family,
    #[serde(default)]
    pub favorite: bool,
    #[serde(default)]
    pub created_at: i64,
    #[serde(default)]
    pub updated_at: i64,
    #[serde(default)]
    pub settings: PadSettings,
}

impl Profile {
    pub fn global(now: i64) -> Profile {
        Profile {
            id: GLOBAL_ID.into(),
            name: "Profil global".into(),
            game_id: None,
            family: Family::Any,
            favorite: false,
            created_at: now,
            updated_at: now,
            settings: PadSettings::default(),
        }
    }
}

fn finite(value: f32, fallback: f32) -> f32 {
    if value.is_finite() {
        value
    } else {
        fallback
    }
}

fn clamp(value: f32, min: f32, max: f32, fallback: f32) -> f32 {
    finite(value, fallback).clamp(min, max)
}

impl StickSettings {
    pub fn sanitized(&self) -> StickSettings {
        let d = StickSettings::default();
        let inner = clamp(self.inner_deadzone, 0.0, 0.9, d.inner_deadzone);
        // Toujours au moins 5 % de course utile entre les deux zones mortes.
        let outer = clamp(self.outer_deadzone, 0.0, 0.5, d.outer_deadzone).min((0.95 - inner).max(0.0));
        let mut points = [0.0; 3];
        for (index, point) in points.iter_mut().enumerate() {
            *point = clamp(self.curve_points[index], 0.0, 1.0, d.curve_points[index]);
        }
        StickSettings {
            inner_deadzone: inner,
            outer_deadzone: outer,
            sensitivity: clamp(self.sensitivity, 0.25, 3.0, 1.0),
            curve: self.curve,
            curve_exponent: clamp(self.curve_exponent, 1.0, 4.0, d.curve_exponent),
            curve_points: points,
            invert_x: self.invert_x,
            invert_y: self.invert_y,
            scale_x: clamp(self.scale_x, 0.25, 2.0, 1.0),
            scale_y: clamp(self.scale_y, 0.25, 2.0, 1.0),
        }
    }

    /// Sortie identique à l'entrée.
    pub fn is_identity(&self) -> bool {
        self.inner_deadzone == 0.0
            && self.outer_deadzone == 0.0
            && self.sensitivity == 1.0
            && (self.curve == Curve::Linear
                || (self.curve == Curve::Exponential && self.curve_exponent == 1.0)
                || (self.curve == Curve::Custom && self.curve_points == [0.25, 0.5, 0.75]))
            && !self.invert_x
            && !self.invert_y
            && self.scale_x == 1.0
            && self.scale_y == 1.0
    }
}

impl TriggerSettings {
    pub fn sanitized(&self) -> TriggerSettings {
        let d = TriggerSettings::default();
        let deadzone = clamp(self.deadzone, 0.0, 0.9, d.deadzone);
        TriggerSettings {
            deadzone,
            saturation: clamp(self.saturation, 0.1, 1.0, d.saturation).max((deadzone + 0.05).min(1.0)),
            sensitivity: clamp(self.sensitivity, 0.25, 3.0, d.sensitivity),
            threshold: clamp(self.threshold, 0.02, 0.98, d.threshold),
        }
    }

    /// Pression transmise telle quelle (le seuil n'agit que sur un bouton).
    pub fn is_identity(&self) -> bool {
        self.deadzone == 0.0 && self.saturation == 1.0 && self.sensitivity == 1.0
    }
}

impl PadSettings {
    /// Valeurs bornées, affectations sans effet retirées, cibles impossibles
    /// (pavé tactile, micro : absents d'une manette Xbox) désactivées.
    pub fn sanitized(&self) -> PadSettings {
        let buttons = self
            .buttons
            .iter()
            .filter(|(source, _)| **source != Control::None)
            .map(|(source, target)| (*source, if target.is_output() { *target } else { Control::None }))
            .filter(|(source, target)| *target != source.default_target())
            .collect();
        PadSettings {
            buttons,
            left_stick: self.left_stick.sanitized(),
            right_stick: self.right_stick.sanitized(),
            swap_sticks: self.swap_sticks,
            left_trigger: self.left_trigger.sanitized(),
            right_trigger: self.right_trigger.sanitized(),
        }
    }

    /// Le profil ne change rien : inutile de créer une manette virtuelle.
    pub fn is_identity(&self) -> bool {
        self.buttons.iter().all(|(source, target)| *target == source.default_target())
            && self.left_stick.is_identity()
            && self.right_stick.is_identity()
            && !self.swap_sticks
            && self.left_trigger.is_identity()
            && self.right_trigger.is_identity()
    }

    /// Cible d'une source dans ce profil.
    pub fn target(&self, source: Control) -> Control {
        self.buttons.get(&source).copied().unwrap_or(source.default_target())
    }
}

/* ---------------------------------------------------------------- */
/* Format portable                                                   */
/* ---------------------------------------------------------------- */

pub const PORTABLE_FORMAT: &str = "gaming-hub/controller-profile";
pub const PORTABLE_VERSION: u32 = 1;

/// Jeu visé par un profil exporté : identifiants qui ont un sens sur un
/// autre PC (l'identifiant interne du Hub n'en a pas).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct PortableGame {
    pub title: String,
    pub steam_app_id: Option<String>,
    pub platform: Option<String>,
}

/// Profil exporté dans un fichier. C'est aussi la charge utile prévue pour
/// le partage entre utilisateurs du Hub : `author` et `description` sont
/// facultatifs et ignorés à l'import local.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PortableProfile {
    pub format: String,
    pub version: u32,
    pub name: String,
    #[serde(default)]
    pub family: Family,
    #[serde(default)]
    pub game: Option<PortableGame>,
    #[serde(default)]
    pub author: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub exported_at: i64,
    pub settings: PadSettings,
}

impl PortableProfile {
    pub fn new(profile: &Profile, game: Option<PortableGame>, now: i64) -> PortableProfile {
        PortableProfile {
            format: PORTABLE_FORMAT.into(),
            version: PORTABLE_VERSION,
            name: profile.name.clone(),
            family: profile.family,
            game,
            author: None,
            description: None,
            exported_at: now,
            settings: profile.settings.clone(),
        }
    }

    /// Lit un fichier exporté ; refuse tout ce qui n'en est pas un.
    pub fn parse(text: &str) -> Result<PortableProfile, String> {
        let parsed: PortableProfile =
            serde_json::from_str(text).map_err(|error| format!("Fichier de profil illisible : {error}"))?;
        if parsed.format != PORTABLE_FORMAT {
            return Err("Ce fichier n'est pas un profil de manette Gaming Hub.".into());
        }
        if parsed.version > PORTABLE_VERSION {
            return Err("Ce profil vient d'une version plus récente du Gaming Hub : mettez le Hub à jour.".into());
        }
        Ok(PortableProfile { settings: parsed.settings.sanitized(), name: clean_name(&parsed.name), ..parsed })
    }
}

/// Nom de profil : espaces superflus retirés, longueur bornée, jamais vide.
pub fn clean_name(name: &str) -> String {
    let trimmed: String = name.split_whitespace().collect::<Vec<_>>().join(" ");
    let short: String = trimmed.chars().take(60).collect();
    if short.is_empty() {
        "Profil sans nom".into()
    } else {
        short
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_new_profile_is_neutral() {
        assert!(PadSettings::default().is_identity());
        assert!(Profile::global(0).settings.is_identity());
    }

    #[test]
    fn sanitizing_drops_useless_entries_and_impossible_targets() {
        let mut settings = PadSettings::default();
        settings.buttons.insert(Control::A, Control::A); // sans effet
        settings.buttons.insert(Control::B, Control::Touchpad); // impossible
        settings.buttons.insert(Control::Touchpad, Control::None); // déjà le défaut
        settings.buttons.insert(Control::X, Control::Y);
        let clean = settings.sanitized();
        assert_eq!(clean.buttons.len(), 2);
        assert_eq!(clean.target(Control::B), Control::None);
        assert_eq!(clean.target(Control::X), Control::Y);
        assert_eq!(clean.target(Control::A), Control::A);
        assert!(!clean.is_identity());
    }

    #[test]
    fn values_are_bounded() {
        let stick = StickSettings {
            inner_deadzone: 2.0,
            outer_deadzone: 0.4,
            sensitivity: f32::NAN,
            scale_x: 9.0,
            ..Default::default()
        }
        .sanitized();
        assert_eq!(stick.inner_deadzone, 0.9);
        assert!(stick.outer_deadzone <= 0.05 + f32::EPSILON, "5 % de course utile au minimum");
        assert_eq!(stick.sensitivity, 1.0);
        assert_eq!(stick.scale_x, 2.0);

        let trigger = TriggerSettings { deadzone: 0.5, saturation: 0.3, ..Default::default() }.sanitized();
        assert!(trigger.saturation >= 0.55, "la saturation reste au-delà de la zone morte");
    }

    #[test]
    fn portable_round_trip() {
        let mut profile = Profile::global(10);
        profile.name = "  Rocket   League  ".into();
        profile.settings.buttons.insert(Control::Lt, Control::Rt);
        profile.settings.buttons.insert(Control::Rt, Control::Lt);
        let game = PortableGame { title: "Rocket League".into(), steam_app_id: Some("252950".into()), platform: None };
        let text = serde_json::to_string(&PortableProfile::new(&profile, Some(game), 42)).unwrap();
        let parsed = PortableProfile::parse(&text).unwrap();
        assert_eq!(parsed.name, "Rocket League");
        assert_eq!(parsed.settings.target(Control::Lt), Control::Rt);
        assert_eq!(parsed.game.unwrap().steam_app_id.as_deref(), Some("252950"));
    }

    #[test]
    fn foreign_files_are_refused() {
        assert!(PortableProfile::parse("{}").is_err());
        assert!(PortableProfile::parse(r#"{"format":"autre","version":1,"name":"x","settings":{}}"#).is_err());
        let future = format!(r#"{{"format":"{PORTABLE_FORMAT}","version":99,"name":"x","settings":{{}}}}"#);
        assert!(PortableProfile::parse(&future).unwrap_err().contains("plus récente"));
    }

    #[test]
    fn controls_serialize_as_short_names() {
        let mut settings = PadSettings::default();
        settings.buttons.insert(Control::Lb, Control::None);
        let json = serde_json::to_value(&settings).unwrap();
        assert_eq!(json["buttons"]["lb"], "none");
        assert_eq!(json["leftStick"]["innerDeadzone"], 0.0);
    }
}
