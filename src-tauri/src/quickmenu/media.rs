//! Lecteur multimédia : contrôles multimédias de Windows
//! (GlobalSystemMediaTransportControls), publiés par Spotify, les
//! navigateurs, le Lecteur multimédia, VLC, Deezer, Apple Music… Les
//! commandes passent par Windows : le lecteur n'a pas besoin du focus et le
//! jeu reste au premier plan.

use std::sync::Mutex;

use base64::Engine;
use serde::Serialize;
use windows::core::Result;
use windows::Media::Control::{
    GlobalSystemMediaTransportControlsSession as Session,
    GlobalSystemMediaTransportControlsSessionManager as Manager,
    GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
};
use windows::Storage::Streams::{Buffer, DataReader, InputStreamOptions};
use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaState {
    pub title: String,
    pub artist: String,
    pub album: String,
    /// Identifiant de l'application (AUMID) qui publie la lecture.
    pub app_id: String,
    /// Nom lisible du lecteur.
    pub player: String,
    /// playing / paused / stopped / other.
    pub status: &'static str,
    pub can_toggle: bool,
    pub can_next: bool,
    pub can_previous: bool,
    pub can_seek: bool,
    pub position_ms: Option<u64>,
    pub duration_ms: Option<u64>,
    /// Moment de la dernière position publiée (ms Unix) : l'interface
    /// extrapole la progression pendant la lecture.
    pub updated_at_ms: Option<i64>,
    /// Pochette (data URL).
    pub artwork: Option<String>,
}

/// Dernière pochette lue (clé : lecteur, titre, artiste).
static ARTWORK: Mutex<Option<(String, Option<String>)>> = Mutex::new(None);

fn com() {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }
}

fn manager() -> Result<Manager> {
    com();
    Manager::RequestAsync()?.join()
}

/// Session à afficher : celle qui joue, sinon celle que Windows considère
/// comme courante.
fn pick(manager: &Manager) -> Option<Session> {
    if let Ok(sessions) = manager.GetSessions() {
        let playing = (0..sessions.Size().unwrap_or(0)).filter_map(|i| sessions.GetAt(i).ok()).find(|session| {
            session.GetPlaybackInfo().and_then(|info| info.PlaybackStatus()).ok() == Some(Status::Playing)
        });
        if playing.is_some() {
            return playing;
        }
    }
    manager.GetCurrentSession().ok()
}

/// Nom lisible d'un lecteur à partir de son AUMID.
pub fn player_name(app_id: &str) -> String {
    let lower = app_id.to_lowercase();
    let known = [
        ("spotify", "Spotify"),
        ("msedge", "Microsoft Edge"),
        ("chrome", "Google Chrome"),
        ("308046b0af4a39cb", "Firefox"),
        ("firefox", "Firefox"),
        ("brave", "Brave"),
        ("opera", "Opera"),
        ("zunemusic", "Lecteur multimédia"),
        ("zunevideo", "Films et TV"),
        ("applemusic", "Apple Music"),
        ("itunes", "iTunes"),
        ("deezer", "Deezer"),
        ("tidal", "TIDAL"),
        ("vlc", "VLC"),
        ("amazonmusic", "Amazon Music"),
        ("youtube", "YouTube Music"),
        ("discord", "Discord"),
        ("foobar2000", "foobar2000"),
        ("musicbee", "MusicBee"),
        ("aimp", "AIMP"),
    ];
    if let Some((_, name)) = known.iter().find(|(key, _)| lower.contains(key)) {
        return (*name).to_string();
    }
    // « Editeur.Appli_xxxx!App » ou « appli.exe ».
    let base = app_id.split('!').next().unwrap_or(app_id);
    let base = base.split('_').next().unwrap_or(base);
    let base = base.rsplit('.').find(|part| !part.eq_ignore_ascii_case("exe")).unwrap_or(base);
    if base.is_empty() {
        "Lecteur".into()
    } else {
        base.to_string()
    }
}

/// Le processus (chemin de l'exécutable) appartient-il à ce lecteur ?
pub fn process_matches_player(app_id: &str, path: &str) -> bool {
    let path = path.to_lowercase();
    let exe = path.rsplit('\\').next().unwrap_or(&path).to_string();
    let lower = app_id.to_lowercase();
    if lower.ends_with(".exe") {
        return exe == lower.rsplit('\\').next().unwrap_or(&lower);
    }
    let aliases: [(&str, &str); 6] = [
        ("msedge", "msedge.exe"),
        ("chrome", "chrome.exe"),
        ("308046b0af4a39cb", "firefox.exe"),
        ("brave", "brave.exe"),
        ("spotify", "spotify.exe"),
        ("zunemusic", "microsoft.media.player.exe"),
    ];
    if let Some((_, name)) = aliases.iter().find(|(key, _)| lower.contains(key)) {
        return exe == *name;
    }
    // Application empaquetée : son dossier contient le nom du paquet.
    let package = lower.split('!').next().unwrap_or(&lower);
    let package = package.split('_').next().unwrap_or(package);
    !package.is_empty() && path.contains(&format!("\\{package}_"))
}

fn ms(ticks: i64) -> u64 {
    (ticks.max(0) / 10_000) as u64
}

fn artwork(session: &Session, key: &str) -> Option<String> {
    if let Some((cached, value)) = ARTWORK.lock().unwrap().as_ref() {
        if cached == key {
            return value.clone();
        }
    }
    let value = read_artwork(session).ok().flatten();
    *ARTWORK.lock().unwrap() = Some((key.to_string(), value.clone()));
    value
}

fn read_artwork(session: &Session) -> Result<Option<String>> {
    let properties = session.TryGetMediaPropertiesAsync()?.join()?;
    let Ok(reference) = properties.Thumbnail() else { return Ok(None) };
    let stream = reference.OpenReadAsync()?.join()?;
    let size = stream.Size()?.min(8 * 1024 * 1024) as u32;
    if size == 0 {
        return Ok(None);
    }
    let content_type = stream.ContentType().map(|t| t.to_string()).unwrap_or_default();
    let input = stream.GetInputStreamAt(0)?;
    let buffer = Buffer::Create(size)?;
    let filled = input.ReadAsync(&buffer, size, InputStreamOptions::None)?.join()?;
    let len = filled.Length()? as usize;
    let reader = DataReader::FromBuffer(&filled)?;
    let mut bytes = vec![0u8; len];
    reader.ReadBytes(&mut bytes)?;
    let mime = if content_type.starts_with("image/") { content_type } else { "image/png".into() };
    Ok(Some(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes))))
}

pub fn state() -> Result<Option<MediaState>> {
    let manager = manager()?;
    let Some(session) = pick(&manager) else { return Ok(None) };
    let app_id = session.SourceAppUserModelId().map(|id| id.to_string()).unwrap_or_default();
    let properties = session.TryGetMediaPropertiesAsync()?.join()?;
    let title = properties.Title().map(|t| t.to_string()).unwrap_or_default();
    let artist = properties.Artist().map(|t| t.to_string()).unwrap_or_default();
    let album = properties.AlbumTitle().map(|t| t.to_string()).unwrap_or_default();
    let info = session.GetPlaybackInfo()?;
    let status = match info.PlaybackStatus() {
        Ok(Status::Playing) => "playing",
        Ok(Status::Paused) => "paused",
        Ok(Status::Stopped) | Ok(Status::Closed) => "stopped",
        _ => "other",
    };
    let controls = info.Controls()?;
    let timeline = session.GetTimelineProperties().ok();
    let (position_ms, duration_ms, updated_at_ms) = match &timeline {
        Some(timeline) => {
            let start = timeline.StartTime().map(|t| t.Duration).unwrap_or(0);
            let end = timeline.EndTime().map(|t| t.Duration).unwrap_or(0);
            let position = timeline.Position().map(|t| t.Duration).unwrap_or(0);
            // DateTime : centaines de ns depuis 1601.
            let updated = timeline.LastUpdatedTime().map(|t| t.UniversalTime).unwrap_or(0);
            let updated_ms = (updated > 0).then(|| (updated - 116_444_736_000_000_000) / 10_000);
            if end > start {
                (Some(ms(position - start)), Some(ms(end - start)), updated_ms)
            } else {
                (None, None, None)
            }
        }
        None => (None, None, None),
    };
    let key = format!("{app_id}\u{1}{title}\u{1}{artist}");
    Ok(Some(MediaState {
        player: player_name(&app_id),
        artwork: artwork(&session, &key),
        title,
        artist,
        album,
        app_id,
        status,
        can_toggle: controls.IsPlayPauseToggleEnabled().unwrap_or(false)
            || controls.IsPlayEnabled().unwrap_or(false)
            || controls.IsPauseEnabled().unwrap_or(false),
        can_next: controls.IsNextEnabled().unwrap_or(false),
        can_previous: controls.IsPreviousEnabled().unwrap_or(false),
        can_seek: controls.IsPlaybackPositionEnabled().unwrap_or(false),
        position_ms,
        duration_ms,
        updated_at_ms,
    }))
}

/// toggle / next / previous / seek. `false` : le lecteur a refusé.
pub fn control(action: &str, position_ms: Option<u64>) -> Result<bool> {
    let manager = manager()?;
    let Some(session) = pick(&manager) else { return Ok(false) };
    match action {
        "toggle" => session.TryTogglePlayPauseAsync()?.join(),
        "next" => session.TrySkipNextAsync()?.join(),
        "previous" => session.TrySkipPreviousAsync()?.join(),
        "seek" => {
            let start = session.GetTimelineProperties().and_then(|t| t.StartTime()).map(|t| t.Duration).unwrap_or(0);
            let ticks = start + position_ms.unwrap_or(0) as i64 * 10_000;
            session.TryChangePlaybackPositionAsync(ticks)?.join()
        }
        _ => Ok(false),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn readable_player_names() {
        assert_eq!(player_name("Spotify.exe"), "Spotify");
        assert_eq!(player_name("SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify"), "Spotify");
        assert_eq!(player_name("MSEdge"), "Microsoft Edge");
        assert_eq!(player_name("308046B0AF4A39CB"), "Firefox");
        assert_eq!(player_name("Contoso.Player_abc!App"), "Player");
        assert_eq!(player_name("winamp.exe"), "winamp");
    }

    #[test]
    fn player_processes() {
        assert!(process_matches_player("Spotify.exe", r"C:\Users\a\AppData\Roaming\Spotify\Spotify.exe"));
        assert!(process_matches_player(
            "SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify",
            r"C:\Program Files\WindowsApps\SpotifyAB.SpotifyMusic_1.2.3.0_x64__zpdnekdrzrea0\Spotify.exe"
        ));
        assert!(process_matches_player("MSEdge", r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"));
        assert!(!process_matches_player("Spotify.exe", r"C:\Games\game.exe"));
    }
}
