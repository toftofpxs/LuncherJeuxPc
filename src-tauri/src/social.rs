//! Fonctions sociales qui demandent le système : compte Steam de ce PC,
//! « Rejoindre la partie » par les URI officielles de Steam, notifications
//! sociales (centre de notifications + fenêtre flottante).
//!
//! La fenêtre flottante reprend celle de l'Instant Replay : en haut à
//! droite, au-dessus du jeu en plein écran fenêtré ou sans bordure, sans
//! jamais prendre le focus (le jeu ne passe pas en arrière-plan), ignorée
//! par la capture d'écran. Un jeu en plein écran exclusif la masque : c'est
//! une limite de Windows, la notification reste alors dans le centre.

use std::fs;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::thread;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::error::{AppError, AppResult};
use crate::scanners::steam::{quoted_tokens, steam_root};
use crate::{db, launcher, notifications, quickmenu, AppState};

/* ------------------------------------------------------------------ */
/* Compte Steam de ce PC                                               */
/* ------------------------------------------------------------------ */

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SteamAccount {
    pub steam_id: String,
    pub persona_name: Option<String>,
}

/// Compte Steam utilisé le plus récemment sur ce PC (`config/loginusers.vdf`,
/// entrée `"MostRecent" "1"`, sinon la dernière connexion).
#[tauri::command]
pub fn steam_local_account() -> Option<SteamAccount> {
    let content = fs::read_to_string(steam_root()?.join("config").join("loginusers.vdf")).ok()?;
    parse_login_users(&content)
}

fn parse_login_users(content: &str) -> Option<SteamAccount> {
    struct Entry {
        id: String,
        persona: Option<String>,
        recent: bool,
        timestamp: u64,
    }
    let mut entries: Vec<Entry> = Vec::new();
    let mut depth = 0;
    let mut pending: Option<String> = None;
    for line in content.lines() {
        match line.trim() {
            "{" => {
                depth += 1;
                if depth == 2 {
                    if let Some(id) = pending.take().filter(|id| is_steam_id(id)) {
                        entries.push(Entry { id, persona: None, recent: false, timestamp: 0 });
                    }
                }
            }
            "}" => depth -= 1,
            _ => {
                let tokens = quoted_tokens(line);
                match (depth, tokens.as_slice()) {
                    (1, [key]) => pending = Some(key.clone()),
                    (2, [key, value]) => {
                        if let Some(entry) = entries.last_mut() {
                            match key.to_ascii_lowercase().as_str() {
                                "personaname" => entry.persona = Some(value.clone()),
                                "mostrecent" => entry.recent = value == "1",
                                "timestamp" => entry.timestamp = value.parse().unwrap_or(0),
                                _ => {}
                            }
                        }
                    }
                    _ => {}
                }
            }
        }
    }
    let best = entries.iter().find(|e| e.recent).or_else(|| entries.iter().max_by_key(|e| e.timestamp))?;
    Some(SteamAccount { steam_id: best.id.clone(), persona_name: best.persona.clone() })
}

fn is_steam_id(text: &str) -> bool {
    text.len() == 17 && text.starts_with("7656119") && text.bytes().all(|b| b.is_ascii_digit())
}

/* ------------------------------------------------------------------ */
/* Rejoindre une partie Steam                                          */
/* ------------------------------------------------------------------ */

/// Rejoint le salon ou le serveur d'un ami par les URI officielles du client
/// Steam (`steam://joinlobby/<appid>/<salon>/<SteamID de l'ami>`,
/// `steam://connect/<ip:port>`). Les valeurs viennent d'un autre joueur :
/// elles sont vérifiées une à une, l'URI est construite ici.
#[tauri::command]
pub fn join_steam_session(appid: String, lobby: Option<String>, server: Option<String>, steam_id: String) -> AppResult<()> {
    let digits = |text: &str, min: usize, max: usize| (min..=max).contains(&text.len()) && text.bytes().all(|b| b.is_ascii_digit());
    if !digits(&appid, 1, 10) || !is_steam_id(&steam_id) {
        return Err(AppError::msg("Informations de partie invalides."));
    }
    let uri = if let Some(lobby) = lobby.filter(|lobby| digits(lobby, 15, 20)) {
        format!("steam://joinlobby/{appid}/{lobby}/{steam_id}")
    } else if let Some(server) = server.filter(|server| is_server_address(server)) {
        format!("steam://connect/{server}")
    } else {
        return Err(AppError::msg("Cette partie n'est plus rejoignable."));
    };
    launcher::shell_open(&uri).map_err(|e| AppError::msg(format!("Steam n'a pas pu être ouvert ({e}). Est-il installé ?")))
}

fn is_server_address(text: &str) -> bool {
    let Some((ip, port)) = text.split_once(':') else {
        return false;
    };
    let octets: Vec<&str> = ip.split('.').collect();
    octets.len() == 4
        && octets.iter().all(|o| o.parse::<u8>().is_ok())
        && ip != "0.0.0.0"
        && port.parse::<u16>().is_ok_and(|p| p > 0)
}

/* ------------------------------------------------------------------ */
/* Notifications                                                       */
/* ------------------------------------------------------------------ */

pub const TOAST_LABEL: &str = "social-toast";
pub const TOAST_EVENT: &str = "social-toast";
const WIDTH: f64 = 380.0;
const HEIGHT: f64 = 84.0;
const MARGIN: f64 = 20.0;
const VISIBLE: Duration = Duration::from_millis(5000);

static GENERATION: AtomicU64 = AtomicU64::new(0);
static LAST: Mutex<Option<SocialToast>> = Mutex::new(None);

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SocialToast {
    pub id: u64,
    pub category: String,
    pub title: String,
    pub body: Option<String>,
    pub target: String,
    pub avatar_url: Option<String>,
}

#[tauri::command]
pub fn get_social_toast() -> Option<SocialToast> {
    LAST.lock().unwrap().clone()
}

/// Événement social (message, demande, ami connecté, jeu lancé…) signalé par
/// l'interface : enregistré dans le centre de notifications (une fois par
/// `dedupe`) et, si `toast`, montré dans la fenêtre flottante. `target` :
/// écran à ouvrir (« messages/<id> », « requests », « friends »).
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn push_social_notification(
    app: AppHandle,
    state: State<'_, AppState>,
    category: String,
    title: String,
    body: Option<String>,
    target: String,
    dedupe: String,
    avatar_url: Option<String>,
    toast: bool,
) -> AppResult<bool> {
    let clip = |text: &str, max: usize| text.chars().take(max).collect::<String>();
    let title = clip(&title, 120);
    let body = body.map(|body| clip(&body, 200));
    let target = clip(&target, 80);
    let notification = db::NewNotification {
        kind: "social",
        title: title.clone(),
        body: body.clone(),
        game_id: None,
        url: Some(format!("hub:{target}")),
        dedupe: Some(format!("social:{}", clip(&dedupe, 120))),
        created_at: None,
    };
    let added = notifications::push(&app, &state.db.lock().unwrap(), &notification);
    if added && toast {
        // Image distante acceptée seulement en HTTPS (avatars du service en ligne).
        let avatar_url = avatar_url.filter(|url| url.starts_with("https://") && url.len() < 500);
        show_toast(&app, SocialToast { id: 0, category: clip(&category, 40), title, body, target, avatar_url });
    }
    Ok(added)
}

/// Clic sur une notification flottante : le Hub s'ouvre sur son contenu.
#[tauri::command]
pub async fn open_social_target(app: AppHandle, target: String) -> AppResult<()> {
    hide_toast(&app);
    let target: String = target.chars().take(80).collect();
    quickmenu::open_hub_page(&app, "friends", Some(target))
}

/// Crée la fenêtre flottante (cachée) à l'avance, une fois connecté au
/// compte : la première notification s'affiche sans attendre WebView2.
/// Asynchrone : une fenêtre créée depuis une commande synchrone (thread
/// principal) bloque l'application sous Windows.
#[tauri::command]
pub async fn prewarm_social_toast(app: AppHandle) {
    if app.get_webview_window(TOAST_LABEL).is_none() {
        if let Err(error) = create(&app) {
            eprintln!("social: notification flottante indisponible ({error})");
        }
    }
}

fn create(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let mut builder = WebviewWindowBuilder::new(app, TOAST_LABEL, WebviewUrl::App("index.html".into()))
        .title("Gaming Hub – Notification")
        .inner_size(WIDTH, HEIGHT)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .decorations(false)
        .shadow(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .visible(false)
        .background_color(tauri::window::Color(14, 17, 24, 255));
    if let Some(monitor) = app.primary_monitor()? {
        let scale = monitor.scale_factor();
        let area = monitor.work_area();
        let right = (area.position.x as f64 + area.size.width as f64) / scale;
        let top = area.position.y as f64 / scale;
        builder = builder.position(right - WIDTH - MARGIN, top + MARGIN);
    }
    let window = builder.build()?;
    #[cfg(windows)]
    if let Ok(hwnd) = window.hwnd() {
        crate::replay::toast::native::prepare(hwnd.0 as _);
    }
    Ok(window)
}

fn show_toast(app: &AppHandle, mut toast: SocialToast) {
    let id = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    toast.id = id;
    *LAST.lock().unwrap() = Some(toast.clone());
    let app = app.clone();
    thread::spawn(move || {
        let window = match app.get_webview_window(TOAST_LABEL) {
            Some(window) => window,
            None => match create(&app) {
                Ok(window) => window,
                Err(_) => return,
            },
        };
        let _ = app.emit_to(TOAST_LABEL, TOAST_EVENT, &toast);
        #[cfg(windows)]
        {
            let hwnd = window.hwnd().map(|hwnd| hwnd.0 as isize).unwrap_or(0);
            crate::replay::toast::native::show(hwnd as _);
        }
        #[cfg(not(windows))]
        let _ = window.show();

        thread::sleep(VISIBLE);
        if GENERATION.load(Ordering::SeqCst) == id {
            hide_toast(&app);
        }
    });
}

fn hide_toast(app: &AppHandle) {
    let Some(window) = app.get_webview_window(TOAST_LABEL) else {
        return;
    };
    #[cfg(windows)]
    {
        let hwnd = window.hwnd().map(|hwnd| hwnd.0 as isize).unwrap_or(0);
        crate::replay::toast::native::hide(hwnd as _);
    }
    #[cfg(not(windows))]
    let _ = window.hide();
}

#[cfg(test)]
mod tests {
    use super::{is_server_address, parse_login_users};

    #[test]
    fn reads_most_recent_steam_account() {
        let vdf = r#""users"
{
	"76561198000000001"
	{
		"AccountName"		"old"
		"PersonaName"		"Ancien"
		"MostRecent"		"0"
		"Timestamp"		"1700000000"
	}
	"76561198000000002"
	{
		"AccountName"		"me"
		"PersonaName"		"Moi"
		"MostRecent"		"1"
		"Timestamp"		"1600000000"
	}
}"#;
        let account = parse_login_users(vdf).unwrap();
        assert_eq!(account.steam_id, "76561198000000002");
        assert_eq!(account.persona_name.as_deref(), Some("Moi"));
    }

    #[test]
    fn validates_server_addresses() {
        assert!(is_server_address("203.0.113.7:27015"));
        assert!(!is_server_address("0.0.0.0:27015"));
        assert!(!is_server_address("203.0.113.7"));
        assert!(!is_server_address("203.0.113.300:27015"));
        assert!(!is_server_address("evil.example:1&calc"));
    }
}
