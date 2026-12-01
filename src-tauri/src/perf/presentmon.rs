//! PresentMon (Intel, licence MIT) : mesure des images présentées par le jeu
//! à partir des événements ETW de Windows, sans rien injecter dans le jeu.
//!
//! Le Hub lance l'application console officielle et lit son CSV sur la
//! sortie standard. Windows n'ouvre ces événements qu'aux membres du groupe
//! « Utilisateurs du journal de performances » (ou aux administrateurs) :
//! sans ce droit, la session se poursuit sans mesure des images.

use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;

use super::frames::{Bucket, Columns};
use crate::replay::ffmpeg::{command, spawn};

const LATEST_RELEASE: &str = "https://api.github.com/repos/GameTechDev/PresentMon/releases/latest";
const EXE_NAME: &str = "PresentMon.exe";
/// Session ETW propre au Hub : n'interfère pas avec un PresentMon ouvert
/// par l'utilisateur.
const SESSION_NAME: &str = "GamingHubPerf";
/// Groupe local « Utilisateurs du journal de performances ».
const PERF_LOG_USERS_SID: &str = "S-1-5-32-559";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolStatus {
    pub installed: bool,
    pub path: Option<String>,
    pub version: Option<String>,
    /// `ok`, `denied` ou `unknown`.
    pub access: &'static str,
}

fn install_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("presentmon")
}

pub fn locate(data_dir: &Path) -> Option<PathBuf> {
    let mut candidates = vec![install_dir(data_dir).join(EXE_NAME)];
    if let Some(dir) = std::env::current_exe().ok().and_then(|exe| exe.parent().map(Path::to_path_buf)) {
        candidates.push(dir.join(EXE_NAME));
    }
    if let Some(path) = std::env::var_os("PATH") {
        candidates.extend(std::env::split_paths(&path).map(|dir| dir.join(EXE_NAME)));
    }
    candidates.into_iter().find(|path| path.is_file())
}

pub fn status(data_dir: &Path) -> ToolStatus {
    let path = locate(data_dir);
    let version = path
        .as_ref()
        .and_then(|path| fs::read_to_string(path.with_file_name("version.txt")).ok())
        .map(|version| version.trim().to_string())
        .filter(|version| !version.is_empty());
    ToolStatus {
        installed: path.is_some(),
        path: path.map(|path| path.to_string_lossy().into_owned()),
        version,
        access: access(),
    }
}

/// Le compte peut-il ouvrir une session ETW ? Lu dans le jeton du Hub :
/// groupe « Utilisateurs du journal de performances » ou droits élevés.
pub fn access() -> &'static str {
    let system = std::env::var_os("SystemRoot").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
    let output = command(&system.join("System32").join("whoami.exe"))
        .args(["/groups", "/fo", "csv", "/nh"])
        .stdin(Stdio::null())
        .output();
    let Ok(output) = output else { return "unknown" };
    let text = String::from_utf8_lossy(&output.stdout);
    if text.trim().is_empty() {
        return "unknown";
    }
    // S-1-16-12288 et au-delà : niveau d'intégrité élevé (administrateur).
    let allowed = text.lines().any(|line| {
        (line.contains(PERF_LOG_USERS_SID) && !line.to_lowercase().contains("deny"))
            || line.contains("S-1-16-12288")
            || line.contains("S-1-16-16384")
    });
    if allowed { "ok" } else { "denied" }
}

/// Ajoute le compte courant au groupe « Utilisateurs du journal de
/// performances ». Windows demande une confirmation d'administrateur (UAC) ;
/// le droit s'applique à la prochaine ouverture de session.
#[cfg(windows)]
pub fn request_access() -> Result<(), String> {
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_HIDE;

    let user = match (std::env::var("USERDOMAIN"), std::env::var("USERNAME")) {
        (Ok(domain), Ok(name)) => format!("{domain}\\{name}"),
        (_, Ok(name)) => name,
        _ => return Err("Nom du compte Windows introuvable.".into()),
    };
    if user.contains(['\'', '"', '`', '$', ';']) {
        return Err("Nom de compte non pris en charge : ajoutez-le au groupe depuis « Gestion de l’ordinateur ».".into());
    }
    let script = format!("Add-LocalGroupMember -SID '{PERF_LOG_USERS_SID}' -Member '{user}'");
    let wide = |text: &str| text.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
    let (verb, file) = (wide("runas"), wide("powershell.exe"));
    let args = wide(&format!("-NoProfile -WindowStyle Hidden -Command \"{script}\""));
    let code = unsafe {
        ShellExecuteW(std::ptr::null_mut(), verb.as_ptr(), file.as_ptr(), args.as_ptr(), std::ptr::null(), SW_HIDE)
    } as isize;
    if code > 32 {
        Ok(())
    } else {
        Err("La demande d’autorisation a été refusée ou annulée.".into())
    }
}

#[cfg(not(windows))]
pub fn request_access() -> Result<(), String> {
    Err("Disponible uniquement sous Windows.".into())
}

/// Télécharge l'application console de la dernière version publiée par
/// Intel sur GitHub et l'installe dans le dossier de données du Hub.
pub fn install(data_dir: &Path) -> Result<PathBuf, String> {
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(20))
        .timeout_read(Duration::from_secs(60))
        .user_agent("GamingHub")
        .build();
    let release: Value = agent
        .get(LATEST_RELEASE)
        .call()
        .map_err(|e| format!("GitHub est injoignable : {e}"))?
        .into_json()
        .map_err(|e| format!("Réponse de GitHub illisible : {e}"))?;
    let asset = release["assets"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|asset| {
            asset["name"].as_str().is_some_and(|name| name.starts_with("PresentMon-") && name.ends_with("-x64.exe"))
        })
        .ok_or("La dernière version de PresentMon ne propose pas d’application console.")?;
    let url = asset["browser_download_url"].as_str().ok_or("Lien de téléchargement absent.")?;
    if !url.starts_with("https://github.com/GameTechDev/PresentMon/") {
        return Err("Lien de téléchargement inattendu.".into());
    }

    let mut bytes = Vec::new();
    agent
        .get(url)
        .call()
        .map_err(|e| format!("Téléchargement impossible : {e}"))?
        .into_reader()
        .take(64 << 20)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("Téléchargement interrompu : {e}"))?;
    if bytes.len() < 100_000 || !bytes.starts_with(b"MZ") {
        return Err("Le fichier téléchargé n’est pas un exécutable valide.".into());
    }
    let dir = install_dir(data_dir);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let target = dir.join(EXE_NAME);
    fs::File::create(&target).and_then(|mut file| file.write_all(&bytes)).map_err(|e| e.to_string())?;
    let version = release["tag_name"].as_str().unwrap_or_default().trim_start_matches('v');
    let _ = fs::write(dir.join("version.txt"), version);
    Ok(target)
}

/// Capture en cours.
pub struct Capture {
    child: Child,
    /// Noms d'exécutables suivis.
    pub names: Vec<String>,
    pub bucket: Arc<Mutex<Bucket>>,
    errors: Arc<Mutex<String>>,
}

impl Capture {
    /// Lance PresentMon sur les processus du jeu.
    pub fn start(exe: &Path, names: &[String]) -> Result<Self, String> {
        let mut cmd = command(exe);
        cmd.args(["--output_stdout", "--no_console_stats", "--stop_existing_session", "--session_name", SESSION_NAME])
            // Latence d'entrée et temps GPU par image : inutiles ici, autant
            // d'événements que PresentMon n'a pas à traiter.
            .args(["--no_track_input", "--no_track_gpu"]);
        for name in names {
            cmd.args(["--process_name", name]);
        }
        cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
        let mut child = spawn(&mut cmd, false).map_err(|e| format!("PresentMon ne démarre pas ({e})."))?;

        let bucket = Arc::new(Mutex::new(Bucket::default()));
        let errors = Arc::new(Mutex::new(String::new()));
        if let Some(stdout) = child.stdout.take() {
            let bucket = bucket.clone();
            let errors = errors.clone();
            thread::spawn(move || {
                let mut columns: Option<Columns> = None;
                for line in BufReader::new(stdout).lines() {
                    let Ok(line) = line else { break };
                    match &columns {
                        Some(columns) => {
                            if let Some(frame) = columns.frame(&line) {
                                bucket.lock().unwrap().push(frame);
                            }
                        }
                        None => match Columns::parse(&line) {
                            Some(parsed) => columns = Some(parsed),
                            // Avant l'en-tête : messages d'erreur éventuels.
                            None => note(&errors, &line),
                        },
                    }
                }
            });
        }
        if let Some(stderr) = child.stderr.take() {
            let errors = errors.clone();
            thread::spawn(move || {
                for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                    note(&errors, &line);
                }
            });
        }
        Ok(Capture { child, names: names.to_vec(), bucket, errors })
    }

    /// PresentMon s'est-il arrêté de lui-même ? Renvoie alors le statut de
    /// la mesure (`access_denied` ou `error`) et le message à afficher.
    pub fn failure(&mut self) -> Option<(&'static str, String)> {
        self.child.try_wait().ok().flatten()?;
        let text = self.errors.lock().unwrap().trim().to_string();
        let lower = text.to_lowercase();
        let denied = ["access", "denied", "privilege", "performance log users", "elevat", "administrator"]
            .iter()
            .any(|word| lower.contains(word));
        Some(if denied {
            ("access_denied", "Windows a refusé l’accès aux événements d’affichage (droits insuffisants).".to_string())
        } else if text.is_empty() {
            ("error", "PresentMon s’est arrêté sans message.".to_string())
        } else {
            ("error", text.chars().take(300).collect())
        })
    }

    pub fn stop(mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn note(errors: &Mutex<String>, line: &str) {
    let mut errors = errors.lock().unwrap();
    if errors.len() < 2000 && !line.trim().is_empty() {
        errors.push_str(line.trim());
        errors.push('\n');
    }
}
