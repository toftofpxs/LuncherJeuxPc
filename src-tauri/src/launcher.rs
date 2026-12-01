use std::path::Path;
use std::process::Command;

use crate::error::{AppError, AppResult};
use crate::models::Game;

/// Lance un jeu : via l'URI de sa plateforme quand elle existe (le launcher
/// gère alors DRM, cloud saves, mises à jour), sinon via son exécutable.
pub fn launch(game: &Game) -> AppResult<()> {
    if let Some(dir) = &game.install_path {
        if !Path::new(dir).is_dir() {
            return Err(AppError::msg(format!(
                "Dossier d'installation introuvable : {dir}. Relancez un scan de la bibliothèque."
            )));
        }
    }

    if let Some(uri) = &game.launch_uri {
        return launch_uri(uri);
    }
    match &game.executable {
        Some(exe) => launch_executable(Path::new(exe)),
        None => Err(AppError::msg("Aucune méthode de lancement connue pour ce jeu.")),
    }
}

/// Ouvre l'URI de la plateforme (`com.epicgames.launcher://…`, `uplay://…`,
/// `shell:AppsFolder\…`) par son application associée (`shell_open`).
///
/// Pas `open::that` en premier : depuis sa version 5.4, il passe par un
/// PowerShell éphémère (`Start-Process`). Quand le launcher de la plateforme
/// est fermé, son démarrage est abandonné avec ce PowerShell alors que l'appel
/// renvoie un succès (constaté avec Epic Games : rien ne se passait).
fn launch_uri(uri: &str) -> AppResult<()> {
    if !is_launch_uri(uri) {
        return Err(AppError::msg(format!("Lien de lancement invalide : {uri}")));
    }
    shell_open(uri).map_err(|e| {
        AppError::msg(format!(
            "Impossible d'ouvrir le launcher de la plateforme ({e}). Est-il installé ?"
        ))
    })
}

/// Ouvre un lien, une URI ou un dossier avec le programme associé, via
/// l'Explorateur (voir `launch_uri`), `open` en secours. La cible doit
/// avoir été validée par l'appelant.
///
/// Windows : `ShellExecuteW` directement, le mécanisme officiel d'ouverture
/// d'une URI par son application associée. Passer l'URI à `explorer.exe`
/// ne marche plus sur les versions récentes de Windows 11 : l'Explorateur
/// s'ouvrait sur le dossier Documents au lieu de lancer Fortnite.
pub fn shell_open(target: &str) -> std::io::Result<()> {
    #[cfg(windows)]
    {
        shell_execute(target)
    }
    #[cfg(not(windows))]
    {
        open::that(target)
    }
}

#[cfg(windows)]
fn shell_execute(target: &str) -> std::io::Result<()> {
    use windows_sys::Win32::System::Com::{CoInitializeEx, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE};
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    let wide = |text: &str| text.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
    let (verb, file) = (wide("open"), wide(target));
    // Certains gestionnaires d'URI passent par COM : initialisation
    // recommandée par la documentation (sans effet si déjà faite).
    let code = unsafe {
        CoInitializeEx(std::ptr::null(), (COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) as u32);
        ShellExecuteW(
            std::ptr::null_mut(),
            verb.as_ptr(),
            file.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        )
    } as isize;
    // Une valeur > 32 signifie un succès.
    if code > 32 {
        Ok(())
    } else {
        Err(std::io::Error::other(match code {
            2 | 3 => "cible introuvable".to_string(),
            5 => "accès refusé".to_string(),
            31 => "aucune application associée".to_string(),
            _ => format!("erreur Windows {code}"),
        }))
    }
}

/// Un schéma d'URI (`xxx:`), et rien qui puisse passer pour une option de
/// l'Explorateur (`/select,…`) ou un chemin (`C:\…`).
fn is_launch_uri(uri: &str) -> bool {
    let Some((scheme, rest)) = uri.split_once(':') else {
        return false;
    };
    scheme.len() > 1
        && scheme.starts_with(|c: char| c.is_ascii_alphabetic())
        && scheme
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '.' | '-'))
        && !rest.is_empty()
}

fn launch_executable(exe: &Path) -> AppResult<()> {
    if !exe.is_file() {
        return Err(AppError::msg(format!(
            "Exécutable introuvable : {}",
            exe.display()
        )));
    }
    let mut command = Command::new(exe);
    // Beaucoup de jeux chargent leurs fichiers relativement à leur dossier.
    if let Some(dir) = exe.parent() {
        command.current_dir(dir);
    }
    command.spawn()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::is_launch_uri;

    #[test]
    fn accepts_only_platform_uris() {
        assert!(is_launch_uri(
            "com.epicgames.launcher://apps/fn%3Aabc%3AFortnite?action=launch&silent=true"
        ));
        assert!(is_launch_uri("uplay://launch/635/0"));
        assert!(is_launch_uri(
            r"shell:AppsFolder\Microsoft.ForteBaseGame_8wekyb3d8bbwe!Forzahorizon6"
        ));
        assert!(is_launch_uri("steam://rungameid/10"));
        // Chemin, option de l'Explorateur, schéma vide ou sans suite.
        assert!(!is_launch_uri(r"C:\Games\game.exe"));
        assert!(!is_launch_uri(r"/select,C:\"));
        assert!(!is_launch_uri("-x:y"));
        assert!(!is_launch_uri("epic:"));
    }
}
