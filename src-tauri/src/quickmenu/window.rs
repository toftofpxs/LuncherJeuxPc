//! Fenêtre du Quick Menu : transparente, sans bordure, au-dessus de tout,
//! de la taille de l'écran où se trouve le jeu. Elle prend le focus quand
//! elle s'ouvre (la manette et le clavier doivent piloter le menu, pas le
//! jeu) et le rend à la fenêtre d'origine quand elle se ferme.
//!
//! Plein écran fenêtré / sans bordure : le menu s'affiche par-dessus le jeu,
//! qui continue de tourner. Plein écran exclusif : Windows réduit le jeu dès
//! qu'une autre fenêtre prend le focus ; le menu s'affiche alors sur le
//! bureau et « Revenir au jeu » le restaure (comportement de secours,
//! signalé dans le menu).

use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use super::LABEL;

/// Rectangle d'un écran, en pixels physiques.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

pub fn ensure(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    if let Some(window) = app.get_webview_window(LABEL) {
        return Ok(window);
    }
    let window = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html".into()))
        .title("Gaming Hub – Quick Menu")
        .inner_size(1280.0, 720.0)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .visible(false)
        .build()?;
    #[cfg(windows)]
    if let Ok(hwnd) = window.hwnd() {
        native::prepare(hwnd.0 as isize);
    }
    Ok(window)
}

pub fn hwnd_of(window: &WebviewWindow) -> isize {
    #[cfg(windows)]
    {
        window.hwnd().map(|hwnd| hwnd.0 as isize).unwrap_or(0)
    }
    #[cfg(not(windows))]
    {
        let _ = window;
        0
    }
}

/// Place la fenêtre sur l'écran donné puis l'affiche avec le focus.
pub fn show(window: &WebviewWindow, rect: Option<Rect>) {
    if let Some(rect) = rect {
        let _ = window.set_position(PhysicalPosition::new(rect.x, rect.y));
        let _ = window.set_size(PhysicalSize::new(rect.width, rect.height));
    }
    #[cfg(windows)]
    native::show_focused(hwnd_of(window));
    #[cfg(not(windows))]
    let _ = window.show();
    let _ = window.set_focus();
}

pub fn hide(window: &WebviewWindow) {
    #[cfg(windows)]
    native::hide(hwnd_of(window));
    #[cfg(not(windows))]
    let _ = window.hide();
}

#[cfg(windows)]
pub use native::{
    exclusive_fullscreen, foreground, give_focus, is_hung, is_own, monitor_rect, pid_of, post_close, process_path,
    terminate, windows_of,
};

#[cfg(windows)]
mod native {
    use super::Rect;
    use windows_sys::core::BOOL;
    use windows_sys::Win32::Foundation::{CloseHandle, HWND, LPARAM, RECT};
    use windows_sys::Win32::Graphics::Gdi::{GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTOPRIMARY};
    use windows_sys::Win32::System::Threading::{
        AttachThreadInput, GetCurrentProcessId, GetCurrentThreadId, OpenProcess, QueryFullProcessImageNameW,
        TerminateProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_TERMINATE,
    };
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{keybd_event, KEYEVENTF_KEYUP, VK_MENU};
    use windows_sys::Win32::UI::Shell::{SHQueryUserNotificationState, QUNS_RUNNING_D3D_FULL_SCREEN};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        BringWindowToTop, EnumWindows, GetForegroundWindow, GetWindow, GetWindowLongPtrW, GetWindowRect,
        GetWindowTextLengthW, GetWindowThreadProcessId, IsHungAppWindow, IsIconic, IsWindow, IsWindowVisible,
        PostMessageW, SetForegroundWindow, SetWindowDisplayAffinity, SetWindowLongPtrW, SetWindowPos, ShowWindow,
        GWL_EXSTYLE, GW_OWNER, HWND_TOPMOST, SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW, SW_HIDE, SW_RESTORE, SW_SHOW,
        WDA_EXCLUDEFROMCAPTURE, WM_CLOSE, WS_EX_TOOLWINDOW,
    };

    const fn h(hwnd: isize) -> HWND {
        hwnd as HWND
    }

    /// Absente d'Alt+Tab et des clips de l'Instant Replay. En version de
    /// développement, `GAMING_HUB_CAPTURE_OVERLAY=1` la laisse visible aux
    /// captures d'écran (vérification de l'affichage par-dessus un jeu).
    pub fn prepare(hwnd: isize) {
        let capturable = cfg!(debug_assertions) && std::env::var_os("GAMING_HUB_CAPTURE_OVERLAY").is_some();
        unsafe {
            let style = GetWindowLongPtrW(h(hwnd), GWL_EXSTYLE);
            SetWindowLongPtrW(h(hwnd), GWL_EXSTYLE, style | WS_EX_TOOLWINDOW as isize);
            if !capturable {
                SetWindowDisplayAffinity(h(hwnd), WDA_EXCLUDEFROMCAPTURE);
            }
        }
    }

    pub fn foreground() -> isize {
        unsafe { GetForegroundWindow() as isize }
    }

    pub fn pid_of(hwnd: isize) -> u32 {
        let mut pid = 0;
        unsafe { GetWindowThreadProcessId(h(hwnd), &mut pid) };
        pid
    }

    /// Fenêtre du Hub lui-même (principale ou Quick Menu).
    pub fn is_own(hwnd: isize) -> bool {
        hwnd != 0 && pid_of(hwnd) == unsafe { GetCurrentProcessId() }
    }

    /// Une application Direct3D occupe l'écran en plein écran exclusif.
    pub fn exclusive_fullscreen() -> bool {
        let mut state = 0;
        unsafe { SHQueryUserNotificationState(&mut state) == 0 && state == QUNS_RUNNING_D3D_FULL_SCREEN }
    }

    /// Écran qui contient la fenêtre (l'écran principal à défaut).
    pub fn monitor_rect(hwnd: isize) -> Option<Rect> {
        unsafe {
            let monitor = MonitorFromWindow(h(hwnd), MONITOR_DEFAULTTOPRIMARY);
            let mut info: MONITORINFO = std::mem::zeroed();
            info.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
            if GetMonitorInfoW(monitor, &mut info) == 0 {
                return None;
            }
            let r = info.rcMonitor;
            Some(Rect { x: r.left, y: r.top, width: (r.right - r.left) as u32, height: (r.bottom - r.top) as u32 })
        }
    }

    /// Affiche la fenêtre et lui donne le focus, même si le Hub n'est pas
    /// au premier plan (ouverture par la manette pendant un jeu) : Windows
    /// ne l'accepte que si l'on partage la file d'entrée du premier plan.
    pub fn show_focused(hwnd: isize) {
        if hwnd == 0 {
            return;
        }
        unsafe {
            ShowWindow(h(hwnd), SW_SHOW);
            SetWindowPos(h(hwnd), HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
        }
        force_foreground(hwnd);
    }

    fn force_foreground(hwnd: isize) {
        unsafe {
            let current = GetCurrentThreadId();
            let foreground = GetForegroundWindow();
            let other = GetWindowThreadProcessId(foreground, std::ptr::null_mut());
            let attached = other != 0 && other != current && AttachThreadInput(current, other, 1) != 0;
            BringWindowToTop(h(hwnd));
            SetForegroundWindow(h(hwnd));
            if attached {
                AttachThreadInput(current, other, 0);
            }
            if GetForegroundWindow() != h(hwnd) {
                // Dernier recours : un appui d'Alt simulé lève le verrou de
                // premier plan de Windows.
                keybd_event(VK_MENU as u8, 0, 0, 0);
                keybd_event(VK_MENU as u8, 0, KEYEVENTF_KEYUP, 0);
                SetForegroundWindow(h(hwnd));
            }
        }
    }

    pub fn hide(hwnd: isize) {
        if hwnd != 0 {
            unsafe { ShowWindow(h(hwnd), SW_HIDE) };
        }
    }

    /// Rend le focus à une fenêtre (restaurée si le plein écran exclusif
    /// l'a réduite). À appeler pendant que le Quick Menu a encore le focus :
    /// Windows n'autorise ce transfert qu'au premier plan actuel.
    pub fn give_focus(hwnd: isize) -> bool {
        unsafe {
            if hwnd == 0 || IsWindow(h(hwnd)) == 0 {
                return false;
            }
            if IsIconic(h(hwnd)) != 0 {
                ShowWindow(h(hwnd), SW_RESTORE);
            }
            SetForegroundWindow(h(hwnd)) != 0
        }
    }

    pub fn is_hung(hwnd: isize) -> bool {
        unsafe { IsHungAppWindow(h(hwnd)) != 0 }
    }

    pub fn post_close(hwnd: isize) -> bool {
        unsafe { PostMessageW(h(hwnd), WM_CLOSE, 0, 0) != 0 }
    }

    struct Search<'a> {
        pids: &'a [u32],
        found: Vec<(isize, i64)>,
    }

    unsafe extern "system" fn collect(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let search = &mut *(lparam as *mut Search);
        let mut pid = 0;
        GetWindowThreadProcessId(hwnd, &mut pid);
        if !search.pids.contains(&pid) || IsWindowVisible(hwnd) == 0 || !GetWindow(hwnd, GW_OWNER).is_null() {
            return 1;
        }
        if GetWindowTextLengthW(hwnd) == 0 && IsIconic(hwnd) == 0 {
            return 1;
        }
        let mut rect: RECT = std::mem::zeroed();
        GetWindowRect(hwnd, &mut rect);
        let area = i64::from(rect.right - rect.left) * i64::from(rect.bottom - rect.top);
        search.found.push((hwnd as isize, area));
        1
    }

    /// Fenêtres principales visibles des processus, la plus grande d'abord.
    pub fn windows_of(pids: &[u32]) -> Vec<isize> {
        if pids.is_empty() {
            return Vec::new();
        }
        let mut search = Search { pids, found: Vec::new() };
        unsafe { EnumWindows(Some(collect), &mut search as *mut Search as LPARAM) };
        search.found.sort_by(|a, b| b.1.cmp(&a.1));
        search.found.into_iter().map(|(hwnd, _)| hwnd).collect()
    }

    pub fn terminate(pid: u32) -> bool {
        unsafe {
            let handle = OpenProcess(PROCESS_TERMINATE, 0, pid);
            if handle.is_null() {
                return false;
            }
            let ok = TerminateProcess(handle, 1) != 0;
            CloseHandle(handle);
            ok
        }
    }

    /// Chemin de l'exécutable d'un processus.
    pub fn process_path(pid: u32) -> Option<String> {
        unsafe {
            let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if handle.is_null() {
                return None;
            }
            let mut buffer = [0u16; 1024];
            let mut len = buffer.len() as u32;
            let ok = QueryFullProcessImageNameW(handle, PROCESS_NAME_WIN32, buffer.as_mut_ptr(), &mut len) != 0;
            CloseHandle(handle);
            ok.then(|| String::from_utf16_lossy(&buffer[..len as usize]))
        }
    }
}
