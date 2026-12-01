use std::collections::HashMap;
use std::env;
use std::fs;
use std::path::PathBuf;

use base64::Engine;
use serde_json::Value;

use crate::models::{DetectedGame, Platform};

pub fn scan() -> Vec<DetectedGame> {
    let data = env::var_os("PROGRAMDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("C:\\ProgramData"))
        .join("Epic\\EpicGamesLauncher\\Data");

    let manifests = data.join("Manifests");
    let artwork = fs::read_to_string(data.join("Catalog\\catcache.bin"))
        .ok()
        .and_then(|content| parse_catalog(&content))
        .unwrap_or_default();

    // Pendant une mise à jour, Epic déplace le manifest du jeu dans
    // `Manifests\Pending` : le jeu reste installé, et le launcher reprend la
    // mise à jour au prochain lancement.
    let mut games: Vec<DetectedGame> = Vec::new();
    for (dir, pending) in [(manifests.clone(), false), (manifests.join("Pending"), true)] {
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            if !entry.path().extension().is_some_and(|ext| ext == "item") {
                continue;
            }
            let Some(game) = fs::read_to_string(entry.path())
                .ok()
                .and_then(|content| serde_json::from_str(&content).ok())
                .and_then(|item| parse_manifest(&item, &artwork, pending))
            else {
                continue;
            };
            if !games.iter().any(|known| known.platform_id == game.platform_id) {
                games.push(game);
            }
        }
    }
    games
}

#[derive(Default)]
struct CatalogArt {
    cover: Option<String>,
    backdrop: Option<String>,
}

/// Le launcher Epic garde son catalogue en cache local (JSON encodé en base64),
/// avec pour chaque jeu l'adresse de ses visuels officiels. Clé : CatalogItemId.
fn parse_catalog(content: &str) -> Option<HashMap<String, CatalogArt>> {
    let json = base64::engine::general_purpose::STANDARD
        .decode(content.trim())
        .ok()?;
    let items: Vec<Value> = serde_json::from_slice(&json).ok()?;

    let mut catalog = HashMap::new();
    for item in &items {
        let Some(id) = item.get("id").and_then(Value::as_str) else {
            continue;
        };
        let image = |kind: &str| {
            item.get("keyImages")?
                .as_array()?
                .iter()
                .find(|image| image.get("type").and_then(Value::as_str) == Some(kind))?
                .get("url")?
                .as_str()
                .map(str::to_string)
        };
        let art = CatalogArt {
            cover: image("DieselGameBoxTall"),
            backdrop: image("DieselGameBox"),
        };
        if art.cover.is_some() || art.backdrop.is_some() {
            catalog.insert(id.to_string(), art);
        }
    }
    Some(catalog)
}

/// `pending` : manifest d'une mise à jour en cours (voir `scan`).
fn parse_manifest(
    item: &Value,
    artwork: &HashMap<String, CatalogArt>,
    pending: bool,
) -> Option<DetectedGame> {
    let text = |key: &str| item.get(key).and_then(Value::as_str).filter(|s| !s.is_empty());

    let app_name = text("AppName")?;
    let title = text("DisplayName")?;
    let install_path = PathBuf::from(text("InstallLocation")?);

    // DLC et contenus additionnels : rattachés à un autre jeu principal.
    if text("MainGameAppName").is_some_and(|main| main != app_name) {
        return None;
    }
    let incomplete = item.get("bIsIncompleteInstall").and_then(Value::as_bool) == Some(true);
    // Les manifests couvrent aussi Unreal Engine et ses plugins.
    if let Some(categories) = item.get("AppCategories").and_then(Value::as_array) {
        if !categories.iter().any(|c| c.as_str() == Some("games")) {
            return None;
        }
    }
    if !install_path.is_dir() {
        return None;
    }

    let launch_uri = match (text("CatalogNamespace"), text("CatalogItemId")) {
        (Some(namespace), Some(item_id)) => format!(
            "com.epicgames.launcher://apps/{namespace}%3A{item_id}%3A{app_name}?action=launch&silent=true"
        ),
        _ => format!("com.epicgames.launcher://apps/{app_name}?action=launch&silent=true"),
    };
    let art = text("CatalogItemId").and_then(|item_id| artwork.get(item_id));
    let executable = text("LaunchExecutable")
        .map(|exe| install_path.join(exe))
        .filter(|exe| exe.is_file());
    // Installation incomplète : on ne garde que les jeux déjà présents sur le
    // disque (mise à jour en cours), pas une première installation inachevée.
    if incomplete && executable.is_none() {
        return None;
    }
    // La version du manifest est celle visée par la mise à jour, pas encore
    // installée : on ne la rapporte pas (la dernière connue est conservée).
    let unfinished = incomplete || pending;

    Some(DetectedGame {
        platform: Platform::Epic,
        platform_id: app_name.to_string(),
        title: title.to_string(),
        install_path: Some(install_path),
        executable,
        launch_uri: Some(launch_uri),
        cover_url: art.and_then(|a| a.cover.clone().or_else(|| a.backdrop.clone())),
        backdrop_url: art.and_then(|a| a.backdrop.clone().or_else(|| a.cover.clone())),
        size_bytes: item
            .get("InstallSize")
            .and_then(Value::as_u64)
            .filter(|size| *size > 0),
        version: text("AppVersionString")
            .filter(|_| !unfinished)
            .map(readable_version),
        last_updated: None,
    })
}

/// "++Fortnite+Release-43.00-CL-59596594-Windows" → "43.00",
/// "++Prime+Update60.1-CL-533021" → "Update60.1", "2609-591" inchangé.
pub(crate) fn readable_version(raw: &str) -> String {
    let without_branch = raw
        .strip_prefix("++")
        .and_then(|rest| rest.split_once('+').map(|(_, tail)| tail))
        .unwrap_or(raw);
    let without_changelist = without_branch
        .split("-CL-")
        .next()
        .unwrap_or(without_branch)
        .trim_end_matches("-Windows");
    let version = without_changelist
        .strip_prefix("Release-")
        .unwrap_or(without_changelist);
    if version.is_empty() { raw.to_string() } else { version.to_string() }
}

#[cfg(test)]
mod tests {
    use super::readable_version;

    #[test]
    fn simplifies_epic_build_strings() {
        assert_eq!(readable_version("++Fortnite+Release-43.00-CL-59596594-Windows"), "43.00");
        assert_eq!(readable_version("++Prime+Update60.1-CL-533021"), "Update60.1");
        assert_eq!(readable_version("2609-591"), "2609-591");
    }

    #[test]
    fn keeps_games_whose_update_is_pending() {
        let dir = std::env::temp_dir().join(format!("gaming-hub-epic-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("bin")).unwrap();
        std::fs::write(dir.join("bin").join("Game.exe"), b"").unwrap();
        let manifest = |exe: &str| {
            serde_json::json!({
                "AppName": "Game",
                "DisplayName": "Game",
                "InstallLocation": dir.to_string_lossy(),
                "LaunchExecutable": exe,
                "AppVersionString": "++Game+Release-2.00-CL-1-Windows",
                "bIsIncompleteInstall": true,
                "AppCategories": ["games"]
            })
        };
        let none = std::collections::HashMap::new();

        // Mise à jour en cours : jeu gardé, sans la version visée.
        let game = super::parse_manifest(&manifest("bin/Game.exe"), &none, true).unwrap();
        assert_eq!(game.version, None);
        // Première installation inachevée (pas d'exécutable) : écartée.
        assert!(super::parse_manifest(&manifest("bin/Missing.exe"), &none, true).is_none());
        let _ = std::fs::remove_dir_all(dir);
    }

    /// Jeux Epic de cette machine : cargo test live_epic -- --ignored --nocapture
    #[test]
    #[ignore]
    fn live_epic() {
        for game in super::scan() {
            println!("{} | {:?} | {:?}", game.title, game.version, game.install_path);
        }
    }
}
