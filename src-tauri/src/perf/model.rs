//! Données du Game Performance Analyzer, telles qu'elles sont enregistrées
//! et envoyées à l'interface. Une mesure absente vaut `None` : rien n'est
//! estimé ni inventé.

use serde::{Deserialize, Serialize};

/// Relevé d'une seconde de session.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Sample {
    /// Secondes depuis le début de la session.
    pub t: u32,
    /// Le jeu a la fenêtre active (les relevés hors focus ne comptent pas
    /// dans les statistiques d'images).
    pub focused: bool,
    /// Seconde écartée comme écran de chargement (voir `FrameStats`).
    #[serde(default)]
    pub loading: bool,
    pub fps: Option<f32>,
    /// Temps d'image moyen et maximal de la seconde, en ms.
    pub frametime: Option<f32>,
    pub frametime_max: Option<f32>,
    /// Images anormalement longues pendant la seconde.
    pub hitches: u32,
    /// Images présentées mais jamais affichées.
    pub dropped: u32,
    pub cpu: f32,
    /// Charge du cœur logique le plus sollicité.
    pub cpu_core_max: f32,
    pub cpu_mhz: Option<u32>,
    pub cpu_temp: Option<f32>,
    pub gpu: Option<f32>,
    pub gpu_temp: Option<f32>,
    pub gpu_hotspot: Option<f32>,
    pub gpu_mhz: Option<u32>,
    pub gpu_watts: Option<f32>,
    pub vram_mb: Option<u32>,
    pub ram_mb: u32,
    /// Mémoire et part du processeur des processus du jeu.
    pub game_ram_mb: Option<u32>,
    pub game_cpu: Option<f32>,
}

/// Courbes de la session, en colonnes (une valeur par seconde).
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Timeline {
    pub t: Vec<u32>,
    pub fps: Vec<Option<f32>>,
    pub frametime: Vec<Option<f32>>,
    pub frametime_max: Vec<Option<f32>>,
    pub cpu: Vec<f32>,
    pub cpu_core_max: Vec<f32>,
    pub cpu_mhz: Vec<Option<u32>>,
    pub gpu: Vec<Option<f32>>,
    pub gpu_temp: Vec<Option<f32>>,
    pub gpu_hotspot: Vec<Option<f32>>,
    pub gpu_mhz: Vec<Option<u32>>,
    pub gpu_watts: Vec<Option<f32>>,
    pub vram_mb: Vec<Option<u32>>,
    pub ram_mb: Vec<u32>,
    pub game_ram_mb: Vec<Option<u32>>,
}

impl Timeline {
    pub fn of(samples: &[Sample]) -> Self {
        let mut timeline = Timeline::default();
        for s in samples {
            timeline.t.push(s.t);
            timeline.fps.push(s.fps);
            timeline.frametime.push(s.frametime);
            timeline.frametime_max.push(s.frametime_max);
            timeline.cpu.push(s.cpu);
            timeline.cpu_core_max.push(s.cpu_core_max);
            timeline.cpu_mhz.push(s.cpu_mhz);
            timeline.gpu.push(s.gpu);
            timeline.gpu_temp.push(s.gpu_temp);
            timeline.gpu_hotspot.push(s.gpu_hotspot);
            timeline.gpu_mhz.push(s.gpu_mhz);
            timeline.gpu_watts.push(s.gpu_watts);
            timeline.vram_mb.push(s.vram_mb);
            timeline.ram_mb.push(s.ram_mb);
            timeline.game_ram_mb.push(s.game_ram_mb);
        }
        timeline
    }
}

/// Image anormalement longue.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Hitch {
    /// Secondes depuis le début de la session.
    pub t: u32,
    pub ms: f32,
    /// Temps d'image médian juste avant.
    pub median: f32,
}

/// Statistiques d'images de toute la session.
#[derive(Debug, Clone, Default)]
pub struct FrameSummary {
    pub frames: u64,
    pub fps_avg: f32,
    pub low1: f32,
    pub low01: f32,
    pub frametime_avg: f32,
    pub frametime_p99: f32,
    pub frametime_max: f32,
    pub dropped: u64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub duration_seconds: u32,
    pub frames: u64,
    pub fps_avg: Option<f32>,
    pub fps_min: Option<f32>,
    pub fps_max: Option<f32>,
    pub low1: Option<f32>,
    pub low01: Option<f32>,
    pub frametime_avg: Option<f32>,
    pub frametime_p99: Option<f32>,
    pub frametime_max: Option<f32>,
    pub dropped_frames: Option<u64>,
    pub stutters: u32,
    pub micro_freezes: u32,
    pub freezes: u32,
    pub fps_drops: u32,
    /// Secondes d'écrans de chargement écartées de l'analyse.
    #[serde(default)]
    pub loading_seconds: u32,
    /// Note de fluidité sur 100 ; absente sans mesure des images.
    pub score: Option<u32>,
    pub cpu_avg: f32,
    pub cpu_max: f32,
    pub cpu_core_max_avg: f32,
    pub cpu_temp_max: Option<f32>,
    pub cpu_mhz_avg: Option<u32>,
    pub gpu_avg: Option<f32>,
    pub gpu_max: Option<f32>,
    pub gpu_temp_avg: Option<f32>,
    pub gpu_temp_max: Option<f32>,
    pub gpu_hotspot_max: Option<f32>,
    pub gpu_watts_avg: Option<f32>,
    pub gpu_watts_max: Option<f32>,
    pub gpu_mhz_avg: Option<u32>,
    pub vram_max_mb: Option<u32>,
    pub vram_total_mb: Option<u32>,
    pub ram_max_mb: u32,
    pub ram_total_mb: u32,
    pub game_ram_max_mb: Option<u32>,
}

/// Mesures matérielles au moment d'un événement.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EventMetrics {
    pub fps: Option<f32>,
    pub frametime_ms: Option<f32>,
    pub cpu: Option<f32>,
    pub cpu_core_max: Option<f32>,
    pub gpu: Option<f32>,
    pub gpu_temp: Option<f32>,
    pub vram_percent: Option<f32>,
    pub ram_percent: Option<f32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PerfEvent {
    /// `fps_drop`, `stutter`, `micro_freeze`, `freeze`, `freeze_repeated`,
    /// `frametime_unstable`, `gpu_saturated`, `cpu_saturated`, `vram_high`,
    /// `ram_high`, `overheat`, `clock_drop`.
    pub kind: String,
    /// Secondes depuis le début de la session.
    pub t: u32,
    /// Heure exacte (timestamp Unix, secondes).
    pub at: i64,
    pub duration_ms: u32,
    /// `low`, `medium` ou `high`.
    pub severity: String,
    /// Occurrences regroupées dans cet événement.
    pub count: u32,
    pub metrics: EventMetrics,
    /// Ce qui a été mesuré.
    pub detected: String,
    /// Cause possible, quand les mesures en suggèrent une. Ce n'est jamais
    /// une certitude.
    pub hypothesis: Option<String>,
}

/// Élément du diagnostic : un fait mesuré ou une hypothèse.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Finding {
    /// `fact` ou `hypothesis`.
    pub kind: String,
    pub title: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundProcess {
    pub name: String,
    /// Part moyenne du processeur entier, en %.
    pub cpu: f32,
    pub memory_mb: u32,
}

/// D'où viennent les mesures de la session.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Sources {
    /// `ok`, `not_installed`, `access_denied`, `no_frames` ou `error`.
    pub fps_status: String,
    pub fps_detail: Option<String>,
    /// `adlx`, `pdh` ou `none`.
    pub gpu: String,
    pub cpu_temp: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub summary: Summary,
    pub events: Vec<PerfEvent>,
    pub findings: Vec<Finding>,
    /// Explication en langage simple.
    pub diagnosis: String,
    /// `gpu`, `cpu`, `vram`, `ram`, `thermal`, `capped`, `balanced` ou `unknown`.
    pub limiter: String,
    pub background: Vec<BackgroundProcess>,
    pub sources: Sources,
    /// Taille de la fenêtre du jeu.
    pub resolution: Option<(u32, u32)>,
    pub cpu_name: Option<String>,
    pub gpu_name: Option<String>,
    pub driver_version: Option<String>,
    pub refresh_hz: Option<u32>,
}

/// Ligne de l'historique.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionRow {
    pub id: i64,
    pub game_id: String,
    pub title: String,
    pub started_at: i64,
    pub duration_seconds: i64,
    /// `auto` (lancement depuis le Hub) ou `manual`.
    pub mode: String,
    pub score: Option<i64>,
    pub fps_avg: Option<f64>,
    pub low1: Option<f64>,
    pub freezes: i64,
    pub fps_drops: i64,
    pub gpu_temp_max: Option<f64>,
    pub gpu_watts_avg: Option<f64>,
    pub limiter: String,
    /// `pending`, `applied` ou `ignored`.
    pub advice_status: String,
    /// Optimisation en place pendant la session, le cas échéant.
    pub optimization_id: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionDetail {
    pub session: SessionRow,
    pub report: Report,
    pub timeline: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Recommendation {
    /// Identifiant du réglage (`textures`, `shadows`…).
    pub key: String,
    pub label: String,
    /// Réglage actuel, quand le fichier de configuration du jeu est lisible.
    pub current: Option<String>,
    pub recommended: String,
    pub reason: String,
    pub impact: String,
    pub visual: String,
    /// Gain attendu, seulement quand il peut être raisonnablement estimé.
    pub gain: Option<String>,
}

/// Modification d'un fichier de configuration pris en charge.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigChange {
    pub key: String,
    pub label: String,
    pub from: String,
    pub to: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Advice {
    pub session_id: i64,
    pub game_id: String,
    /// `none` (rien à changer), `headroom`, `light`, `moderate` ou `heavy`.
    pub level: String,
    pub verdict: String,
    pub recommendations: Vec<Recommendation>,
    /// Conseils hors réglages graphiques (applications ouvertes, refroidissement…).
    pub tips: Vec<String>,
    /// Fichier de configuration pris en charge, s'il y en a un.
    pub config_file: Option<String>,
    pub config_format: Option<String>,
    pub changes: Vec<ConfigChange>,
    /// Pourquoi l'application automatique n'est pas proposée.
    pub manual_reason: Option<String>,
    pub status: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Optimization {
    pub id: i64,
    pub game_id: String,
    pub session_id: Option<i64>,
    pub applied_at: i64,
    pub restored_at: Option<i64>,
    pub file_path: String,
    pub changes: Vec<ConfigChange>,
}

impl Sample {
    /// Le joueur est en jeu : fenêtre au premier plan, hors écran de chargement.
    pub fn playing(&self) -> bool {
        self.focused && !self.loading
    }
}
