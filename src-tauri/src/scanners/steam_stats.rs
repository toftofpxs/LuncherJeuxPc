//! Temps de jeu et succès Steam, lus dans les fichiers locaux du client
//! (aucun compte ni clé d'API) :
//! - `userdata/<compte>/config/localconfig.vdf` : temps de jeu, dernière session
//! - `userdata/<compte>/config/librarycache/<appid>.json` : succès

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use serde_json::Value;

use super::steam::{quoted_tokens, steam_root};
use crate::models::{Achievement, Achievements, PlatformStats};

/// Statistiques par appid, pour le compte Steam utilisé le plus récemment.
pub fn scan() -> HashMap<String, PlatformStats> {
    let Some(config) = steam_root().and_then(|root| latest_user_config(&root)) else {
        return HashMap::new();
    };
    let mut stats = fs::read_to_string(config.join("localconfig.vdf"))
        .map(|content| parse_playtime(&content))
        .unwrap_or_default();

    if let Ok(entries) = fs::read_dir(config.join("librarycache")) {
        for entry in entries.flatten() {
            let path = entry.path();
            let Some(appid) = path.file_stem().map(|s| s.to_string_lossy().into_owned()) else {
                continue;
            };
            if !appid.chars().all(|c| c.is_ascii_digit()) {
                continue;
            }
            let achievements = fs::read_to_string(&path)
                .ok()
                .and_then(|content| parse_achievements(&content));
            if achievements.is_some() {
                stats.entry(appid).or_default().achievements = achievements;
            }
        }
    }
    stats
}

/// Dossier `config` du compte dont le localconfig.vdf a été modifié en dernier.
fn latest_user_config(root: &Path) -> Option<PathBuf> {
    fs::read_dir(root.join("userdata"))
        .ok()?
        .flatten()
        .filter_map(|entry| {
            let config = entry.path().join("config");
            let modified = fs::metadata(config.join("localconfig.vdf")).ok()?.modified().ok()?;
            Some((modified, config))
        })
        .max_by_key(|(modified, _)| *modified)
        .map(|(_, config)| config)
}

/// Repère les blocs `"apps" { "<appid>" { "Playtime" "…" "LastPlayed" "…" } }`.
fn parse_playtime(content: &str) -> HashMap<String, PlatformStats> {
    let mut stats: HashMap<String, PlatformStats> = HashMap::new();
    let mut sections: Vec<String> = Vec::new();
    let mut pending_key: Option<String> = None;

    for line in content.lines() {
        match line.trim() {
            "{" => sections.push(pending_key.take().unwrap_or_default()),
            "}" => {
                sections.pop();
            }
            _ => {
                let mut tokens = quoted_tokens(line);
                if tokens.len() == 1 {
                    pending_key = tokens.pop();
                    continue;
                }
                let [.., parent, appid] = sections.as_slice() else {
                    continue;
                };
                let in_app_block = parent.eq_ignore_ascii_case("apps")
                    && !appid.is_empty()
                    && appid.chars().all(|c| c.is_ascii_digit());
                if tokens.len() != 2 || !in_app_block {
                    continue;
                }
                let Ok(value) = tokens[1].parse::<i64>() else {
                    continue;
                };
                match tokens[0].as_str() {
                    "Playtime" => stats.entry(appid.clone()).or_default().playtime_minutes = value,
                    "LastPlayed" if value > 0 => {
                        stats.entry(appid.clone()).or_default().last_played = Some(value)
                    }
                    _ => {}
                }
            }
        }
    }
    stats
}

/// Le fichier est une liste de paires `[clé, valeur]` ; celle qui nous
/// intéresse est `["achievements", { "data": { … } }]`.
fn parse_achievements(content: &str) -> Option<Achievements> {
    let entries: Vec<Value> = serde_json::from_str(content).ok()?;
    let data = entries
        .iter()
        .find(|entry| entry.get(0).and_then(Value::as_str) == Some("achievements"))?
        .get(1)?
        .get("data")?;

    let total = data.get("nTotal")?.as_u64()? as u32;
    if total == 0 {
        return None;
    }
    let unlocked = data.get("nAchieved").and_then(Value::as_u64).unwrap_or(0) as u32;

    // Débloqués d'abord (les plus récents en tête), puis ceux qui restent.
    let mut items: Vec<Achievement> = ["vecHighlight", "vecAchievedHidden", "vecUnachieved"]
        .iter()
        .filter_map(|list| data.get(list)?.as_array())
        .flatten()
        .filter_map(parse_achievement)
        .collect();
    items.sort_by_key(|item| (!item.achieved, -item.unlocked_at.unwrap_or(0)));

    Some(Achievements {
        total,
        unlocked,
        items,
    })
}

fn parse_achievement(item: &Value) -> Option<Achievement> {
    let text = |key: &str| item.get(key).and_then(Value::as_str).filter(|s| !s.is_empty());
    Some(Achievement {
        name: text("strName")?.to_string(),
        description: text("strDescription").map(str::to_string),
        icon: text("strImage").map(str::to_string),
        achieved: item.get("bAchieved").and_then(Value::as_bool).unwrap_or(false),
        unlocked_at: item
            .get("rtUnlocked")
            .and_then(Value::as_i64)
            .filter(|time| *time > 0),
        rarity: item
            .get("flAchieved")
            .and_then(Value::as_f64)
            .filter(|percent| (0.0..=100.0).contains(percent)),
    })
}

#[cfg(test)]
mod tests {
    use super::{parse_achievements, parse_playtime};

    #[test]
    fn reads_playtime_only_from_app_blocks() {
        let vdf = r#"
"UserLocalConfigStore"
{
	"Software"
	{
		"Valve"
		{
			"Steam"
			{
				"apps"
				{
					"244210"
					{
						"LastPlayed"		"1793474506"
						"cloud"
						{
							"last_sync_state"		"synchronized"
						}
						"Playtime"		"7202"
					}
					"730"
					{
						"Playtime"		"12"
					}
				}
				"Other"
				{
					"999"
					{
						"Playtime"		"5"
					}
				}
			}
		}
	}
}"#;
        let stats = parse_playtime(vdf);
        assert_eq!(stats.len(), 2);
        assert_eq!(stats["244210"].playtime_minutes, 7202);
        assert_eq!(stats["244210"].last_played, Some(1793474506));
        assert_eq!(stats["730"].playtime_minutes, 12);
    }

    #[test]
    fn reads_achievements_unlocked_first() {
        let json = r#"[
          ["usernews", {"data": []}],
          ["achievements", {"version": 2, "data": {
            "nTotal": 3, "nAchieved": 2,
            "vecHighlight": [
              {"strName": "Old", "strDescription": "d", "bAchieved": true, "rtUnlocked": 100, "strImage": "https://x/a.jpg"},
              {"strName": "Recent", "bAchieved": true, "rtUnlocked": 200, "flAchieved": 3.5}
            ],
            "vecUnachieved": [{"strName": "Locked", "bAchieved": false, "rtUnlocked": 0, "flAchieved": 250}]
          }}]
        ]"#;
        let achievements = parse_achievements(json).unwrap();
        assert_eq!((achievements.total, achievements.unlocked), (3, 2));
        let names: Vec<&str> = achievements.items.iter().map(|a| a.name.as_str()).collect();
        assert_eq!(names, vec!["Recent", "Old", "Locked"]);
        assert_eq!(achievements.items[2].unlocked_at, None);
        // Rareté mondiale : lue si plausible (0–100 %), ignorée sinon.
        assert_eq!(achievements.items[0].rarity, Some(3.5));
        assert_eq!(achievements.items[1].rarity, None);
        assert_eq!(achievements.items[2].rarity, None);
    }

    #[test]
    fn ignores_games_without_achievements() {
        let json = r#"[["achievements", {"data": {"nTotal": 0, "nAchieved": 0}}]]"#;
        assert!(parse_achievements(json).is_none());
    }
}
