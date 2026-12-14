//! Game Performance Analyzer.
//!
//! - `frames` / `presentmon` : images présentées par le jeu (PresentMon, ETW)
//! - `adlx`      : capteurs de la carte graphique AMD (ADLX)
//! - `nvml`      : capteurs de la carte graphique NVIDIA (NVML)
//! - `hardware`  : profil matériel détecté
//! - `analysis`  : statistiques, événements, note de fluidité, diagnostic
//! - `advisor`   : recommandations graphiques et fichiers de configuration
//! - `store`     : sessions et optimisations en base locale
//!
//! Le moteur de collecte tourne dans son propre fil, indépendant de
//! l'interface : un relevé par seconde tant qu'un jeu analysé est en cours,
//! rien du tout le reste du temps. Rien n'est injecté dans le jeu et aucune
//! donnée ne quitte le PC.

mod adlx;
mod advisor;
mod analysis;
mod frames;
mod nvml;
pub(crate) mod hardware;
pub mod model;
mod presentmon;
mod store;

use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;
use sysinfo::{CpuRefreshKind, MemoryRefreshKind, ProcessRefreshKind, ProcessesToUpdate, RefreshKind, System, UpdateKind};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::db::NewNotification;
use crate::error::{AppError, AppResult};
use crate::models::Game;
use crate::system::GpuProbe;
use crate::tracker::{self, Target};
use crate::{db, notifications, AppState};

use frames::FrameStats;
use hardware::HardwareProfile;
use model::{Advice, BackgroundProcess, Optimization, Report, Sample, SessionDetail, SessionRow, Sources, Timeline};
use presentmon::{Capture, ToolStatus};

/// Début, fin ou changement d'état d'une analyse.
const STATE_EVENT: &str = "perf-state";
/// Relevé de la seconde écoulée.
const TICK_EVENT: &str = "perf-tick";
/// Session terminée (rapport enregistré ou non).
const ENDED_EVENT: &str = "perf-session-ended";

const TICK: Duration = Duration::from_secs(1);
/// Les processus sont relevés une seconde sur deux (c'est la mesure la plus
/// coûteuse du relevé).
const PROCESS_EVERY: u32 = 2;
/// Relevés de processus sans le jeu avant de clore la session (≈ 8 s :
/// certains jeux redémarrent entre leur lanceur et le jeu).
const MISSES_BEFORE_STOP: u32 = 4;
const LAUNCH_TIMEOUT: Duration = Duration::from_secs(240);
const MANUAL_TIMEOUT: Duration = Duration::from_secs(60);
/// Sessions plus courtes : pas de rapport (lancement raté, simple menu).
const MIN_AUTO_SECONDS: usize = 45;
const MIN_MANUAL_SECONDS: usize = 10;
/// Relevés gardés pour l'écran « Performance Live ».
const LIVE_HISTORY: usize = 300;
const MIB: u64 = 1024 * 1024;
const HARDWARE_KEY: &str = "hardware_profile";

/// Analyse en cours (une seule à la fois).
struct Active {
    session_id: Option<i64>,
    game_id: String,
    title: String,
    started_at: i64,
    mode: &'static str,
    /// Le jeu n'a pas encore démarré.
    waiting: bool,
    stop: Arc<AtomicBool>,
    recent: VecDeque<Sample>,
    fps_status: String,
    fps_detail: Option<String>,
    gpu_source: &'static str,
    freezes: u32,
    stutters: u32,
}

static ENGINE: Mutex<Option<Active>> = Mutex::new(None);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveSession {
    session_id: Option<i64>,
    game_id: String,
    title: String,
    started_at: i64,
    mode: &'static str,
    waiting: bool,
    fps_status: String,
    fps_detail: Option<String>,
    gpu_source: &'static str,
    freezes: u32,
    stutters: u32,
    samples: Vec<Sample>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Tick {
    sample: Sample,
    fps_status: String,
    fps_detail: Option<String>,
    freezes: u32,
    stutters: u32,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Ended {
    session_id: Option<i64>,
    game_id: String,
    title: String,
}

/* ------------------------------------------------------------------ */
/* Démarrage et arrêt                                                  */
/* ------------------------------------------------------------------ */

/// Appelé à chaque lancement depuis le Hub : démarre l'analyse si elle est
/// activée (Paramètres) et qu'aucune autre n'est en cours.
pub fn on_launch(app: &AppHandle, game: &Game) {
    if auto_enabled(app) {
        let _ = start(app.clone(), game.clone(), "auto", LAUNCH_TIMEOUT);
    }
}

/// Réglage « Analyse automatique » (activé par défaut).
fn auto_enabled(app: &AppHandle) -> bool {
    let state = app.state::<AppState>();
    let conn = state.db.lock().unwrap();
    db::get_setting(&conn, "preferences")
        .ok()
        .flatten()
        .and_then(|json| serde_json::from_str::<serde_json::Value>(&json).ok())
        .and_then(|preferences| preferences["perfAuto"].as_bool())
        .unwrap_or(true)
}

/// Intervalle de la surveillance des jeux lancés hors du Hub.
const WATCH_INTERVAL: Duration = Duration::from_secs(20);

/// Mesure automatique, en tâche de fond pendant toute la vie du Hub :
///
/// - Carte NVIDIA, Intel ou autre (pas de relevé AMD Software) : PresentMon
///   est installé tout seul au démarrage s'il manque, pour que les FPS soient
///   mesurés sans passer par la page Performances.
/// - Jeux lancés hors du Hub (Steam, raccourci…) : dès qu'un jeu de la
///   bibliothèque tourne et qu'aucune analyse n'est en cours, elle démarre.
///   Un jeu déjà analysé (ou dont l'analyse a été arrêtée à la main) ne l'est
///   plus avant d'avoir été fermé.
///
/// Rien ne se passe quand « Analyse automatique » est désactivée.
pub fn watch(app: AppHandle) {
    thread::spawn(move || {
        // Laisse le Hub démarrer (bibliothèque, fenêtre) avant tout.
        thread::sleep(Duration::from_secs(15));
        if auto_enabled(&app) {
            ensure_presentmon(&app);
        }
        let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
        loop {
            if auto_enabled(&app) {
                let games = {
                    let state = app.state::<AppState>();
                    let conn = state.db.lock().unwrap();
                    db::list_games(&conn).unwrap_or_default()
                };
                let running: std::collections::HashSet<String> = tracker::running_ids(&games).into_iter().collect();
                seen.retain(|id| running.contains(id));
                let active = ENGINE.lock().unwrap().as_ref().map(|active| active.game_id.clone());
                match active {
                    Some(id) => {
                        seen.insert(id);
                    }
                    None => {
                        if let Some(game) = games.iter().find(|game| running.contains(&game.id) && !seen.contains(&game.id)) {
                            seen.insert(game.id.clone());
                            let _ = start(app.clone(), game.clone(), "auto", Duration::from_secs(30));
                        }
                    }
                }
            }
            thread::sleep(WATCH_INTERVAL);
        }
    });
}

/// Installe PresentMon s'il manque, sauf sur carte AMD (AMD Software relève
/// déjà les FPS). Échec (hors ligne…) : nouvel essai au prochain démarrage.
fn ensure_presentmon(app: &AppHandle) {
    let Ok(dir) = data_dir(app) else { return };
    if presentmon::locate(&dir).is_some() || hardware::detect().gpu_vendor == "amd" {
        return;
    }
    match presentmon::install(&dir) {
        Ok(_) => eprintln!("[perf] PresentMon installé automatiquement"),
        Err(error) => eprintln!("[perf] installation automatique de PresentMon impossible : {error}"),
    }
}

fn start(app: AppHandle, game: Game, mode: &'static str, wait: Duration) -> AppResult<()> {
    let target = Target::of(&game);
    if target.is_empty() {
        return Err(AppError::msg("Ce jeu n’a ni dossier ni exécutable connu : ses processus ne peuvent pas être suivis."));
    }
    let stop = Arc::new(AtomicBool::new(false));
    {
        let mut engine = ENGINE.lock().unwrap();
        if let Some(active) = engine.as_ref() {
            return Err(AppError::msg(format!("Une analyse est déjà en cours ({}).", active.title)));
        }
        *engine = Some(Active {
            session_id: None,
            game_id: game.id.clone(),
            title: game.title.clone(),
            started_at: db::now(),
            mode,
            waiting: true,
            stop: stop.clone(),
            recent: VecDeque::new(),
            fps_status: "starting".into(),
            fps_detail: None,
            gpu_source: "none",
            freezes: 0,
            stutters: 0,
        });
    }
    let _ = app.emit(STATE_EVENT, ());
    thread::spawn(move || {
        let session_id = run(&app, &game, &target, mode, wait, &stop);
        ENGINE.lock().unwrap().take();
        let _ = app.emit(STATE_EVENT, ());
        let _ = app.emit(ENDED_EVENT, Ended { session_id, game_id: game.id.clone(), title: game.title.clone() });
    });
    Ok(())
}

/// Processus du jeu à un instant donné.
#[derive(Default)]
struct GameProcesses {
    pids: Vec<u32>,
    /// Noms d'exécutables distincts, en minuscules.
    names: Vec<String>,
    /// Part du processeur entier, en %.
    cpu: f32,
    memory: u64,
}

fn refresh_processes(system: &mut System) {
    system.refresh_processes_specifics(
        ProcessesToUpdate::All,
        true,
        ProcessRefreshKind::nothing().with_cpu().with_memory().with_exe(UpdateKind::OnlyIfNotSet),
    );
}

/// Processus du jeu, et cumul des autres dans `background`
/// (nom → somme des charges, mémoire maximale).
fn game_processes(system: &System, target: &Target, background: &mut HashMap<String, (f64, u64)>) -> GameProcesses {
    let threads = system.cpus().len().max(1) as f32;
    let mut game = GameProcesses::default();
    for (pid, process) in system.processes() {
        let name = process.name().to_string_lossy();
        if target.matches(process.exe(), &name) && !tracker::HELPERS.iter().any(|helper| name.eq_ignore_ascii_case(helper)) {
            game.pids.push(pid.as_u32());
            game.cpu += process.cpu_usage() / threads;
            game.memory += process.memory();
            let lower = name.to_lowercase();
            if !game.names.contains(&lower) {
                game.names.push(lower);
            }
        } else if pid.as_u32() != 0 {
            let entry = background.entry(name.into_owned()).or_default();
            entry.0 += f64::from(process.cpu_usage() / threads);
            entry.1 = entry.1.max(process.memory());
        }
    }
    game
}

/// Le jeu a-t-il la fenêtre active ? Renvoie aussi la taille de sa fenêtre.
#[cfg(windows)]
fn foreground(pids: &[u32]) -> (bool, Option<(u32, u32)>) {
    use windows_sys::Win32::Foundation::RECT;
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetClientRect, GetForegroundWindow, GetWindowThreadProcessId};

    // SAFETY : fonctions de lecture seule sur la fenêtre active.
    unsafe {
        let window = GetForegroundWindow();
        if window.is_null() {
            return (false, None);
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(window, &mut pid);
        if !pids.contains(&pid) {
            return (false, None);
        }
        let mut rect: RECT = std::mem::zeroed();
        let size = (GetClientRect(window, &mut rect) != 0 && rect.right > 0 && rect.bottom > 0)
            .then_some((rect.right as u32, rect.bottom as u32));
        (true, size)
    }
}

#[cfg(not(windows))]
fn foreground(_pids: &[u32]) -> (bool, Option<(u32, u32)>) {
    (true, None)
}

fn with_active(update: impl FnOnce(&mut Active)) {
    if let Some(active) = ENGINE.lock().unwrap().as_mut() {
        update(active);
    }
}

fn data_dir(app: &AppHandle) -> AppResult<PathBuf> {
    app.path().app_data_dir().map_err(|e| AppError::msg(e.to_string()))
}

/// Suit une session du début à la fin ; renvoie l'identifiant du rapport
/// enregistré, s'il y en a un.
fn run(app: &AppHandle, game: &Game, target: &Target, mode: &'static str, wait: Duration, stop: &AtomicBool) -> Option<i64> {
    let state = app.state::<AppState>();
    let mut system = System::new_with_specifics(
        RefreshKind::nothing().with_cpu(CpuRefreshKind::everything()).with_memory(MemoryRefreshKind::nothing().with_ram()),
    );
    let mut background: HashMap<String, (f64, u64)> = HashMap::new();

    // Attente du jeu : son launcher met parfois plus d'une minute.
    let launched = Instant::now();
    let mut processes = loop {
        refresh_processes(&mut system);
        let found = game_processes(&system, target, &mut background);
        if !found.pids.is_empty() {
            break found;
        }
        if stop.load(Ordering::SeqCst) || launched.elapsed() > wait {
            return None;
        }
        thread::sleep(Duration::from_secs(2));
    };
    background.clear();

    let started_at = db::now();
    let session_id = store::begin(&state.db.lock().unwrap(), &game.id, &game.title, started_at, mode).ok()?;
    let profile = hardware_profile(&state, false);
    let probe = GpuProbe::open();
    #[cfg(windows)]
    let sensors = GpuSensors::open();
    #[cfg(windows)]
    let (gpu_source, sensor_vram) = (sensors.source(), sensors.vram_total_mb());
    #[cfg(not(windows))]
    let (gpu_source, sensor_vram) = ("none", None::<u32>);
    let vram_total_mb = sensor_vram.or(probe.vram_total.map(|bytes| (bytes / MIB) as u32));

    let presentmon_exe = data_dir(app).ok().and_then(|dir| presentmon::locate(&dir));
    let mut capture: Option<Capture> = None;
    let mut fps_status = if presentmon_exe.is_some() { "starting" } else { "not_installed" }.to_string();
    let mut fps_detail: Option<String> = None;
    let mut capture_started: Option<Instant> = None;

    with_active(|active| {
        active.session_id = Some(session_id);
        active.started_at = started_at;
        active.waiting = false;
        active.gpu_source = gpu_source;
        active.fps_status = fps_status.clone();
    });
    let _ = app.emit(STATE_EVENT, ());

    let mut stats = FrameStats::default();
    let mut samples: Vec<Sample> = Vec::new();
    let mut resolution: Option<(u32, u32)> = None;
    let mut ever_focused = false;
    let mut misses = 0u32;
    let mut process_ticks = 0u32;
    let mut last_tick = Instant::now();
    let mut next_tick = Instant::now() + TICK;
    let mut ended_by_exit = false;

    for t in 0u32.. {
        thread::sleep(next_tick.saturating_duration_since(Instant::now()));
        next_tick += TICK;
        let elapsed = last_tick.elapsed().as_secs_f32();
        last_tick = Instant::now();
        if stop.load(Ordering::SeqCst) {
            break;
        }

        system.refresh_cpu_all();
        system.refresh_memory();
        if t % PROCESS_EVERY == 0 {
            refresh_processes(&mut system);
            let found = game_processes(&system, target, &mut background);
            process_ticks += 1;
            if found.pids.is_empty() {
                misses += 1;
                if misses >= MISSES_BEFORE_STOP {
                    ended_by_exit = true;
                    break;
                }
            } else {
                misses = 0;
                processes = found;
            }
            // PresentMon suit les exécutables du jeu ; relancé si le jeu en
            // démarre un nouveau (lanceur → jeu).
            if let Some(exe) = presentmon_exe.as_deref().filter(|_| !matches!(fps_status.as_str(), "access_denied" | "error")) {
                let known = capture.as_ref().map(|c| c.names.clone()).unwrap_or_default();
                if !processes.names.is_empty() && processes.names.iter().any(|name| !known.contains(name)) {
                    if let Some(previous) = capture.take() {
                        previous.stop();
                    }
                    let mut names = known;
                    names.extend(processes.names.iter().filter(|name| !names.contains(name)).cloned().collect::<Vec<_>>());
                    match Capture::start(exe, &names) {
                        Ok(started) => {
                            capture = Some(started);
                            capture_started = Some(Instant::now());
                        }
                        Err(message) => {
                            fps_status = "error".into();
                            fps_detail = Some(message);
                        }
                    }
                }
            }
        }

        let (focused_now, size) = foreground(&processes.pids);
        ever_focused |= focused_now;
        // Fenêtre du jeu jamais vue au premier plan (processus protégé…) :
        // on ne peut pas distinguer, tout compte.
        let focused = focused_now || (!ever_focused && t >= 20);
        if size.is_some() {
            resolution = size;
        }

        let mut second = frames::SecondStats::default();
        if let Some(running) = capture.as_mut() {
            let (frames, dropped, seen) = {
                let mut bucket = running.bucket.lock().unwrap();
                let (frames, dropped) = bucket.take();
                (frames, dropped, bucket.seen)
            };
            second = stats.add_second(t, &frames, dropped, elapsed, focused);
            if seen {
                fps_status = "ok".into();
                fps_detail = None;
            } else if let Some((status, detail)) = running.failure() {
                fps_status = status.into();
                fps_detail = Some(detail);
                capture = None;
            } else if capture_started.is_some_and(|at| at.elapsed() > Duration::from_secs(30)) {
                fps_status = "no_frames".into();
            }
        }

        let (pdh_usage, pdh_vram, _) = probe.read();
        #[cfg(windows)]
        let metrics = sensors.read();
        #[cfg(not(windows))]
        let metrics = GpuMetricsFallback::default();
        let cpus = system.cpus();
        let sample = Sample {
            t,
            focused,
            loading: false,
            fps: second.fps.map(round1),
            frametime: second.frametime.map(round2),
            frametime_max: second.frametime_max.map(round2),
            hitches: second.hitches,
            dropped: second.dropped,
            cpu: round1(system.global_cpu_usage()),
            cpu_core_max: round1(cpus.iter().map(|cpu| cpu.cpu_usage()).fold(0.0, f32::max)),
            cpu_mhz: cpus.iter().map(|cpu| cpu.frequency()).max().filter(|mhz| *mhz > 0).map(|mhz| mhz as u32),
            // Aucune source fiable sans pilote noyau : jamais estimée.
            cpu_temp: None,
            gpu: metrics.usage.or(pdh_usage).map(round1),
            gpu_temp: metrics.temperature,
            gpu_hotspot: metrics.hotspot,
            gpu_mhz: metrics.clock_mhz,
            gpu_watts: metrics.watts,
            vram_mb: metrics.vram_mb.or(pdh_vram.map(|bytes| (bytes / MIB) as u32)),
            ram_mb: (system.used_memory() / MIB) as u32,
            game_ram_mb: Some((processes.memory / MIB) as u32),
            game_cpu: Some(round1(processes.cpu)),
        };
        let freezes = stats.hitches.iter().filter(|h| h.ms >= frames::MICRO_FREEZE_MS).count() as u32;
        let stutters = stats.hitches.len() as u32 - freezes;
        with_active(|active| {
            active.recent.push_back(sample.clone());
            if active.recent.len() > LIVE_HISTORY {
                active.recent.pop_front();
            }
            active.fps_status = fps_status.clone();
            active.fps_detail = fps_detail.clone();
            active.freezes = freezes;
            active.stutters = stutters;
        });
        let _ = app.emit(
            TICK_EVENT,
            Tick { sample: sample.clone(), fps_status: fps_status.clone(), fps_detail: fps_detail.clone(), freezes, stutters },
        );
        samples.push(sample);
    }

    if let Some(running) = capture.take() {
        running.stop();
    }
    // Les derniers relevés datent d'après la fermeture du jeu.
    if ended_by_exit {
        let extra = (MISSES_BEFORE_STOP * PROCESS_EVERY) as usize;
        samples.truncate(samples.len().saturating_sub(extra));
    }
    let minimum = if mode == "auto" { MIN_AUTO_SECONDS } else { MIN_MANUAL_SECONDS };
    if samples.len() < minimum {
        let _ = store::discard(&state.db.lock().unwrap(), session_id);
        return None;
    }

    // Secondes encore en attente, puis secondes écartées comme chargement.
    stats.flush();
    for t in &stats.loading {
        if let Some(sample) = samples.get_mut(*t as usize) {
            sample.loading = true;
        }
    }
    let frames = stats.summary();
    if fps_status == "ok" && frames.is_none() {
        fps_status = "no_frames".into();
    }
    if fps_status == "starting" {
        fps_status = "no_frames".into();
    }
    let analysis = analysis::analyze(&analysis::Input {
        samples: &samples,
        frames,
        hitches: &stats.hitches,
        started_at,
        vram_total_mb,
        ram_total_mb: (system.total_memory() / MIB) as u32,
        refresh_hz: profile.display_hz,
    });
    let mut others: Vec<BackgroundProcess> = background
        .into_iter()
        .map(|(name, (cpu, memory))| BackgroundProcess {
            name,
            cpu: round1((cpu / f64::from(process_ticks.max(1))) as f32),
            memory_mb: (memory / MIB) as u32,
        })
        .filter(|process| process.cpu >= 1.0)
        .collect();
    others.sort_by(|a, b| b.cpu.total_cmp(&a.cpu));
    others.truncate(5);

    let report = Report {
        summary: analysis.summary,
        events: analysis.events,
        findings: analysis.findings,
        diagnosis: analysis.diagnosis,
        limiter: analysis.limiter.into(),
        background: others,
        sources: Sources { fps_status, fps_detail, gpu: gpu_source.into(), cpu_temp: false },
        resolution,
        cpu_name: Some(profile.cpu_name.clone()).filter(|name| !name.is_empty()),
        gpu_name: profile.gpu_name.clone().or(probe.name.clone()),
        driver_version: profile.radeon_software.clone().or(profile.driver_version.clone()),
        refresh_hz: profile.display_hz,
    };
    let conn = state.db.lock().unwrap();
    store::finish(&conn, session_id, &report, &Timeline::of(&samples)).ok()?;
    if samples.len() >= 120 {
        let summary = &report.summary;
        let frozen = summary.freezes + summary.micro_freezes;
        let body = [
            summary.score.map(|score| format!("Fluidité {score}/100")),
            summary.fps_avg.map(|fps| format!("{fps:.0} FPS en moyenne")),
            Some(format!("{frozen} freeze{}", if frozen > 1 { "s" } else { "" })),
        ]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>()
        .join(" · ");
        notifications::push(
            app,
            &conn,
            &NewNotification {
                kind: "performance",
                title: format!("Rapport de performance : {}", game.title),
                body: Some(body),
                game_id: Some(game.id.clone()),
                url: None,
                dedupe: Some(format!("perf:{session_id}")),
                created_at: None,
            },
        );
    }
    Some(session_id)
}

/// Capteurs de la carte graphique : bibliothèque du constructeur (AMD ADLX,
/// NVIDIA NVML), sinon compteurs de Windows seuls.
#[cfg(windows)]
enum GpuSensors {
    Amd(adlx::Adlx),
    Nvidia(nvml::Nvml),
    Windows,
}

#[cfg(windows)]
impl GpuSensors {
    fn open() -> Self {
        if let Some(amd) = adlx::Adlx::open() {
            return GpuSensors::Amd(amd);
        }
        nvml::Nvml::open().map_or(GpuSensors::Windows, GpuSensors::Nvidia)
    }

    fn source(&self) -> &'static str {
        match self {
            GpuSensors::Amd(_) => "adlx",
            GpuSensors::Nvidia(_) => "nvml",
            GpuSensors::Windows => "pdh",
        }
    }

    fn vram_total_mb(&self) -> Option<u32> {
        match self {
            GpuSensors::Amd(amd) => amd.vram_total_mb,
            GpuSensors::Nvidia(nvidia) => nvidia.vram_total_mb,
            GpuSensors::Windows => None,
        }
    }

    fn read(&self) -> adlx::GpuMetrics {
        match self {
            GpuSensors::Amd(amd) => amd.read(),
            GpuSensors::Nvidia(nvidia) => nvidia.read(),
            GpuSensors::Windows => adlx::GpuMetrics::default(),
        }
    }
}

#[cfg(not(windows))]
#[derive(Default)]
struct GpuMetricsFallback {
    usage: Option<f32>,
    temperature: Option<f32>,
    hotspot: Option<f32>,
    clock_mhz: Option<u32>,
    watts: Option<f32>,
    vram_mb: Option<u32>,
}

fn round1(value: f32) -> f32 {
    (value * 10.0).round() / 10.0
}

fn round2(value: f32) -> f32 {
    (value * 100.0).round() / 100.0
}

/// Profil matériel enregistré ; détecté s'il ne l'a jamais été ou à la demande.
fn hardware_profile(state: &AppState, refresh: bool) -> HardwareProfile {
    if !refresh {
        let cached = db::get_setting(&state.db.lock().unwrap(), HARDWARE_KEY).ok().flatten();
        if let Some(profile) = cached.and_then(|json| serde_json::from_str::<HardwareProfile>(&json).ok()) {
            return profile;
        }
    }
    // Hors du verrou de la base : la détection interroge WMI (≈ 1 s).
    let profile = hardware::detect();
    if let Ok(json) = serde_json::to_string(&profile) {
        let _ = db::save_setting(&state.db.lock().unwrap(), HARDWARE_KEY, &json);
    }
    profile
}

/// Version de la formule de la note de fluidité.
const SCORE_VERSION: &str = "2";

/// Au démarrage du Hub : les sessions interrompues n'ont pas de rapport, et
/// les notes sont recalculées si la formule a changé.
pub fn init(app: &AppHandle) {
    let state = app.state::<AppState>();
    let conn = state.db.lock().unwrap();
    store::discard_unfinished(&conn);
    if db::get_setting(&conn, "perf_score_version").ok().flatten().as_deref() != Some(SCORE_VERSION)
        && store::rescore_all(&conn).is_ok()
    {
        let _ = db::save_setting(&conn, "perf_score_version", SCORE_VERSION);
    }
}

/* ------------------------------------------------------------------ */
/* Commandes                                                           */
/* ------------------------------------------------------------------ */

/// Analyse en cours, avec ses derniers relevés.
#[tauri::command]
pub fn perf_status() -> Option<LiveSession> {
    ENGINE.lock().unwrap().as_ref().map(|active| LiveSession {
        session_id: active.session_id,
        game_id: active.game_id.clone(),
        title: active.title.clone(),
        started_at: active.started_at,
        mode: active.mode,
        waiting: active.waiting,
        fps_status: active.fps_status.clone(),
        fps_detail: active.fps_detail.clone(),
        gpu_source: active.gpu_source,
        freezes: active.freezes,
        stutters: active.stutters,
        samples: active.recent.iter().cloned().collect(),
    })
}

/// Démarre à la main l'analyse d'un jeu déjà lancé (ou sur le point de l'être).
#[tauri::command]
pub fn perf_start(app: AppHandle, state: State<'_, AppState>, game_id: String) -> AppResult<()> {
    let game = db::get_game(&state.db.lock().unwrap(), &game_id)?
        .ok_or_else(|| AppError::msg("Jeu introuvable dans la bibliothèque."))?;
    start(app, game, "manual", MANUAL_TIMEOUT)
}

/// Arrête l'analyse en cours ; le rapport est généré avec ce qui a été mesuré.
#[tauri::command]
pub fn perf_stop() {
    if let Some(active) = ENGINE.lock().unwrap().as_ref() {
        active.stop.store(true, Ordering::SeqCst);
    }
}

#[tauri::command]
pub fn perf_sessions(state: State<'_, AppState>, game_id: Option<String>) -> AppResult<Vec<SessionRow>> {
    store::list(&state.db.lock().unwrap(), game_id.as_deref(), 500)
}

#[tauri::command]
pub fn perf_report(state: State<'_, AppState>, session_id: i64) -> AppResult<SessionDetail> {
    store::detail(&state.db.lock().unwrap(), session_id)
}

#[tauri::command]
pub fn perf_delete_session(state: State<'_, AppState>, session_id: i64) -> AppResult<()> {
    store::discard(&state.db.lock().unwrap(), session_id)
}

#[tauri::command]
pub fn perf_clear_history(state: State<'_, AppState>) -> AppResult<()> {
    store::clear(&state.db.lock().unwrap())
}

#[tauri::command(async)]
pub fn perf_hardware(state: State<'_, AppState>, refresh: bool) -> HardwareProfile {
    hardware_profile(&state, refresh)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Tools {
    presentmon: ToolStatus,
    /// Bibliothèque ADLX du pilote AMD présente.
    adlx: bool,
    /// Bibliothèque NVML du pilote NVIDIA présente.
    nvml: bool,
}

#[tauri::command(async)]
pub fn perf_tools(app: AppHandle) -> AppResult<Tools> {
    let system = std::env::var_os("SystemRoot").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
    Ok(Tools {
        presentmon: presentmon::status(&data_dir(&app)?),
        adlx: system.join("System32").join("amdadlx64.dll").is_file(),
        nvml: system.join("System32").join("nvml.dll").is_file(),
    })
}

/// Télécharge PresentMon (à la demande de l'utilisateur uniquement).
#[tauri::command(async)]
pub fn perf_install_presentmon(app: AppHandle) -> AppResult<ToolStatus> {
    let dir = data_dir(&app)?;
    presentmon::install(&dir).map_err(AppError::msg)?;
    Ok(presentmon::status(&dir))
}

/// Demande à Windows (UAC) d'autoriser le compte à mesurer les images.
#[tauri::command(async)]
pub fn perf_grant_fps_access() -> AppResult<()> {
    presentmon::request_access().map_err(AppError::msg)
}

/// Fichier de configuration pris en charge et niveaux actuels du jeu.
fn game_config(game: Option<&Game>) -> Option<(PathBuf, String, HashMap<String, u8>)> {
    let path = advisor::find_unreal_config(game?)?;
    let text = std::fs::read_to_string(&path).ok()?;
    let levels = advisor::read_scalability(&text);
    Some((path, text, levels))
}

#[tauri::command(async)]
pub fn perf_advice(state: State<'_, AppState>, session_id: i64) -> AppResult<Advice> {
    let (session, report, game) = {
        let conn = state.db.lock().unwrap();
        let session = store::get(&conn, session_id)?;
        let game = db::get_game(&conn, &session.game_id)?;
        (session, store::report(&conn, session_id)?, game)
    };
    let profile = hardware_profile(&state, false);
    let config = game_config(game.as_ref());
    let plan = advisor::advise(&report, &profile, config.as_ref().map(|(_, _, levels)| levels));
    let manual_reason = if plan.recommendations.is_empty() || !plan.changes.is_empty() {
        None
    } else if config.is_some() {
        Some("Le fichier de configuration de ce jeu est pris en charge, mais aucun des réglages recommandés ne s’y trouve : appliquez-les dans le menu Graphismes du jeu.".to_string())
    } else {
        Some("Gaming Hub ne connaît pas de façon fiable le format des réglages de ce jeu : il ne modifie donc aucun fichier. Appliquez ces réglages dans le menu Options › Graphismes du jeu.".to_string())
    };
    Ok(Advice {
        session_id,
        game_id: session.game_id,
        level: plan.level.into(),
        verdict: plan.verdict,
        recommendations: plan.recommendations,
        tips: plan.tips,
        config_file: config.as_ref().map(|(path, _, _)| path.to_string_lossy().into_owned()),
        config_format: config.as_ref().map(|_| advisor::UNREAL_FORMAT.to_string()),
        changes: plan.changes,
        manual_reason,
        status: session.advice_status,
    })
}

fn ensure_closed(game: &Game) -> AppResult<()> {
    if tracker::running_ids(std::slice::from_ref(game)).is_empty() {
        Ok(())
    } else {
        Err(AppError::msg(format!("Fermez {} avant de modifier ses réglages : le jeu réécrirait le fichier en quittant.", game.title)))
    }
}

/// Applique les optimisations recommandées au fichier de configuration du
/// jeu, après en avoir gardé une copie. Appelée uniquement sur validation
/// explicite de l'utilisateur.
#[tauri::command(async)]
pub fn perf_apply_optimizations(app: AppHandle, state: State<'_, AppState>, session_id: i64) -> AppResult<Vec<Optimization>> {
    let (session, report, game) = {
        let conn = state.db.lock().unwrap();
        let session = store::get(&conn, session_id)?;
        let game = db::get_game(&conn, &session.game_id)?
            .ok_or_else(|| AppError::msg("Ce jeu n’est plus dans la bibliothèque."))?;
        (session, store::report(&conn, session_id)?, game)
    };
    ensure_closed(&game)?;
    let (path, text, levels) = game_config(Some(&game))
        .ok_or_else(|| AppError::msg("Aucun fichier de configuration pris en charge pour ce jeu."))?;
    let plan = advisor::advise(&report, &hardware_profile(&state, false), Some(&levels));
    if plan.changes.is_empty() {
        return Err(AppError::msg("Aucune modification à appliquer : les réglages du jeu ont changé depuis l’analyse."));
    }
    if std::fs::metadata(&path)?.permissions().readonly() {
        return Err(AppError::msg("Le fichier de réglages du jeu est en lecture seule : rien n’a été modifié."));
    }
    let rewritten = advisor::rewrite_scalability(&text, &plan.changes)
        .ok_or_else(|| AppError::msg("Le fichier de réglages n’a pas la forme attendue : rien n’a été modifié."))?;

    // Sauvegarde d'abord ; le fichier n'est touché que si elle a réussi.
    let safe_id: String = game.id.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '_' }).collect();
    let backups = data_dir(&app)?.join("perf-backups").join(safe_id);
    std::fs::create_dir_all(&backups)?;
    let backup = backups.join(format!("{}-GameUserSettings.ini", db::now()));
    std::fs::copy(&path, &backup)?;
    std::fs::write(&path, rewritten)?;

    let conn = state.db.lock().unwrap();
    store::add_optimization(&conn, &game.id, session.id, &path.to_string_lossy(), &backup.to_string_lossy(), &plan.changes)?;
    store::set_advice_status(&conn, session.id, "applied")?;
    store::optimizations(&conn, Some(&game.id))
}

/// Remet le fichier de configuration dans l'état d'avant l'optimisation.
#[tauri::command(async)]
pub fn perf_restore_optimization(state: State<'_, AppState>, optimization_id: i64) -> AppResult<Vec<Optimization>> {
    let (game_id, file, backup, game) = {
        let conn = state.db.lock().unwrap();
        let (game_id, file, backup) = store::optimization_files(&conn, optimization_id)?;
        let game = db::get_game(&conn, &game_id)?;
        (game_id, file, backup, game)
    };
    if let Some(game) = &game {
        ensure_closed(game)?;
    }
    if !Path::new(&backup).is_file() {
        return Err(AppError::msg("La sauvegarde des réglages d’origine est introuvable."));
    }
    std::fs::copy(&backup, &file)?;
    let conn = state.db.lock().unwrap();
    store::mark_restored(&conn, optimization_id)?;
    store::optimizations(&conn, Some(&game_id))
}

#[tauri::command]
pub fn perf_ignore_advice(state: State<'_, AppState>, session_id: i64) -> AppResult<()> {
    store::set_advice_status(&state.db.lock().unwrap(), session_id, "ignored")
}

#[tauri::command]
pub fn perf_optimizations(state: State<'_, AppState>, game_id: Option<String>) -> AppResult<Vec<Optimization>> {
    store::optimizations(&state.db.lock().unwrap(), game_id.as_deref())
}
