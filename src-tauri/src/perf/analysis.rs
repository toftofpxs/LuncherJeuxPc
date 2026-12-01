//! Analyse d'une session terminée : statistiques, événements (freezes,
//! chutes de FPS, saturations), note de fluidité et diagnostic.
//!
//! Deux règles : un événement décrit ce qui a été mesuré (`detected`), et sa
//! cause n'est jamais affirmée, seulement proposée (`hypothesis`) quand les
//! mesures matérielles du même instant la suggèrent.

use super::frames::{FREEZE_MS, MICRO_FREEZE_MS};
use super::model::{EventMetrics, Finding, FrameSummary, Hitch, PerfEvent, Sample, Summary};

pub struct Input<'a> {
    pub samples: &'a [Sample],
    pub frames: Option<FrameSummary>,
    pub hitches: &'a [Hitch],
    /// Début de la session (timestamp Unix).
    pub started_at: i64,
    pub vram_total_mb: Option<u32>,
    pub ram_total_mb: u32,
    pub refresh_hz: Option<u32>,
}

pub struct Analysis {
    pub summary: Summary,
    pub events: Vec<PerfEvent>,
    pub findings: Vec<Finding>,
    pub diagnosis: String,
    pub limiter: &'static str,
}

const GPU_SATURATED: f32 = 97.0;
const CPU_SATURATED: f32 = 90.0;
const CORE_SATURATED: f32 = 95.0;
const VRAM_HIGH: f32 = 92.0;
const RAM_HIGH: f32 = 90.0;
const GPU_HOT: f32 = 88.0;
const HOTSPOT_HOT: f32 = 105.0;
const CPU_HOT: f32 = 95.0;
/// Nombre maximal d'événements gardés dans un rapport.
const MAX_EVENTS: usize = 300;

fn percent(part: Option<u32>, total: Option<u32>) -> Option<f32> {
    match (part, total) {
        (Some(part), Some(total)) if total > 0 => Some(part as f32 / total as f32 * 100.0),
        _ => None,
    }
}

fn mean(values: impl Iterator<Item = f32>) -> Option<f32> {
    let (sum, count) = values.fold((0f64, 0u32), |(sum, count), v| (sum + f64::from(v), count + 1));
    (count > 0).then(|| (sum / f64::from(count)) as f32)
}

fn max(values: impl Iterator<Item = f32>) -> Option<f32> {
    values.fold(None, |best: Option<f32>, v| Some(best.map_or(v, |b| b.max(v))))
}

fn round1(value: f32) -> f32 {
    (value * 10.0).round() / 10.0
}

/// Suites de relevés consécutifs qui vérifient `test`, d'au moins `min`
/// secondes : (premier indice, dernier indice).
fn runs(samples: &[Sample], min: usize, test: impl Fn(&Sample) -> bool) -> Vec<(usize, usize)> {
    let mut found = Vec::new();
    let mut start = None;
    for (index, sample) in samples.iter().enumerate() {
        match (test(sample), start) {
            (true, None) => start = Some(index),
            (false, Some(first)) => {
                if index - first >= min {
                    found.push((first, index - 1));
                }
                start = None;
            }
            _ => {}
        }
    }
    if let Some(first) = start {
        if samples.len() - first >= min {
            found.push((first, samples.len() - 1));
        }
    }
    found
}

struct Analyzer<'a> {
    input: &'a Input<'a>,
}

impl Analyzer<'_> {
    fn vram(&self, sample: &Sample) -> Option<f32> {
        percent(sample.vram_mb, self.input.vram_total_mb)
    }

    fn ram(&self, sample: &Sample) -> Option<f32> {
        percent(Some(sample.ram_mb), Some(self.input.ram_total_mb))
    }

    fn index_at(&self, t: u32) -> usize {
        let samples = self.input.samples;
        samples.partition_point(|s| s.t < t).min(samples.len().saturating_sub(1))
    }

    fn metrics(&self, index: usize) -> EventMetrics {
        let Some(sample) = self.input.samples.get(index) else {
            return EventMetrics::default();
        };
        EventMetrics {
            fps: sample.fps.map(round1),
            frametime_ms: sample.frametime_max.map(round1),
            cpu: Some(round1(sample.cpu)),
            cpu_core_max: Some(round1(sample.cpu_core_max)),
            gpu: sample.gpu.map(round1),
            gpu_temp: sample.gpu_temp,
            vram_percent: self.vram(sample).map(round1),
            ram_percent: self.ram(sample).map(round1),
        }
    }

    fn event(
        &self,
        kind: &str,
        first: usize,
        duration_ms: u32,
        severity: &str,
        count: u32,
        detected: String,
        hypothesis: Option<String>,
    ) -> PerfEvent {
        let t = self.input.samples.get(first).map_or(0, |s| s.t);
        PerfEvent {
            kind: kind.into(),
            t,
            at: self.input.started_at + i64::from(t),
            duration_ms,
            severity: severity.into(),
            count,
            metrics: self.metrics(first),
            detected,
            hypothesis,
        }
    }

    /// Cause possible d'une image longue, d'après les relevés des secondes
    /// voisines. `None` : rien d'anormal dans ce que le Hub mesure.
    fn cause_near(&self, index: usize) -> Option<String> {
        let samples = self.input.samples;
        let window = &samples[index.saturating_sub(3)..(index + 2).min(samples.len())];
        let first = window.first()?;
        let last = window.last()?;
        if let Some(vram) = max(window.iter().filter_map(|s| self.vram(s))).filter(|v| *v >= VRAM_HIGH) {
            return Some(format!(
                "La mémoire vidéo était presque pleine ({vram:.0} %) : le jeu a peut-être dû décharger puis recharger des textures."
            ));
        }
        if let Some(ram) = max(window.iter().filter_map(|s| self.ram(s))).filter(|v| *v >= RAM_HIGH) {
            return Some(format!(
                "La mémoire vive était presque pleine ({ram:.0} %) : Windows a pu devoir utiliser le disque à la place."
            ));
        }
        let growth = |a: Option<u32>, b: Option<u32>| b.zip(a).map_or(0, |(b, a)| b.saturating_sub(a));
        let loaded = growth(first.game_ram_mb, last.game_ram_mb).max(growth(first.vram_mb, last.vram_mb));
        if loaded >= 250 {
            return Some(format!(
                "La mémoire utilisée par le jeu a augmenté d’environ {loaded} Mo à ce moment : chargement de nouvelles ressources (zone, textures, shaders) possible."
            ));
        }
        let core = max(window.iter().map(|s| s.cpu_core_max)).unwrap_or(0.0);
        let gpu = mean(window.iter().filter_map(|s| s.gpu));
        if core >= CORE_SATURATED && gpu.is_some_and(|gpu| gpu < 70.0) {
            return Some(
                "Un cœur du processeur était saturé pendant que la carte graphique attendait : une limite côté processeur est possible.".into(),
            );
        }
        if max(window.iter().filter_map(|s| s.gpu_temp)).is_some_and(|temp| temp >= GPU_HOT) {
            return Some("La carte graphique était très chaude : une baisse de régime pour se protéger est possible.".into());
        }
        None
    }

    /// Freezes, micro-freezes et saccades, regroupés quand ils se suivent.
    fn hitch_events(&self, events: &mut Vec<PerfEvent>) {
        let kind_of = |hitch: &Hitch| {
            if hitch.ms >= FREEZE_MS {
                "freeze"
            } else if hitch.ms >= MICRO_FREEZE_MS {
                "micro_freeze"
            } else {
                "stutter"
            }
        };
        for kind in ["freeze", "micro_freeze", "stutter"] {
            let hitches: Vec<&Hitch> = self.input.hitches.iter().filter(|h| kind_of(h) == kind).collect();
            let mut start = 0;
            while start < hitches.len() {
                let mut end = start;
                while end + 1 < hitches.len() && hitches[end + 1].t <= hitches[end].t + 3 {
                    end += 1;
                }
                let group = &hitches[start..=end];
                let count = group.len() as u32;
                let longest = group.iter().map(|h| h.ms).fold(0.0, f32::max);
                let span = (group[end - start].t - group[0].t) * 1000;
                let duration = if count == 1 { longest as u32 } else { span + group[end - start].ms as u32 };
                let (severity, detected) = match kind {
                    "freeze" if count == 1 => ("high", format!("L’image est restée figée {:.1} s.", longest / 1000.0)),
                    "freeze" => (
                        "high",
                        format!("{count} freezes rapprochés, le plus long de {:.1} s.", longest / 1000.0),
                    ),
                    "micro_freeze" if count == 1 => ("medium", format!("Micro-freeze de {longest:.0} ms.")),
                    "micro_freeze" => (
                        if count >= 5 { "high" } else { "medium" },
                        format!("{count} micro-freezes rapprochés, jusqu’à {longest:.0} ms."),
                    ),
                    _ if count == 1 => (
                        "low",
                        format!("Saccade : une image de {longest:.0} ms au lieu de {:.0} ms habituellement.", group[0].median),
                    ),
                    _ => (
                        if count >= 10 { "medium" } else { "low" },
                        format!(
                            "{count} saccades : images jusqu’à {longest:.0} ms au lieu de {:.0} ms habituellement.",
                            group[0].median
                        ),
                    ),
                };
                let index = self.index_at(group[0].t);
                let mut event = self.event(kind, index, duration, severity, count, detected, self.cause_near(index));
                event.metrics.frametime_ms = Some(round1(longest));
                events.push(event);
                start = end + 1;
            }
        }

        // Freezes répétés : au moins trois en une minute.
        let serious: Vec<&Hitch> = self.input.hitches.iter().filter(|h| h.ms >= MICRO_FREEZE_MS).collect();
        let mut start = 0;
        while start < serious.len() {
            let mut end = start;
            while end + 1 < serious.len() && serious[end + 1].t <= serious[start].t + 60 {
                end += 1;
            }
            let count = end - start + 1;
            if count >= 3 {
                let span = serious[end].t - serious[start].t;
                let index = self.index_at(serious[start].t);
                events.push(self.event(
                    "freeze_repeated",
                    index,
                    span * 1000,
                    "high",
                    count as u32,
                    format!("{count} freezes ou micro-freezes en {} s.", span.max(1)),
                    self.cause_near(index),
                ));
                start = end + 1;
            } else {
                start += 1;
            }
        }
    }

    /// Chutes brutales : le FPS passe sous 60 % de sa médiane récente.
    fn fps_drops(&self, events: &mut Vec<PerfEvent>) {
        let samples = self.input.samples;
        let mut recent: Vec<f32> = Vec::new();
        let mut open: Option<(usize, f32, f32)> = None; // début, plus bas, médiane
        let close = |open: &mut Option<(usize, f32, f32)>, end: usize, events: &mut Vec<PerfEvent>| {
            if let Some((first, lowest, median)) = open.take() {
                let seconds = (end - first) as u32;
                let severity = if lowest < median * 0.4 || seconds >= 5 { "high" } else { "medium" };
                let mut event = self.event(
                    "fps_drop",
                    first,
                    seconds * 1000,
                    severity,
                    1,
                    format!("Chute de {median:.0} à {lowest:.0} FPS pendant {seconds} s."),
                    self.cause_near(first),
                );
                event.metrics.fps = Some(round1(lowest));
                events.push(event);
            }
        };
        for (index, sample) in samples.iter().enumerate() {
            let Some(fps) = sample.fps.filter(|_| sample.playing()) else {
                close(&mut open, index, events);
                continue;
            };
            let mut sorted = recent.clone();
            sorted.sort_by(f32::total_cmp);
            let median = sorted.get(sorted.len() / 2).copied();
            // Une chute ne compte que si elle descend sous la fréquence de
            // l'écran : de 300 à 180 FPS sur un écran 165 Hz, rien ne se voit.
            let visible = fps < self.input.refresh_hz.map_or(120.0, |hz| hz as f32);
            let dropped = visible && median.is_some_and(|m| recent.len() >= 10 && fps < m * 0.6 && m - fps >= 10.0);
            match (dropped, &mut open) {
                (true, Some((_, lowest, _))) => *lowest = lowest.min(fps),
                (true, None) => open = Some((index, fps, median.unwrap_or(fps))),
                (false, _) => {
                    close(&mut open, index, events);
                    recent.push(fps);
                    if recent.len() > 30 {
                        recent.remove(0);
                    }
                }
            }
        }
        close(&mut open, samples.len(), events);
    }

    fn hardware_events(&self, events: &mut Vec<PerfEvent>) {
        let samples = self.input.samples;
        let seconds = |(first, last): (usize, usize)| (last - first + 1) as u32;
        let slice = |(first, last): (usize, usize)| &samples[first..=last];

        for run in runs(samples, 8, |s| {
            s.playing()
                && s.hitches == 0
                && s.frametime.zip(s.frametime_max).is_some_and(|(avg, max)| max > avg * 1.8 && max - avg > 6.0)
        }) {
            events.push(self.event(
                "frametime_unstable",
                run.0,
                seconds(run) * 1000,
                if seconds(run) >= 30 { "medium" } else { "low" },
                1,
                format!("Temps d’image irrégulier pendant {} s : le rythme des images variait fortement.", seconds(run)),
                None,
            ));
        }

        for run in runs(samples, 20, |s| s.playing() && s.gpu.is_some_and(|gpu| gpu >= GPU_SATURATED)) {
            events.push(self.event(
                "gpu_saturated",
                run.0,
                seconds(run) * 1000,
                "low",
                1,
                format!("Carte graphique utilisée à plus de {GPU_SATURATED:.0} % pendant {} s.", seconds(run)),
                Some("C’est elle qui limite le nombre d’images à ce moment-là, ce qui est normal sans limiteur de FPS.".into()),
            ));
        }

        for run in runs(samples, 10, |s| s.playing() && s.cpu >= CPU_SATURATED) {
            events.push(self.event(
                "cpu_saturated",
                run.0,
                seconds(run) * 1000,
                if seconds(run) >= 30 { "high" } else { "medium" },
                1,
                format!("Processeur utilisé à plus de {CPU_SATURATED:.0} % pendant {} s.", seconds(run)),
                Some("Le processeur n’avait plus de marge : le jeu ou une application en arrière-plan le sature.".into()),
            ));
        }
        for run in runs(samples, 15, |s| {
            s.playing() && s.cpu < CPU_SATURATED && s.cpu_core_max >= CORE_SATURATED && s.gpu.is_some_and(|gpu| gpu < 80.0)
        }) {
            let gpu = mean(slice(run).iter().filter_map(|s| s.gpu)).unwrap_or(0.0);
            events.push(self.event(
                "cpu_saturated",
                run.0,
                seconds(run) * 1000,
                "medium",
                1,
                format!(
                    "Un cœur du processeur saturé pendant {} s alors que la carte graphique n’était utilisée qu’à {gpu:.0} %.",
                    seconds(run)
                ),
                Some("Le jeu est probablement limité par la vitesse d’un seul cœur du processeur.".into()),
            ));
        }

        for run in runs(samples, 10, |s| self.vram(s).is_some_and(|v| v >= VRAM_HIGH)) {
            let peak = max(slice(run).iter().filter_map(|s| self.vram(s))).unwrap_or(0.0);
            events.push(self.event(
                "vram_high",
                run.0,
                seconds(run) * 1000,
                if peak >= 97.0 { "high" } else { "medium" },
                1,
                format!("Mémoire vidéo remplie jusqu’à {peak:.0} % pendant {} s.", seconds(run)),
                Some("Quand elle déborde, le jeu doit échanger des textures avec la mémoire vive, ce qui provoque des à-coups.".into()),
            ));
        }

        for run in runs(samples, 10, |s| self.ram(s).is_some_and(|v| v >= RAM_HIGH)) {
            let peak = max(slice(run).iter().filter_map(|s| self.ram(s))).unwrap_or(0.0);
            events.push(self.event(
                "ram_high",
                run.0,
                seconds(run) * 1000,
                if peak >= 95.0 { "high" } else { "medium" },
                1,
                format!("Mémoire vive remplie jusqu’à {peak:.0} % pendant {} s.", seconds(run)),
                Some("Windows peut alors utiliser le disque comme mémoire, beaucoup plus lent.".into()),
            ));
        }

        for run in runs(samples, 5, |s| {
            s.gpu_temp.is_some_and(|t| t >= GPU_HOT)
                || s.gpu_hotspot.is_some_and(|t| t >= HOTSPOT_HOT)
                || s.cpu_temp.is_some_and(|t| t >= CPU_HOT)
        }) {
            let gpu = max(slice(run).iter().filter_map(|s| s.gpu_temp));
            let hotspot = max(slice(run).iter().filter_map(|s| s.gpu_hotspot));
            let cpu = max(slice(run).iter().filter_map(|s| s.cpu_temp));
            let parts: Vec<String> = [
                gpu.filter(|t| *t >= GPU_HOT).map(|t| format!("carte graphique à {t:.0} °C")),
                hotspot.filter(|t| *t >= HOTSPOT_HOT).map(|t| format!("point chaud de la carte à {t:.0} °C")),
                cpu.filter(|t| *t >= CPU_HOT).map(|t| format!("processeur à {t:.0} °C")),
            ]
            .into_iter()
            .flatten()
            .collect();
            let severe = gpu.is_some_and(|t| t >= 95.0) || hotspot.is_some_and(|t| t >= 110.0);
            events.push(self.event(
                "overheat",
                run.0,
                seconds(run) * 1000,
                if severe { "high" } else { "medium" },
                1,
                format!("Température élevée pendant {} s : {}.", seconds(run), parts.join(", ")),
                Some("À ces températures, un composant peut réduire sa vitesse pour se protéger.".into()),
            ));
        }

        // Fréquence GPU anormalement basse alors que la carte est chargée.
        let mut clocks: Vec<u32> = samples.iter().filter(|s| s.gpu.is_some_and(|g| g >= 90.0)).filter_map(|s| s.gpu_mhz).collect();
        clocks.sort_unstable();
        if clocks.len() >= 60 {
            let usual = clocks[clocks.len() * 9 / 10] as f32;
            for run in runs(samples, 5, |s| {
                s.playing() && s.gpu.is_some_and(|g| g >= 90.0) && s.gpu_mhz.is_some_and(|mhz| (mhz as f32) < usual * 0.75)
            }) {
                let low = slice(run).iter().filter_map(|s| s.gpu_mhz).min().unwrap_or(0);
                let hot = slice(run).iter().any(|s| s.gpu_temp.is_some_and(|t| t >= GPU_HOT - 5.0));
                events.push(self.event(
                    "clock_drop",
                    run.0,
                    seconds(run) * 1000,
                    "medium",
                    1,
                    format!(
                        "Fréquence de la carte graphique tombée à {low} MHz (contre {usual:.0} MHz habituellement) pendant {} s, en pleine charge.",
                        seconds(run)
                    ),
                    Some(if hot {
                        "La carte était chaude à ce moment : une protection thermique est probable.".into()
                    } else {
                        "Limite de puissance ou d’alimentation possible ; les mesures ne permettent pas de trancher.".into()
                    }),
                ));
            }
        }
    }

    fn summary(&self, events: &[PerfEvent]) -> Summary {
        let input = self.input;
        let samples = input.samples;
        let focused: Vec<&Sample> = samples.iter().filter(|s| s.playing()).collect();
        let fps: Vec<f32> = focused.iter().filter_map(|s| s.fps).collect();
        let frames = input.frames.as_ref();
        let hitches = |low: f32, high: f32| input.hitches.iter().filter(|h| h.ms >= low && h.ms < high).count() as u32;
        let avg_u32 = |values: Vec<u32>| {
            (!values.is_empty()).then(|| (values.iter().map(|v| u64::from(*v)).sum::<u64>() / values.len() as u64) as u32)
        };
        let mut summary = Summary {
            duration_seconds: samples.last().map_or(0, |s| s.t + 1),
            frames: frames.map_or(0, |f| f.frames),
            fps_avg: frames.map(|f| round1(f.fps_avg)),
            fps_min: frames.and_then(|_| fps.iter().copied().reduce(f32::min)).map(round1),
            fps_max: frames.and_then(|_| fps.iter().copied().reduce(f32::max)).map(round1),
            low1: frames.map(|f| round1(f.low1)),
            low01: frames.map(|f| round1(f.low01)),
            frametime_avg: frames.map(|f| round1(f.frametime_avg)),
            frametime_p99: frames.map(|f| round1(f.frametime_p99)),
            frametime_max: frames.map(|f| round1(f.frametime_max)),
            dropped_frames: frames.map(|f| f.dropped),
            stutters: hitches(0.0, MICRO_FREEZE_MS),
            micro_freezes: hitches(MICRO_FREEZE_MS, FREEZE_MS),
            freezes: hitches(FREEZE_MS, f32::MAX),
            fps_drops: events.iter().filter(|e| e.kind == "fps_drop").count() as u32,
            loading_seconds: samples.iter().filter(|s| s.loading).count() as u32,
            score: None,
            cpu_avg: mean(focused.iter().map(|s| s.cpu)).map_or(0.0, round1),
            cpu_max: max(focused.iter().map(|s| s.cpu)).map_or(0.0, round1),
            cpu_core_max_avg: mean(focused.iter().map(|s| s.cpu_core_max)).map_or(0.0, round1),
            cpu_temp_max: max(samples.iter().filter_map(|s| s.cpu_temp)),
            cpu_mhz_avg: avg_u32(focused.iter().filter_map(|s| s.cpu_mhz).collect()),
            gpu_avg: mean(focused.iter().filter_map(|s| s.gpu)).map(round1),
            gpu_max: max(focused.iter().filter_map(|s| s.gpu)).map(round1),
            gpu_temp_avg: mean(focused.iter().filter_map(|s| s.gpu_temp)).map(round1),
            gpu_temp_max: max(samples.iter().filter_map(|s| s.gpu_temp)),
            gpu_hotspot_max: max(samples.iter().filter_map(|s| s.gpu_hotspot)),
            gpu_watts_avg: mean(focused.iter().filter_map(|s| s.gpu_watts)).map(round1),
            gpu_watts_max: max(samples.iter().filter_map(|s| s.gpu_watts)),
            gpu_mhz_avg: avg_u32(focused.iter().filter_map(|s| s.gpu_mhz).collect()),
            vram_max_mb: samples.iter().filter_map(|s| s.vram_mb).max(),
            vram_total_mb: input.vram_total_mb,
            ram_max_mb: samples.iter().map(|s| s.ram_mb).max().unwrap_or(0),
            ram_total_mb: input.ram_total_mb,
            game_ram_max_mb: samples.iter().filter_map(|s| s.game_ram_mb).max(),
        };
        summary.score = score(&summary);
        summary
    }

    /// Ce qui a le plus limité la session.
    fn limiter(&self, summary: &Summary, events: &[PerfEvent]) -> &'static str {
        let focused: Vec<&Sample> = self.input.samples.iter().filter(|s| s.playing()).collect();
        if focused.len() < 30 {
            return "unknown";
        }
        let share = |test: &dyn Fn(&Sample) -> bool| focused.iter().filter(|s| test(s)).count() as f32 / focused.len() as f32;
        let hitches = summary.freezes + summary.micro_freezes;
        let has = |kind: &str| events.iter().any(|e| e.kind == kind);
        if has("clock_drop") && has("overheat") {
            return "thermal";
        }
        if share(&|s| self.vram(s).is_some_and(|v| v >= VRAM_HIGH)) > 0.25 && (hitches > 0 || summary.stutters > 10) {
            return "vram";
        }
        if share(&|s| self.ram(s).is_some_and(|v| v >= RAM_HIGH)) > 0.25 {
            return "ram";
        }
        if share(&|s| s.gpu.is_some_and(|g| g >= 95.0)) > 0.6 {
            return "gpu";
        }
        if share(&|s| s.cpu >= 88.0 || (s.cpu_core_max >= 92.0 && s.gpu.is_some_and(|g| g < 80.0))) > 0.35 {
            return "cpu";
        }
        if focused.iter().all(|s| s.gpu.is_none()) {
            return "unknown";
        }
        // Ni l'un ni l'autre à fond et un FPS régulier : le jeu est plafonné
        // (synchronisation verticale, limiteur) et il reste de la marge.
        let fps: Vec<f32> = focused.iter().filter_map(|s| s.fps).collect();
        if let Some(avg) = mean(fps.iter().copied()).filter(|_| fps.len() >= 30) {
            let spread = (fps.iter().map(|v| (v - avg).powi(2)).sum::<f32>() / fps.len() as f32).sqrt() / avg.max(1.0);
            let at_refresh = self.input.refresh_hz.is_some_and(|hz| (avg - hz as f32).abs() <= hz as f32 * 0.06);
            if spread < 0.08 && (at_refresh || summary.gpu_avg.is_some_and(|g| g < 85.0)) {
                return "capped";
            }
        }
        "balanced"
    }
}

/// Note de fluidité sur 100. Elle juge ce qui se voit à l'écran, en valeurs
/// absolues : un FPS moyen sous 60, un 1 % low sous 60, les freezes et les
/// chutes nettes. À 300 FPS de moyenne, un 1 % low à 120 reste parfaitement
/// fluide et n'est pas pénalisé (l'ancienne note comparait les deux, ce qui
/// sanctionnait les jeux très rapides).
pub fn score(summary: &Summary) -> Option<u32> {
    let avg = summary.fps_avg?;
    let low = summary.low1?;
    // Rapporté à dix minutes de jeu (au moins) : une session courte n'est
    // pas jugée plus sévèrement qu'une longue.
    let periods = (summary.duration_seconds as f32 / 600.0).max(1.0);
    let rate = |count: u32| count as f32 / periods;
    let slow = ((60.0 - avg).max(0.0) * 0.7).min(25.0);
    let unstable = ((60.0 - low).max(0.0) / 30.0 * 20.0).min(25.0);
    let hitches =
        (rate(summary.freezes) * 4.0 + rate(summary.micro_freezes) * 1.5 + rate(summary.stutters) * 0.1).min(30.0);
    let drops = rate(summary.fps_drops).min(8.0);
    Some((100.0 - slow - unstable - hitches - drops).clamp(0.0, 100.0).round() as u32)
}
fn fact(title: &str, text: String) -> Finding {
    Finding { kind: "fact".into(), title: title.into(), text }
}

fn hypothesis(title: &str, text: &str) -> Finding {
    Finding { kind: "hypothesis".into(), title: title.into(), text: text.into() }
}

fn findings(summary: &Summary, limiter: &str, events: &[PerfEvent], fps_available: bool) -> Vec<Finding> {
    let mut list = Vec::new();
    let has = |kind: &str| events.iter().any(|e| e.kind == kind);
    if summary.loading_seconds > 0 {
        list.push(fact(
            "Chargements écartés",
            format!(
                "{} s d’écrans de chargement (image figée ou presque pendant plusieurs secondes) ont été écartées : elles ne comptent ni comme freezes ni dans les FPS.",
                summary.loading_seconds
            ),
        ));
    }
    if let (Some(avg), Some(low)) = (summary.fps_avg, summary.low1) {
        list.push(fact(
            "Fluidité",
            format!(
                "{avg:.0} FPS en moyenne ; dans les moments les plus difficiles (1 % low), le jeu descendait à {low:.0} FPS.{}",
                if low < 60.0 && low < avg * 0.6 { " L’écart est important : l’image est irrégulière." } else { "" }
            ),
        ));
    } else if !fps_available {
        list.push(fact(
            "Images non mesurées",
            "Le nombre d’images par seconde n’a pas pu être mesuré pendant cette session : seules les mesures matérielles sont analysées.".into(),
        ));
    }
    let frozen = summary.freezes + summary.micro_freezes;
    if frozen > 0 || summary.stutters > 0 {
        list.push(fact(
            "Accrocs",
            format!(
                "{} freeze{}, {} micro-freeze{} et {} saccade{} détectés.",
                summary.freezes,
                if summary.freezes > 1 { "s" } else { "" },
                summary.micro_freezes,
                if summary.micro_freezes > 1 { "s" } else { "" },
                summary.stutters,
                if summary.stutters > 1 { "s" } else { "" },
            ),
        ));
    }
    if let Some(gpu) = summary.gpu_avg {
        list.push(fact(
            "Carte graphique",
            format!(
                "Utilisée à {gpu:.0} % en moyenne{}{}.",
                summary.gpu_temp_max.map(|t| format!(", {t:.0} °C au maximum")).unwrap_or_default(),
                percent(summary.vram_max_mb, summary.vram_total_mb)
                    .map(|v| format!(", mémoire vidéo remplie jusqu’à {v:.0} %"))
                    .unwrap_or_default(),
            ),
        ));
    }
    list.push(fact(
        "Processeur et mémoire",
        format!(
            "Processeur à {:.0} % en moyenne (cœur le plus chargé : {:.0} %), mémoire vive remplie jusqu’à {:.0} %.",
            summary.cpu_avg,
            summary.cpu_core_max_avg,
            percent(Some(summary.ram_max_mb), Some(summary.ram_total_mb)).unwrap_or(0.0)
        ),
    ));

    match limiter {
        "gpu" => list.push(hypothesis(
            "Limite graphique probable",
            "La carte graphique travaillait presque en permanence à son maximum : c’est elle qui fixe le nombre d’images. Alléger les réglages graphiques les plus coûteux devrait augmenter les FPS.",
        )),
        "cpu" => list.push(hypothesis(
            "Limite processeur probable",
            "Le processeur (ou l’un de ses cœurs) était saturé alors que la carte graphique avait de la marge. Baisser la résolution ou les textures n’aidera pas ; les réglages qui chargent le processeur (distance d’affichage, densité de la foule, simulation) sont à privilégier.",
        )),
        "vram" => list.push(hypothesis(
            "Mémoire vidéo probablement insuffisante pour ces réglages",
            "La mémoire de la carte graphique était presque pleine et des à-coups ont été relevés. Une qualité de textures un cran plus basse libère de la mémoire vidéo sans changer le reste de l’image.",
        )),
        "ram" => list.push(hypothesis(
            "Mémoire vive presque pleine",
            "La mémoire vive était proche de la saturation. Fermer les applications ouvertes en arrière-plan (navigateur, lanceurs) est la première piste.",
        )),
        "thermal" => list.push(hypothesis(
            "Baisse de régime liée à la température probable",
            "La carte graphique a chauffé puis ralenti sa fréquence en pleine charge. Vérifier la ventilation du boîtier et la poussière, ou limiter les FPS pour réduire la chauffe.",
        )),
        "capped" => list.push(hypothesis(
            "Le jeu atteint sa limite d’images",
            "Le nombre d’images est régulier et ni le processeur ni la carte graphique ne sont à fond : le jeu est probablement plafonné (synchronisation verticale ou limiteur). Il reste de la marge pour la qualité graphique.",
        )),
        _ => {}
    }
    if frozen > 0 && !matches!(limiter, "vram" | "ram") && !has("vram_high") && !has("ram_high") {
        list.push(hypothesis(
            "Freezes sans cause matérielle visible",
            "Les freezes ne coïncident pas avec une saturation mesurée. Les causes habituelles dans ce cas sont le chargement de ressources depuis le disque, la compilation de shaders ou le réseau ; le Hub ne peut pas le confirmer.",
        ));
    }
    list
}

fn diagnosis(summary: &Summary, limiter: &str, fps_available: bool) -> String {
    let mut text = String::new();
    let frozen = summary.freezes + summary.micro_freezes;
    match summary.score {
        Some(score) if score >= 85 && frozen == 0 => text.push_str("Session fluide : aucun freeze et un rythme d’images régulier."),
        Some(score) if score >= 85 => text.push_str("Session globalement fluide, avec quelques accrocs ponctuels."),
        Some(score) if score >= 65 => text.push_str("Session correcte, mais des irrégularités se sont fait sentir."),
        Some(_) => text.push_str("Session peu fluide : les saccades ou les chutes de FPS étaient fréquentes."),
        None if fps_available => text.push_str("Trop peu d’images mesurées pour juger la fluidité de cette session."),
        None => text.push_str("Les images par seconde n’ont pas pu être mesurées ; l’analyse porte sur le matériel uniquement."),
    }
    if frozen > 0 {
        text.push_str(&format!(
            " {} pic{} de temps d’image important{} {} été détecté{}.",
            frozen,
            if frozen > 1 { "s" } else { "" },
            if frozen > 1 { "s" } else { "" },
            if frozen > 1 { "ont" } else { "a" },
            if frozen > 1 { "s" } else { "" },
        ));
    }
    text.push(' ');
    text.push_str(match limiter {
        "gpu" => "La carte graphique a travaillé proche de sa capacité maximale presque tout le temps : une limitation graphique est probable.",
        "cpu" => "Le processeur était saturé alors que la carte graphique avait de la marge : une limitation côté processeur est probable.",
        "vram" => "La mémoire vidéo était fortement sollicitée, presque pleine : c’est la cause probable des à-coups.",
        "ram" => "La mémoire vive était presque pleine, ce qui peut ralentir tout le système.",
        "thermal" => "La carte graphique a chauffé et réduit sa fréquence : une protection thermique est probable.",
        "capped" => "Ni le processeur ni la carte graphique n’étaient à fond : le jeu tourne à sa limite d’images et il reste de la marge.",
        "balanced" => "Aucun composant n’a été saturé de façon durable.",
        _ => "Les mesures ne suffisent pas à désigner un composant limitant.",
    });
    text
}

pub fn analyze(input: &Input) -> Analysis {
    let analyzer = Analyzer { input };
    let mut events = Vec::new();
    analyzer.hitch_events(&mut events);
    analyzer.fps_drops(&mut events);
    analyzer.hardware_events(&mut events);
    // Trop d'événements : les moins graves sont écartés en premier.
    if events.len() > MAX_EVENTS {
        let rank = |e: &PerfEvent| match e.severity.as_str() {
            "high" => 0,
            "medium" => 1,
            _ => 2,
        };
        events.sort_by_key(|e| (rank(e), e.t));
        events.truncate(MAX_EVENTS);
    }
    events.sort_by_key(|e| e.t);
    let summary = analyzer.summary(&events);
    let limiter = analyzer.limiter(&summary, &events);
    let fps_available = input.frames.is_some();
    Analysis {
        findings: findings(&summary, limiter, &events, fps_available),
        diagnosis: diagnosis(&summary, limiter, fps_available),
        summary,
        events,
        limiter,
    }
}

/// Met à jour un rapport enregistré avec les règles actuelles, à partir de
/// ses courbes (FPS et plus longue image par seconde) : les accrocs situés dans un écran de
/// chargement sont retirés, les chutes de FPS invisibles aussi, puis note et
/// diagnostic sont recalculés. Le 1 % low, lui, ne peut pas être recalculé
/// sans les images d'origine.
pub fn revise(report: &mut super::model::Report, fps: &[Option<f32>], frametime_max: &[Option<f32>]) {
    use std::collections::HashSet;
    // Même règle que pendant la session (voir `FrameStats`), avec la plus
    // longue image de chaque seconde : plus de la moitié de 3 s passée figée,
    // en au moins deux fois.
    let mut loading: HashSet<u32> = HashSet::new();
    let stalled = |t: usize| frametime_max.get(t).copied().flatten().filter(|ms| *ms >= 100.0);
    for end in 0..frametime_max.len() {
        let window: Vec<f32> = (end.saturating_sub(2)..=end).filter_map(stalled).collect();
        if window.len() >= 2 && window.iter().sum::<f32>() >= 1500.0 {
            loading.extend(end.saturating_sub(4) as u32..=((end + 2).min(frametime_max.len() - 1)) as u32);
        }
    }
    let refresh = report.refresh_hz.map_or(120.0, |hz| hz as f32);
    let hitch_kinds = ["stutter", "micro_freeze", "freeze", "freeze_repeated", "fps_drop"];
    report.events.retain(|event| {
        let in_loading = hitch_kinds.contains(&event.kind.as_str()) && loading.contains(&event.t);
        let invisible_drop = event.kind == "fps_drop" && event.metrics.fps.is_some_and(|low| low >= refresh);
        !in_loading && !invisible_drop
    });
    let count = |kind: &str| report.events.iter().filter(|e| e.kind == kind).map(|e| e.count).sum::<u32>();
    let summary = &mut report.summary;
    summary.stutters = count("stutter");
    summary.micro_freezes = count("micro_freeze");
    summary.freezes = count("freeze");
    summary.fps_drops = count("fps_drop");
    summary.loading_seconds = loading.len() as u32;
    if summary.fps_avg.is_some() {
        summary.fps_min = fps
            .iter()
            .enumerate()
            .filter(|(t, _)| !loading.contains(&(*t as u32)))
            .filter_map(|(_, v)| *v)
            .reduce(f32::min)
            .map(round1);
    }
    summary.score = score(summary);
    let fps_available = summary.fps_avg.is_some();
    report.findings = findings(&report.summary, &report.limiter, &report.events, fps_available);
    report.diagnosis = diagnosis(&report.summary, &report.limiter, fps_available);
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use crate::perf::frames::FrameStats;

    /// Session synthétique : `shape` ajuste chaque seconde.
    pub fn session(seconds: u32, shape: impl Fn(u32, &mut Sample, &mut Vec<f32>)) -> (Vec<Sample>, FrameStats) {
        let mut stats = FrameStats::default();
        let mut samples = Vec::new();
        for t in 0..seconds {
            let mut sample = Sample {
                t,
                focused: true,
                cpu: 35.0,
                cpu_core_max: 60.0,
                gpu: Some(70.0),
                gpu_temp: Some(65.0),
                gpu_mhz: Some(2400),
                vram_mb: Some(5000),
                ram_mb: 14_000,
                game_ram_mb: Some(6000),
                ..Sample::default()
            };
            let mut frames = vec![10.0f32; 100];
            shape(t, &mut sample, &mut frames);
            let second = stats.add_second(t, &frames, 0, 1.0, true);
            sample.fps = second.fps;
            sample.frametime = second.frametime;
            sample.frametime_max = second.frametime_max;
            sample.hitches = second.hitches;
            samples.push(sample);
        }
        stats.flush();
        for t in &stats.loading {
            samples[*t as usize].loading = true;
        }
        (samples, stats)
    }

    pub fn run(samples: &[Sample], stats: &FrameStats) -> Analysis {
        analyze(&Input {
            samples,
            frames: stats.summary(),
            hitches: &stats.hitches,
            started_at: 1_700_000_000,
            vram_total_mb: Some(8176),
            ram_total_mb: 32_000,
            refresh_hz: Some(165),
        })
    }

    #[test]
    fn a_clean_capped_session_scores_high() {
        let (samples, stats) = session(300, |_, _, _| {});
        let analysis = run(&samples, &stats);
        assert_eq!(analysis.limiter, "capped");
        assert!(analysis.summary.score.unwrap() >= 95);
        assert!(analysis.events.is_empty(), "{:?}", analysis.events);
        assert_eq!(analysis.summary.fps_avg, Some(100.0));
    }

    #[test]
    fn a_gpu_bound_session_is_reported_as_such() {
        let (samples, stats) = session(300, |_, sample, frames| {
            sample.gpu = Some(99.0);
            frames.truncate(45);
            frames.iter_mut().for_each(|ms| *ms = 22.0);
        });
        let analysis = run(&samples, &stats);
        assert_eq!(analysis.limiter, "gpu");
        assert!(analysis.events.iter().any(|e| e.kind == "gpu_saturated"));
        assert!(analysis.findings.iter().any(|f| f.kind == "hypothesis" && f.title.contains("graphique")));
        // 45 FPS réguliers : pénalisé pour le FPS moyen, pas pour la stabilité.
        let score = analysis.summary.score.unwrap();
        assert!((80..95).contains(&score), "{score}");
    }

    #[test]
    fn freezes_with_full_vram_get_a_hypothesis_not_a_certainty() {
        let (samples, stats) = session(300, |t, sample, frames| {
            sample.vram_mb = Some(7900);
            if t % 40 == 20 {
                frames[10] = 650.0;
            }
            if t % 40 == 30 {
                frames[10] = 180.0;
            }
        });
        let analysis = run(&samples, &stats);
        assert_eq!(analysis.limiter, "vram");
        assert_eq!(analysis.summary.freezes, 7);
        assert_eq!(analysis.summary.micro_freezes, 7);
        let freeze = analysis.events.iter().find(|e| e.kind == "freeze").unwrap();
        assert_eq!(freeze.severity, "high");
        assert_eq!(freeze.at, 1_700_000_020);
        assert!(freeze.detected.contains("figée"));
        assert!(freeze.hypothesis.as_deref().unwrap().contains("peut-être"));
        assert!(analysis.events.iter().any(|e| e.kind == "vram_high"));
        assert!(analysis.events.iter().any(|e| e.kind == "freeze_repeated"));
        assert!(analysis.summary.score.unwrap() < 80);
    }

    #[test]
    fn detects_fps_drops_and_single_core_limits() {
        let (samples, stats) = session(200, |t, sample, frames| {
            if (100..104).contains(&t) {
                frames.truncate(30);
                frames.iter_mut().for_each(|ms| *ms = 33.0);
            }
            if t >= 120 {
                sample.cpu_core_max = 99.0;
                sample.gpu = Some(55.0);
            }
        });
        let analysis = run(&samples, &stats);
        let drop = analysis.events.iter().find(|e| e.kind == "fps_drop").unwrap();
        assert_eq!((drop.t, drop.duration_ms), (100, 4000));
        assert_eq!(analysis.summary.fps_drops, 1);
        assert!(analysis.events.iter().any(|e| e.kind == "cpu_saturated" && e.detected.contains("cœur")));
        assert_eq!(analysis.limiter, "cpu");
    }

    #[test]
    fn without_frames_there_is_no_score() {
        let (samples, _) = session(120, |_, _, _| {});
        let analysis = analyze(&Input {
            samples: &samples,
            frames: None,
            hitches: &[],
            started_at: 0,
            vram_total_mb: None,
            ram_total_mb: 32_000,
            refresh_hz: None,
        });
        assert_eq!(analysis.summary.score, None);
        assert_eq!(analysis.summary.fps_avg, None);
        assert!(analysis.diagnosis.contains("n’ont pas pu être mesurées"));
    }

    #[test]
    fn a_very_fast_game_with_a_few_hitches_scores_well() {
        // 300 FPS sur un écran 165 Hz, quelques saccades, des creux à 180 FPS.
        let (samples, stats) = session(600, |t, _, frames| {
            frames.clear();
            let count = if t % 50 == 25 { 180 } else { 300 };
            frames.extend(std::iter::repeat_n(3.3f32, count));
            if t % 60 == 30 {
                frames[0] = 30.0;
            }
        });
        let analysis = run(&samples, &stats);
        assert_eq!(analysis.summary.fps_drops, 0, "{:?}", analysis.events);
        let score = analysis.summary.score.unwrap();
        assert!(score >= 95, "{score} {:?}", analysis.summary);
    }

    #[test]
    fn the_old_fortnite_session_is_rescored_fairly() {
        // Résumé réel enregistré avec l'ancienne formule (note 35), chargement compris.
        let summary = Summary {
            duration_seconds: 505,
            fps_avg: Some(257.1),
            low1: Some(53.6),
            stutters: 21,
            micro_freezes: 9,
            freezes: 5,
            fps_drops: 10,
            ..Summary::default()
        };
        let score = score(&summary).unwrap();
        assert!((55..70).contains(&score), "{score}");
    }
}
