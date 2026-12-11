//! Jeux repérés par le logiciel NVIDIA (NVIDIA App, GeForce Experience).
//!
//! Son service `NvBackend` analyse les disques et garde la liste des jeux
//! trouvés dans `%LOCALAPPDATA%\NVIDIA\NvBackend\journalBS.main.xml`. Le
//! format de ce fichier n'est pas documenté : la lecture est volontairement
//! tolérante. Chaque élément XML qui porte un nom de jeu et un dossier
//! d'installation existant (en sous-éléments ou en attributs) devient une
//! entrée, quel que soit le nom des balises.
//!
//! NVIDIA n'enregistre ni temps de jeu ni FPS : ceux-là sont mesurés par le
//! Hub lui-même (voir `tracker` et `perf`).

use std::env;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, PartialEq)]
pub struct NvidiaEntry {
    pub title: String,
    pub install_dir: PathBuf,
    /// Exécutable indiqué par NVIDIA, s'il existe.
    pub executable: Option<PathBuf>,
}

/// Fichiers possibles du journal (selon la version du logiciel).
fn journal_paths() -> Vec<PathBuf> {
    let Some(local) = env::var_os("LOCALAPPDATA").map(PathBuf::from) else {
        return Vec::new();
    };
    vec![
        local.join("NVIDIA\\NvBackend\\journalBS.main.xml"),
        local.join("NVIDIA Corporation\\NvBackend\\journalBS.main.xml"),
    ]
}

/// Jeux connus du logiciel NVIDIA, ou liste vide s'il n'est pas installé.
pub fn read() -> Vec<NvidiaEntry> {
    journal_paths()
        .into_iter()
        .filter_map(|path| fs::read(&path).ok())
        .map(|bytes| parse(&String::from_utf8_lossy(&bytes), |dir| dir.is_dir(), |file| file.is_file()))
        .find(|entries| !entries.is_empty())
        .unwrap_or_default()
}

/// Champs d'un élément XML : attributs et sous-éléments texte.
#[derive(Default)]
struct Record {
    fields: Vec<(String, String)>,
}

impl Record {
    /// Première valeur non vide dont le nom (minuscules) vérifie `wanted`.
    fn find(&self, wanted: impl Fn(&str) -> bool) -> Option<&str> {
        self.fields
            .iter()
            .find(|(name, value)| wanted(name) && !value.trim().is_empty())
            .map(|(_, value)| value.trim())
    }
}

/// `is_dir` / `is_file` sont injectés pour les tests.
fn parse(xml: &str, is_dir: impl Fn(&Path) -> bool, is_file: impl Fn(&Path) -> bool) -> Vec<NvidiaEntry> {
    let mut entries: Vec<NvidiaEntry> = Vec::new();
    for record in records(xml) {
        let Some(title) = record.find(|name| {
            matches!(name, "displayname" | "title" | "name" | "gamename" | "shortname")
        }) else {
            continue;
        };
        let Some(install_dir) = record
            .find(|name| name.contains("installdir") || name.contains("installpath") || name.contains("installlocation"))
            .map(|dir| PathBuf::from(dir.trim_end_matches(['\\', '/'])))
            .filter(|dir| dir.is_absolute() && is_dir(dir))
        else {
            continue;
        };
        let executable = record
            .find(|name| name.contains("exe") || name.contains("executable"))
            .map(|exe| {
                let path = PathBuf::from(exe);
                if path.is_absolute() { path } else { install_dir.join(path) }
            })
            .filter(|exe| is_file(exe));
        let entry = NvidiaEntry { title: unescape(title), install_dir, executable };
        if !entries.iter().any(|known| known.install_dir == entry.install_dir) {
            entries.push(entry);
        }
    }
    entries
}

/// Découpe le XML en éléments : chacun garde ses attributs et le texte de
/// ses sous-éléments directs. Ni espaces de noms ni CDATA ne sont gérés
/// (absents de ce fichier), et aucun contenu invalide ne fait échouer la lecture.
fn records(xml: &str) -> Vec<Record> {
    let mut finished = Vec::new();
    // Pile des éléments ouverts : (nom, champs, texte accumulé).
    let mut stack: Vec<(String, Record, String)> = Vec::new();
    let mut rest = xml;
    while let Some(start) = rest.find('<') {
        if let Some((_, _, text)) = stack.last_mut() {
            text.push_str(&rest[..start]);
        }
        rest = &rest[start..];
        let Some(end) = rest.find('>') else { break };
        let tag = &rest[1..end];
        rest = &rest[end + 1..];
        if tag.starts_with('?') || tag.starts_with('!') {
            continue;
        }
        if let Some(name) = tag.strip_prefix('/') {
            let name = name.trim().to_lowercase();
            // Fermeture : l'élément devient un champ texte de son parent s'il
            // n'a que du texte, et une entrée s'il a des champs.
            let Some(position) = stack.iter().rposition(|(open, _, _)| *open == name) else { continue };
            stack.truncate(position + 1);
            let (name, record, text) = stack.pop().unwrap();
            if !record.fields.is_empty() {
                finished.push(record);
            } else if let Some((_, parent, _)) = stack.last_mut() {
                parent.fields.push((name, unescape(text.trim())));
            }
            continue;
        }
        let self_closing = tag.ends_with('/');
        let tag = tag.trim_end_matches('/');
        let (name, attributes) = tag.split_once(char::is_whitespace).unwrap_or((tag, ""));
        let mut record = Record::default();
        record.fields.extend(parse_attributes(attributes));
        if self_closing {
            if !record.fields.is_empty() {
                finished.push(record);
            }
        } else {
            stack.push((name.to_lowercase(), record, String::new()));
        }
    }
    finished
}

fn parse_attributes(text: &str) -> Vec<(String, String)> {
    let mut fields = Vec::new();
    let mut rest = text;
    while let Some(equal) = rest.find('=') {
        let name = rest[..equal].trim().to_lowercase();
        let after = rest[equal + 1..].trim_start();
        let Some(quote) = after.chars().next().filter(|c| *c == '"' || *c == '\'') else { break };
        let Some(close) = after[1..].find(quote) else { break };
        fields.push((name, unescape(&after[1..1 + close])));
        rest = &after[close + 2..];
    }
    fields
}

fn unescape(text: &str) -> String {
    text.replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = r#"<?xml version="1.0" encoding="utf-8"?>
<Journal Version="2">
  <Applications>
    <Application>
      <DisplayName>DEATHLOOP</DisplayName>
      <ShortName>deathloop</ShortName>
      <InstallDirectory>D:\Games\Deathloop\</InstallDirectory>
      <ExeName>Deathloop.exe</ExeName>
    </Application>
    <Application DisplayName="Tom &amp; Jerry" InstallDirectory="E:\Indie\TJ" />
    <Application>
      <DisplayName>Supprimé</DisplayName>
      <InstallDirectory>C:\Gone</InstallDirectory>
    </Application>
    <Application><DisplayName>Sans dossier</DisplayName></Application>
  </Applications>
</Journal>"#;

    #[test]
    fn reads_games_from_elements_and_attributes() {
        let dirs = [r"D:\Games\Deathloop", r"E:\Indie\TJ"];
        let entries = parse(
            SAMPLE,
            |dir| dirs.iter().any(|known| Path::new(known) == dir),
            |file| file == Path::new(r"D:\Games\Deathloop\Deathloop.exe"),
        );
        assert_eq!(entries.len(), 2, "dossiers absents et entrées sans dossier ignorés");
        assert_eq!(entries[0].title, "DEATHLOOP");
        assert_eq!(entries[0].install_dir, PathBuf::from(r"D:\Games\Deathloop"));
        assert_eq!(entries[0].executable, Some(PathBuf::from(r"D:\Games\Deathloop\Deathloop.exe")));
        assert_eq!(entries[1].title, "Tom & Jerry");
        assert_eq!(entries[1].executable, None);
    }

    #[test]
    fn survives_garbage() {
        assert!(parse("<<<>>> not xml </nothing>", |_| true, |_| true).is_empty());
        assert!(parse("", |_| true, |_| true).is_empty());
    }

    /// Diagnostic sur un PC NVIDIA : cargo test nvidia_live -- --ignored --nocapture
    #[test]
    #[ignore]
    fn nvidia_live() {
        for path in journal_paths() {
            println!("{} : {}", path.display(), if path.is_file() { "présent" } else { "absent" });
        }
        for entry in read() {
            println!("{entry:?}");
        }
    }
}
