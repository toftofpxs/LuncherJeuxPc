//! Personnalisation : fichiers importés (fonds d'écran, ambiances sonores),
//! lecture d'images pour l'extraction des couleurs, export / import de la
//! configuration et fermeture de l'application.

use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::Duration;

use tauri::{AppHandle, Manager};

use crate::db;
use crate::error::{AppError, AppResult};

const WALLPAPER_EXTENSIONS: [&str; 7] = ["png", "jpg", "jpeg", "webp", "gif", "mp4", "webm"];
const AUDIO_EXTENSIONS: [&str; 6] = ["mp3", "ogg", "wav", "m4a", "flac", "opus"];
const IMAGE_EXTENSIONS: [&str; 5] = ["png", "jpg", "jpeg", "webp", "gif"];
const MAX_MEDIA_BYTES: u64 = 200 * 1024 * 1024;
const MAX_IMAGE_BYTES: u64 = 25 * 1024 * 1024;
const MAX_CONFIG_BYTES: u64 = 4 * 1024 * 1024;

fn data_dir(app: &AppHandle) -> AppResult<PathBuf> {
    app.path().app_data_dir().map_err(|e| AppError::msg(e.to_string()))
}

fn extension_of(path: &Path) -> Option<String> {
    path.extension().map(|ext| ext.to_string_lossy().to_lowercase())
}

/// Dossier de stockage d'un type de média importé.
fn media_folder(kind: &str) -> AppResult<(&'static str, &'static [&'static str])> {
    match kind {
        "wallpaper" => Ok(("wallpapers", &WALLPAPER_EXTENSIONS)),
        "audio" => Ok(("audio", &AUDIO_EXTENSIONS)),
        _ => Err(AppError::msg("Type de fichier inconnu.")),
    }
}

/// Copie un fond d'écran ou une ambiance sonore choisi par l'utilisateur dans
/// le dossier de l'application (le chemin d'origine peut disparaître) et
/// renvoie le nouveau chemin, servi par le protocole asset.
#[tauri::command(async)]
pub fn import_media(app: AppHandle, kind: String, path: String) -> AppResult<String> {
    let (folder, allowed) = media_folder(&kind)?;
    let source = Path::new(&path);
    let extension = extension_of(source)
        .filter(|ext| allowed.contains(&ext.as_str()))
        .ok_or_else(|| AppError::msg(format!("Formats acceptés : {}.", allowed.join(", ").to_uppercase())))?;
    let size = std::fs::metadata(source)?.len();
    if size > MAX_MEDIA_BYTES {
        return Err(AppError::msg("Fichier trop lourd (200 Mo maximum)."));
    }
    let dir = data_dir(&app)?.join(folder);
    std::fs::create_dir_all(&dir)?;
    let stem = source
        .file_stem()
        .map(|s| s.to_string_lossy().chars().filter(|c| c.is_alphanumeric() || *c == '-' || *c == '_').take(40).collect::<String>())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| kind.clone());
    let target = dir.join(format!("{stem}-{}.{extension}", db::now()));
    std::fs::copy(source, &target)?;
    Ok(target.to_string_lossy().into_owned())
}

/// Médias déjà importés d'un type, du plus récent au plus ancien.
#[tauri::command]
pub fn list_media(app: AppHandle, kind: String) -> AppResult<Vec<String>> {
    let (folder, allowed) = media_folder(&kind)?;
    let dir = data_dir(&app)?.join(folder);
    let Ok(entries) = std::fs::read_dir(&dir) else { return Ok(Vec::new()) };
    let mut files: Vec<(std::time::SystemTime, String)> = entries
        .flatten()
        .filter(|entry| extension_of(&entry.path()).is_some_and(|ext| allowed.contains(&ext.as_str())))
        .map(|entry| {
            let modified = entry.metadata().and_then(|m| m.modified()).unwrap_or(std::time::UNIX_EPOCH);
            (modified, entry.path().to_string_lossy().into_owned())
        })
        .collect();
    files.sort_by(|a, b| b.0.cmp(&a.0));
    Ok(files.into_iter().map(|(_, path)| path).collect())
}

/// Supprime un média importé (uniquement dans les dossiers de l'application).
#[tauri::command]
pub fn delete_media(app: AppHandle, path: String) -> AppResult<()> {
    let root = data_dir(&app)?;
    let target = Path::new(&path);
    let inside = ["wallpapers", "audio"].iter().any(|folder| {
        let dir = root.join(folder);
        target.parent().is_some_and(|parent| parent == dir)
    });
    if !inside {
        return Err(AppError::msg("Seuls les fichiers importés dans le Hub peuvent être supprimés."));
    }
    if target.exists() {
        std::fs::remove_file(target)?;
    }
    Ok(())
}

/// Fichier local lisible pour l'analyse des couleurs : mêmes dossiers que
/// ceux servis à l'interface (données du Hub, jeux Xbox).
fn local_image_allowed(app: &AppHandle, path: &Path) -> bool {
    let Some(ext) = extension_of(path) else { return false };
    if !IMAGE_EXTENSIONS.contains(&ext.as_str()) {
        return false;
    }
    let text = path.to_string_lossy().to_lowercase().replace('/', "\\");
    if text.contains("\\xboxgames\\") || text.contains("\\windowsapps\\") {
        return true;
    }
    match (data_dir(app), path.canonicalize()) {
        (Ok(root), Ok(real)) => root.canonicalize().is_ok_and(|root| real.starts_with(root)),
        _ => false,
    }
}

/// Octets bruts d'une image (URL https ou fichier local autorisé), décodés
/// ensuite par l'interface pour en extraire les couleurs dominantes. Passer
/// par le backend évite les restrictions d'origine du moteur web.
#[tauri::command(async)]
pub fn read_image_bytes(app: AppHandle, source: String) -> AppResult<tauri::ipc::Response> {
    let bytes = if source.starts_with("https://") || source.starts_with("http://") {
        let agent = ureq::AgentBuilder::new().timeout(Duration::from_secs(12)).build();
        let response = agent.get(&source).call().map_err(|e| AppError::msg(e.to_string()))?;
        let is_image = response.content_type().starts_with("image/");
        if !is_image {
            return Err(AppError::msg("La ressource n'est pas une image."));
        }
        let mut bytes = Vec::new();
        response.into_reader().take(MAX_IMAGE_BYTES).read_to_end(&mut bytes)?;
        bytes
    } else {
        let path = Path::new(&source);
        if !local_image_allowed(&app, path) {
            return Err(AppError::msg("Image inaccessible."));
        }
        if std::fs::metadata(path)?.len() > MAX_IMAGE_BYTES {
            return Err(AppError::msg("Image trop lourde."));
        }
        std::fs::read(path)?
    };
    Ok(tauri::ipc::Response::new(bytes))
}

fn check_json_path(path: &Path) -> AppResult<()> {
    if extension_of(path).as_deref() != Some("json") {
        return Err(AppError::msg("Le fichier de configuration doit être un .json."));
    }
    Ok(())
}

/// Écrit la configuration exportée à l'emplacement choisi par l'utilisateur.
#[tauri::command]
pub fn export_config(path: String, content: String) -> AppResult<()> {
    let path = Path::new(&path);
    check_json_path(path)?;
    serde_json::from_str::<serde_json::Value>(&content).map_err(|_| AppError::msg("Configuration invalide."))?;
    std::fs::write(path, content)?;
    Ok(())
}

/// Enregistre une image de discussion à l'emplacement choisi par l'utilisateur
/// (corps brut de la requête ; chemin encodé dans l'en-tête `path`).
#[tauri::command]
pub fn save_chat_image(request: tauri::ipc::Request<'_>) -> AppResult<()> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(AppError::msg("Image invalide."));
    };
    let encoded = request
        .headers()
        .get("path")
        .and_then(|value| value.to_str().ok())
        .ok_or_else(|| AppError::msg("Emplacement manquant."))?;
    let decoded = percent_decode(encoded).ok_or_else(|| AppError::msg("Emplacement invalide."))?;
    let path = Path::new(&decoded);
    if !extension_of(path).is_some_and(|ext| IMAGE_EXTENSIONS.contains(&ext.as_str())) {
        return Err(AppError::msg("L'image doit être enregistrée en PNG, JPEG, WebP ou GIF."));
    }
    if bytes.is_empty() || bytes.len() as u64 > MAX_IMAGE_BYTES {
        return Err(AppError::msg("Image invalide."));
    }
    std::fs::write(path, bytes)?;
    Ok(())
}

/// Décode un texte encodé par `encodeURIComponent` (UTF-8).
fn percent_decode(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' {
            let hex = text.get(index + 1..index + 3)?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            index += 3;
        } else {
            out.push(bytes[index]);
            index += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// Lit un fichier de configuration choisi par l'utilisateur.
#[tauri::command]
pub fn import_config(path: String) -> AppResult<serde_json::Value> {
    let path = Path::new(&path);
    check_json_path(path)?;
    if std::fs::metadata(path)?.len() > MAX_CONFIG_BYTES {
        return Err(AppError::msg("Fichier trop volumineux."));
    }
    let text = std::fs::read_to_string(path)?;
    serde_json::from_str(&text).map_err(|_| AppError::msg("Ce fichier n'est pas une configuration valide."))
}

/// Ferme réellement le Gaming Hub (toutes les fenêtres, fils de capture).
#[tauri::command]
pub fn quit_app(app: AppHandle) {
    app.exit(0);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn media_kinds() {
        assert!(media_folder("wallpaper").is_ok());
        assert!(media_folder("audio").is_ok());
        assert!(media_folder("../evil").is_err());
    }

    #[test]
    fn json_only() {
        assert!(check_json_path(Path::new("C:\\a\\config.json")).is_ok());
        assert!(check_json_path(Path::new("C:\\a\\config.exe")).is_err());
    }
}
