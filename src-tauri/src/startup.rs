//! Démarrage avec Windows. Le Hub s'inscrit dans la clé `Run` de
//! l'utilisateur avec l'argument `--autostart`. Lancé ainsi, il n'ouvre
//! qu'une petite fenêtre discrète (« Envie de jouer aujourd'hui ? ») : la
//! fenêtre principale n'est créée que sur « Oui », sinon l'application se
//! ferme sans avoir rien chargé.

use std::sync::atomic::Ordering;

use serde::Serialize;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

use crate::error::{AppError, AppResult};
use crate::{db, AppState};

pub const AUTOSTART_ARG: &str = "--autostart";
const PROMPT: &str = "prompt";
const MAIN: &str = "main";
const PROMPT_WIDTH: f64 = 392.0;
const PROMPT_HEIGHT: f64 = 172.0;
const PROMPT_MARGIN: f64 = 18.0;

#[cfg(windows)]
const RUN_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
#[cfg(windows)]
const RUN_VALUE: &str = "Gaming Hub";

/// Lancé par Windows à l'ouverture de session.
pub fn launched_at_login() -> bool {
    std::env::args().any(|arg| arg == AUTOSTART_ARG)
}

/// Version lancée pour la dernière fois (clé `settings`).
const LAST_RUN_VERSION: &str = "last_run_version";

/// Premier lancement d'une nouvelle version (juste après une mise à jour).
/// L'installateur relance le Hub avec les arguments de la session
/// précédente : un Hub démarré avec Windows revient avec `--autostart` et
/// n'ouvrirait que la petite question. Après une mise à jour, le Hub
/// s'ouvre donc toujours normalement. La version courante est retenue.
pub fn first_run_of_version(conn: &rusqlite::Connection, version: &str) -> bool {
    let previous = db::get_setting(conn, LAST_RUN_VERSION).ok().flatten();
    if previous.as_deref() == Some(version) {
        return false;
    }
    let _ = db::save_setting(conn, LAST_RUN_VERSION, version);
    // Aucune version retenue : Hub antérieur à ce réglage, donc tout juste
    // mis à jour (ou première installation) ; ouvrir le Hub est le bon choix.
    true
}

/// Réglage « Demander si je veux jouer » (préférence `autostartPrompt`,
/// activée par défaut), lu avant que l'interface existe.
pub fn should_ask(conn: &rusqlite::Connection) -> bool {
    db::get_setting(conn, "preferences")
        .ok()
        .flatten()
        .and_then(|json| serde_json::from_str::<serde_json::Value>(&json).ok())
        .and_then(|prefs| prefs.get("autostartPrompt").and_then(serde_json::Value::as_bool))
        .unwrap_or(true)
}

/// Fenêtre principale, créée à partir de sa configuration (`create: false`
/// dans tauri.conf.json), ou ramenée au premier plan si elle existe.
pub fn open_main(app: &AppHandle) -> tauri::Result<()> {
    if let Some(window) = app.get_webview_window(MAIN) {
        window.unminimize()?;
        window.show()?;
        return window.set_focus();
    }
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == MAIN)
        .cloned()
        .ok_or_else(|| tauri::Error::WindowNotFound)?;
    WebviewWindowBuilder::from_config(app, &config)?.build()?;
    Ok(())
}

/// Seconde ouverture du Hub (menu Démarrer pendant qu'il tourne) : la
/// fenêtre principale passe au premier plan et la question éventuelle se ferme.
pub fn bring_to_front(app: &AppHandle) {
    if open_main(app).is_ok() {
        if let Some(prompt) = app.get_webview_window(PROMPT) {
            let _ = prompt.close();
        }
    }
}

/// Petite fenêtre en bas à droite, au-dessus de la barre des tâches.
pub fn open_prompt(app: &AppHandle, test: bool) -> tauri::Result<()> {
    app.state::<AppState>().prompt_is_test.store(test, Ordering::SeqCst);
    if let Some(window) = app.get_webview_window(PROMPT) {
        return window.set_focus();
    }
    let mut builder = WebviewWindowBuilder::new(app, PROMPT, WebviewUrl::App("index.html".into()))
        .title("Gaming Hub")
        .inner_size(PROMPT_WIDTH, PROMPT_HEIGHT)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .decorations(false)
        .shadow(true)
        .always_on_top(true)
        .skip_taskbar(true)
        // Fond sombre dès la création : pas de flash blanc avant le chargement.
        .background_color(tauri::window::Color(20, 24, 34, 255));
    if let Some(monitor) = app.primary_monitor()? {
        let scale = monitor.scale_factor();
        let area = monitor.work_area();
        let right = (area.position.x as f64 + area.size.width as f64) / scale;
        let bottom = (area.position.y as f64 + area.size.height as f64) / scale;
        builder = builder.position(
            right - PROMPT_WIDTH - PROMPT_MARGIN,
            bottom - PROMPT_HEIGHT - PROMPT_MARGIN,
        );
    }
    builder.build()?;
    Ok(())
}

/// Réponse à la question. En test (depuis les Paramètres), « Non » ferme
/// seulement la petite fenêtre.
///
/// Commande asynchrone : sous Windows, créer une fenêtre depuis une commande
/// synchrone bloque le fil principal (écran noir figé, voir WebView2).
#[tauri::command(async)]
pub fn autostart_answer(app: AppHandle, play: bool) -> AppResult<()> {
    let test = app.state::<AppState>().prompt_is_test.load(Ordering::SeqCst);
    if play {
        open_main(&app).map_err(|e| AppError::msg(e.to_string()))?;
    } else if !test {
        app.exit(0);
        return Ok(());
    }
    if let Some(prompt) = app.get_webview_window(PROMPT) {
        let _ = prompt.close();
    }
    Ok(())
}

/// Affiche la question tout de suite (bouton « Tester » des Paramètres).
#[tauri::command(async)]
pub fn test_autostart_prompt(app: AppHandle) -> AppResult<()> {
    open_prompt(&app, true).map_err(|e| AppError::msg(e.to_string()))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutostartStatus {
    pub enabled: bool,
    /// Version de développement : elle a besoin du serveur Vite, l'inscrire
    /// au démarrage de Windows ouvrirait une fenêtre vide.
    pub dev_build: bool,
}

#[tauri::command]
pub fn get_autostart() -> AutostartStatus {
    AutostartStatus {
        enabled: registered_command().is_some_and(|command| command == expected_command()),
        dev_build: cfg!(debug_assertions),
    }
}

#[tauri::command]
pub fn set_autostart(enabled: bool) -> AppResult<AutostartStatus> {
    if enabled && cfg!(debug_assertions) {
        return Err(AppError::msg(
            "Le démarrage avec Windows n'est disponible qu'avec la version installée du Gaming Hub.",
        ));
    }
    write_registration(enabled)?;
    Ok(get_autostart())
}

/* ------------------------------------------------------------------ */
/* Désinstallation                                                     */
/* ------------------------------------------------------------------ */

/// Désinstalleur posé par l'installateur NSIS à côté de l'exécutable.
fn uninstaller() -> Option<std::path::PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let path = exe.parent()?.join("uninstall.exe");
    path.is_file().then_some(path)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UninstallInfo {
    /// `false` : version de développement ou installation .msi, on passe
    /// alors par « Applications installées » de Windows.
    pub has_uninstaller: bool,
}

#[tauri::command]
pub fn get_uninstall_info() -> UninstallInfo {
    UninstallInfo { has_uninstaller: uninstaller().is_some() }
}

/// Lance le désinstalleur Windows du Gaming Hub (il propose de supprimer
/// aussi les données : bibliothèque, profil, réglages), puis ferme le Hub
/// pour qu'il puisse remplacer ses fichiers. Les jeux ne sont jamais touchés.
#[tauri::command(async)]
pub fn run_uninstaller(app: AppHandle) -> AppResult<()> {
    let Some(path) = uninstaller() else {
        // Pas de désinstalleur à côté de l'exe : page des applications de Windows.
        return crate::launcher::shell_open("ms-settings:appsfeatures")
            .map_err(|e| AppError::msg(format!("Impossible d'ouvrir les paramètres de Windows ({e}).")));
    };
    std::process::Command::new(&path)
        .spawn()
        .map_err(|e| AppError::msg(format!("Impossible de lancer le désinstalleur ({e}).")))?;
    // Laisse au désinstalleur le temps de s'afficher avant de fermer le Hub.
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(600));
        app.exit(0);
    });
    Ok(())
}

/// Commande inscrite : `"C:\…\gaming-hub.exe" --autostart`.
fn expected_command() -> String {
    let exe = std::env::current_exe().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
    format!("\"{exe}\" {AUTOSTART_ARG}")
}

#[cfg(windows)]
fn registered_command() -> Option<String> {
    use winreg::enums::HKEY_CURRENT_USER;
    let key = winreg::RegKey::predef(HKEY_CURRENT_USER).open_subkey(RUN_KEY).ok()?;
    key.get_value(RUN_VALUE).ok()
}

#[cfg(windows)]
fn write_registration(enabled: bool) -> AppResult<()> {
    use winreg::enums::{HKEY_CURRENT_USER, KEY_SET_VALUE};
    let key = winreg::RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey_with_flags(RUN_KEY, KEY_SET_VALUE)
        .map_err(|e| AppError::msg(format!("Registre inaccessible ({e}).")))?;
    let result = if enabled {
        key.set_value(RUN_VALUE, &expected_command())
    } else {
        match key.delete_value(RUN_VALUE) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            other => other,
        }
    };
    result.map_err(|e| AppError::msg(format!("Impossible de modifier le démarrage ({e}).")))
}

#[cfg(not(windows))]
fn registered_command() -> Option<String> {
    None
}

#[cfg(not(windows))]
fn write_registration(_enabled: bool) -> AppResult<()> {
    Err(AppError::msg("Disponible uniquement sous Windows."))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn first_run_of_each_version_is_detected_once() {
        let path = std::env::temp_dir().join(format!("gaming-hub-startup-{}.db", std::process::id()));
        let _ = std::fs::remove_file(&path);
        let conn = db::open(&path).unwrap();
        // Hub antérieur au réglage : considéré comme tout juste mis à jour.
        assert!(first_run_of_version(&conn, "0.2.54"));
        assert!(!first_run_of_version(&conn, "0.2.54"));
        // Mise à jour suivante : une seule fois encore.
        assert!(first_run_of_version(&conn, "0.2.55"));
        assert!(!first_run_of_version(&conn, "0.2.55"));
        drop(conn);
        let _ = std::fs::remove_file(path);
    }
}
