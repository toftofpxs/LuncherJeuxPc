//! Gaming Hub – backend.
//!
//! - `scanners` : détection des jeux installés (accès système, lecture seule)
//! - `db`       : stockage local SQLite
//! - `metadata` : récupération des métadonnées / artworks
//! - `launcher` : lancement des jeux
//! - `replay`   : Instant Replay (capture rétroactive, clips)
//! - `store`    : Gaming Hub Store (catalogue, prix, wishlist)
//! - `haptics`  : retour haptique de la manette dans l'interface (XInput)
//! - `perf`     : Game Performance Analyzer (collecte, analyse, recommandations)
//! - `quickmenu`: Quick Menu (touche PS / Xbox, raccourci), par-dessus les jeux
//! - `controller`: centre de configuration des manettes (profils, remapping)
//! - `commands` : API exposée à l'interface React

mod commands;
mod controller;
mod customization;
mod db;
mod error;
mod haptics;
mod launcher;
mod metadata;
mod models;
mod mods;
mod msstore;
mod news;
mod notifications;
mod perf;
mod quickmenu;
pub(crate) mod replay;
mod scanners;
mod social;
mod sizes;
mod startup;
mod store;
mod system;
mod tracker;
mod hub_update;
mod updates;
mod wrapped;

use std::collections::HashMap;
use std::sync::atomic::AtomicBool;
use std::sync::Mutex;
use std::time::Instant;

use tauri::Manager;

pub struct AppState {
    pub db: Mutex<rusqlite::Connection>,
    /// Dernier lancement par jeu, pour bloquer les doubles lancements.
    pub launches: Mutex<HashMap<String, Instant>>,
    pub metadata_running: AtomicBool,
    pub sizes_running: AtomicBool,
    /// Jeux dont le temps de jeu est en cours de mesure.
    pub tracking: Mutex<HashMap<String, system::Tracked>>,
    /// Relevés de la page Performances.
    pub monitor: Mutex<system::Monitor>,
    /// Question de démarrage ouverte depuis les Paramètres (« Non » ne
    /// ferme alors pas l'application).
    pub prompt_is_test: AtomicBool,
}

pub fn run() {
    tauri::Builder::default()
        // Un seul Hub à la fois : le relancer ramène la fenêtre existante
        // (deux instances se disputeraient la base de données).
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            let app = app.clone();
            // Hors du fil de l'événement : y créer une fenêtre bloquerait (WebView2).
            std::thread::spawn(move || startup::bring_to_front(&app));
        }))
        .plugin(tauri_plugin_dialog::init())
        // Mises à jour publiées sur GitHub (voir .github/workflows/release.yml).
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            // Plantage du Hub : reprendre un jeu mis en pause par le Quick Menu.
            let previous_hook = std::panic::take_hook();
            std::panic::set_hook(Box::new(move |info| {
                quickmenu::shutdown();
                previous_hook(info);
            }));
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let conn = db::open(&dir.join("library.db"))?;
            app.manage(AppState {
                db: Mutex::new(conn),
                launches: Mutex::new(HashMap::new()),
                metadata_running: AtomicBool::new(false),
                sizes_running: AtomicBool::new(false),
                tracking: Mutex::new(HashMap::new()),
                monitor: Mutex::new(system::Monitor::default()),
                prompt_is_test: AtomicBool::new(false),
            });
            // Instant Replay : fils de capture, raccourci et manette.
            replay::init(app.handle());
            perf::init(app.handle());
            // FPS mesurés automatiquement (PresentMon installé si besoin,
            // jeux lancés hors du Hub analysés aussi).
            perf::watch(app.handle().clone());
            // Temps de jeu des jeux lancés hors du Hub.
            tracker::spawn_discovery(app.handle().clone());
            // Nouvelles versions du Hub, signalées par une notification.
            hub_update::spawn(app.handle().clone());
            // Quick Menu : raccourci, manettes, fenêtre préparée.
            quickmenu::init(app.handle());
            // Manettes : profils et remapping (inactif tant qu'il n'est pas activé).
            controller::init(app.handle());
            // Ouverture de session Windows : d'abord la petite question.
            // Juste après une mise à jour, toujours le Hub (l'installateur le
            // relance avec `--autostart` s'il avait démarré avec Windows).
            let ask = {
                let state = app.state::<AppState>();
                let conn = state.db.lock().unwrap();
                let version = app.package_info().version.to_string();
                let just_updated = startup::first_run_of_version(&conn, &version);
                startup::launched_at_login() && !just_updated && startup::should_ask(&conn)
            };
            if ask {
                startup::open_prompt(app.handle(), false)?;
            } else {
                startup::open_main(app.handle())?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            haptics::pad_rumble,
            commands::get_games,
            commands::scan_library,
            commands::get_running_games,
            commands::launch_game,
            commands::set_favorite,
            commands::add_custom_game,
            commands::remove_game,
            commands::get_game_news,
            commands::get_game_sessions,
            commands::get_recent_sessions,
            wrapped::wrapped_history,
            wrapped::list_screenshots,
            commands::open_external,
            commands::open_install_folder,
            commands::get_setting,
            commands::save_setting,
            commands::import_profile_image,
            customization::import_media,
            customization::delete_media,
            customization::list_media,
            customization::read_image_bytes,
            customization::export_config,
            customization::save_chat_image,
            customization::import_config,
            customization::quit_app,
            commands::get_hidden_games,
            commands::set_game_hidden,
            commands::set_game_playtime,
            mods::mods_tools,
            mods::mods_launch_tool,
            mods::mods_assetto_content,
            mods::mods_beamng_content,
            mods::mods_beamng_set_active,
            mods::mods_fivem_info,
            mods::mods_fivem_connect,
            mods::mods_fivem_clear_cache,
            mods::mods_open_folder,
            commands::clear_activity_history,
            commands::reset_hub_statistics,
            commands::get_data_folder,
            commands::open_data_folder,
            commands::get_system_snapshot,
            commands::get_disks,
            commands::get_notifications,
            commands::mark_notifications_read,
            commands::clear_notifications,
            social::push_social_notification,
            social::get_social_toast,
            social::open_social_target,
            social::prewarm_social_toast,
            social::steam_local_account,
            social::join_steam_session,
            updates::get_update_states,
            updates::check_game_update,
            updates::request_game_update,
            updates::notify_updates_finished,
            startup::autostart_answer,
            startup::test_autostart_prompt,
            startup::get_autostart,
            startup::set_autostart,
            startup::get_uninstall_info,
            startup::run_uninstaller,
            replay::get_replay_config,
            replay::set_replay_config,
            replay::get_replay_status,
            replay::save_replay_clip,
            replay::toggle_replay_buffer,
            replay::install_ffmpeg,
            replay::open_replay_folder,
            replay::get_replay_toast,
            replay::gallery::list_clip_files,
            replay::gallery::open_clip_file,
            replay::gallery::reveal_clip_file,
            replay::gallery::delete_clip_file,
            store::store_home,
            store::store_facets,
            store::store_search,
            store::store_details,
            store::store_games,
            store::store_wishlist,
            store::store_wishlist_add,
            store::store_wishlist_remove,
            store::store_wishlist_set_target,
            perf::perf_status,
            perf::perf_start,
            perf::perf_stop,
            perf::perf_sessions,
            perf::perf_report,
            perf::perf_delete_session,
            perf::perf_clear_history,
            perf::perf_hardware,
            perf::perf_tools,
            perf::perf_install_presentmon,
            perf::perf_grant_fps_access,
            perf::perf_advice,
            perf::perf_apply_optimizations,
            perf::perf_restore_optimization,
            perf::perf_ignore_advice,
            perf::perf_optimizations,
            quickmenu::quick_menu_context,
            quickmenu::quick_menu_status,
            quickmenu::get_quick_menu_config,
            quickmenu::set_quick_menu_config,
            quickmenu::quick_menu_set_section,
            quickmenu::quick_menu_toggle,
            quickmenu::quick_menu_close,
            quickmenu::quick_menu_focus_game,
            quickmenu::quick_menu_close_game,
            quickmenu::quick_menu_hub,
            quickmenu::quick_menu_open_system,
            quickmenu::quick_menu_media,
            quickmenu::quick_menu_media_control,
            quickmenu::quick_menu_audio,
            quickmenu::quick_menu_set_volume,
            quickmenu::quick_menu_power,
            quickmenu::quick_menu_set_power,
            quickmenu::quick_menu_devices,
            quickmenu::quick_menu_downloads,
            controller::controller_status,
            controller::controller_live,
            controller::controller_set_preview,
            controller::controller_pin_device,
            controller::controller_get_config,
            controller::controller_set_config,
            controller::controller_list_profiles,
            controller::controller_save_profile,
            controller::controller_delete_profile,
            controller::controller_duplicate_profile,
            controller::controller_export_profile,
            controller::controller_import_profile,
        ])
        .build(tauri::generate_context!())
        .expect("erreur au démarrage de Gaming Hub")
        .run(|_, event| {
            // Un jeu mis en pause par le Quick Menu reprend toujours.
            if let tauri::RunEvent::Exit = event {
                quickmenu::shutdown();
            }
        });
}
