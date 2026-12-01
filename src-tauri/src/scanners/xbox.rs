use std::fs;
use std::path::{Path, PathBuf};

use winreg::enums::HKEY_CURRENT_USER;
use winreg::RegKey;

use crate::models::{DetectedGame, Platform};

const PACKAGES_KEY: &str = r"Software\Classes\Local Settings\Software\Microsoft\Windows\CurrentVersion\AppModel\Repository\Packages";

/// Jeux de l'app Xbox et du Microsoft Store. Un jeu se reconnaît à son fichier
/// MicrosoftGame.config, qu'il soit installé dans `<disque>:\XboxGames\<Jeu>\Content`
/// ou dans le dossier protégé `WindowsApps` (Minecraft, Among Us…).
pub fn scan() -> Vec<DetectedGame> {
    let packages = installed_packages();
    let package_names: Vec<String> = packages.iter().map(|(name, _)| name.clone()).collect();
    let mut games = Vec::new();

    for letter in 'A'..='Z' {
        let Ok(entries) = fs::read_dir(format!(r"{letter}:\XboxGames")) else {
            continue;
        };
        for entry in entries.flatten() {
            let dir = entry.path();
            let fallback = dir.file_name().map(|n| n.to_string_lossy().into_owned());
            if let Some(game) = parse_game(&dir.join("Content"), fallback, &package_names) {
                games.push(game);
            }
        }
    }
    // Les jeux déjà vus dans XboxGames reviennent ici avec le même identifiant :
    // le dédoublonnage par identifiant (scanners::dedupe) les écarte.
    for (_, root) in &packages {
        if let Some(game) = parse_game(root, None, &package_names) {
            games.push(game);
        }
    }
    games
}

fn parse_game(
    content_dir: &Path,
    fallback_title: Option<String>,
    package_names: &[String],
) -> Option<DetectedGame> {
    let bytes = fs::read(content_dir.join("MicrosoftGame.config")).ok()?;
    let xml = String::from_utf8_lossy(&bytes);

    let identity = attribute(&xml, "Identity", "Name")?;
    let title = attribute(&xml, "ShellVisuals", "DefaultDisplayName")
        .or_else(|| attribute(&xml, "Executable", "OverrideDisplayName"))
        .filter(|name| !name.starts_with("ms-resource:"))
        .or(fallback_title)?;
    let app_id = attribute(&xml, "Executable", "Id").unwrap_or_else(|| "Game".to_string());
    let exe_name = attribute(&xml, "Executable", "Name");
    // Paquet « coquille » que le Store installe à côté du vrai launcher
    // (ex. Minecraft: Java Edition → MCPlaceholderStub.exe).
    if exe_name
        .as_deref()
        .is_some_and(|name| name.to_lowercase().contains("placeholderstub"))
    {
        return None;
    }
    let executable = exe_name
        .map(|name| content_dir.join(name))
        .filter(|exe| exe.is_file());

    // Lancement via le shell Windows : shell:AppsFolder\<PackageFamilyName>!<AppId>
    let launch_uri = package_family_name(&identity, package_names)
        .map(|family| format!(r"shell:AppsFolder\{family}!{app_id}"));
    if launch_uri.is_none() && executable.is_none() {
        return None;
    }

    // Images embarquées dans le jeu (chemins locaux, servis par le protocole
    // asset de Tauri) : le plus grand logo carré, et l'écran de démarrage.
    let local_image = |attr: &str| {
        let file = resolve_asset(&content_dir.join(attribute(&xml, "ShellVisuals", attr)?))?;
        Some(file.to_string_lossy().into_owned())
    };
    let cover_url = ["Square480x480Logo", "Square150x150Logo", "StoreLogo"]
        .into_iter()
        .find_map(local_image);
    let backdrop_url = local_image("SplashScreenImage");

    Some(DetectedGame {
        platform: Platform::Xbox,
        platform_id: identity,
        title,
        install_path: Some(content_dir.to_path_buf()),
        executable,
        launch_uri,
        cover_url,
        backdrop_url,
        size_bytes: None,
        version: attribute(&xml, "Identity", "Version"),
        last_updated: None,
    })
}

/// Une image déclarée `Logo.png` est souvent livrée en variantes d'échelle
/// (`Logo.scale-200.png`…) : on prend le fichier exact, sinon la plus lourde
/// des variantes, qui est la plus grande.
fn resolve_asset(file: &Path) -> Option<PathBuf> {
    if file.is_file() {
        return Some(file.to_path_buf());
    }
    let stem = file.file_stem()?.to_string_lossy().to_lowercase();
    let extension = file.extension()?.to_string_lossy().to_lowercase();
    fs::read_dir(file.parent()?)
        .ok()?
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().to_lowercase();
            let variant = name.strip_prefix(&format!("{stem}."))?.strip_suffix(&format!(".{extension}"))?;
            if !variant.contains("scale-") {
                return None;
            }
            Some((entry.metadata().ok()?.len(), entry.path()))
        })
        .max_by_key(|(size, _)| *size)
        .map(|(_, path)| path)
}

/// Paquets installés pour l'utilisateur : (nom complet
/// `Nom_Version_Arch_Ressource_IdEditeur`, dossier racine).
fn installed_packages() -> Vec<(String, PathBuf)> {
    let Ok(key) = RegKey::predef(HKEY_CURRENT_USER).open_subkey(PACKAGES_KEY) else {
        return Vec::new();
    };
    key.enum_keys()
        .flatten()
        .filter_map(|name| {
            let root: String = key.open_subkey(&name).ok()?.get_value("PackageRootFolder").ok()?;
            let root = PathBuf::from(root);
            root.is_dir().then_some((name, root))
        })
        .collect()
}

fn package_family_name(identity: &str, package_names: &[String]) -> Option<String> {
    let prefix = format!("{identity}_");
    let full_name = package_names.iter().find(|name| name.starts_with(&prefix))?;
    let publisher_id = full_name.rsplit('_').next()?;
    Some(format!("{identity}_{publisher_id}"))
}

/// Valeur de `attr` dans la première balise `<tag ...>` du document.
fn attribute(xml: &str, tag: &str, attr: &str) -> Option<String> {
    let mut rest = xml;
    loop {
        let start = rest.find(&format!("<{tag}"))?;
        let after = &rest[start + tag.len() + 1..];
        // Écarte les balises dont le nom commence pareil (<ExecutableList>…).
        if after.starts_with(|c: char| c.is_whitespace()) {
            let element = &after[..after.find('>')?];
            // Le nom doit être précédé d'un blanc (espace, retour à la ligne…)
            // pour ne pas confondre `Name` avec `DefaultDisplayName`.
            let needle = format!("{attr}=\"");
            let (at, _) = element.match_indices(&needle).find(|(at, _)| {
                element[..*at].ends_with(|c: char| c.is_whitespace())
            })?;
            let value = &element[at + needle.len()..];
            return Some(value[..value.find('"')?].to_string());
        }
        rest = after;
    }
}

#[cfg(test)]
mod tests {
    use super::{attribute, package_family_name};

    const CONFIG: &str = r#"<Game configVersion="1">
  <Identity Name="Studio.MyGame" Publisher="CN=X" Version="1.0.0.0"/>
  <ExecutableList>
    <Executable Name="game.exe" Id="App" TargetDeviceFamily="PC"/>
  </ExecutableList>
  <ShellVisuals DefaultDisplayName="My Game" Square150x150Logo="a.png"/>
</Game>"#;

    #[test]
    fn reads_attributes() {
        assert_eq!(attribute(CONFIG, "Identity", "Name").as_deref(), Some("Studio.MyGame"));
        assert_eq!(attribute(CONFIG, "Executable", "Name").as_deref(), Some("game.exe"));
        assert_eq!(attribute(CONFIG, "Executable", "Id").as_deref(), Some("App"));
        assert_eq!(
            attribute(CONFIG, "ShellVisuals", "DefaultDisplayName").as_deref(),
            Some("My Game")
        );
        assert_eq!(attribute(CONFIG, "Missing", "Name"), None);
    }

    #[test]
    fn builds_family_name() {
        let names = vec!["Studio.MyGame_1.0.0.0_x64__abc123".to_string()];
        assert_eq!(
            package_family_name("Studio.MyGame", &names).as_deref(),
            Some("Studio.MyGame_abc123")
        );
    }
}
