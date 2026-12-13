//! Commandes exposées à l'interface (appelées via `invoke`).

use std::path::Path;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Manager, State};

use crate::error::{AppError, AppResult};
use crate::models::Game;
use crate::models::Session;
use crate::news::{self, GameNews, NewsItem};
use crate::models::Notification;
use crate::system::{DiskInfo, Snapshot};
use crate::{db, launcher, metadata, notifications, scanners, sizes, system, tracker, AppState};

/// Délai pendant lequel un second lancement du même jeu est refusé.
const LAUNCH_COOLDOWN: Duration = Duration::from_secs(15);

#[tauri::command]
pub fn get_games(state: State<'_, AppState>) -> AppResult<Vec<Game>> {
    db::list_games(&state.db.lock().unwrap())
}

/// Scanne toutes les plateformes et met la bibliothèque à jour.
/// Exécutée hors du thread principal : le scan lit le disque et le registre.
#[tauri::command(async)]
pub fn scan_library(app: AppHandle, state: State<'_, AppState>) -> AppResult<Vec<Game>> {
    let mut detected = scanners::scan_all();
    let games = {
        let mut conn = state.db.lock().unwrap();
        // Un jeu ajouté à la main n'est pas repris une seconde fois depuis
        // la liste du logiciel de la carte graphique.
        let custom: Vec<Game> = db::list_games(&conn)?.into_iter().filter(|game| game.platform == "custom").collect();
        detected.retain(|found| {
            found.platform != crate::models::Platform::Other
                || !custom.iter().any(|game| {
                    scanners::normalize_title(&game.title) == found.platform_id
                        || game.install_path.as_deref().map(Path::new) == found.install_path.as_deref()
                })
        });
        let changes = db::sync_detected(&mut conn, &detected)?;
        notifications::library_changed(&app, &conn, &changes);
        for (appid, stats) in scanners::steam_stats() {
            db::save_platform_stats(&conn, &format!("steam:{appid}"), &stats)?;
        }
        let amd = scanners::amd::read();
        if !amd.is_empty() {
            for game in db::list_games(&conn)? {
                if let Some(stats) = scanners::amd::stats_for(&game, &amd) {
                    db::save_amd_stats(&conn, &game.id, &stats)?;
                }
            }
        }
        db::list_games(&conn)?
    };
    metadata::spawn_refresh(app.clone());
    notifications::spawn_news_check(app.clone());
    sizes::spawn(app);
    Ok(games)
}

/// Identifiants des jeux en cours d'exécution (processus dans leur dossier).
#[tauri::command(async)]
pub fn get_running_games(state: State<'_, AppState>) -> AppResult<Vec<String>> {
    let games = db::list_games(&state.db.lock().unwrap())?;
    Ok(tracker::running_ids(&games))
}

/// Hors du thread principal : ouvrir un launcher ne doit pas figer l'interface.
#[tauri::command(async)]
pub fn launch_game(app: AppHandle, state: State<'_, AppState>, id: String) -> AppResult<()> {
    let game = db::get_game(&state.db.lock().unwrap(), &id)?
        .ok_or_else(|| AppError::msg("Jeu introuvable dans la bibliothèque."))?;

    let mut launches = state.launches.lock().unwrap();
    if launches
        .get(&id)
        .is_some_and(|last| last.elapsed() < LAUNCH_COOLDOWN)
    {
        return Err(AppError::msg(format!(
            "{} est déjà en cours de lancement.",
            game.title
        )));
    }

    // Lancement par l'outil choisi (Content Manager, BeamMP), sinon habituel.
    if !crate::mods::launch_override(&state.db.lock().unwrap(), &game)? {
        launcher::launch(&game)?;
    }
    launches.insert(id.clone(), Instant::now());
    let session = db::record_launch(&state.db.lock().unwrap(), &id)?;
    // Mesure la durée de la session (et le temps de jeu hors Steam / AMD).
    // Analyse des performances de la session (si activée).
    crate::perf::on_launch(&app, &game);
    tracker::track(app, game, session);
    Ok(())
}

#[tauri::command]
pub fn set_favorite(state: State<'_, AppState>, id: String, favorite: bool) -> AppResult<()> {
    db::set_favorite(&state.db.lock().unwrap(), &id, favorite)
}

/// Ajoute un jeu indépendant à partir de son exécutable.
#[tauri::command]
pub fn add_custom_game(state: State<'_, AppState>, path: String) -> AppResult<Vec<Game>> {
    let exe = Path::new(&path);
    let is_exe = exe
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("exe"));
    if !is_exe || !exe.is_file() {
        return Err(AppError::msg("Le fichier choisi n'est pas un exécutable (.exe)."));
    }
    let title = exe
        .file_stem()
        .map(|stem| stem.to_string_lossy().into_owned())
        .ok_or_else(|| AppError::msg("Nom de fichier invalide."))?;
    let install_path = exe
        .parent()
        .map(|dir| dir.to_string_lossy().into_owned())
        .unwrap_or_default();

    let conn = state.db.lock().unwrap();
    let id = format!("custom:{}", path.to_lowercase());
    db::insert_custom(&conn, &id, &title, &path, &install_path)?;
    db::list_games(&conn)
}

/// Retire un jeu ajouté à la main (les jeux détectés reviennent au scan suivant).
#[tauri::command]
pub fn remove_game(state: State<'_, AppState>, id: String) -> AppResult<Vec<Game>> {
    let conn = state.db.lock().unwrap();
    if db::delete_custom(&conn, &id)? == 0 {
        return Err(AppError::msg(
            "Seuls les jeux ajoutés manuellement peuvent être retirés.",
        ));
    }
    db::list_games(&conn)
}

/// Annonces officielles du jeu sur Steam (actualités et notes de patch).
/// Servies depuis le cache tant qu'il a moins de 3 h ; si Steam est
/// injoignable, le dernier cache est renvoyé marqué `stale`.
#[tauri::command(async)]
pub fn get_game_news(state: State<'_, AppState>, id: String) -> AppResult<GameNews> {
    let game = db::get_game(&state.db.lock().unwrap(), &id)?
        .ok_or_else(|| AppError::msg("Jeu introuvable dans la bibliothèque."))?;
    let appid = game
        .steam_app_id
        .clone()
        .or_else(|| (game.platform == "steam").then(|| game.platform_id.clone()));
    let Some(appid) = appid else {
        return Ok(GameNews { source: None, items: Vec::new(), fetched_at: None, stale: false });
    };
    news_for_appid(&state, &appid)
}

/// Actualités d'une fiche Steam, depuis le cache s'il est récent.
pub fn news_for_appid(state: &AppState, appid: &str) -> AppResult<GameNews> {
    let appid = appid.to_string();
    let cached = db::news_cache(&state.db.lock().unwrap(), &appid)?;
    let decode = |json: &str| serde_json::from_str::<Vec<NewsItem>>(json).unwrap_or_default();
    if let Some((fetched_at, json)) = &cached {
        if db::now() - fetched_at < news::CACHE_TTL_SECONDS {
            return Ok(GameNews {
                source: Some("Steam".into()),
                items: decode(json),
                fetched_at: Some(*fetched_at),
                stale: false,
            });
        }
    }

    match news::fetch(&appid) {
        Ok(items) => {
            let json = serde_json::to_string(&items).unwrap_or_else(|_| "[]".into());
            let fetched_at = db::save_news_cache(&state.db.lock().unwrap(), &appid, &json)?;
            Ok(GameNews { source: Some("Steam".into()), items, fetched_at: Some(fetched_at), stale: false })
        }
        Err(error) => match cached {
            Some((fetched_at, json)) => Ok(GameNews {
                source: Some("Steam".into()),
                items: decode(&json),
                fetched_at: Some(fetched_at),
                stale: true,
            }),
            None => Err(AppError::msg(format!(
                "Impossible de joindre Steam pour récupérer les actualités ({error})."
            ))),
        },
    }
}

/// Dernières sessions lancées depuis le Gaming Hub.
#[tauri::command]
pub fn get_game_sessions(state: State<'_, AppState>, id: String) -> AppResult<Vec<Session>> {
    db::list_sessions(&state.db.lock().unwrap(), &id, 30)
}

/// Ouvre un lien web dans le navigateur par défaut.
#[tauri::command]
pub fn open_external(url: String) -> AppResult<()> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err(AppError::msg("Seuls les liens web peuvent être ouverts."));
    }
    launcher::shell_open(&url).map_err(|e| AppError::msg(format!("Impossible d'ouvrir le lien ({e}).")))
}

/// Ouvre le dossier d'installation d'un jeu dans l'Explorateur.
#[tauri::command]
pub fn open_install_folder(state: State<'_, AppState>, id: String) -> AppResult<()> {
    let game = db::get_game(&state.db.lock().unwrap(), &id)?
        .ok_or_else(|| AppError::msg("Jeu introuvable dans la bibliothèque."))?;
    let dir = game
        .install_path
        .filter(|dir| Path::new(dir).is_dir())
        .ok_or_else(|| AppError::msg("Dossier d'installation introuvable."))?;
    launcher::shell_open(&dir).map_err(|e| AppError::msg(format!("Impossible d'ouvrir le dossier ({e}).")))
}

/* ---------------------------------------------------------------------- */
/* Paramètres et profil                                                   */
/* ---------------------------------------------------------------------- */

/// Seules ces clés de la table `settings` sont accessibles à l'interface.
const SETTING_KEYS: [&str; 5] = ["preferences", "profile", "atmospheres", "presets", "palettes"];

fn check_setting_key(key: &str) -> AppResult<()> {
    if SETTING_KEYS.contains(&key) {
        Ok(())
    } else {
        Err(AppError::msg(format!("Paramètre inconnu : {key}")))
    }
}

/// Valeur JSON d'un paramètre, ou `null` s'il n'a jamais été enregistré.
#[tauri::command]
pub fn get_setting(state: State<'_, AppState>, key: String) -> AppResult<serde_json::Value> {
    check_setting_key(&key)?;
    let raw = db::get_setting(&state.db.lock().unwrap(), &key)?;
    Ok(raw
        .and_then(|json| serde_json::from_str(&json).ok())
        .unwrap_or(serde_json::Value::Null))
}

#[tauri::command]
pub fn save_setting(state: State<'_, AppState>, key: String, value: serde_json::Value) -> AppResult<()> {
    check_setting_key(&key)?;
    let conn = state.db.lock().unwrap();
    if value.is_null() {
        db::delete_setting(&conn, &key)
    } else {
        db::save_setting(&conn, &key, &value.to_string())
    }
}

const IMAGE_EXTENSIONS: [&str; 5] = ["png", "jpg", "jpeg", "webp", "gif"];
const MAX_IMAGE_BYTES: u64 = 20 * 1024 * 1024;

/// Copie une image choisie par l'utilisateur (avatar ou bannière) dans le
/// dossier de l'application et renvoie son nouveau chemin. Le nom change à
/// chaque import pour que l'interface n'affiche pas l'ancienne en cache ;
/// les anciennes versions sont supprimées.
#[tauri::command]
pub fn import_profile_image(app: AppHandle, kind: String, path: String) -> AppResult<String> {
    if kind != "avatar" && kind != "banner" {
        return Err(AppError::msg("Type d'image inconnu."));
    }
    let source = Path::new(&path);
    let extension = source
        .extension()
        .map(|ext| ext.to_string_lossy().to_lowercase())
        .filter(|ext| IMAGE_EXTENSIONS.contains(&ext.as_str()))
        .ok_or_else(|| AppError::msg("Formats acceptés : PNG, JPG, WEBP ou GIF."))?;
    let size = std::fs::metadata(source)?.len();
    if size > MAX_IMAGE_BYTES {
        return Err(AppError::msg("Image trop lourde (20 Mo maximum)."));
    }

    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| AppError::msg(e.to_string()))?
        .join("profile");
    std::fs::create_dir_all(&dir)?;
    for entry in std::fs::read_dir(&dir)?.flatten() {
        if entry.file_name().to_string_lossy().starts_with(&format!("{kind}-")) {
            let _ = std::fs::remove_file(entry.path());
        }
    }
    let target = dir.join(format!("{kind}-{}.{extension}", db::now()));
    std::fs::copy(source, &target)?;
    Ok(target.to_string_lossy().into_owned())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HiddenGame {
    id: String,
    title: String,
    platform: String,
}

#[tauri::command]
pub fn get_hidden_games(state: State<'_, AppState>) -> AppResult<Vec<HiddenGame>> {
    Ok(db::list_hidden(&state.db.lock().unwrap())?
        .into_iter()
        .map(|(id, title, platform)| HiddenGame { id, title, platform })
        .collect())
}

/// Masque ou réaffiche un jeu sans le désinstaller ; renvoie la bibliothèque.
#[tauri::command]
pub fn set_game_hidden(state: State<'_, AppState>, id: String, hidden: bool) -> AppResult<Vec<Game>> {
    let conn = state.db.lock().unwrap();
    db::set_hidden(&conn, &id, hidden)?;
    db::list_games(&conn)
}

#[tauri::command]
pub fn clear_activity_history(state: State<'_, AppState>) -> AppResult<()> {
    db::clear_sessions(&state.db.lock().unwrap())
}

#[tauri::command]
pub fn reset_hub_statistics(state: State<'_, AppState>) -> AppResult<Vec<Game>> {
    let conn = state.db.lock().unwrap();
    db::reset_hub_statistics(&conn)?;
    db::list_games(&conn)
}

/// Dossier où l'application garde ses données (base, images du profil).
#[tauri::command]
pub fn get_data_folder(app: AppHandle) -> AppResult<String> {
    app.path()
        .app_data_dir()
        .map(|dir| dir.to_string_lossy().into_owned())
        .map_err(|e| AppError::msg(e.to_string()))
}

#[tauri::command]
pub fn open_data_folder(app: AppHandle) -> AppResult<()> {
    let dir = get_data_folder(app)?;
    launcher::shell_open(&dir).map_err(|e| AppError::msg(format!("Impossible d'ouvrir le dossier ({e}).")))
}

/* ------------------------------------------------------------------ */
/* Phase 3 : performances, stockage, notifications                     */
/* ------------------------------------------------------------------ */

/// Relevé du système pour la page Performances (appelé chaque seconde
/// tant que la page est ouverte).
#[tauri::command(async)]
pub fn get_system_snapshot(state: State<'_, AppState>) -> Snapshot {
    let tracked = state.tracking.lock().unwrap();
    state.monitor.lock().unwrap().snapshot(&tracked)
}

#[tauri::command(async)]
pub fn get_disks() -> Vec<DiskInfo> {
    system::disks()
}

#[tauri::command]
pub fn get_notifications(state: State<'_, AppState>) -> AppResult<Vec<Notification>> {
    db::list_notifications(&state.db.lock().unwrap())
}

/// `id` absent : toutes les notifications sont marquées comme lues.
#[tauri::command]
pub fn mark_notifications_read(state: State<'_, AppState>, id: Option<i64>) -> AppResult<()> {
    db::mark_notifications_read(&state.db.lock().unwrap(), id)
}

/// Événement du compte en ligne (message reçu, demande d'ami), signalé par
/// l'interface. `target` : écran à ouvrir (« messages/<id> », « requests »).
/// `dedupe` : une seule notification par événement. `false` si déjà là.
#[tauri::command]
pub fn push_social_notification(
    app: AppHandle,
    state: State<'_, AppState>,
    title: String,
    body: Option<String>,
    target: String,
    dedupe: String,
) -> AppResult<bool> {
    let clip = |text: &str, max: usize| text.chars().take(max).collect::<String>();
    let notification = db::NewNotification {
        kind: "social",
        title: clip(&title, 120),
        body: body.map(|body| clip(&body, 200)),
        game_id: None,
        url: Some(format!("hub:{}", clip(&target, 80))),
        dedupe: Some(format!("social:{}", clip(&dedupe, 120))),
        created_at: None,
    };
    Ok(notifications::push(&app, &state.db.lock().unwrap(), &notification))
}

#[tauri::command]
pub fn clear_notifications(state: State<'_, AppState>) -> AppResult<()> {
    db::clear_notifications(&state.db.lock().unwrap())
}

/// Corrige le temps de jeu total d'un jeu, pour les plateformes qui ne le
/// laissent pas lire sur le PC (Epic Games). `minutes` absent : retour au
/// calcul automatique.
#[tauri::command]
pub fn set_game_playtime(state: State<'_, AppState>, id: String, minutes: Option<i64>) -> AppResult<Vec<Game>> {
    if minutes.is_some_and(|m| !(0..=10_000_000).contains(&m)) {
        return Err(AppError::msg("Temps de jeu invalide."));
    }
    let conn = state.db.lock().unwrap();
    db::get_game(&conn, &id)?.ok_or_else(|| AppError::msg("Jeu introuvable dans la bibliothèque."))?;
    db::set_manual_playtime(&conn, &id, minutes)?;
    db::list_games(&conn)
}
