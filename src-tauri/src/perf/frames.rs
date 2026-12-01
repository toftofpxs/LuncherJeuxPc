//! Images présentées par le jeu : lecture du CSV de PresentMon et
//! statistiques (FPS, temps d'image, 1 % low, images anormalement longues).

use std::collections::{HashMap, VecDeque};

use super::model::{FrameSummary, Hitch};

/// Colonnes utiles du CSV, repérées par leur nom : il change d'une version
/// de PresentMon à l'autre (`msBetweenPresents`, `FrameTime`, `Dropped`,
/// `DisplayedTime`…).
#[derive(Debug, Clone, PartialEq)]
pub struct Columns {
    pid: Option<usize>,
    swap_chain: Option<usize>,
    frametime: Option<usize>,
    /// Début de l'image en secondes, secours quand la durée manque.
    start: Option<usize>,
    /// Colonne `Dropped` (1 : image non affichée).
    dropped: Option<usize>,
    /// Colonne `DisplayedTime` / `MsUntilDisplayed` (`NA` : non affichée).
    displayed: Option<usize>,
}

/// Une image lue dans le CSV.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Frame {
    /// Processus et chaîne d'échange : un jeu en a parfois plusieurs.
    pub source: (u32, u64),
    pub ms: Option<f32>,
    pub start: Option<f64>,
    pub dropped: bool,
}

impl Columns {
    /// `None` si la ligne n'est pas un en-tête PresentMon exploitable.
    pub fn parse(header: &str) -> Option<Self> {
        let names: Vec<String> = header.split(',').map(|name| name.trim().to_ascii_lowercase()).collect();
        let find = |wanted: &[&str]| wanted.iter().find_map(|w| names.iter().position(|name| name == w));
        let columns = Columns {
            pid: find(&["processid"]),
            swap_chain: find(&["swapchainaddress"]),
            frametime: find(&["msbetweenpresents", "frametime", "msbetweenappstart"]),
            start: find(&["cpustarttime", "timeinseconds"]),
            dropped: find(&["dropped"]),
            displayed: find(&["displayedtime", "msuntildisplayed"]),
        };
        (names.iter().any(|name| name == "application") && (columns.frametime.is_some() || columns.start.is_some()))
            .then_some(columns)
    }

    pub fn frame(&self, line: &str) -> Option<Frame> {
        let fields: Vec<&str> = line.split(',').collect();
        let get = |index: Option<usize>| index.and_then(|i| fields.get(i)).map(|field| field.trim());
        let pid = get(self.pid).and_then(|v| v.parse().ok()).unwrap_or(0);
        let swap = get(self.swap_chain)
            .and_then(|v| u64::from_str_radix(v.trim_start_matches("0x").trim_start_matches("0X"), 16).ok())
            .unwrap_or(0);
        let ms = get(self.frametime).and_then(|v| v.parse::<f32>().ok()).filter(|ms| ms.is_finite() && *ms > 0.0);
        let start = get(self.start).and_then(|v| v.parse::<f64>().ok());
        if ms.is_none() && start.is_none() {
            return None;
        }
        let dropped = get(self.dropped).is_some_and(|v| v == "1")
            || get(self.displayed).is_some_and(|v| v.eq_ignore_ascii_case("na"));
        Some(Frame { source: (pid, swap), ms, start, dropped })
    }
}

/// Images reçues depuis le dernier relevé, par source.
#[derive(Default)]
pub struct Bucket {
    frames: HashMap<(u32, u64), Vec<f32>>,
    last_start: HashMap<(u32, u64), f64>,
    dropped: u32,
    /// Une image au moins a été lue depuis le démarrage de PresentMon.
    pub seen: bool,
}

impl Bucket {
    pub fn push(&mut self, frame: Frame) {
        let ms = frame.ms.or_else(|| {
            let start = frame.start?;
            let previous = self.last_start.get(&frame.source).copied();
            previous.map(|previous| ((start - previous) * 1000.0) as f32).filter(|ms| *ms > 0.0)
        });
        if let Some(start) = frame.start {
            self.last_start.insert(frame.source, start);
        }
        let Some(ms) = ms else { return };
        self.seen = true;
        if frame.dropped {
            self.dropped += 1;
        }
        self.frames.entry(frame.source).or_default().push(ms);
    }

    /// Images de la source principale (celle qui en présente le plus) et
    /// nombre d'images non affichées ; vide le relevé.
    pub fn take(&mut self) -> (Vec<f32>, u32) {
        let main = self
            .frames
            .drain()
            .map(|(_, frames)| frames)
            .max_by_key(|frames| frames.len())
            .unwrap_or_default();
        (main, std::mem::take(&mut self.dropped))
    }
}

/// Ce que la seconde écoulée apporte au relevé.
#[derive(Debug, Default, PartialEq)]
pub struct SecondStats {
    pub fps: Option<f32>,
    pub frametime: Option<f32>,
    pub frametime_max: Option<f32>,
    pub hitches: u32,
    pub dropped: u32,
}

/// Largeur d'une classe de l'histogramme des temps d'image, en ms.
const BIN_MS: f32 = 0.25;
const BINS: usize = 2000;
/// Au-delà, ce n'est plus une image lente mais une pause (jeu réduit, écran
/// de chargement figé) : ignoré.
const PAUSE_MS: f32 = 10_000.0;
/// Nombre maximal d'images longues gardées en mémoire.
const MAX_HITCHES: usize = 20_000;

pub const STUTTER_MIN_MS: f32 = 25.0;
pub const MICRO_FREEZE_MS: f32 = 100.0;
pub const FREEZE_MS: f32 = 500.0;

/// Secondes gardées en attente avant d'être comptées : le temps de
/// reconnaître un écran de chargement qui commence.
const COMMIT_DELAY: u32 = 6;
/// Fenêtre d'observation des chargements, en secondes.
const LOADING_WINDOW: u32 = 3;
/// Secondes écartées avant et après un chargement (entrée et sortie saccadées).
const LOADING_MARGIN: u32 = 2;

struct Pending {
    t: u32,
    frames: Vec<f32>,
    dropped: u32,
    focused: bool,
    excluded: bool,
}

/// Statistiques d'images de la session, accumulées seconde après seconde.
/// Les écrans de chargement (plusieurs secondes quasi figées : entrée dans
/// une partie, changement de carte) en sont écartés : ce ne sont pas des
/// freezes de jeu.
pub struct FrameStats {
    histogram: Vec<u32>,
    /// Images plus longues que l'histogramme.
    slow: Vec<f32>,
    frames: u64,
    total_ms: f64,
    max_ms: f32,
    dropped: u64,
    /// Temps d'image médian récent, référence des images longues.
    median: f32,
    pub hitches: Vec<Hitch>,
    pending: VecDeque<Pending>,
    /// Dernière seconde écartée après un chargement.
    loading_until: Option<u32>,
    /// Secondes écartées comme chargement.
    pub loading: Vec<u32>,
}

impl Default for FrameStats {
    fn default() -> Self {
        FrameStats {
            histogram: vec![0; BINS],
            slow: Vec::new(),
            frames: 0,
            total_ms: 0.0,
            max_ms: 0.0,
            dropped: 0,
            median: 0.0,
            hitches: Vec::new(),
            pending: VecDeque::new(),
            loading_until: None,
            loading: Vec::new(),
        }
    }
}

impl FrameStats {
    /// Reçoit les images d'une seconde et renvoie de quoi l'afficher en
    /// direct. Elles ne comptent dans les statistiques que quelques secondes
    /// plus tard, une fois sûr qu'elles n'appartiennent pas à un chargement.
    /// Hors focus, elles ne comptent jamais.
    pub fn add_second(&mut self, t: u32, frames: &[f32], dropped: u32, _elapsed: f32, focused: bool) -> SecondStats {
        let frames: Vec<f32> = frames.iter().copied().filter(|ms| *ms < PAUSE_MS).collect();
        let mut second = SecondStats { dropped, ..SecondStats::default() };
        if !frames.is_empty() {
            let total: f32 = frames.iter().sum();
            let mut sorted = frames.clone();
            sorted.sort_by(f32::total_cmp);
            let reference = if self.median > 0.0 { self.median } else { sorted[sorted.len() / 2] };
            // D'après la durée des images, pas leur nombre : PresentMon les
            // livre par paquets, une seconde peut en recevoir deux fois trop
            // et la suivante aucune.
            second.fps = Some(frames.len() as f32 * 1000.0 / total.max(1.0));
            second.frametime = Some(total / frames.len() as f32);
            second.frametime_max = Some(sorted[sorted.len() - 1]);
            second.hitches = frames.iter().filter(|ms| is_hitch(**ms, reference)).count() as u32;
        }

        let mut excluded = self.loading_until.is_some_and(|until| t <= until);
        self.pending.push_back(Pending { t, frames, dropped, focused, excluded: false });
        // Chargement : sur les dernières secondes, le jeu a passé plus de la
        // moitié du temps figé, en plusieurs fois. Un freeze isolé, même
        // long, reste un freeze.
        let window: Vec<&Pending> = self.pending.iter().filter(|p| p.t + LOADING_WINDOW > t && p.focused).collect();
        let stalled: Vec<f32> = window.iter().flat_map(|p| p.frames.iter().copied()).filter(|ms| *ms >= MICRO_FREEZE_MS).collect();
        if stalled.len() >= 2 && stalled.iter().sum::<f32>() >= LOADING_WINDOW as f32 * 500.0 {
            let first = (t + 1).saturating_sub(LOADING_WINDOW + LOADING_MARGIN);
            for pending in self.pending.iter_mut().filter(|p| p.t >= first) {
                pending.excluded = true;
            }
            self.loading_until = Some(t + LOADING_MARGIN);
            excluded = true;
        }
        if let Some(last) = self.pending.back_mut() {
            last.excluded |= excluded;
        }
        while self.pending.front().is_some_and(|p| p.t + COMMIT_DELAY <= t) {
            let pending = self.pending.pop_front().unwrap();
            self.commit(pending);
        }
        second
    }

    /// Compte les secondes encore en attente (fin de session).
    pub fn flush(&mut self) {
        while let Some(pending) = self.pending.pop_front() {
            self.commit(pending);
        }
    }

    fn commit(&mut self, pending: Pending) {
        if !pending.focused {
            return;
        }
        if pending.excluded {
            self.loading.push(pending.t);
            return;
        }
        let frames = pending.frames;
        if frames.is_empty() {
            return;
        }
        let mut sorted = frames.clone();
        sorted.sort_by(f32::total_cmp);
        let median = sorted[sorted.len() / 2];
        let reference = if self.median > 0.0 { self.median } else { median };
        for ms in &frames {
            self.frames += 1;
            self.total_ms += f64::from(*ms);
            self.max_ms = self.max_ms.max(*ms);
            match self.histogram.get_mut((*ms / BIN_MS) as usize) {
                Some(bin) => *bin += 1,
                None => self.slow.push(*ms),
            }
            if is_hitch(*ms, reference) && self.hitches.len() < MAX_HITCHES {
                self.hitches.push(Hitch { t: pending.t, ms: *ms, median: reference });
            }
        }
        self.dropped += u64::from(pending.dropped);
        // Référence lissée : une seconde isolée ne la déplace pas brutalement.
        self.median = if self.median > 0.0 { self.median * 0.8 + median * 0.2 } else { median };
    }

    /// Temps d'image moyen des `share` images les plus lentes, en ms.
    fn slowest_mean(&self, share: f64) -> f32 {
        let wanted = ((self.frames as f64 * share).ceil() as u64).max(1);
        let mut taken = 0u64;
        let mut sum = 0f64;
        let mut slow = self.slow.clone();
        slow.sort_by(|a, b| b.total_cmp(a));
        for ms in slow {
            if taken == wanted {
                break;
            }
            sum += f64::from(ms);
            taken += 1;
        }
        for (bin, count) in self.histogram.iter().enumerate().rev() {
            if taken == wanted {
                break;
            }
            let take = u64::from(*count).min(wanted - taken);
            sum += take as f64 * f64::from((bin as f32 + 0.5) * BIN_MS);
            taken += take;
        }
        (sum / taken.max(1) as f64) as f32
    }

    /// Temps d'image dépassé par `share` des images seulement, en ms.
    fn percentile_above(&self, share: f64) -> f32 {
        let mut remaining = (self.frames as f64 * share).ceil() as u64;
        if (self.slow.len() as u64) >= remaining {
            let mut slow = self.slow.clone();
            slow.sort_by(|a, b| b.total_cmp(a));
            return slow.get(remaining.saturating_sub(1) as usize).copied().unwrap_or(self.max_ms);
        }
        remaining -= self.slow.len() as u64;
        for (bin, count) in self.histogram.iter().enumerate().rev() {
            if u64::from(*count) >= remaining {
                return (bin as f32 + 0.5) * BIN_MS;
            }
            remaining -= u64::from(*count);
        }
        0.0
    }

    /// `None` tant qu'il n'y a pas assez d'images pour des statistiques.
    pub fn summary(&self) -> Option<FrameSummary> {
        if self.frames < 100 || self.total_ms <= 0.0 {
            return None;
        }
        let mean = (self.total_ms / self.frames as f64) as f32;
        Some(FrameSummary {
            frames: self.frames,
            fps_avg: 1000.0 / mean,
            low1: 1000.0 / self.slowest_mean(0.01),
            low01: 1000.0 / self.slowest_mean(0.001),
            frametime_avg: mean,
            frametime_p99: self.percentile_above(0.01),
            frametime_max: self.max_ms,
            dropped: self.dropped,
        })
    }
}

/// Image nettement plus longue que les précédentes : assez pour se voir.
pub fn is_hitch(ms: f32, median: f32) -> bool {
    ms >= MICRO_FREEZE_MS || (ms >= STUTTER_MIN_MS && ms >= median * 2.5)
}

#[cfg(test)]
mod tests {
    use super::*;

    const V1: &str = "Application,ProcessID,SwapChainAddress,Runtime,SyncInterval,PresentFlags,Dropped,TimeInSeconds,msInPresentAPI,msBetweenPresents,AllowsTearing,PresentMode,msUntilRenderComplete,msUntilDisplayed,msBetweenDisplayChange";
    const V2: &str = "Application,ProcessID,SwapChainAddress,PresentRuntime,SyncInterval,PresentFlags,AllowsTearing,PresentMode,CPUStartTime,FrameTime,CPUBusy,CPUWait,GPULatency,GPUTime,GPUBusy,GPUWait,DisplayLatency,DisplayedTime";

    #[test]
    fn reads_presentmon_v1_and_v2_columns() {
        let columns = Columns::parse(V1).unwrap();
        let frame = columns
            .frame("game.exe,4242,0x000001F2A0,DXGI,0,0,1,12.5,0.3,16.667,1,Hardware: Independent Flip,1.0,20.0,16.6")
            .unwrap();
        assert_eq!(frame.source, (4242, 0x1F2A0));
        assert_eq!(frame.ms, Some(16.667));
        assert!(frame.dropped);

        let columns = Columns::parse(V2).unwrap();
        let frame = columns
            .frame("game.exe,7,0xAB,DXGI,0,0,1,Hardware: Independent Flip,3.25,8.5,4,4,1,6,6,0,20,NA")
            .unwrap();
        assert_eq!(frame.ms, Some(8.5));
        assert!(frame.dropped);
        let frame = columns
            .frame("game.exe,7,0xAB,DXGI,0,0,1,Hardware: Independent Flip,3.25,8.5,4,4,1,6,6,0,20,8.4")
            .unwrap();
        assert!(!frame.dropped);

        // Messages de PresentMon et lignes incomplètes : ignorés.
        assert!(Columns::parse("warning: something happened").is_none());
        assert!(columns.frame("garbage").is_none());
    }

    #[test]
    fn falls_back_to_start_times_when_the_duration_is_missing() {
        let columns = Columns::parse("Application,ProcessID,SwapChainAddress,CPUStartTime").unwrap();
        let mut bucket = Bucket::default();
        for start in ["1.000", "1.010", "1.030"] {
            bucket.push(columns.frame(&format!("game.exe,1,0x1,{start}")).unwrap());
        }
        let (frames, _) = bucket.take();
        assert_eq!(frames.len(), 2);
        assert!((frames[0] - 10.0).abs() < 0.01 && (frames[1] - 20.0).abs() < 0.01);
    }

    #[test]
    fn keeps_the_busiest_swap_chain() {
        let mut bucket = Bucket::default();
        let frame = |pid, ms| Frame { source: (pid, 1), ms: Some(ms), start: None, dropped: false };
        bucket.push(frame(1, 100.0));
        for _ in 0..60 {
            bucket.push(frame(2, 16.6));
        }
        assert_eq!(bucket.take().0.len(), 60);
        assert!(bucket.take().0.is_empty());
    }

    #[test]
    fn computes_averages_lows_and_hitches() {
        let mut stats = FrameStats::default();
        // 10 s à 100 FPS, avec une image de 200 ms et une de 30 ms.
        for t in 0..10 {
            let mut frames = vec![10.0f32; 100];
            if t == 5 {
                frames[50] = 200.0;
                frames[70] = 30.0;
            }
            let second = stats.add_second(t, &frames, 0, 1.0, true);
            assert_eq!(second.hitches, if t == 5 { 2 } else { 0 });
        }
        stats.flush();
        let summary = stats.summary().unwrap();
        assert_eq!(summary.frames, 1000);
        assert!((summary.fps_avg - 97.9).abs() < 1.0, "{}", summary.fps_avg);
        // 1 % = 10 images : 200 + 30 + 8 × 10 ms → 31 ms → ≈ 32 FPS.
        assert!((summary.low1 - 32.0).abs() < 1.5, "{}", summary.low1);
        assert!(summary.low01 < 6.0);
        assert_eq!(stats.hitches.len(), 2);
        assert_eq!(summary.frametime_max, 200.0);
    }

    #[test]
    fn ignores_unfocused_seconds_and_pauses() {
        let mut stats = FrameStats::default();
        let second = stats.add_second(0, &[16.0; 60], 0, 1.0, false);
        assert_eq!(second.fps, Some(62.5));
        assert!(stats.summary().is_none());
        // Reprise après 30 s réduit dans la barre des tâches : pas un freeze.
        let second = stats.add_second(1, &[30_000.0], 0, 1.0, true);
        assert_eq!(second.fps, None);
        assert!(stats.hitches.is_empty());
    }

    #[test]
    fn loading_screens_are_not_freezes() {
        let mut stats = FrameStats::default();
        for t in 0..80 {
            let frames: Vec<f32> = match t {
                // Entrée dans une partie : 7 s quasi figées, entrée et sortie saccadées.
                30..=36 => vec![1000.0],
                28 | 29 | 37 => vec![120.0; 8],
                _ => {
                    let mut frames = vec![3.3f32; 300];
                    if t == 60 {
                        frames[0] = 600.0;
                    }
                    frames
                }
            };
            stats.add_second(t, &frames, 0, 1.0, true);
        }
        stats.flush();
        // Figé de 28 à 37 (fenêtre glissante de 3 s), plus 2 s de marge de chaque côté.
        assert_eq!(stats.loading, (25..=40).collect::<Vec<_>>());
        // Le freeze en pleine partie reste compté.
        assert_eq!(stats.hitches.len(), 1);
        assert_eq!(stats.hitches[0].t, 60);
        let summary = stats.summary().unwrap();
        assert!(summary.fps_avg > 280.0, "{}", summary.fps_avg);
    }
}
