//! Centre de notifications. Chaque notification correspond à un événement
//! réellement observé : jeu détecté par une analyse, version installée qui
//! change, annonce officielle publiée sur Steam, session de jeu terminée.

use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::Duration;

use rusqlite::Connection;
use tauri::{AppHandle, Emitter, Manager};

use crate::db::{self, LibraryChange, NewNotification};
use crate::models::Game;
use crate::{commands, AppState};

pub const NOTIFICATIONS_UPDATED: &str = "notifications-updated";

/// Jeux dont les annonces sont vérifiées après chaque analyse.
const NEWS_WATCH_LIMIT: i64 = 8;
/// Annonces signalées au plus par jeu et par vérification.
const NEWS_PER_GAME: usize = 3;
const REQUEST_INTERVAL: Duration = Duration::from_millis(1200);

static NEWS_CHECK_RUNNING: AtomicBool = AtomicBool::new(false);

pub fn push(app: &AppHandle, conn: &Connection, notification: &NewNotification) -> bool {
    let added = db::add_notification(conn, notification).unwrap_or(false);
    if added {
        let _ = app.emit(NOTIFICATIONS_UPDATED, ());
    }
    added
}

/// Jeux détectés et mises à jour installées depuis l'analyse précédente.
pub fn library_changed(app: &AppHandle, conn: &Connection, changes: &[LibraryChange]) {
    for change in changes {
        let notification = match change {
            LibraryChange::Added { id, title } => NewNotification {
                kind: "new_game",
                title: format!("Nouveau jeu détecté : {title}"),
                body: Some("Il a été ajouté à votre bibliothèque.".into()),
                game_id: Some(id.clone()),
                url: None,
                dedupe: Some(format!("new:{id}")),
                created_at: None,
            },
            LibraryChange::Updated { id, title, from, to } => NewNotification {
                kind: "update",
                title: format!("{title} a été mis à jour"),
                body: Some(format!("Version {from} → {to}")),
                game_id: Some(id.clone()),
                url: None,
                dedupe: Some(format!("update:{id}:{to}")),
                created_at: None,
            },
        };
        push(app, conn, &notification);
    }
}

pub fn session_ended(app: &AppHandle, game: &Game, seconds: i64) {
    let minutes = seconds / 60;
    let duration = match (minutes / 60, minutes % 60) {
        (0, m) => format!("{m} min"),
        (h, 0) => format!("{h} h"),
        (h, m) => format!("{h} h {m:02}"),
    };
    let state = app.state::<AppState>();
    let conn = state.db.lock().unwrap();
    push(
        app,
        &conn,
        &NewNotification {
            kind: "session",
            title: format!("Session terminée : {}", game.title),
            body: Some(format!("{duration} de jeu mesurées par le Gaming Hub.")),
            game_id: Some(game.id.clone()),
            url: None,
            dedupe: None,
            created_at: None,
        },
    );
}

/// Vérifie en arrière-plan les annonces des jeux favoris ou joués
/// récemment. La première vérification d'un jeu ne fait que mémoriser la
/// dernière annonce : seules les suivantes sont signalées.
pub fn spawn_news_check(app: AppHandle) {
    if NEWS_CHECK_RUNNING.swap(true, Ordering::SeqCst) {
        return;
    }
    thread::spawn(move || {
        check_news(&app);
        NEWS_CHECK_RUNNING.store(false, Ordering::SeqCst);
    });
}

fn check_news(app: &AppHandle) {
    let state = app.state::<AppState>();
    let Ok(games) = db::games_to_watch_news(&state.db.lock().unwrap(), NEWS_WATCH_LIMIT) else {
        return;
    };
    for (index, (id, title, appid)) in games.iter().enumerate() {
        if index > 0 {
            thread::sleep(REQUEST_INTERVAL);
        }
        // Hors ligne : on réessaiera à la prochaine analyse.
        let Ok(news) = commands::news_for_appid(&state, appid) else {
            continue;
        };
        let Some(latest) = news.items.iter().map(|item| item.date).max() else {
            continue;
        };
        let conn = state.db.lock().unwrap();
        let seen = db::news_seen(&conn, appid).ok().flatten();
        if let Some(seen) = seen {
            let mut fresh: Vec<_> = news.items.iter().filter(|item| item.date > seen).collect();
            fresh.sort_by_key(|item| item.date);
            for item in fresh.iter().rev().take(NEWS_PER_GAME).rev() {
                push(
                    app,
                    &conn,
                    &NewNotification {
                        kind: if item.is_patch { "patch" } else { "news" },
                        title: if item.is_patch {
                            format!("Note de patch : {title}")
                        } else {
                            format!("Actualité : {title}")
                        },
                        body: Some(item.title.clone()),
                        game_id: Some(id.clone()),
                        url: Some(item.url.clone()),
                        dedupe: Some(format!("news:{appid}:{}", item.url)),
                        created_at: Some(item.date),
                    },
                );
            }
        }
        let _ = db::save_news_seen(&conn, appid, latest);
    }
}
