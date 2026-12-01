//! Taille sur le disque des jeux dont la plateforme ne la fournit pas
//! (Xbox, Rockstar, Ubisoft, EA, jeux ajoutés à la main) : calculée en
//! arrière-plan en parcourant leur dossier, à chaque analyse de la bibliothèque.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::thread;

use tauri::{AppHandle, Emitter, Manager};

use crate::metadata::LIBRARY_UPDATED;
use crate::{db, AppState};

/// Garde-fou : au-delà, le dossier n'est probablement pas celui d'un jeu.
const MAX_ENTRIES: usize = 2_000_000;

pub fn spawn(app: AppHandle) {
    let already_running = app
        .state::<AppState>()
        .sizes_running
        .swap(true, Ordering::SeqCst);
    if already_running {
        return;
    }
    thread::spawn(move || {
        refresh(&app);
        app.state::<AppState>()
            .sizes_running
            .store(false, Ordering::SeqCst);
    });
}

fn refresh(app: &AppHandle) {
    let state = app.state::<AppState>();
    let Ok(pending) = db::games_needing_size(&state.db.lock().unwrap()) else {
        return;
    };
    let mut changed = false;
    for (id, dir) in pending {
        if let Some(size) = dir_size(Path::new(&dir)) {
            changed |= db::save_computed_size(&state.db.lock().unwrap(), &id, size).is_ok();
        }
    }
    if changed {
        let _ = app.emit(LIBRARY_UPDATED, ());
    }
}

/// Somme des fichiers d'un dossier, sans suivre les liens symboliques.
/// `None` pour la racine d'un disque ou un dossier démesuré.
fn dir_size(dir: &Path) -> Option<u64> {
    if !dir.is_dir() || dir.parent().is_none_or(|parent| parent.parent().is_none()) {
        return None;
    }
    let mut total = 0;
    let mut entries = 0;
    let mut stack: Vec<PathBuf> = vec![dir.to_path_buf()];
    while let Some(current) = stack.pop() {
        let Ok(children) = fs::read_dir(&current) else {
            continue;
        };
        for child in children.flatten() {
            entries += 1;
            if entries > MAX_ENTRIES {
                return None;
            }
            let Ok(meta) = fs::symlink_metadata(child.path()) else {
                continue;
            };
            if meta.is_dir() {
                stack.push(child.path());
            } else if meta.is_file() {
                total += meta.len();
            }
        }
    }
    Some(total)
}

#[cfg(test)]
mod tests {
    use super::dir_size;

    #[test]
    fn sums_nested_files_and_refuses_drive_roots() {
        let dir = std::env::temp_dir().join("gaming-hub-size-test");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("sub")).unwrap();
        std::fs::write(dir.join("a.bin"), [0u8; 100]).unwrap();
        std::fs::write(dir.join("sub").join("b.bin"), [0u8; 50]).unwrap();
        assert_eq!(dir_size(&dir), Some(150));
        let _ = std::fs::remove_dir_all(&dir);

        assert_eq!(dir_size(std::path::Path::new("C:\\")), None);
    }
}
