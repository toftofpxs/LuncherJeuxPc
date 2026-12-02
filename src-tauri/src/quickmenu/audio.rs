//! Volumes : général (sortie par défaut) et par application (sessions audio
//! du mélangeur de volume de Windows) pour le jeu en cours et le lecteur de
//! musique.

use serde::Serialize;
use windows::core::{Interface, Result};
use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
use windows::Win32::Media::Audio::{
    eMultimedia, eRender, IAudioSessionControl2, IAudioSessionManager2, IMMDevice, IMMDeviceEnumerator,
    ISimpleAudioVolume, MMDeviceEnumerator,
};
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED};

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Level {
    /// 0–1.
    pub volume: f32,
    pub muted: bool,
}

fn com() {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }
}

fn endpoint() -> Result<IMMDevice> {
    com();
    unsafe {
        let enumerator: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        enumerator.GetDefaultAudioEndpoint(eRender, eMultimedia)
    }
}

fn master_control() -> Result<IAudioEndpointVolume> {
    unsafe { endpoint()?.Activate(CLSCTX_ALL, None) }
}

pub fn master() -> Option<Level> {
    let control = master_control().ok()?;
    unsafe {
        Some(Level { volume: control.GetMasterVolumeLevelScalar().ok()?, muted: control.GetMute().ok()?.as_bool() })
    }
}

pub fn set_master(volume: Option<f32>, muted: Option<bool>) -> Result<()> {
    let control = master_control()?;
    unsafe {
        if let Some(volume) = volume {
            control.SetMasterVolumeLevelScalar(volume.clamp(0.0, 1.0), std::ptr::null())?;
        }
        if let Some(muted) = muted {
            control.SetMute(muted, std::ptr::null())?;
        }
    }
    Ok(())
}

/// Volumes des sessions audio dont le processus satisfait `matches`.
fn sessions(matches: &dyn Fn(u32) -> bool) -> Vec<ISimpleAudioVolume> {
    let mut found = Vec::new();
    let Ok(device) = endpoint() else { return found };
    unsafe {
        let Ok(manager) = device.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None) else { return found };
        let Ok(list) = manager.GetSessionEnumerator() else { return found };
        let count = list.GetCount().unwrap_or(0);
        for index in 0..count {
            let Ok(control) = list.GetSession(index) else { continue };
            let Ok(control2) = control.cast::<IAudioSessionControl2>() else { continue };
            // Sessions système (sons de Windows) : pas de processus unique.
            let Ok(pid) = control2.GetProcessId() else { continue };
            if pid != 0 && matches(pid) {
                if let Ok(volume) = control.cast::<ISimpleAudioVolume>() {
                    found.push(volume);
                }
            }
        }
    }
    found
}

/// Volume d'une application (première session trouvée) ; `None` si elle
/// n'a pas de session audio.
pub fn app_level(matches: &dyn Fn(u32) -> bool) -> Option<Level> {
    let volume = sessions(matches).into_iter().next()?;
    unsafe { Some(Level { volume: volume.GetMasterVolume().ok()?, muted: volume.GetMute().ok()?.as_bool() }) }
}

/// Règle toutes les sessions de l'application ; `false` si aucune.
pub fn set_app(matches: &dyn Fn(u32) -> bool, volume: Option<f32>, muted: Option<bool>) -> bool {
    let list = sessions(matches);
    for session in &list {
        unsafe {
            if let Some(volume) = volume {
                let _ = session.SetMasterVolume(volume.clamp(0.0, 1.0), std::ptr::null());
            }
            if let Some(muted) = muted {
                let _ = session.SetMute(muted, std::ptr::null());
            }
        }
    }
    !list.is_empty()
}
