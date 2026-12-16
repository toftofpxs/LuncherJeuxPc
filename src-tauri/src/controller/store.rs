//! Profils de manette dans la base locale (table `controller_profiles`,
//! créée par la migration 16 de `db`) et réglages du moteur (table
//! `settings`, clé `controller_engine`).

use std::sync::atomic::{AtomicU32, Ordering};

use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};

use super::profile::{clean_name, Family, PadSettings, Profile, GLOBAL_ID};
use crate::db;
use crate::error::{AppError, AppResult};

const ENGINE_KEY: &str = "controller_engine";

/// Réglages du moteur de remapping.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct EngineConfig {
    /// Appliquer les profils dans les jeux (manette virtuelle).
    pub enabled: bool,
    /// Profil du jeu lancé appliqué automatiquement.
    pub auto_switch: bool,
    /// Profil utilisé hors des jeux qui ont le leur.
    pub default_profile_id: String,
    /// Manette PlayStation présentée comme une manette Xbox même avec un
    /// profil neutre (jeux qui ne lisent que XInput).
    pub emulate_playstation: bool,
    /// Vibrations du jeu renvoyées à la manette physique.
    pub forward_rumble: bool,
}

impl Default for EngineConfig {
    fn default() -> Self {
        EngineConfig {
            enabled: false,
            auto_switch: true,
            default_profile_id: GLOBAL_ID.into(),
            emulate_playstation: false,
            forward_rumble: true,
        }
    }
}

pub fn engine_config(conn: &Connection) -> EngineConfig {
    db::get_setting(conn, ENGINE_KEY)
        .ok()
        .flatten()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

pub fn save_engine_config(conn: &Connection, config: &EngineConfig) -> AppResult<()> {
    let text = serde_json::to_string(config).map_err(|error| AppError::msg(error.to_string()))?;
    db::save_setting(conn, ENGINE_KEY, &text)
}

const COLUMNS: &str = "id, name, game_id, family, favorite, settings, created_at, updated_at";

fn row_to_profile(row: &Row) -> rusqlite::Result<Profile> {
    let settings: String = row.get(5)?;
    let family: String = row.get(3)?;
    Ok(Profile {
        id: row.get(0)?,
        name: row.get(1)?,
        game_id: row.get(2)?,
        family: Family::parse(&family),
        favorite: row.get::<_, i64>(4)? != 0,
        // Réglages illisibles (version future, fichier abîmé) : profil neutre
        // plutôt qu'une erreur qui bloquerait toute la page.
        settings: serde_json::from_str::<PadSettings>(&settings).map(|s| s.sanitized()).unwrap_or_default(),
        created_at: row.get(6)?,
        updated_at: row.get(7)?,
    })
}

/// Le profil global existe toujours.
fn ensure_global(conn: &Connection) -> AppResult<()> {
    let global = Profile::global(db::now());
    conn.execute(
        "INSERT OR IGNORE INTO controller_profiles (id, name, game_id, family, favorite, settings, created_at, updated_at)
         VALUES (?1, ?2, NULL, 'any', 0, ?3, ?4, ?4)",
        params![global.id, global.name, serde_json::to_string(&global.settings).unwrap_or_default(), global.created_at],
    )?;
    Ok(())
}

pub fn list(conn: &Connection) -> AppResult<Vec<Profile>> {
    ensure_global(conn)?;
    let mut statement = conn.prepare(&format!(
        "SELECT {COLUMNS} FROM controller_profiles
         ORDER BY id != 'global', favorite DESC, name COLLATE NOCASE"
    ))?;
    let profiles = statement.query_map([], row_to_profile)?.collect::<Result<Vec<_>, _>>()?;
    Ok(profiles)
}

pub fn get(conn: &Connection, id: &str) -> AppResult<Option<Profile>> {
    ensure_global(conn)?;
    Ok(conn
        .query_row(&format!("SELECT {COLUMNS} FROM controller_profiles WHERE id = ?1"), [id], row_to_profile)
        .optional()?)
}

pub fn for_game(conn: &Connection, game_id: &str) -> AppResult<Option<Profile>> {
    Ok(conn
        .query_row(&format!("SELECT {COLUMNS} FROM controller_profiles WHERE game_id = ?1"), [game_id], row_to_profile)
        .optional()?)
}

static COUNTER: AtomicU32 = AtomicU32::new(0);

fn new_id() -> String {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("p-{nanos:x}-{}", COUNTER.fetch_add(1, Ordering::Relaxed))
}

/// Crée (identifiant vide) ou met à jour un profil. Associer un jeu le
/// retire du profil qui l'avait : un seul profil par jeu.
pub fn save(conn: &mut Connection, profile: Profile) -> AppResult<Profile> {
    ensure_global(conn)?;
    let now = db::now();
    let existing = if profile.id.is_empty() { None } else { get(conn, &profile.id)? };
    let is_global = profile.id == GLOBAL_ID;
    let saved = Profile {
        id: existing.as_ref().map(|p| p.id.clone()).unwrap_or_else(new_id),
        name: clean_name(&profile.name),
        // Le profil global s'applique partout : jamais lié à un jeu.
        game_id: if is_global { None } else { profile.game_id.filter(|id| !id.is_empty()) },
        family: profile.family,
        favorite: profile.favorite,
        created_at: existing.as_ref().map(|p| p.created_at).unwrap_or(now),
        updated_at: now,
        settings: profile.settings.sanitized(),
    };
    let settings = serde_json::to_string(&saved.settings).map_err(|error| AppError::msg(error.to_string()))?;
    let tx = conn.transaction()?;
    if let Some(game) = &saved.game_id {
        tx.execute(
            "UPDATE controller_profiles SET game_id = NULL, updated_at = ?2 WHERE game_id = ?1 AND id != ?3",
            params![game, now, saved.id],
        )?;
    }
    tx.execute(
        "INSERT INTO controller_profiles (id, name, game_id, family, favorite, settings, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(id) DO UPDATE SET name = ?2, game_id = ?3, family = ?4, favorite = ?5, settings = ?6, updated_at = ?8",
        params![
            saved.id,
            saved.name,
            saved.game_id,
            saved.family.as_str(),
            i64::from(saved.favorite),
            settings,
            saved.created_at,
            saved.updated_at
        ],
    )?;
    tx.commit()?;
    Ok(saved)
}

pub fn delete(conn: &Connection, id: &str) -> AppResult<()> {
    if id == GLOBAL_ID {
        return Err(AppError::msg("Le profil global ne peut pas être supprimé : réinitialisez-le plutôt."));
    }
    conn.execute("DELETE FROM controller_profiles WHERE id = ?1", [id])?;
    Ok(())
}

/// Copie d'un profil, sans jeu associé (un seul profil par jeu).
pub fn duplicate(conn: &mut Connection, id: &str, name: Option<String>) -> AppResult<Profile> {
    let source = get(conn, id)?.ok_or_else(|| AppError::msg("Profil introuvable."))?;
    let name = name.unwrap_or_else(|| format!("{} (copie)", source.name));
    save(conn, Profile { id: String::new(), name, game_id: None, favorite: false, ..source })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::controller::profile::Control;

    fn profile(name: &str, game: Option<&str>) -> Profile {
        Profile {
            id: String::new(),
            name: name.into(),
            game_id: game.map(Into::into),
            family: Family::Any,
            favorite: false,
            created_at: 0,
            updated_at: 0,
            settings: PadSettings::default(),
        }
    }

    #[test]
    fn global_profile_always_exists_and_cannot_be_deleted() {
        let conn = db::open_in_memory().unwrap();
        let all = list(&conn).unwrap();
        assert_eq!(all.len(), 1);
        assert_eq!(all[0].id, GLOBAL_ID);
        assert!(delete(&conn, GLOBAL_ID).is_err());
    }

    #[test]
    fn profiles_survive_a_round_trip() {
        let mut conn = db::open_in_memory().unwrap();
        let mut rocket = profile("Rocket League", Some("steam_252950"));
        rocket.settings.buttons.insert(Control::A, Control::B);
        rocket.settings.left_stick.inner_deadzone = 0.12;
        let saved = save(&mut conn, rocket).unwrap();
        assert!(!saved.id.is_empty());
        let loaded = for_game(&conn, "steam_252950").unwrap().unwrap();
        assert_eq!(loaded.settings.target(Control::A), Control::B);
        assert!((loaded.settings.left_stick.inner_deadzone - 0.12).abs() < 1e-6);
        // Mise à jour : même identifiant, date de création conservée.
        let renamed = save(&mut conn, Profile { name: "RL".into(), ..loaded.clone() }).unwrap();
        assert_eq!(renamed.id, loaded.id);
        assert_eq!(renamed.created_at, loaded.created_at);
        assert_eq!(list(&conn).unwrap().len(), 2);
    }

    #[test]
    fn one_profile_per_game() {
        let mut conn = db::open_in_memory().unwrap();
        let first = save(&mut conn, profile("Ancien", Some("gta5"))).unwrap();
        let second = save(&mut conn, profile("Nouveau", Some("gta5"))).unwrap();
        assert_eq!(for_game(&conn, "gta5").unwrap().unwrap().id, second.id);
        assert_eq!(get(&conn, &first.id).unwrap().unwrap().game_id, None);
    }

    #[test]
    fn duplicate_and_delete() {
        let mut conn = db::open_in_memory().unwrap();
        let elden = save(&mut conn, profile("Elden Ring", Some("elden"))).unwrap();
        let copy = duplicate(&mut conn, &elden.id, None).unwrap();
        assert_eq!(copy.name, "Elden Ring (copie)");
        assert_eq!(copy.game_id, None);
        assert_ne!(copy.id, elden.id);
        delete(&conn, &elden.id).unwrap();
        assert!(get(&conn, &elden.id).unwrap().is_none());
    }

    #[test]
    fn global_profile_is_never_tied_to_a_game() {
        let mut conn = db::open_in_memory().unwrap();
        let mut global = get(&conn, GLOBAL_ID).unwrap().unwrap();
        global.game_id = Some("gta5".into());
        assert_eq!(save(&mut conn, global).unwrap().game_id, None);
    }

    #[test]
    fn engine_config_defaults_to_off() {
        let conn = db::open_in_memory().unwrap();
        let config = engine_config(&conn);
        assert!(!config.enabled, "rien ne change pour qui n'a rien activé");
        save_engine_config(&conn, &EngineConfig { enabled: true, ..config }).unwrap();
        assert!(engine_config(&conn).enabled);
    }
}
