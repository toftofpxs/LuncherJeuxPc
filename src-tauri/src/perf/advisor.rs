//! Assistant d'optimisation graphique : à partir du rapport d'une session et
//! du matériel détecté, propose les réglages à ajuster, du meilleur rapport
//! gain / perte visuelle au moins bon. Objectif : un jeu fluide et stable en
//! gardant la meilleure image possible, donc jamais « tout au minimum ».
//!
//! Seul format de configuration modifié pour l'instant : les groupes de
//! qualité (`[ScalabilityGroups]`) du fichier `GameUserSettings.ini` des
//! jeux Unreal Engine 4 / 5, dont l'emplacement et les valeurs sont
//! documentés par Epic. Pour tous les autres jeux, les réglages sont à
//! appliquer dans le menu du jeu.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use super::hardware::HardwareProfile;
use super::model::{ConfigChange, Recommendation, Report};
use crate::models::Game;

pub const UNREAL_FORMAT: &str = "Unreal Engine (GameUserSettings.ini)";
const SECTION: &str = "[scalabilitygroups]";
const LEVELS: [&str; 5] = ["Bas", "Moyen", "Élevé", "Épique", "Cinématique"];

fn level_name(level: u8) -> String {
    LEVELS.get(level as usize).map_or_else(|| level.to_string(), |name| (*name).to_string())
}

/// Réglage graphique connu de l'assistant.
struct Setting {
    key: &'static str,
    label: &'static str,
    /// Groupe de qualité Unreal correspondant.
    unreal: Option<&'static str>,
    /// Niveau sous lequel l'assistant ne descend jamais (1 : Moyen).
    floor: u8,
    impact: &'static str,
    visual: &'static str,
    /// Gain habituel quand la carte graphique est le facteur limitant.
    gain: Option<&'static str>,
}

const SETTINGS: [Setting; 9] = [
    Setting {
        key: "shadows",
        label: "Ombres",
        unreal: Some("sg.ShadowQuality"),
        floor: 1,
        impact: "L’un des réglages les plus coûteux pour la carte graphique, et il charge aussi le processeur.",
        visual: "Ombres un peu moins nettes au loin ; la différence se voit peu en mouvement.",
        gain: Some("≈ 5 à 15 % de FPS"),
    },
    Setting {
        key: "effects",
        label: "Effets et brouillard volumétrique",
        unreal: Some("sg.EffectsQuality"),
        floor: 1,
        impact: "Fumée, particules et lumière volumétrique pèsent lourd dans les scènes chargées, là où les chutes de FPS se produisent.",
        visual: "Effets légèrement moins denses ; l’ambiance générale est conservée.",
        gain: Some("≈ 5 à 10 % de FPS"),
    },
    Setting {
        key: "reflections",
        label: "Reflets",
        unreal: Some("sg.ReflectionQuality"),
        floor: 1,
        impact: "Les reflets en haute qualité recalculent une partie de la scène.",
        visual: "Reflets moins précis sur l’eau et les surfaces brillantes.",
        gain: Some("≈ 5 à 10 % de FPS"),
    },
    Setting {
        key: "lighting",
        label: "Occlusion ambiante et éclairage global",
        unreal: Some("sg.GlobalIlluminationQuality"),
        floor: 1,
        impact: "Calcul d’ombrage fin appliqué à toute l’image.",
        visual: "Ombres de contact un peu moins marquées dans les recoins.",
        gain: Some("≈ 3 à 8 % de FPS"),
    },
    Setting {
        key: "post",
        label: "Post-traitement",
        unreal: Some("sg.PostProcessQuality"),
        floor: 1,
        impact: "Flou de mouvement, profondeur de champ et halos s’ajoutent après le rendu de chaque image.",
        visual: "Effets de caméra plus discrets ; la netteté de la scène ne change pas.",
        gain: None,
    },
    Setting {
        key: "antialiasing",
        label: "Anti-aliasing",
        unreal: Some("sg.AntiAliasingQuality"),
        floor: 2,
        impact: "Les niveaux les plus hauts coûtent cher pour un gain visuel faible en 1440p et au-delà.",
        visual: "Contours très légèrement moins lisses, peu visible à cette résolution.",
        gain: None,
    },
    Setting {
        key: "textures",
        label: "Textures",
        unreal: Some("sg.TextureQuality"),
        floor: 2,
        impact: "Ne change presque pas les FPS, mais c’est le réglage qui remplit le plus la mémoire vidéo.",
        visual: "Surfaces un peu moins détaillées de très près.",
        gain: None,
    },
    Setting {
        key: "view_distance",
        label: "Distance d’affichage",
        unreal: Some("sg.ViewDistanceQuality"),
        floor: 1,
        impact: "Plus d’objets affichés au loin, donc plus de travail pour le processeur à chaque image.",
        visual: "Les détails lointains apparaissent un peu plus tard.",
        gain: None,
    },
    Setting {
        key: "foliage",
        label: "Végétation et densité des objets",
        unreal: Some("sg.FoliageQuality"),
        floor: 1,
        impact: "Chaque objet supplémentaire est préparé par le processeur avant d’être dessiné.",
        visual: "Herbe et décors un peu moins fournis.",
        gain: None,
    },
];

fn setting(key: &str) -> &'static Setting {
    SETTINGS.iter().find(|s| s.key == key).expect("réglage connu")
}

pub struct Plan {
    /// `none`, `headroom`, `light`, `moderate` ou `heavy`.
    pub level: &'static str,
    pub verdict: String,
    pub recommendations: Vec<Recommendation>,
    pub tips: Vec<String>,
    pub changes: Vec<ConfigChange>,
}

/// `current` : niveaux lus dans le fichier de configuration du jeu, s'il est
/// pris en charge.
pub fn advise(report: &Report, hardware: &HardwareProfile, current: Option<&HashMap<String, u8>>) -> Plan {
    let summary = &report.summary;
    let (avg, low) = (summary.fps_avg, summary.low1);
    let frozen = summary.freezes + summary.micro_freezes;
    let vram_percent = summary
        .vram_max_mb
        .zip(summary.vram_total_mb)
        .map(|(used, total)| used as f32 / total.max(1) as f32 * 100.0);
    let vram_full = vram_percent.is_some_and(|v| v >= 92.0);

    // (réglage, crans à descendre, raison)
    let mut wanted: Vec<(&str, u8, String)> = Vec::new();
    let mut extra: Vec<Recommendation> = Vec::new();
    let mut tips: Vec<String> = Vec::new();
    let level: &'static str;
    let verdict: String;

    let slow = |limit: f32| avg.is_some_and(|fps| fps < limit);
    let unstable = |limit: f32| low.is_some_and(|fps| fps < limit);

    match report.limiter.as_str() {
        "gpu" => {
            level = if slow(45.0) {
                "heavy"
            } else if slow(60.0) || unstable(45.0) {
                "moderate"
            } else if unstable(60.0) || frozen > 0 {
                "light"
            } else {
                "none"
            };
            let steps = if level == "heavy" { 2 } else { 1 };
            let why = "La carte graphique était à son maximum pendant la session : c’est elle qui limite les FPS.";
            if level != "none" {
                wanted.push(("shadows", steps, why.into()));
                wanted.push(("effects", steps, why.into()));
            }
            if matches!(level, "moderate" | "heavy") {
                wanted.push(("reflections", 1, why.into()));
                wanted.push(("lighting", 1, why.into()));
                wanted.push(("post", 1, "Coût graphique sans intérêt pour la lisibilité du jeu.".into()));
            }
            if level == "heavy" {
                wanted.push(("antialiasing", 1, why.into()));
                extra.push(upscaling(hardware));
                extra.push(ray_tracing());
            }
            verdict = match level {
                "none" => "La carte graphique travaille à fond, mais le jeu reste fluide : aucun changement nécessaire.".into(),
                "light" => "Le jeu est fluide en moyenne mais descend trop bas par moments. Deux réglages suffisent, sans toucher au reste.".into(),
                "moderate" => "La carte graphique est à la peine avec ces réglages. Baisser d’un cran les options les plus coûteuses devrait ramener la fluidité, en gardant textures et netteté.".into(),
                _ => "Les réglages actuels dépassent nettement les capacités de la carte graphique. Les options les plus coûteuses sont à baisser, et la mise à l’échelle (FSR, DLSS ou XeSS) apporte le gain le plus important.".into(),
            };
        }
        "cpu" => {
            level = if slow(60.0) || unstable(50.0) { "moderate" } else if frozen > 0 || unstable(60.0) { "light" } else { "none" };
            let why = "Le processeur était saturé alors que la carte graphique avait de la marge.";
            if level != "none" {
                wanted.push(("view_distance", 1, why.into()));
                wanted.push(("foliage", 1, why.into()));
            }
            if level == "moderate" {
                wanted.push(("shadows", 1, "Les ombres sont préparées par le processeur avant d’être dessinées.".into()));
                extra.push(Recommendation {
                    key: "crowd".into(),
                    label: "Densité de la foule, du trafic ou des PNJ".into(),
                    current: None,
                    recommended: "Un cran en dessous, si le jeu propose ce réglage".into(),
                    reason: why.into(),
                    impact: "Chaque personnage ou véhicule simulé occupe le processeur.".into(),
                    visual: "Rues et décors un peu moins animés.".into(),
                    gain: None,
                });
            }
            tips.push("Baisser la résolution ou la qualité des textures n’augmentera pas les FPS ici : ces réglages ne soulagent que la carte graphique.".into());
            verdict = if level == "none" {
                "Le processeur est très sollicité, mais le jeu reste fluide : aucun changement nécessaire.".into()
            } else {
                "Le facteur limitant est le processeur, pas la carte graphique. Seuls les réglages qui le soulagent sont utiles ; la qualité d’image (textures, reflets, effets) peut rester telle quelle.".into()
            };
        }
        "vram" => {
            level = if frozen >= 5 { "moderate" } else { "light" };
            let steps = if vram_percent.is_some_and(|v| v >= 97.0) && frozen >= 5 { 2 } else { 1 };
            wanted.push((
                "textures",
                steps,
                format!(
                    "La mémoire vidéo était remplie à {:.0} % et des à-coups ont été relevés.",
                    vram_percent.unwrap_or(0.0)
                ),
            ));
            extra.push(ray_tracing());
            verdict = "Les FPS ne sont pas le problème : c’est la mémoire vidéo qui déborde. Une qualité de textures un cran plus basse devrait faire disparaître la plupart des à-coups, sans toucher aux autres réglages.".into();
        }
        "thermal" => {
            level = "light";
            tips.push("Vérifiez la ventilation du boîtier et dépoussiérez la carte graphique : elle a ralenti en chauffant.".into());
            tips.push(limit_tip(hardware, "Limiter les FPS réduit la chauffe sans changer la qualité d’image"));
            wanted.push(("effects", 1, "Réduire la charge de la carte graphique limite sa montée en température.".into()));
            verdict = "La carte graphique a réduit sa fréquence en chauffant. La priorité est le refroidissement ; alléger un peu la charge aide en attendant.".into();
        }
        "ram" => {
            level = "light";
            verdict = "La mémoire vive était presque pleine. Aucun réglage graphique n’est en cause : libérez de la mémoire avant de jouer.".into();
        }
        "capped" | "balanced" => {
            let smooth = summary.score.is_some_and(|score| score >= 85);
            if smooth && summary.gpu_avg.is_some_and(|gpu| gpu < 70.0) && report.limiter == "capped" {
                level = "headroom";
                verdict = "Le jeu est fluide et la carte graphique a de la marge : vous pouvez monter d’un cran les réglages qui comptent le plus pour l’image (textures, ombres, reflets), puis refaire une session pour vérifier.".into();
            } else if smooth || avg.is_none() {
                level = "none";
                verdict = if avg.is_none() {
                    "Sans mesure des images par seconde, l’assistant ne peut pas juger la fluidité : aucun réglage graphique n’est proposé.".into()
                } else {
                    "Le jeu est fluide et stable avec ces réglages : rien à changer.".into()
                };
            } else {
                level = "light";
                verdict = "Aucun composant n’est saturé, mais le rythme des images est irrégulier. Les réglages graphiques ne sont probablement pas en cause.".into();
                tips.push(limit_tip(hardware, "Un limiteur de FPS régularise souvent le rythme des images"));
            }
        }
        _ => {
            level = "none";
            verdict = "La session est trop courte ou trop peu mesurée pour recommander des réglages. Jouez quelques minutes de plus, fenêtre du jeu au premier plan.".into();
        }
    }

    if vram_full && report.limiter != "vram" {
        wanted.push((
            "textures",
            1,
            format!("La mémoire vidéo était remplie à {:.0} % : proche de la saturation.", vram_percent.unwrap_or(0.0)),
        ));
    }
    if report.sources.fps_status != "ok" && avg.is_none() {
        tips.push("Activez la mesure des images par seconde (PresentMon) dans Configuration PC pour obtenir des recommandations précises.".into());
    }
    for process in report.background.iter().filter(|p| p.cpu >= 5.0).take(3) {
        tips.push(format!(
            "{} utilisait {:.0} % du processeur en arrière-plan pendant la session : fermez-le avant de jouer.",
            process.name, process.cpu
        ));
    }
    if report.events.iter().any(|e| e.kind == "ram_high") {
        tips.push("Fermez le navigateur et les applications inutiles avant de jouer : la mémoire vive était presque pleine.".into());
    }

    let gpu_bound = matches!(report.limiter.as_str(), "gpu" | "thermal");
    let mut recommendations = Vec::new();
    let mut changes = Vec::new();
    for (key, steps, reason) in wanted {
        if recommendations.iter().any(|r: &Recommendation| r.key == key) {
            continue;
        }
        let def = setting(key);
        let known = def.unreal.and_then(|group| current.and_then(|levels| levels.get(&group.to_lowercase()).copied()));
        let (current_label, recommended) = match known {
            Some(now) => {
                let target = now.saturating_sub(steps).max(def.floor.min(now));
                if target == now {
                    // Déjà au plancher que l'assistant s'autorise.
                    continue;
                }
                changes.push(ConfigChange {
                    key: def.unreal.unwrap_or_default().into(),
                    label: def.label.into(),
                    from: now.to_string(),
                    to: target.to_string(),
                });
                (Some(level_name(now)), level_name(target))
            }
            None => (
                None,
                if steps >= 2 {
                    "Deux crans en dessous (par ex. Ultra → Moyen)".to_string()
                } else {
                    "Un cran en dessous (par ex. Ultra → Élevé)".to_string()
                },
            ),
        };
        recommendations.push(Recommendation {
            key: key.into(),
            label: def.label.into(),
            current: current_label,
            recommended,
            reason,
            impact: def.impact.into(),
            visual: def.visual.into(),
            gain: def.gain.filter(|_| gpu_bound).map(str::to_string),
        });
    }
    recommendations.extend(extra);

    // Ce qu'il vaut mieux ne pas toucher : dit explicitement.
    if !recommendations.is_empty() && !recommendations.iter().any(|r| r.key == "textures") && !vram_full {
        let def = setting("textures");
        let known = current.and_then(|levels| levels.get("sg.texturequality").copied());
        recommendations.push(Recommendation {
            key: "textures".into(),
            label: def.label.into(),
            current: known.map(level_name),
            recommended: "Conserver le réglage actuel".into(),
            reason: match vram_percent {
                Some(v) => format!("La mémoire vidéo n’était remplie qu’à {v:.0} % : il reste de la place."),
                None => "Les textures ne pèsent presque pas sur les FPS.".into(),
            },
            impact: def.impact.into(),
            visual: "Aucune perte : c’est le réglage qui contribue le plus à la qualité de l’image.".into(),
            gain: None,
        });
    }

    Plan { level, verdict, recommendations, tips, changes }
}

fn upscaling(hardware: &HardwareProfile) -> Recommendation {
    let name = match hardware.gpu_vendor.as_str() {
        "amd" => "FSR",
        "nvidia" => "DLSS",
        "intel" => "XeSS",
        _ => "FSR, DLSS ou XeSS",
    };
    Recommendation {
        key: "upscaling".into(),
        label: format!("Mise à l’échelle ({name})"),
        current: None,
        recommended: "Mode Qualité, si le jeu le propose".into(),
        reason: "Les FPS sont loin de l’objectif : baisser quelques réglages ne suffira probablement pas.".into(),
        impact: "Le jeu est calculé dans une résolution inférieure puis reconstruit à celle de l’écran.".into(),
        visual: "Image très proche de la résolution native en mode Qualité ; léger flou sur les détails fins en mouvement.".into(),
        gain: Some("≈ 25 à 40 % de FPS".into()),
    }
}

fn ray_tracing() -> Recommendation {
    Recommendation {
        key: "ray_tracing".into(),
        label: "Ray tracing".into(),
        current: None,
        recommended: "Désactivé, s’il est activé".into(),
        reason: "C’est de loin l’option la plus lourde pour la carte graphique et pour sa mémoire.".into(),
        impact: "Peut diviser les FPS par deux et occupe beaucoup de mémoire vidéo.".into(),
        visual: "Reflets et éclairage moins réalistes, remplacés par les techniques classiques.".into(),
        gain: None,
    }
}

fn limit_tip(hardware: &HardwareProfile, lead: &str) -> String {
    match hardware.display_hz {
        Some(hz) if hz > 60 => format!(
            "{lead} : essayez {} FPS, juste sous les {hz} Hz de l’écran (dans le jeu ou dans le logiciel de la carte graphique).",
            hz - 3
        ),
        _ => format!("{lead} : réglez-le sur la fréquence de votre écran."),
    }
}

/* ------------------------------------------------------------------ */
/* Fichier de configuration Unreal Engine                              */
/* ------------------------------------------------------------------ */

/// Fichier `GameUserSettings.ini` du jeu, s'il s'agit d'un jeu Unreal Engine
/// qui y enregistre ses groupes de qualité.
pub fn find_unreal_config(game: &Game) -> Option<PathBuf> {
    let install = Path::new(game.install_path.as_deref()?);
    let local = PathBuf::from(std::env::var_os("LOCALAPPDATA")?);
    find_unreal_config_in(install, &local)
}

fn find_unreal_config_in(install: &Path, local: &Path) -> Option<PathBuf> {
    // Un projet Unreal : `<Projet>\Binaries\Win64` à côté de `Engine`.
    let mut projects = Vec::new();
    let mut roots = vec![install.to_path_buf()];
    roots.extend(subdirs(install));
    for root in roots {
        for dir in subdirs(&root) {
            let name = dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            if !name.eq_ignore_ascii_case("Engine") && dir.join("Binaries").join("Win64").is_dir() {
                projects.push(name);
            }
        }
    }
    projects.into_iter().find_map(|project| {
        ["Windows", "WindowsNoEditor", "WinGDK", "WindowsClient"].iter().find_map(|platform| {
            let path = local.join(&project).join("Saved").join("Config").join(platform).join("GameUserSettings.ini");
            let text = std::fs::read_to_string(&path).ok()?;
            (!read_scalability(&text).is_empty()).then_some(path)
        })
    })
}

fn subdirs(dir: &Path) -> Vec<PathBuf> {
    std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.is_dir())
        .collect()
}

/// Niveaux des groupes de qualité (`sg.*`, clés en minuscules), de 0 à 4.
pub fn read_scalability(text: &str) -> HashMap<String, u8> {
    let mut levels = HashMap::new();
    let mut inside = false;
    for line in text.lines().map(str::trim) {
        if line.starts_with('[') {
            inside = line.eq_ignore_ascii_case(SECTION);
        } else if inside {
            if let Some((key, value)) = line.split_once('=') {
                let key = key.trim().to_lowercase();
                // Les valeurs sont parfois écrites « 3.000000 ».
                let level = value.trim().parse::<f32>().ok().filter(|v| (0.0..=4.0).contains(v) && v.fract() == 0.0);
                if let (true, Some(level)) = (key.starts_with("sg.") && key != "sg.resolutionquality", level) {
                    levels.insert(key, level as u8);
                }
            }
        }
    }
    levels
}

/// Réécrit les seules lignes concernées de `[ScalabilityGroups]` ; tout le
/// reste du fichier (y compris les fins de ligne) est conservé tel quel.
/// `None` si une clé à modifier ne s'y trouve pas avec la valeur attendue.
pub fn rewrite_scalability(text: &str, changes: &[ConfigChange]) -> Option<String> {
    let mut output = String::with_capacity(text.len());
    let mut inside = false;
    let mut done = 0;
    for line in text.split_inclusive('\n') {
        let content = line.trim_end_matches(['\r', '\n']);
        let ending = &line[content.len()..];
        let trimmed = content.trim();
        if trimmed.starts_with('[') {
            inside = trimmed.eq_ignore_ascii_case(SECTION);
        }
        let change = inside
            .then(|| trimmed.split_once('='))
            .flatten()
            .and_then(|(key, _)| changes.iter().find(|change| change.key.eq_ignore_ascii_case(key.trim())).map(|c| (key, c)));
        match change {
            Some((key, change)) => {
                output.push_str(&format!("{}={}{ending}", key.trim(), change.to));
                done += 1;
            }
            None => output.push_str(line),
        }
    }
    (done == changes.len()).then_some(output)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::perf::analysis::tests::{run, session};
    use crate::perf::model::{BackgroundProcess, Sources};

    const INI: &str = "[/Script/Engine.GameUserSettings]\r\nbUseVSync=False\r\nsg.ShadowQuality=0\r\n\r\n[ScalabilityGroups]\r\nsg.ResolutionQuality=100.000000\r\nsg.ViewDistanceQuality=3\r\nsg.ShadowQuality=3\r\nsg.TextureQuality=3\r\nsg.EffectsQuality=1\r\nsg.ReflectionQuality=3\r\n\r\n[Other]\r\nsg.ShadowQuality=2\r\n";

    fn report(shape: impl Fn(u32, &mut crate::perf::model::Sample, &mut Vec<f32>)) -> Report {
        let (samples, stats) = session(300, shape);
        let analysis = run(&samples, &stats);
        Report {
            summary: analysis.summary,
            events: analysis.events,
            limiter: analysis.limiter.into(),
            sources: Sources { fps_status: "ok".into(), ..Sources::default() },
            background: vec![BackgroundProcess { name: "chrome.exe".into(), cpu: 9.0, memory_mb: 2000 }],
            ..Report::default()
        }
    }

    fn hardware() -> HardwareProfile {
        HardwareProfile { gpu_vendor: "amd".into(), display_hz: Some(165), ..HardwareProfile::default() }
    }

    #[test]
    fn reads_and_rewrites_only_the_scalability_section() {
        let levels = read_scalability(INI);
        assert_eq!(levels.get("sg.shadowquality"), Some(&3));
        assert_eq!(levels.get("sg.effectsquality"), Some(&1));
        assert!(!levels.contains_key("sg.resolutionquality"));

        let change = ConfigChange { key: "sg.ShadowQuality".into(), label: "Ombres".into(), from: "3".into(), to: "2".into() };
        let rewritten = rewrite_scalability(INI, &[change.clone()]).unwrap();
        assert_eq!(rewritten, INI.replace("sg.ShadowQuality=3", "sg.ShadowQuality=2"));
        // Clé absente de la section : rien n'est écrit.
        let missing = ConfigChange { key: "sg.FoliageQuality".into(), ..change };
        assert!(rewrite_scalability(INI, &[missing]).is_none());
    }

    #[test]
    fn a_gpu_bound_game_keeps_its_textures() {
        let report = report(|_, sample, frames| {
            sample.gpu = Some(99.0);
            frames.truncate(50);
            frames.iter_mut().for_each(|ms| *ms = 20.0);
        });
        let levels = read_scalability(INI);
        let plan = advise(&report, &hardware(), Some(&levels));
        assert_eq!(plan.level, "moderate");
        let shadows = plan.recommendations.iter().find(|r| r.key == "shadows").unwrap();
        assert_eq!((shadows.current.as_deref(), shadows.recommended.as_str()), (Some("Épique"), "Élevé"));
        assert!(shadows.gain.is_some());
        // Effets déjà à « Moyen » : l'assistant ne descend pas plus bas.
        assert!(!plan.recommendations.iter().any(|r| r.key == "effects"));
        let textures = plan.recommendations.iter().find(|r| r.key == "textures").unwrap();
        assert!(textures.recommended.contains("Conserver"));
        assert!(plan.changes.iter().all(|c| c.key != "sg.TextureQuality"));
        assert!(plan.changes.iter().any(|c| c.key == "sg.ShadowQuality" && c.to == "2"));
        assert!(plan.tips.iter().any(|tip| tip.contains("chrome.exe")));
    }

    #[test]
    fn full_vram_only_lowers_textures() {
        let report = report(|t, sample, frames| {
            sample.vram_mb = Some(7950);
            if t % 30 == 10 {
                frames[5] = 300.0;
            }
        });
        let plan = advise(&report, &hardware(), None);
        assert_eq!(plan.recommendations[0].key, "textures");
        assert!(plan.recommendations[0].current.is_none());
        assert!(plan.recommendations.iter().all(|r| r.key != "shadows"));
        assert!(plan.changes.is_empty());
    }

    #[test]
    fn a_smooth_session_needs_no_change() {
        let plan = advise(&report(|_, _, _| {}), &hardware(), None);
        assert_eq!(plan.level, "none");
        assert!(plan.recommendations.is_empty());
    }

    #[test]
    fn finds_the_config_of_an_unreal_game() {
        let root = std::env::temp_dir().join(format!("gaminghub-unreal-{}", std::process::id()));
        let install = root.join("install");
        let local = root.join("local");
        std::fs::create_dir_all(install.join("Engine").join("Binaries").join("Win64")).unwrap();
        std::fs::create_dir_all(install.join("MyGame").join("Binaries").join("Win64")).unwrap();
        let config = local.join("MyGame").join("Saved").join("Config").join("WindowsNoEditor");
        std::fs::create_dir_all(&config).unwrap();
        assert!(find_unreal_config_in(&install, &local).is_none());
        std::fs::write(config.join("GameUserSettings.ini"), INI).unwrap();
        assert_eq!(find_unreal_config_in(&install, &local), Some(config.join("GameUserSettings.ini")));
        let _ = std::fs::remove_dir_all(root);
    }
}
