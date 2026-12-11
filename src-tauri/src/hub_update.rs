//! Mises à jour du Gaming Hub lui-même. Les versions sont publiées sur GitHub
//! (`.github/workflows/release.yml`) ; le Hub les cherche peu après son
//! démarrage puis toutes les 6 h, et signale chaque nouvelle version par une
//! notification (une seule par version). L'installation se fait depuis
//! Paramètres › Mises à jour du Hub (plugin `updater`, signature vérifiée).

use std::thread;
use std::time::Duration;

use tauri::{AppHandle, Manager};
use tauri_plugin_updater::UpdaterExt;

use crate::db::{self, NewNotification};
use crate::{notifications, AppState};

const FIRST_CHECK: Duration = Duration::from_secs(15);
const CHECK_EVERY: Duration = Duration::from_secs(6 * 60 * 60);

/// Réglage « Rechercher automatiquement » (Paramètres), activé par défaut.
fn auto_check_enabled(app: &AppHandle) -> bool {
    let state = app.state::<AppState>();
    let conn = state.db.lock().unwrap();
    db::get_setting(&conn, "preferences")
        .ok()
        .flatten()
        .and_then(|json| serde_json::from_str::<serde_json::Value>(&json).ok())
        .and_then(|preferences| preferences["hubUpdateCheck"].as_bool())
        .unwrap_or(true)
}

/// Cherche une nouvelle version ; `Some(version)` si elle existe.
fn find_update(app: &AppHandle) -> Option<(String, Option<String>)> {
    let updater = app.updater().ok()?;
    // Hors ligne ou GitHub injoignable : simplement rien cette fois-ci.
    let update = tauri::async_runtime::block_on(updater.check()).ok()??;
    Some((update.version.clone(), update.body.clone()))
}

pub fn spawn(app: AppHandle) {
    // Version de développement : pas de release à comparer.
    if cfg!(debug_assertions) {
        return;
    }
    thread::spawn(move || {
        thread::sleep(FIRST_CHECK);
        loop {
            if auto_check_enabled(&app) {
                if let Some((version, notes)) = find_update(&app) {
                    let state = app.state::<AppState>();
                    let conn = state.db.lock().unwrap();
                    // Notes de la release : la ligne « Modifications : … » du workflow.
                    let body = notes.and_then(|notes| {
                        notes
                            .lines()
                            .find_map(|line| line.trim().strip_prefix("Modifications :"))
                            .map(|text| text.trim().to_string())
                            .filter(|text| !text.is_empty())
                    });
                    notifications::push(
                        &app,
                        &conn,
                        &NewNotification {
                            kind: "hub_update",
                            title: format!("Gaming Hub {version} est disponible"),
                            body: Some(body.unwrap_or_else(|| {
                                "Ouvrez la notification pour l'installer : le Hub redémarre en quelques secondes.".into()
                            })),
                            game_id: None,
                            url: None,
                            dedupe: Some(format!("hub_update:{version}")),
                            created_at: None,
                        },
                    );
                }
            }
            thread::sleep(CHECK_EVERY);
        }
    });
}
