//! Actualités et notes de patch, tirées des annonces officielles publiées par
//! les studios sur Steam (API publique ISteamNews, sans clé). Les articles de
//! sites tiers que Steam agrège aussi sont écartés.

use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NewsItem {
    pub title: String,
    pub url: String,
    /// Timestamp Unix en secondes.
    pub date: i64,
    pub summary: String,
    /// Texte complet, mis en forme en texte brut (paragraphes, puces).
    pub body: String,
    pub is_patch: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GameNews {
    /// `None` : aucune source d'actualités pour ce jeu.
    pub source: Option<String>,
    pub items: Vec<NewsItem>,
    /// Timestamp de la dernière récupération réussie.
    pub fetched_at: Option<i64>,
    /// `true` : Steam injoignable, on affiche la dernière version en cache.
    pub stale: bool,
}

/// Durée pendant laquelle les actualités en cache sont considérées à jour.
pub const CACHE_TTL_SECONDS: i64 = 3 * 3600;

const SUMMARY_LENGTH: usize = 280;
const BODY_LENGTH: usize = 12_000;

pub fn fetch(appid: &str) -> Result<Vec<NewsItem>, String> {
    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(12))
        .build();
    let body: Value = agent
        .get("https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/")
        .query("appid", appid)
        .query("count", "25")
        .query("maxlength", "0")
        .query("feeds", "steam_community_announcements")
        .query("format", "json")
        .call()
        .map_err(|e| e.to_string())?
        .into_json()
        .map_err(|e| e.to_string())?;

    let items = body
        .pointer("/appnews/newsitems")
        .and_then(Value::as_array)
        .map(|list| list.iter().filter_map(parse_item).collect())
        .unwrap_or_default();
    Ok(items)
}

fn parse_item(item: &Value) -> Option<NewsItem> {
    let title = item.get("title")?.as_str()?.trim().to_string();
    let url = item.get("url")?.as_str()?.to_string();
    let date = item.get("date")?.as_i64()?;
    let text = to_text(item.get("contents").and_then(Value::as_str).unwrap_or_default());
    let tagged_patch = item
        .get("tags")
        .and_then(Value::as_array)
        .is_some_and(|tags| tags.iter().any(|t| t.as_str() == Some("patchnotes")));

    Some(NewsItem {
        is_patch: tagged_patch || looks_like_patch(&title),
        summary: summarize(&text),
        body: truncate(&text, BODY_LENGTH),
        title,
        url,
        date,
    })
}

/// Les studios ne marquent pas toujours leurs notes de patch : on les
/// reconnaît aussi à leur titre.
fn looks_like_patch(title: &str) -> bool {
    let lower = title.to_lowercase();
    const WORDS: [&str; 7] = [
        "patch",
        "hotfix",
        "changelog",
        "release notes",
        "update notes",
        "notes de mise à jour",
        "bug fix",
    ];
    WORDS.iter().any(|word| lower.contains(word)) || has_version_number(&lower)
}

/// « v0.40 », « v1.2.3 »…
fn has_version_number(text: &str) -> bool {
    let chars: Vec<char> = text.chars().collect();
    chars.windows(4).enumerate().any(|(i, w)| {
        let boundary = i == 0 || !chars[i - 1].is_alphanumeric();
        boundary && w[0] == 'v' && w[1].is_ascii_digit() && w[2] == '.' && w[3].is_ascii_digit()
    })
}

/// Convertit le BBCode et le HTML des annonces Steam en texte lisible.
pub fn to_text(source: &str) -> String {
    let mut out = String::with_capacity(source.len());
    let mut rest = source;

    while let Some(c) = rest.chars().next() {
        if c == '[' || c == '<' {
            let close = if c == '[' { ']' } else { '>' };
            if let Some(end) = rest[1..].find(close).filter(|end| *end < 200) {
                let tag = &rest[1..=end];
                rest = &rest[end + 2..];
                let name = tag_name(tag);
                // Contenus non textuels : on saute jusqu'à la balise fermante.
                if c == '[' && matches!(name.as_str(), "img" | "previewyoutube" | "video") && !tag.starts_with('/') {
                    let closing = format!("[/{name}]");
                    rest = rest.find(&closing).map_or("", |at| &rest[at + closing.len()..]);
                    continue;
                }
                match name.as_str() {
                    "*" | "li" if !tag.starts_with('/') => out.push_str("\n• "),
                    "*" | "li" => {}
                    "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "p" | "br" | "list" | "olist"
                    | "ul" | "ol" | "hr" | "div" | "tr" | "quote" => out.push('\n'),
                    _ => {}
                }
                continue;
            }
        }
        out.push(c);
        rest = &rest[c.len_utf8()..];
    }

    let decoded = decode_entities(&out);
    let mut lines: Vec<&str> = Vec::new();
    let normalized: Vec<String> = decoded
        .lines()
        .map(|line| match line.trim().strip_prefix('•') {
            Some(rest) => format!("• {}", rest.trim()),
            None => line.trim().to_string(),
        })
        .collect();
    for line in normalized.iter().map(String::as_str) {
        // Références d'images internes à Steam.
        if line.starts_with("{STEAM_CLAN_IMAGE}") || line.starts_with("{STEAM_CLAN_LOC_IMAGE}") {
            continue;
        }
        // Puces vides laissées par des listes imbriquées.
        if line.trim() == "•" {
            continue;
        }
        if line.is_empty() && lines.last().is_none_or(|last| last.is_empty()) {
            continue;
        }
        lines.push(line);
    }
    lines.join("\n").trim().to_string()
}

fn tag_name(tag: &str) -> String {
    tag.trim_start_matches('/')
        .split(|c: char| c == '=' || c.is_whitespace() || c == '/')
        .next()
        .unwrap_or_default()
        .to_lowercase()
}

fn decode_entities(text: &str) -> String {
    text.replace("&nbsp;", " ")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
}

fn summarize(text: &str) -> String {
    let flat = text.split_whitespace().collect::<Vec<_>>().join(" ");
    truncate(&flat, SUMMARY_LENGTH)
}

fn truncate(text: &str, max: usize) -> String {
    if text.chars().count() <= max {
        return text.to_string();
    }
    let cut: String = text.chars().take(max).collect();
    let cut = cut.rsplit_once(' ').map_or(cut.as_str(), |(head, _)| head);
    format!("{}…", cut.trim_end_matches([',', '.', ';', ':']))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_bbcode_to_text() {
        let source = "Greetings everyone,\n\n[hr][/hr]\n[h1=v0.40.5]v0.40.5[/h1]\n(November/6)\n\
            [h2]Vehicles[/h2][list][*] [b]Cherrier[/b][list][*]Fixed lights[*]Added rails[/list][/list]\
            [img]{STEAM_CLAN_IMAGE}/1/a.png[/img][url=https://x.y]Read more[/url] &amp; enjoy";
        let text = to_text(source);
        assert_eq!(
            text,
            "Greetings everyone,\n\nv0.40.5\n\n(November/6)\n\nVehicles\n\n• Cherrier\n\n• Fixed lights\n• Added rails\n\nRead more & enjoy"
        );
    }

    #[test]
    fn converts_html_to_text() {
        let text = to_text("<img src=\"a.jpg\"/><p>First</p><p>Second &quot;quoted&quot;</p><ul><li>One</li></ul>");
        assert_eq!(text, "First\n\nSecond \"quoted\"\n\n• One");
    }

    #[test]
    fn recognises_patch_notes() {
        assert!(looks_like_patch("Hotfixes for v0.40 Released"));
        assert!(looks_like_patch("Y11S3.1 PATCH NOTES"));
        assert!(looks_like_patch("Update v1.2 is live"));
        assert!(!looks_like_patch("Impostor Month Begins!"));
        assert!(!looks_like_patch("Get Comfy: Split the Screen in v0.40"[..13].trim()));
        assert!(!looks_like_patch("Survive level5.3"));
    }

    #[test]
    fn truncates_on_word_boundary() {
        assert_eq!(truncate("one two three", 9), "one two…");
        assert_eq!(truncate("short", 9), "short");
    }
}

#[cfg(test)]
mod live {
    /// Diagnostic réseau : `cargo test -- --ignored --nocapture live_news`
    #[test]
    #[ignore]
    fn live_news() {
        for appid in ["284160", "359550", "945360", "3240220"] {
            match super::fetch(appid) {
                Ok(items) => {
                    let patches = items.iter().filter(|i| i.is_patch).count();
                    println!("{appid}: {} annonces dont {patches} patchs", items.len());
                    if let Some(patch) = items.iter().find(|i| i.is_patch) {
                        println!("   patch: {} | {} car. | {:?}", patch.title, patch.body.len(), patch.body.chars().take(160).collect::<String>());
                    }
                    if let Some(first) = items.first() {
                        println!("   1re: {} | {:?}", first.title, first.summary.chars().take(120).collect::<String>());
                    }
                }
                Err(e) => println!("{appid}: ERREUR {e}"),
            }
        }
    }
}
