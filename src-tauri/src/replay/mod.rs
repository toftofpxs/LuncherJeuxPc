//! Instant Replay : capture rétroactive, indépendante d'AMD Adrenalin.
//!
//! Pendant une session de jeu, FFmpeg capture l'écran et encode en continu
//! sur la puce d'encodage de la carte (AMF) ; le flux arrive dans un tampon
//! circulaire en mémoire (`ring`), découpé par seconde. Le raccourci ne fait
//! que recopier les dernières secondes de ce tampon dans un MP4 (`remux`,
//! sans réencodage) : le clip contient ce qui précède l'appui.
//!
//! Fils : superviseur (démarre / arrête / relance la capture), lecture de la
//! sortie de FFmpeg, audio (`audio`), raccourci et manette (`input`), un fil
//! par sauvegarde. Aucun ne passe par le fil principal ni par l'interface.

mod audio;
pub(crate) mod ffmpeg;
pub mod gallery;
pub(crate) mod input;
mod ring;
pub(crate) mod toast;

use std::collections::VecDeque;
use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

use crate::error::{AppError, AppResult};
use crate::{db, launcher, tracker, AppState};
use ffmpeg::{Check, Tools};
use ring::{Ring, CLOCK};

pub const STATUS_EVENT: &str = "replay-status";
const SETTING_KEY: &str = "replay";
const DURATIONS: [u32; 4] = [15, 30, 60, 120];
const FRAME_RATES: [u32; 3] = [30, 60, 120];
/// Délai maximal pour attendre que l'image du moment de l'appui sorte de
/// l'encodeur (en pratique quelques dizaines de ms).
const MAX_TAIL_WAIT: Duration = Duration::from_millis(400);
const START_TIMEOUT: Duration = Duration::from_secs(10);
/// Relevés sans jeu avant d'arrêter la capture (relance du jeu, écran de
/// chargement d'un launcher…).
const ABSENT_CHECKS_BEFORE_STOP: u32 = 3;
const GAME_CHECK: Duration = Duration::from_secs(3);
const KEPT_CLIPS: usize = 12;
const CONFIG_REVISION: u32 = 1;

/* ------------------------------------------------------------------ */
/* Réglages                                                            */
/* ------------------------------------------------------------------ */

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ReplayConfig {
    /// « manual » : seulement après activation (raccourci ou bouton) ;
    /// « auto » : pendant qu'un jeu de la bibliothèque tourne ; « always » :
    /// tant que le Hub est ouvert.
    pub mode: String,
    /// Active / arrête l'enregistrement en continu (mode manuel). Vide : aucun.
    pub toggle_hotkey: String,
    /// Version des réglages (migrations) ; absente des réglages de la 0.1.4.
    #[serde(default)]
    pub revision: u32,
    /// Secondes gardées et sauvegardées.
    pub duration: u32,
    /// « native », « 1080 » ou « 720 » (hauteur, jamais agrandie).
    pub resolution: String,
    pub fps: u32,
    /// « standard », « high » ou « max ».
    pub quality: String,
    /// « h264 » ou « hevc ».
    pub codec: String,
    pub desktop_audio: bool,
    pub microphone: bool,
    /// Vide : pas de raccourci clavier.
    pub hotkey: String,
    /// Voir `input::pad_mask` ; « off » : pas de manette.
    pub pad_combo: String,
    /// Dossier des clips ; `None` : Vidéos\Gaming Hub.
    pub folder: Option<String>,
    pub notify: bool,
    /// Écran capturé (ordre DXGI ; 0 = écran principal dans la plupart des cas).
    pub monitor: u32,
}

impl Default for ReplayConfig {
    fn default() -> Self {
        ReplayConfig {
            mode: "manual".into(),
            toggle_hotkey: "Alt+F9".into(),
            revision: CONFIG_REVISION,
            duration: 30,
            resolution: "native".into(),
            fps: 60,
            quality: "high".into(),
            // Seul format encodé sans copie CPU sur les Radeon RX 6000
            // (h264_amf y refuse les textures BGRA de la capture).
            codec: "hevc".into(),
            desktop_audio: true,
            microphone: false,
            hotkey: "Alt+F10".into(),
            pad_combo: "view_rb".into(),
            folder: None,
            notify: true,
            monitor: 0,
        }
    }
}

impl ReplayConfig {
    fn sanitized(mut self) -> Self {
        let defaults = ReplayConfig::default();
        // Réglages de la 0.1.4 : démarrage automatique et H.264 par défaut,
        // remplacés par le mode manuel et le HEVC.
        if self.revision < CONFIG_REVISION {
            self.mode = defaults.mode.clone();
            self.codec = defaults.codec.clone();
            self.revision = CONFIG_REVISION;
        }
        if !["manual", "auto", "always"].contains(&self.mode.as_str()) {
            self.mode = defaults.mode;
        }
        if !DURATIONS.contains(&self.duration) {
            self.duration = defaults.duration;
        }
        if !["native", "1080", "720"].contains(&self.resolution.as_str()) {
            self.resolution = defaults.resolution;
        }
        if !FRAME_RATES.contains(&self.fps) {
            self.fps = defaults.fps;
        }
        if !["standard", "high", "max"].contains(&self.quality.as_str()) {
            self.quality = defaults.quality;
        }
        if !["h264", "hevc"].contains(&self.codec.as_str()) {
            self.codec = defaults.codec;
        }
        if input::pad_mask(&self.pad_combo).is_none() {
            self.pad_combo = "off".into();
        }
        self.folder = self.folder.filter(|folder| !folder.trim().is_empty());
        self.monitor = self.monitor.min(7);
        self
    }

    /// Réglages qui imposent de relancer la capture.
    fn capture_key(&self) -> (String, u32, String, String, bool, bool, u32) {
        (self.resolution.clone(), self.fps, self.quality.clone(), self.codec.clone(), self.desktop_audio, self.microphone, self.monitor)
    }

    fn audio(&self) -> bool {
        self.desktop_audio || self.microphone
    }
}

/// Taille de l'écran principal, en pixels physiques.
fn screen_size() -> (u32, u32) {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_CXSCREEN, SM_CYSCREEN};
        let (w, h) = (GetSystemMetrics(SM_CXSCREEN), GetSystemMetrics(SM_CYSCREEN));
        if w > 0 && h > 0 {
            return (w as u32, h as u32);
        }
    }
    (1920, 1080)
}

fn video_settings(config: &ReplayConfig) -> (ffmpeg::Video, (u32, u32)) {
    let (width, height) = screen_size();
    let target = match config.resolution.as_str() {
        "1080" => Some(1080),
        "720" => Some(720),
        _ => None,
    };
    let scale = target.filter(|&h| h < height).map(|h| {
        let w = ((width as f64 * h as f64 / height as f64) / 2.0).round() as u32 * 2;
        (w, h)
    });
    let (out_w, out_h) = scale.unwrap_or((width, height));
    // Débit de référence en 1080p à 60 i/s, ajusté aux pixels et à la cadence.
    let base = match config.quality.as_str() {
        "standard" => 12_000.0,
        "max" => 32_000.0,
        _ => 20_000.0,
    };
    let pixels = (out_w * out_h) as f64 / (1920.0 * 1080.0);
    let rate = (config.fps as f64 / 60.0).powf(0.75);
    let hevc = config.codec == "hevc";
    let kbps = (base * pixels * rate * if hevc { 0.7 } else { 1.0 }).clamp(3_000.0, 100_000.0) as u32;
    let video = ffmpeg::Video {
        monitor: config.monitor,
        fps: config.fps,
        scale,
        kbps,
        hevc,
        fast: config.quality == "standard",
    };
    (video, (out_w, out_h))
}

/* ------------------------------------------------------------------ */
/* État partagé                                                        */
/* ------------------------------------------------------------------ */

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Timings {
    /// Appui → début du traitement (fil de sauvegarde lancé).
    pub press_to_start_ms: f64,
    /// Attente de l'image du moment de l'appui (sortie de l'encodeur).
    pub tail_wait_ms: f64,
    /// Copie du tampon + assemblage MP4.
    pub assemble_ms: f64,
    /// Appui → fichier MP4 complet sur le disque.
    pub press_to_ready_ms: f64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipRecord {
    pub id: u64,
    pub path: String,
    pub file_name: String,
    pub game: Option<String>,
    pub requested: u32,
    pub seconds: f64,
    pub size_bytes: u64,
    pub source: String,
    pub created_at: i64,
    pub timings: Timings,
    pub checking: bool,
    pub check: Option<Check>,
}

#[derive(Default)]
struct Runtime {
    state: &'static str,
    message: Option<String>,
    pipeline: Option<String>,
    hardware: Option<bool>,
    output: Option<String>,
    game: Option<String>,
    hotkey_error: Option<String>,
    pad_connected: bool,
    installing: bool,
    install_received: u64,
    install_total: Option<u64>,
    install_error: Option<String>,
}

/// Ce dont une sauvegarde a besoin de la capture en cours.
#[derive(Clone)]
struct Live {
    ring: Arc<Mutex<Ring>>,
    /// T0 en secondes depuis l'epoch.
    origin: f64,
    hevc: bool,
    tools: Arc<Tools>,
}

struct Replay {
    app: AppHandle,
    data_dir: PathBuf,
    config: Mutex<ReplayConfig>,
    runtime: Mutex<Runtime>,
    live: Mutex<Option<Live>>,
    tools: Mutex<Option<Arc<Tools>>>,
    clips: Mutex<VecDeque<ClipRecord>>,
    restart: AtomicBool,
    saving: AtomicBool,
    /// Pipeline qui a fonctionné pour les réglages actuels.
    good_plan: Mutex<Option<String>>,
    next_id: AtomicU64,
    /// Mode manuel : enregistrement en continu activé par l'utilisateur
    /// (jamais rétabli au démarrage du Hub).
    active: AtomicBool,
}

static REPLAY: OnceLock<Replay> = OnceLock::new();

fn replay() -> Option<&'static Replay> {
    REPLAY.get()
}

/// Dossier des clips (captures d'écran rangées avec les vidéos : Gaming Wrapped).
pub(crate) fn clips_folder() -> Option<PathBuf> {
    replay().map(Replay::folder)
}

fn epoch_now() -> f64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs_f64()).unwrap_or(0.0)
}

fn ms(duration: Duration) -> f64 {
    (duration.as_secs_f64() * 10_000.0).round() / 10.0
}

/// Raccourcis : (sauvegarde, activation).
pub(crate) fn hotkeys() -> (String, String) {
    replay()
        .map(|r| {
            let config = r.config.lock().unwrap();
            (config.hotkey.clone(), config.toggle_hotkey.clone())
        })
        .unwrap_or_default()
}

pub(crate) fn pad_combo() -> String {
    replay().map(|r| r.config.lock().unwrap().pad_combo.clone()).unwrap_or_default()
}

pub(crate) fn set_hotkey_error(error: Option<String>) {
    if let Some(replay) = replay() {
        replay.runtime.lock().unwrap().hotkey_error = error;
        replay.changed();
    }
}

/// Active ou arrête l'enregistrement en continu (raccourci ou bouton). En
/// mode automatique ou permanent, passe d'abord en mode manuel.
pub(crate) fn toggle(source: &'static str) {
    let Some(replay) = replay() else { return };
    let on = !replay.active.load(Ordering::SeqCst) || replay.config.lock().unwrap().mode != "manual";
    {
        let mut config = replay.config.lock().unwrap();
        if config.mode != "manual" {
            config.mode = "manual".into();
            let state = replay.app.state::<AppState>();
            let conn = state.db.lock().unwrap();
            let _ = db::save_setting(&conn, SETTING_KEY, &serde_json::to_string(&*config).unwrap_or_default());
        }
    }
    replay.active.store(on, Ordering::SeqCst);
    if replay.config.lock().unwrap().notify || source == "keyboard" {
        let hotkey = replay.config.lock().unwrap().hotkey.clone();
        if on {
            let detail = if hotkey.is_empty() { "Le tampon se remplit.".to_string() } else { format!("{hotkey} pour sauvegarder les dernières secondes.") };
            toast::show(&replay.app, true, "Instant Replay activé".into(), detail);
        } else {
            toast::show(&replay.app, true, "Instant Replay arrêté".into(), "Capture coupée, mémoire libérée.".into());
        }
    }
    replay.changed();
}

pub(crate) fn set_pad_connected(connected: bool) {
    if let Some(replay) = replay() {
        let mut runtime = replay.runtime.lock().unwrap();
        if runtime.pad_connected != connected {
            runtime.pad_connected = connected;
            drop(runtime);
            replay.changed();
        }
    }
}

impl Replay {
    fn changed(&self) {
        let _ = self.app.emit(STATUS_EVENT, ());
    }

    fn set_state(&self, state: &'static str, message: Option<String>) {
        let mut runtime = self.runtime.lock().unwrap();
        if runtime.state != state || runtime.message != message {
            runtime.state = state;
            runtime.message = message;
            drop(runtime);
            self.changed();
        }
    }

    fn folder(&self) -> PathBuf {
        if let Some(folder) = self.config.lock().unwrap().folder.clone() {
            return PathBuf::from(folder);
        }
        self.app
            .path()
            .video_dir()
            .map(|dir| dir.join("Gaming Hub"))
            .unwrap_or_else(|_| self.data_dir.join("clips"))
    }

    /// FFmpeg trouvé et analysé (une fois, puis gardé).
    fn tools(&self) -> Result<Arc<Tools>, String> {
        if let Some(tools) = self.tools.lock().unwrap().clone() {
            return Ok(tools);
        }
        let path = ffmpeg::locate(&self.data_dir).ok_or_else(|| "FFmpeg n'est pas installé.".to_string())?;
        let tools = Arc::new(ffmpeg::probe(path)?);
        *self.tools.lock().unwrap() = Some(tools.clone());
        Ok(tools)
    }
}

/* ------------------------------------------------------------------ */
/* Capture                                                             */
/* ------------------------------------------------------------------ */

struct Session {
    child: Child,
    alive: Arc<AtomicBool>,
    errors: Arc<Mutex<VecDeque<String>>>,
    _audio: Option<audio::AudioCapture>,
    live: Live,
    plan: ffmpeg::Plan,
}

impl Session {
    fn start(tools: Arc<Tools>, plan: &ffmpeg::Plan, video: &ffmpeg::Video, config: &ReplayConfig) -> Result<Session, String> {
        let audio_on = config.audio();
        // T0 : origine commune de l'audio (horloge QPC) et de la vidéo
        // (horloge murale passée à FFmpeg), relevées au même instant.
        let origin = epoch_now();
        let origin_clock = audio::clock();
        let args = ffmpeg::capture_args(plan, origin, audio_on);
        let mut command = ffmpeg::command(&tools.ffmpeg);
        command
            .args(&args)
            .stdin(if audio_on { Stdio::piped() } else { Stdio::null() })
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let mut child = ffmpeg::spawn(&mut command, true).map_err(|e| format!("FFmpeg ne démarre pas ({e})."))?;

        let ring = Arc::new(Mutex::new(Ring::new(config.duration + 2, max_bytes(video.kbps, config.duration))));
        let alive = Arc::new(AtomicBool::new(true));
        let errors = Arc::new(Mutex::new(VecDeque::new()));

        if let Some(mut stdout) = child.stdout.take() {
            let (ring, alive) = (ring.clone(), alive.clone());
            thread::Builder::new()
                .name("replay-stream".into())
                .spawn(move || {
                    let mut buffer = vec![0u8; 1 << 16];
                    while let Ok(read) = stdout.read(&mut buffer) {
                        if read == 0 {
                            break;
                        }
                        ring.lock().unwrap().push(&buffer[..read]);
                    }
                    alive.store(false, Ordering::SeqCst);
                })
                .map_err(|e| e.to_string())?;
        }
        if let Some(stderr) = child.stderr.take() {
            let errors = errors.clone();
            thread::spawn(move || {
                use std::io::BufRead;
                for line in std::io::BufReader::new(stderr).lines().map_while(Result::ok) {
                    let mut errors = errors.lock().unwrap();
                    if errors.len() >= 30 {
                        errors.pop_front();
                    }
                    errors.push_back(line);
                }
            });
        }
        let audio = child
            .stdin
            .take()
            .map(|stdin| audio::AudioCapture::start(stdin, origin_clock, config.desktop_audio, config.microphone));

        let live = Live { ring: ring.clone(), origin, hevc: video.hevc, tools };
        let mut session = Session { child, alive, errors, _audio: audio, live, plan: plan.clone() };

        // Prêt dès la première image clé reçue.
        let started = Instant::now();
        loop {
            thread::sleep(Duration::from_millis(50));
            if ring.lock().unwrap().has_keyframe() {
                return Ok(session);
            }
            if !session.alive.load(Ordering::SeqCst) || matches!(session.child.try_wait(), Ok(Some(_))) {
                thread::sleep(Duration::from_millis(100)); // derniers messages
                return Err(session.error());
            }
            if started.elapsed() > START_TIMEOUT {
                return Err("aucune image reçue de la capture en 10 s".into());
            }
        }
    }

    fn running(&mut self) -> bool {
        self.alive.load(Ordering::SeqCst) && matches!(self.child.try_wait(), Ok(None))
    }

    fn error(&self) -> String {
        let errors = self.errors.lock().unwrap();
        let text: Vec<_> = errors.iter().map(String::as_str).collect();
        ffmpeg::last_line(&text.join("\n"))
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn max_bytes(kbps: u32, duration: u32) -> usize {
    let per_second = kbps as usize * 1000 / 8 + 24_000;
    per_second * (duration as usize + 4) * 3 / 2 + (32 << 20)
}

/// Essaie les pipelines du plus économe au plus coûteux.
fn start_capture(replay: &Replay, tools: Arc<Tools>, config: &ReplayConfig) -> Result<Session, String> {
    let (video, (width, height)) = video_settings(config);
    let mut plans = ffmpeg::plans(&tools, &video);
    if plans.is_empty() {
        return Err("Aucun encodeur vidéo utilisable dans cette version de FFmpeg.".into());
    }
    if let Some(good) = replay.good_plan.lock().unwrap().clone() {
        if let Some(index) = plans.iter().position(|plan| plan.label == good) {
            let plan = plans.remove(index);
            plans.insert(0, plan);
        }
    }
    let mut failures = Vec::new();
    for plan in &plans {
        replay.set_state("starting", Some(format!("Démarrage : {}", plan.label)));
        match Session::start(tools.clone(), plan, &video, config) {
            Ok(session) => {
                *replay.good_plan.lock().unwrap() = Some(plan.label.clone());
                let mut runtime = replay.runtime.lock().unwrap();
                runtime.pipeline = Some(plan.label.clone());
                runtime.hardware = Some(plan.hardware);
                runtime.output = Some(format!(
                    "{width}×{height} · {} i/s · {:.0} Mb/s · {}{}",
                    video.fps,
                    video.kbps as f64 / 1000.0,
                    if video.hevc { "HEVC" } else { "H.264" },
                    match (config.desktop_audio, config.microphone) {
                        (true, true) => " · son du PC + micro",
                        (true, false) => " · son du PC",
                        (false, true) => " · micro",
                        _ => " · sans son",
                    }
                ));
                return Ok(session);
            }
            Err(error) => {
                eprintln!("replay: {} : {error}", plan.label);
                failures.push(format!("{} : {error}", plan.label));
            }
        }
    }
    Err(failures.pop().unwrap_or_default())
}

fn supervise() {
    let Some(replay) = replay() else { return };
    let mut session: Option<Session> = None;
    let mut games: (Option<Instant>, Vec<crate::models::Game>) = (None, Vec::new());
    let mut checked: Option<Instant> = None;
    let mut absent = ABSENT_CHECKS_BEFORE_STOP;
    let mut failures = 0u32;
    let mut retry_at = Instant::now();

    loop {
        let config = replay.config.lock().unwrap().clone();

        // Jeu en cours (nom des clips, démarrage automatique).
        if checked.is_none_or(|at| at.elapsed() >= GAME_CHECK) {
            checked = Some(Instant::now());
            if games.0.is_none_or(|at| at.elapsed() > Duration::from_secs(30)) {
                let state = replay.app.state::<AppState>();
                let list = db::list_games(&state.db.lock().unwrap());
                if let Ok(list) = list {
                    games = (Some(Instant::now()), list);
                }
            }
            let running = tracker::running_ids(&games.1);
            let title = running
                .first()
                .and_then(|id| games.1.iter().find(|game| &game.id == id))
                .map(|game| game.title.clone());
            absent = if title.is_some() { 0 } else { absent.saturating_add(1) };
            let mut runtime = replay.runtime.lock().unwrap();
            // Le nom reste celui du dernier jeu pendant les relevés de grâce.
            if (title.is_some() || absent >= ABSENT_CHECKS_BEFORE_STOP) && runtime.game != title {
                runtime.game = title;
                drop(runtime);
                replay.changed();
            }
        }

        let wanted = match config.mode.as_str() {
            "always" => true,
            "auto" => absent < ABSENT_CHECKS_BEFORE_STOP,
            _ => replay.active.load(Ordering::SeqCst),
        };

        if replay.restart.swap(false, Ordering::SeqCst) && session.is_some() {
            stop(replay, &mut session);
            failures = 0;
            retry_at = Instant::now();
        }

        if let Some(current) = session.as_mut() {
            if !current.running() {
                let error = current.error();
                let plan = current.plan.label.clone();
                stop(replay, &mut session);
                failures += 1;
                retry_at = Instant::now() + Duration::from_secs(2u64.pow(failures.min(5)));
                // Changement de définition (passage en plein écran exclusif…) :
                // relance silencieuse ; le message reste visible dans les Paramètres.
                replay.set_state("error", Some(format!("Capture interrompue ({plan}) : {error}. Nouvel essai…")));
            }
        }

        if !wanted {
            if session.is_some() {
                stop(replay, &mut session);
            }
            let (state, message) = if config.mode == "manual" {
                let how = if config.toggle_hotkey.is_empty() {
                    "Activez-le avec le bouton ci-contre.".to_string()
                } else {
                    format!("Activez-le avec {} ou le bouton ci-contre.", config.toggle_hotkey)
                };
                ("off", Some(how))
            } else {
                ("waiting", Some("En attente d'un jeu de la bibliothèque.".to_string()))
            };
            replay.set_state(state, message);
            failures = 0;
        } else if session.is_none() && Instant::now() >= retry_at {
            match replay.tools() {
                Err(error) => {
                    replay.set_state("missing", Some(error));
                    retry_at = Instant::now() + Duration::from_secs(10);
                }
                Ok(tools) => match start_capture(replay, tools, &config) {
                    Ok(started) => {
                        *replay.live.lock().unwrap() = Some(started.live.clone());
                        session = Some(started);
                        failures = 0;
                        replay.set_state("buffering", None);
                        toast::prewarm(&replay.app);
                    }
                    Err(error) => {
                        failures += 1;
                        retry_at = Instant::now() + Duration::from_secs(5 * 2u64.pow(failures.min(4)));
                        replay.set_state("error", Some(error));
                    }
                },
            }
        }

        thread::sleep(Duration::from_millis(500));
    }
}

fn stop(replay: &Replay, session: &mut Option<Session>) {
    *replay.live.lock().unwrap() = None;
    *session = None;
    replay.changed();
}

/* ------------------------------------------------------------------ */
/* Sauvegarde                                                          */
/* ------------------------------------------------------------------ */

/// Appelé par le raccourci, la manette ou l'interface, au moment de l'appui.
pub(crate) fn trigger(source: &'static str, pressed: Instant) {
    let Some(replay) = replay() else { return };
    let pressed_epoch = epoch_now() - pressed.elapsed().as_secs_f64();
    // Appuis répétés pendant une sauvegarde : ignorés.
    if replay.saving.swap(true, Ordering::SeqCst) {
        return;
    }
    thread::Builder::new()
        .name("replay-save".into())
        .spawn(move || {
            let result = save(replay, source, pressed, pressed_epoch);
            replay.saving.store(false, Ordering::SeqCst);
            let notify = replay.config.lock().unwrap().notify;
            match result {
                Ok(clip) => {
                    if notify {
                        toast::show(
                            &replay.app,
                            true,
                            format!("Clip enregistré · {}", seconds_label(clip.seconds)),
                            format!(
                                "Prêt en {} s{}",
                                french(clip.timings.press_to_ready_ms / 1000.0, 2),
                                clip.game.as_ref().map(|game| format!(" · {game}")).unwrap_or_default()
                            ),
                        );
                    }
                    let _ = replay.app.emit(gallery::CLIPS_EVENT, ());
                    verify_later(replay, clip);
                }
                Err(error) => toast::show(&replay.app, false, "Clip non enregistré".into(), error),
            }
            replay.changed();
        })
        .ok();
}

fn save(replay: &Replay, source: &str, pressed: Instant, pressed_epoch: f64) -> Result<ClipRecord, String> {
    let press_to_start = pressed.elapsed();
    let live = replay.live.lock().unwrap().clone().ok_or_else(|| {
        let runtime = replay.runtime.lock().unwrap();
        match runtime.state {
            "missing" => "FFmpeg n'est pas installé (Paramètres › Instant Replay).".to_string(),
            "off" => {
                let toggle = replay.config.lock().unwrap().toggle_hotkey.clone();
                if toggle.is_empty() {
                    "Instant Replay n'est pas activé.".to_string()
                } else {
                    format!("Instant Replay n'est pas activé : {toggle} pour le lancer.")
                }
            }
            "waiting" => "Aucun jeu détecté : le tampon ne tourne pas.".to_string(),
            "starting" => "La capture démarre, réessayez dans un instant.".to_string(),
            _ => runtime.message.clone().unwrap_or_else(|| "La capture ne tourne pas.".into()),
        }
    })?;
    let config = replay.config.lock().unwrap().clone();

    // Attendre que l'image affichée au moment de l'appui soit encodée.
    let wait = Instant::now();
    let pressed_pts = ((pressed_epoch - live.origin) * CLOCK as f64) as i64;
    loop {
        match live.ring.lock().unwrap().last_pts() {
            Some(last) if last >= pressed_pts => break,
            // Repère incohérent : ne pas attendre pour rien.
            Some(last) if pressed_pts - last > 2 * CLOCK => break,
            _ => {}
        }
        if wait.elapsed() >= MAX_TAIL_WAIT {
            break;
        }
        thread::sleep(Duration::from_millis(4));
    }
    let tail_wait = wait.elapsed();

    let assemble = Instant::now();
    let snapshot = live
        .ring
        .lock()
        .unwrap()
        .snapshot(config.duration)
        .ok_or("Le tampon est encore vide, réessayez dans une seconde.")?;

    let game = replay.runtime.lock().unwrap().game.clone();
    let name = sanitize(game.as_deref().unwrap_or("Clip"));
    let folder = replay.folder().join(&name);
    fs::create_dir_all(&folder).map_err(|e| format!("Dossier {} inaccessible : {e}", folder.display()))?;
    let stamp = chrono::Local::now().format("%Y-%m-%d %H-%M-%S").to_string();
    let mut path = folder.join(format!("{name} {stamp}.mp4"));
    let mut index = 2;
    while path.exists() {
        path = folder.join(format!("{name} {stamp} ({index}).mp4"));
        index += 1;
    }
    let partial = path.with_extension("mp4.part");
    // Passage par un fichier : FFmpeg lit un pipe ~10× plus lentement sous
    // Windows (mesuré : 1,6 s contre 0,16 s pour 20 s de vidéo).
    let scratch = replay.data_dir.join(format!("replay-{}.ts", std::process::id()));
    let result = ffmpeg::remux(&live.tools.ffmpeg, &snapshot, &scratch, &partial, live.hevc);
    let _ = fs::remove_file(&scratch);
    result?;
    fs::rename(&partial, &path).map_err(|e| e.to_string())?;
    let ready = pressed.elapsed();

    let clip = ClipRecord {
        id: replay.next_id.fetch_add(1, Ordering::SeqCst) + 1,
        path: path.to_string_lossy().into_owned(),
        file_name: path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
        game,
        requested: config.duration,
        seconds: snapshot.seconds(),
        size_bytes: fs::metadata(&path).map(|m| m.len()).unwrap_or(snapshot.bytes() as u64),
        source: source.into(),
        created_at: chrono::Local::now().timestamp(),
        timings: Timings {
            press_to_start_ms: ms(press_to_start),
            tail_wait_ms: ms(tail_wait),
            assemble_ms: ms(assemble.elapsed()),
            press_to_ready_ms: ms(ready),
        },
        checking: live.tools.ffprobe.is_some(),
        check: None,
    };
    let mut clips = replay.clips.lock().unwrap();
    clips.push_front(clip.clone());
    clips.truncate(KEPT_CLIPS);
    drop(clips);
    // Le contrôle de validité ne doit pas retarder la notification.
    if live.tools.ffprobe.is_none() {
        log_clip(replay, &clip);
    }
    Ok(clip)
}

/// Relit le MP4 en arrière-plan (ffprobe) et journalise le résultat.
fn verify_later(replay: &'static Replay, clip: ClipRecord) {
    let Some(tools) = replay.tools.lock().unwrap().clone() else { return };
    let Some(ffprobe) = tools.ffprobe.clone() else { return };
    let expect_audio = replay.config.lock().unwrap().audio();
    thread::spawn(move || {
        let check = ffmpeg::verify(&ffprobe, Path::new(&clip.path), expect_audio).unwrap_or_else(|error| Check {
            ok: false,
            summary: format!("Vérification impossible : {error}"),
            problems: vec![error],
            duration: None,
            fps: None,
            av_offset_ms: None,
        });
        if !check.ok {
            toast::show(&replay.app, false, "Clip enregistré, mais à vérifier".into(), check.summary.clone());
        }
        let mut done = clip.clone();
        {
            let mut clips = replay.clips.lock().unwrap();
            if let Some(entry) = clips.iter_mut().find(|entry| entry.id == clip.id) {
                entry.checking = false;
                entry.check = Some(check.clone());
                done = entry.clone();
            }
        }
        log_clip(replay, &done);
        replay.changed();
    });
}

/// Journal des mesures : `replay-log.jsonl` dans le dossier de données.
fn log_clip(replay: &Replay, clip: &ClipRecord) {
    if let Ok(line) = serde_json::to_string(clip) {
        if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(replay.data_dir.join("replay-log.jsonl")) {
            let _ = writeln!(file, "{line}");
        }
    }
}

fn sanitize(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| if c.is_control() || r#"<>:"/\|?*"#.contains(c) { ' ' } else { c })
        .collect();
    let cleaned = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    let cleaned: String = cleaned.trim_matches(['.', ' ']).chars().take(80).collect();
    if cleaned.is_empty() {
        "Clip".into()
    } else {
        cleaned
    }
}

fn french(value: f64, decimals: usize) -> String {
    format!("{value:.decimals$}").replace('.', ",")
}

fn seconds_label(seconds: f64) -> String {
    let rounded = seconds.round() as u64;
    if rounded >= 60 {
        format!("{} min {:02} s", rounded / 60, rounded % 60)
    } else {
        format!("{rounded} s")
    }
}

/* ------------------------------------------------------------------ */
/* Démarrage et commandes                                              */
/* ------------------------------------------------------------------ */

pub fn init(app: &AppHandle) {
    let Ok(data_dir) = app.path().app_data_dir() else { return };
    let config = {
        let state = app.state::<AppState>();
        let conn = state.db.lock().unwrap();
        db::get_setting(&conn, SETTING_KEY)
            .ok()
            .flatten()
            .and_then(|json| serde_json::from_str::<ReplayConfig>(&json).ok())
            .unwrap_or_default()
            .sanitized()
    };
    {
        // Réglages éventuellement migrés : enregistrés tout de suite.
        let state = app.state::<AppState>();
        let conn = state.db.lock().unwrap();
        let _ = db::save_setting(&conn, SETTING_KEY, &serde_json::to_string(&config).unwrap_or_default());
    }
    let replay = Replay {
        app: app.clone(),
        data_dir,
        config: Mutex::new(config),
        runtime: Mutex::new(Runtime { state: "waiting", ..Default::default() }),
        live: Mutex::new(None),
        tools: Mutex::new(None),
        clips: Mutex::new(VecDeque::new()),
        restart: AtomicBool::new(false),
        saving: AtomicBool::new(false),
        good_plan: Mutex::new(None),
        next_id: AtomicU64::new(0),
        active: AtomicBool::new(false),
    };
    if REPLAY.set(replay).is_err() {
        return;
    }
    input::spawn();
    thread::Builder::new().name("replay-supervisor".into()).spawn(supervise).ok();
}

fn instance() -> AppResult<&'static Replay> {
    replay().ok_or_else(|| AppError::msg("Instant Replay indisponible."))
}

#[tauri::command(async)]
pub fn get_replay_config() -> AppResult<ReplayConfig> {
    Ok(instance()?.config.lock().unwrap().clone())
}

#[tauri::command(async)]
pub fn set_replay_config(state: tauri::State<'_, AppState>, config: ReplayConfig) -> AppResult<ReplayConfig> {
    let replay = instance()?;
    let config = config.sanitized();
    for hotkey in [&config.hotkey, &config.toggle_hotkey] {
        if !hotkey.trim().is_empty() {
            input::parse_hotkey(hotkey).map_err(AppError::msg)?;
        }
    }
    if !config.hotkey.is_empty() && config.hotkey.eq_ignore_ascii_case(&config.toggle_hotkey) {
        return Err(AppError::msg("Les deux raccourcis doivent être différents."));
    }
    let previous = std::mem::replace(&mut *replay.config.lock().unwrap(), config.clone());
    db::save_setting(&state.db.lock().unwrap(), SETTING_KEY, &serde_json::to_string(&config).unwrap_or_default())?;
    if previous.capture_key() != config.capture_key() {
        *replay.good_plan.lock().unwrap() = None;
        replay.restart.store(true, Ordering::SeqCst);
    }
    if previous.duration != config.duration {
        if let Some(live) = replay.live.lock().unwrap().as_ref() {
            let (video, _) = video_settings(&config);
            live.ring.lock().unwrap().set_limits(config.duration + 2, max_bytes(video.kbps, config.duration));
        }
    }
    if previous.hotkey != config.hotkey || previous.toggle_hotkey != config.toggle_hotkey {
        input::reload_hotkey();
    }
    // En quittant le mode manuel, l'activation manuelle ne compte plus.
    if config.mode != "manual" {
        replay.active.store(false, Ordering::SeqCst);
    }
    replay.changed();
    Ok(config)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplayStatus {
    state: &'static str,
    message: Option<String>,
    ffmpeg: Option<String>,
    ffmpeg_version: Option<String>,
    pipeline: Option<String>,
    hardware: Option<bool>,
    output: Option<String>,
    buffered_seconds: f64,
    buffer_bytes: u64,
    game: Option<String>,
    hotkey_error: Option<String>,
    pad_connected: bool,
    active: bool,
    saving: bool,
    installing: bool,
    install_received: u64,
    install_total: Option<u64>,
    install_error: Option<String>,
    folder: String,
    clips: Vec<ClipRecord>,
}

#[tauri::command(async)]
pub fn get_replay_status() -> AppResult<ReplayStatus> {
    let replay = instance()?;
    let (buffered_seconds, buffer_bytes) = match replay.live.lock().unwrap().as_ref() {
        Some(live) => {
            let ring = live.ring.lock().unwrap();
            (ring.seconds(), ring.bytes() as u64)
        }
        None => (0.0, 0),
    };
    let tools = replay.tools.lock().unwrap().clone();
    let runtime = replay.runtime.lock().unwrap();
    let live = replay.live.lock().unwrap().is_some();
    Ok(ReplayStatus {
        state: runtime.state,
        message: runtime.message.clone(),
        ffmpeg: tools.as_ref().map(|t| t.ffmpeg.to_string_lossy().into_owned()),
        ffmpeg_version: tools.as_ref().map(|t| t.version.clone()),
        pipeline: live.then(|| runtime.pipeline.clone()).flatten(),
        hardware: live.then_some(runtime.hardware).flatten(),
        output: live.then(|| runtime.output.clone()).flatten(),
        buffered_seconds,
        buffer_bytes,
        game: runtime.game.clone(),
        hotkey_error: runtime.hotkey_error.clone(),
        pad_connected: runtime.pad_connected,
        active: replay.active.load(Ordering::SeqCst),
        saving: replay.saving.load(Ordering::SeqCst),
        installing: runtime.installing,
        install_received: runtime.install_received,
        install_total: runtime.install_total,
        install_error: runtime.install_error.clone(),
        folder: replay.folder().to_string_lossy().into_owned(),
        clips: replay.clips.lock().unwrap().iter().cloned().collect(),
    })
}

/// Active ou arrête l'enregistrement en continu (bouton des Paramètres).
#[tauri::command(async)]
pub fn toggle_replay_buffer() -> AppResult<()> {
    instance()?;
    toggle("app");
    Ok(())
}

/// Sauvegarde depuis l'interface (bouton « Enregistrer maintenant »).
#[tauri::command(async)]
pub fn save_replay_clip() -> AppResult<()> {
    instance()?;
    trigger("app", Instant::now());
    Ok(())
}

/// Télécharge et installe FFmpeg en arrière-plan (progression dans l'état).
#[tauri::command(async)]
pub fn install_ffmpeg() -> AppResult<()> {
    let replay = instance()?;
    {
        let mut runtime = replay.runtime.lock().unwrap();
        if runtime.installing {
            return Ok(());
        }
        runtime.installing = true;
        runtime.install_error = None;
        runtime.install_received = 0;
        runtime.install_total = None;
    }
    replay.changed();
    thread::spawn(move || {
        let result = ffmpeg::install(&replay.data_dir, |received, total| {
            let mut runtime = replay.runtime.lock().unwrap();
            runtime.install_received = received;
            runtime.install_total = total;
            drop(runtime);
            replay.changed();
        });
        let mut runtime = replay.runtime.lock().unwrap();
        runtime.installing = false;
        match result {
            Ok(_) => {
                *replay.tools.lock().unwrap() = None;
                runtime.install_error = None;
            }
            Err(error) => runtime.install_error = Some(error),
        }
        drop(runtime);
        replay.changed();
    });
    Ok(())
}

/// Ouvre le dossier des clips, ou un clip récent (lecteur par défaut).
#[tauri::command(async)]
pub fn open_replay_folder(path: Option<String>) -> AppResult<()> {
    let replay = instance()?;
    let target = match path {
        Some(path) => {
            let known = replay.clips.lock().unwrap().iter().any(|clip| clip.path == path);
            if !known {
                return Err(AppError::msg("Clip inconnu."));
            }
            path
        }
        None => {
            let folder = replay.folder();
            fs::create_dir_all(&folder)?;
            folder.to_string_lossy().into_owned()
        }
    };
    launcher::shell_open(&target).map_err(|e| AppError::msg(format!("Ouverture impossible ({e}).")))
}

/// Dernière notification, pour la fenêtre qui l'affiche.
#[tauri::command(async)]
pub fn get_replay_toast() -> Option<toast::Toast> {
    toast::last()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_game_names_for_windows() {
        assert_eq!(sanitize("Tom Clancy's: Rainbow/Six?"), "Tom Clancy's Rainbow Six");
        assert_eq!(sanitize("  ...  "), "Clip");
    }

    #[test]
    fn invalid_settings_fall_back_to_defaults() {
        let config = ReplayConfig { duration: 45, fps: 144, codec: "av1".into(), pad_combo: "xyz".into(), ..Default::default() }
            .sanitized();
        assert_eq!(config.duration, 30);
        assert_eq!(config.fps, 60);
        assert_eq!(config.codec, "hevc");
        assert_eq!(config.pad_combo, "off");
    }

    #[test]
    fn settings_from_0_1_4_switch_to_manual_and_hevc() {
        let old = r#"{"mode":"auto","duration":60,"codec":"h264","hotkey":"Alt+F10"}"#;
        let config = serde_json::from_str::<ReplayConfig>(old).unwrap().sanitized();
        assert_eq!(config.mode, "manual");
        assert_eq!(config.codec, "hevc");
        assert_eq!(config.duration, 60);
        assert_eq!(config.toggle_hotkey, "Alt+F9");
        // Choix faits après la migration : conservés.
        let chosen = ReplayConfig { mode: "auto".into(), codec: "h264".into(), ..config }.sanitized();
        assert_eq!((chosen.mode.as_str(), chosen.codec.as_str()), ("auto", "h264"));
    }

    #[test]
    fn memory_budget_covers_two_minutes_at_high_bitrate() {
        // 1440p60 « élevée » ≈ 35 Mb/s, 2 min : ~ 525 Mo de flux.
        assert!(max_bytes(35_000, 120) > 35_000 * 1000 / 8 * 122);
    }
}
