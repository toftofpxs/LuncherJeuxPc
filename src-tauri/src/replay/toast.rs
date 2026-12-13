//! Notification discrète après une sauvegarde : petite fenêtre en haut à
//! droite, au-dessus du jeu (plein écran fenêtré), qui ne prend jamais le
//! focus (le jeu ne passe pas en arrière-plan) et que la capture d'écran
//! ignore (elle n'apparaît pas dans les clips suivants).
//!
//! Les bannières Windows ne conviennent pas : l'assistant de concentration
//! les masque pendant les jeux.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::thread;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub const LABEL: &str = "replay-toast";
pub const EVENT: &str = "replay-toast";
const WIDTH: f64 = 380.0;
const HEIGHT: f64 = 78.0;
const MARGIN: f64 = 20.0;
const VISIBLE: Duration = Duration::from_millis(3500);

static GENERATION: AtomicU64 = AtomicU64::new(0);
/// Dernière notification (relue par la fenêtre à son chargement).
static LAST: Mutex<Option<Toast>> = Mutex::new(None);

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Toast {
    pub ok: bool,
    pub title: String,
    pub detail: String,
    pub id: u64,
}

pub fn last() -> Option<Toast> {
    LAST.lock().unwrap().clone()
}

/// Crée la fenêtre (cachée) à l'avance : la première notification
/// s'affiche alors sans attendre le chargement de WebView2.
pub fn prewarm(app: &AppHandle) {
    if app.get_webview_window(LABEL).is_none() {
        if let Err(error) = create(app) {
            eprintln!("replay: notification indisponible ({error})");
        }
    }
}

fn create(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let mut builder = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html".into()))
        .title("Gaming Hub – Instant Replay")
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
        native::prepare(hwnd.0 as _);
    }
    Ok(window)
}

pub fn show(app: &AppHandle, ok: bool, title: String, detail: String) {
    let id = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    let toast = Toast { ok, title, detail, id };
    *LAST.lock().unwrap() = Some(toast.clone());
    let app = app.clone();
    thread::spawn(move || {
        let window = match app.get_webview_window(LABEL) {
            Some(window) => window,
            None => match create(&app) {
                Ok(window) => window,
                Err(_) => return,
            },
        };
        let _ = app.emit_to(LABEL, EVENT, &toast);
        #[cfg(windows)]
        let hwnd = window.hwnd().map(|hwnd| hwnd.0 as isize).unwrap_or(0);
        #[cfg(windows)]
        native::show(hwnd as _);
        #[cfg(not(windows))]
        let _ = window.show();

        thread::sleep(VISIBLE);
        if GENERATION.load(Ordering::SeqCst) == id {
            #[cfg(windows)]
            native::hide(hwnd as _);
            #[cfg(not(windows))]
            let _ = window.hide();
        }
    });
}

#[cfg(windows)]
pub(crate) mod native {
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindowLongPtrW, SetWindowDisplayAffinity, SetWindowLongPtrW, SetWindowPos, ShowWindowAsync,
        GWL_EXSTYLE, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW, SW_HIDE,
        SW_SHOWNOACTIVATE, WDA_EXCLUDEFROMCAPTURE, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
    };

    pub fn prepare(hwnd: HWND) {
        unsafe {
            let style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, style | (WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW) as isize);
            SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE);
        }
    }

    pub fn show(hwnd: HWND) {
        if hwnd.is_null() {
            return;
        }
        unsafe {
            ShowWindowAsync(hwnd, SW_SHOWNOACTIVATE);
            SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW);
        }
    }

    pub fn hide(hwnd: HWND) {
        if !hwnd.is_null() {
            unsafe { ShowWindowAsync(hwnd, SW_HIDE) };
        }
    }
}
