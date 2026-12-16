//! Galerie des clips : vidéos du dossier des clips (celles du Hub, mais aussi
//! celles déposées à la main, par exemple les anciens enregistrements
//! d'AMD Adrenalin), miniatures, lecture, suppression vers la corbeille.
//!
//! Les miniatures et les informations (durée, définition, format) sont
//! calculées une fois par FFmpeg, en arrière-plan et en priorité basse, puis
//! gardées dans `clip-thumbs` (dossier de données), indexées par chemin,
//! taille et date du fichier.

use std::collections::hash_map::DefaultHasher;
use std::collections::{HashSet, VecDeque};
use std::fs;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::thread;
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};
use tauri::{Emitter, Manager};

use super::{replay, Replay};
use crate::error::{AppError, AppResult};
use crate::models::Game;
use crate::{db, AppState};

pub const CLIPS_EVENT: &str = "clips-updated";
const VIDEO_EXTENSIONS: [&str; 4] = ["mp4", "mkv", "mov", "webm"];
const BELOW_NORMAL_PRIORITY_CLASS: u32 = 0x0000_4000;
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

static QUEUE: Mutex<VecDeque<PathBuf>> = Mutex::new(VecDeque::new());
static WORKING: AtomicBool = AtomicBool::new(false);

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Details {
    duration: Option<f64>,
    width: Option<u32>,
    height: Option<u32>,
    codec: Option<String>,
    /// Miniature créée (sinon : vidéo illisible par FFmpeg).
    thumb: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipFile {
    path: String,
    file_name: String,
    game: String,
    size_bytes: u64,
    modified: i64,
    thumb: Option<String>,
    duration: Option<f64>,
    width: Option<u32>,
    height: Option<u32>,
    codec: Option<String>,
    /// Informations pas encore calculées.
    pending: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipLibrary {
    folder: String,
    items: Vec<ClipFile>,
    /// FFmpeg absent : pas de miniatures.
    ffmpeg: bool,
}

fn thumbs_dir(replay: &Replay) -> PathBuf {
    replay.data_dir.join("clip-thumbs")
}

fn cache_key(path: &Path, size: u64, modified: i64) -> String {
    let mut hasher = DefaultHasher::new();
    path.to_string_lossy().to_lowercase().hash(&mut hasher);
    size.hash(&mut hasher);
    modified.hash(&mut hasher);
    format!("{:016x}", hasher.finish())
}

/// Vidéos du dossier et de ses sous-dossiers directs (un par jeu).
fn scan(folder: &Path) -> Vec<(PathBuf, Option<String>)> {
    let mut found = Vec::new();
    let is_video = |path: &Path| {
        path.extension()
            .and_then(|ext| ext.to_str())
            .is_some_and(|ext| VIDEO_EXTENSIONS.contains(&ext.to_ascii_lowercase().as_str()))
    };
    let Ok(entries) = fs::read_dir(folder) else { return found };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if let Ok(inner) = fs::read_dir(&path) {
                found.extend(
                    inner.flatten().map(|e| e.path()).filter(|p| p.is_file() && is_video(p)).map(|p| (p, Some(name.clone()))),
                );
            }
        } else if is_video(&path) {
            found.push((path, None));
        }
    }
    found
}

/// Nom du jeu d'une vidéo : son sous-dossier, sinon déduit du nom du fichier
/// (« Jeu_2026.05.10-00.01 » d'AMD Adrenalin, « Jeu 2026-11-14 01-49-25 »
/// du Hub), rapproché des jeux de la bibliothèque (titre, exécutable, appid
/// Steam).
pub(crate) fn game_label(stem: &str, folder: Option<&str>, games: &[Game]) -> String {
    if let Some(folder) = folder {
        return folder.to_string();
    }
    let raw = strip_date(stem);
    let lower = raw.to_lowercase();
    if lower.is_empty() || lower == "unknown" {
        return "Sans jeu identifié".into();
    }
    if let Some(appid) = lower.strip_prefix("steamappid") {
        if let Some(game) = games.iter().find(|g| g.steam_app_id.as_deref() == Some(appid) || g.platform_id == appid) {
            return game.title.clone();
        }
        return format!("Jeu Steam {appid}");
    }
    if let Some(game) = games.iter().find(|g| g.title.to_lowercase() == lower) {
        return game.title.clone();
    }
    // Nom de l'exécutable (« AC2-Win64-Shipping »).
    if let Some(game) = games.iter().find(|g| {
        g.executable.as_deref().and_then(|exe| Path::new(exe).file_stem()).is_some_and(|exe| exe.to_string_lossy().to_lowercase() == lower)
    }) {
        return game.title.clone();
    }
    // Noms de processus que l'on retrouve dans les fichiers d'AMD Adrenalin.
    const KNOWN: [(&str, &str); 3] = [
        ("ac2-win64-shipping", "Assetto Corsa Competizione"),
        ("ac2", "Assetto Corsa Competizione"),
        ("fivem", "FiveM"),
    ];
    if let Some((_, title)) = KNOWN.iter().find(|(prefix, _)| lower == *prefix || lower.starts_with(&format!("{prefix}_"))) {
        return (*title).to_string();
    }
    raw.replace('_', " ").split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Retire la date (et un éventuel « _clip_1 ») de la fin d'un nom de fichier.
fn strip_date(stem: &str) -> String {
    let mut text = stem.to_string();
    if let Some(index) = text.find("_clip_") {
        text.truncate(index);
    }
    let bytes: Vec<char> = text.chars().collect();
    // Repère le début d'une date « AAAA.MM.JJ » ou « AAAA-MM-JJ ».
    for start in 0..bytes.len().saturating_sub(9) {
        let candidate: String = bytes[start..start + 10].iter().collect();
        let digits = candidate.chars().enumerate().all(|(i, c)| match i {
            4 | 7 => c == '.' || c == '-',
            _ => c.is_ascii_digit(),
        });
        if digits && (start == 0 || matches!(bytes[start - 1], '_' | ' ')) {
            let name: String = bytes[..start].iter().collect();
            return name.trim_end_matches(['_', ' ']).trim().to_string();
        }
    }
    text.trim().to_string()
}

fn modified_secs(metadata: &fs::Metadata) -> i64 {
    metadata.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_secs() as i64)
}

/// Le chemin désigne-t-il bien une vidéo du dossier des clips ?
fn checked_path(replay: &Replay, path: &str) -> AppResult<PathBuf> {
    let folder = replay.folder().canonicalize().map_err(|_| AppError::msg("Dossier des clips introuvable."))?;
    let file = Path::new(path).canonicalize().map_err(|_| AppError::msg("Vidéo introuvable."))?;
    let video = file
        .extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| VIDEO_EXTENSIONS.contains(&ext.to_ascii_lowercase().as_str()));
    if !video || !file.starts_with(&folder) {
        return Err(AppError::msg("Seules les vidéos du dossier des clips sont accessibles."));
    }
    Ok(file)
}

#[tauri::command(async)]
pub fn list_clip_files(state: tauri::State<'_, AppState>) -> AppResult<ClipLibrary> {
    let replay = replay().ok_or_else(|| AppError::msg("Instant Replay indisponible."))?;
    let folder = replay.folder();
    let thumbs = thumbs_dir(replay);
    let _ = fs::create_dir_all(&thumbs);
    // Lecture des vidéos et des miniatures par l'interface (protocole asset).
    let scope = replay.app.asset_protocol_scope();
    let _ = scope.allow_directory(&folder, true);
    let _ = scope.allow_directory(&thumbs, false);

    let games = db::list_games(&state.db.lock().unwrap()).unwrap_or_default();
    let has_ffmpeg = replay.tools().is_ok();
    let mut missing = Vec::new();
    let mut items: Vec<ClipFile> = scan(&folder)
        .into_iter()
        .filter_map(|(path, subfolder)| {
            let metadata = fs::metadata(&path).ok()?;
            let modified = modified_secs(&metadata);
            let key = cache_key(&path, metadata.len(), modified);
            let details: Option<Details> =
                fs::read(thumbs.join(format!("{key}.json"))).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok());
            if details.is_none() {
                missing.push(path.clone());
            }
            let details_ref = details.clone().unwrap_or_default();
            let stem = path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
            Some(ClipFile {
                path: path.to_string_lossy().into_owned(),
                file_name: path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
                game: game_label(&stem, subfolder.as_deref(), &games),
                size_bytes: metadata.len(),
                modified,
                thumb: details_ref.thumb.then(|| thumbs.join(format!("{key}.jpg")).to_string_lossy().into_owned()),
                duration: details_ref.duration,
                width: details_ref.width,
                height: details_ref.height,
                codec: details_ref.codec,
                pending: details.is_none() && has_ffmpeg,
            })
        })
        .collect();
    items.sort_by_key(|item| std::cmp::Reverse(item.modified));
    if has_ffmpeg && !missing.is_empty() {
        enqueue(missing);
    }
    Ok(ClipLibrary { folder: folder.to_string_lossy().into_owned(), items, ffmpeg: has_ffmpeg })
}

fn enqueue(paths: Vec<PathBuf>) {
    {
        let mut queue = QUEUE.lock().unwrap();
        let known: HashSet<PathBuf> = queue.iter().cloned().collect();
        queue.extend(paths.into_iter().filter(|path| !known.contains(path)));
    }
    if WORKING.swap(true, Ordering::SeqCst) {
        return;
    }
    thread::Builder::new()
        .name("clip-thumbs".into())
        .spawn(|| {
            loop {
                let next = QUEUE.lock().unwrap().pop_front();
                let Some(path) = next else { break };
                if let Some(replay) = replay() {
                    describe(replay, &path);
                    let _ = replay.app.emit(CLIPS_EVENT, ());
                }
            }
            WORKING.store(false, Ordering::SeqCst);
        })
        .ok();
}

/// Durée, définition, format et miniature d'une vidéo.
fn describe(replay: &Replay, path: &Path) {
    let Ok(tools) = replay.tools() else { return };
    let Ok(metadata) = fs::metadata(path) else { return };
    let key = cache_key(path, metadata.len(), modified_secs(&metadata));
    let thumbs = thumbs_dir(replay);
    let quiet = |exe: &Path| {
        let mut command = std::process::Command::new(exe);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            // Priorité basse : ne gêne pas un jeu en cours.
            command.creation_flags(CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS);
        }
        command.stdin(Stdio::null());
        command
    };

    let mut details = Details::default();
    if let Some(ffprobe) = &tools.ffprobe {
        let output = quiet(ffprobe)
            .args(["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name,width,height:format=duration", "-of", "json"])
            .arg(path)
            .output();
        if let Ok(output) = output {
            if let Ok(info) = serde_json::from_slice::<serde_json::Value>(&output.stdout) {
                let stream = &info["streams"][0];
                details.codec = stream["codec_name"].as_str().map(String::from);
                details.width = stream["width"].as_u64().map(|v| v as u32);
                details.height = stream["height"].as_u64().map(|v| v as u32);
                details.duration = info["format"]["duration"].as_str().and_then(|d| d.parse().ok());
            }
        }
    }
    // Image prise un peu après le début (souvent un écran noir à 0 s).
    let at = details.duration.map_or(2.0, |d| (d * 0.2).min(5.0));
    let image = thumbs.join(format!("{key}.jpg"));
    details.thumb = quiet(&tools.ffmpeg)
        .args(["-hide_banner", "-v", "error", "-ss", &format!("{at:.2}"), "-i"])
        .arg(path)
        .args(["-frames:v", "1", "-vf", "scale=480:-2", "-q:v", "5", "-y"])
        .arg(&image)
        .status()
        .is_ok_and(|status| status.success())
        && image.is_file();
    if let Ok(json) = serde_json::to_vec(&details) {
        let _ = fs::write(thumbs.join(format!("{key}.json")), json);
    }
}

/// Ouvre une vidéo dans le lecteur par défaut de Windows.
#[tauri::command(async)]
pub fn open_clip_file(path: String) -> AppResult<()> {
    let replay = replay().ok_or_else(|| AppError::msg("Instant Replay indisponible."))?;
    let file = checked_path(replay, &path)?;
    crate::launcher::shell_open(&file.to_string_lossy()).map_err(|e| AppError::msg(format!("Ouverture impossible ({e}).")))
}

/// Affiche la vidéo sélectionnée dans l'Explorateur.
#[tauri::command(async)]
pub fn reveal_clip_file(path: String) -> AppResult<()> {
    let replay = replay().ok_or_else(|| AppError::msg("Instant Replay indisponible."))?;
    let file = checked_path(replay, &path)?;
    let display = file.to_string_lossy().trim_start_matches(r"\\?\").to_string();
    let mut command = std::process::Command::new("explorer.exe");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.raw_arg(format!("/select,\"{display}\""));
    }
    command.spawn().map(|_| ()).map_err(|e| AppError::msg(format!("Explorateur indisponible ({e}).")))
}

/// Envoie une vidéo à la corbeille (récupérable).
#[tauri::command(async)]
pub fn delete_clip_file(path: String) -> AppResult<()> {
    let replay = replay().ok_or_else(|| AppError::msg("Instant Replay indisponible."))?;
    let file = checked_path(replay, &path)?;
    let display = file.to_string_lossy().trim_start_matches(r"\\?\").to_string();
    recycle(&display)?;
    replay.clips.lock().unwrap().retain(|clip| !Path::new(&clip.path).eq(Path::new(&display)));
    let _ = replay.app.emit(CLIPS_EVENT, ());
    Ok(())
}

#[cfg(windows)]
fn recycle(path: &str) -> AppResult<()> {
    use windows_sys::Win32::UI::Shell::{
        SHFileOperationW, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, FO_DELETE, SHFILEOPSTRUCTW,
    };
    // Liste terminée par deux zéros.
    let from: Vec<u16> = path.encode_utf16().chain([0, 0]).collect();
    let mut operation: SHFILEOPSTRUCTW = unsafe { std::mem::zeroed() };
    operation.wFunc = FO_DELETE;
    operation.pFrom = from.as_ptr();
    operation.fFlags = (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT | FOF_NOERRORUI) as u16;
    let result = unsafe { SHFileOperationW(&mut operation) };
    if result != 0 || operation.fAnyOperationsAborted != 0 || Path::new(path).exists() {
        return Err(AppError::msg("Suppression impossible (fichier ouvert dans un autre programme ?)."));
    }
    Ok(())
}

#[cfg(not(windows))]
fn recycle(path: &str) -> AppResult<()> {
    fs::remove_file(path).map_err(AppError::from)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn game(title: &str, exe: Option<&str>, appid: Option<&str>) -> Game {
        Game {
            id: title.into(),
            title: title.into(),
            platform: "steam".into(),
            platform_id: appid.unwrap_or("0").into(),
            install_path: None,
            executable: exe.map(String::from),
            launch_uri: None,
            cover_url: None,
            backdrop_url: None,
            steam_app_id: appid.map(String::from),
            header_url: None,
            description: None,
            publisher: None,
            release_year: None,
            genres: Vec::new(),
            favorite: false,
            last_played: None,
            play_count: 0,
            added_at: 0,
            playtime_minutes: 0,
            achievements: None,
            average_fps: None,
            developer: None,
            release_date: None,
            size_bytes: None,
            installed_version: None,
            last_updated: None,
            playtime_adjusted: false,
        }
    }

    #[test]
    fn strips_adrenalin_and_hub_dates() {
        assert_eq!(strip_date("AC2-Win64-Shipping_2026.05.10-00.01"), "AC2-Win64-Shipping");
        assert_eq!(strip_date("Grand Theft Auto V Enhanced_2026.01.05-12.57"), "Grand Theft Auto V Enhanced");
        assert_eq!(strip_date("unknown_2025.11.23-13.26_clip_1"), "unknown");
        assert_eq!(strip_date("A Way Out  2025-07-29 20-48-47"), "A Way Out");
        assert_eq!(strip_date("FC26_2026.02.13-23.29"), "FC26");
    }

    #[test]
    fn names_videos_after_library_games() {
        let games = vec![
            game("Assetto Corsa Competizione", Some(r"D:\ACC\AC2\Binaries\Win64\AC2-Win64-Shipping.exe"), Some("805550")),
            game("Half-Life 2", None, Some("218")),
        ];
        assert_eq!(game_label("AC2-Win64-Shipping_2026.05.10-00.01", None, &games), "Assetto Corsa Competizione");
        assert_eq!(game_label("steamappid218_2025.06.04-22.46", None, &games), "Half-Life 2");
        assert_eq!(game_label("unknown_2026.01.24-14.46", None, &games), "Sans jeu identifié");
        assert_eq!(game_label("FiveM_b3095_GTAProcess_2025.06.08-20.39", None, &games), "FiveM");
        assert_eq!(game_label("AC2   2026-01-24 18-15-54", None, &[]), "Assetto Corsa Competizione");
        assert_eq!(game_label("whatever", Some("Minecraft for Windows"), &games), "Minecraft for Windows");
    }
}

/// `cargo test -- --ignored --nocapture prints_clip_labels` : nom de jeu
/// attribué à chaque vidéo du dossier par défaut (lecture seule).
#[cfg(test)]
#[test]
#[ignore]
fn prints_clip_labels() {
    let data = Path::new(&std::env::var("APPDATA").unwrap()).join("com.gaminghub.launcher");
    let conn = rusqlite::Connection::open(data.join("library.db")).unwrap();
    let games = db::list_games(&conn).unwrap();
    let folder = Path::new(&std::env::var("USERPROFILE").unwrap()).join("Videos").join("Gaming Hub");
    let mut labels: Vec<_> = scan(&folder)
        .into_iter()
        .map(|(path, sub)| game_label(&path.file_stem().unwrap().to_string_lossy(), sub.as_deref(), &games))
        .collect();
    labels.sort();
    labels.dedup_by(|a, b| a == b);
    println!("{labels:#?}");
}
