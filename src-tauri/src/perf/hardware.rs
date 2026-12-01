//! Profil matériel du PC, détecté et jamais codé en dur : processeur, carte
//! graphique et pilote, mémoire, écran, système. Enregistré dans les
//! réglages et actualisable à la demande (changement de carte, de RAM…).

use std::process::Stdio;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use sysinfo::{CpuRefreshKind, MemoryRefreshKind, RefreshKind, System};

use crate::replay::ffmpeg::command;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HardwareProfile {
    pub cpu_name: String,
    pub cpu_cores: Option<usize>,
    pub cpu_threads: usize,
    pub cpu_mhz: u64,
    pub gpu_name: Option<String>,
    pub gpu_vram_bytes: Option<u64>,
    /// `amd`, `nvidia`, `intel` ou `other`.
    pub gpu_vendor: String,
    pub driver_version: Option<String>,
    pub driver_date: Option<String>,
    /// Version d'AMD Software (Adrenalin), pour les cartes Radeon.
    pub radeon_software: Option<String>,
    pub ram_bytes: u64,
    pub ram_speed_mhz: Option<u32>,
    /// `DDR4`, `DDR5`…
    pub ram_type: Option<String>,
    pub ram_modules: Option<u32>,
    pub display_width: Option<u32>,
    pub display_height: Option<u32>,
    pub display_hz: Option<u32>,
    pub os: Option<String>,
    pub detected_at: i64,
}

pub fn detect() -> HardwareProfile {
    let system = System::new_with_specifics(
        RefreshKind::nothing()
            .with_cpu(CpuRefreshKind::nothing().with_frequency())
            .with_memory(MemoryRefreshKind::nothing().with_ram()),
    );
    let cpus = system.cpus();
    let adapter = adapter();
    let gpu_name = adapter.as_ref().map(|a| a.name.clone());
    let lower = gpu_name.clone().unwrap_or_default().to_lowercase();
    let gpu_vendor = if lower.contains("amd") || lower.contains("radeon") {
        "amd"
    } else if lower.contains("nvidia") || lower.contains("geforce") {
        "nvidia"
    } else if lower.contains("intel") {
        "intel"
    } else {
        "other"
    };
    let memory = memory_modules();
    let display = display_mode();
    HardwareProfile {
        cpu_name: cpus.first().map(|cpu| cpu.brand().trim().to_string()).unwrap_or_default(),
        cpu_cores: system.physical_core_count(),
        cpu_threads: cpus.len(),
        cpu_mhz: cpus.iter().map(|cpu| cpu.frequency()).max().unwrap_or(0),
        gpu_name,
        gpu_vram_bytes: adapter.as_ref().map(|a| a.memory).filter(|bytes| *bytes > 0),
        gpu_vendor: gpu_vendor.into(),
        driver_version: adapter.as_ref().and_then(|a| a.driver_version.clone()),
        driver_date: adapter.as_ref().and_then(|a| a.driver_date.clone()),
        radeon_software: adapter.and_then(|a| a.radeon_software),
        ram_bytes: system.total_memory(),
        ram_speed_mhz: memory.as_ref().and_then(|m| m.speed),
        ram_type: memory.as_ref().and_then(|m| m.kind.clone()),
        ram_modules: memory.map(|m| m.modules),
        display_width: display.map(|d| d.0),
        display_height: display.map(|d| d.1),
        display_hz: display.map(|d| d.2).filter(|hz| *hz > 1),
        os: System::long_os_version(),
        detected_at: crate::db::now(),
    }
}

struct Adapter {
    name: String,
    memory: u64,
    driver_version: Option<String>,
    driver_date: Option<String>,
    radeon_software: Option<String>,
}

/// Carte graphique principale (celle qui a le plus de mémoire) et son
/// pilote, lus dans la classe « Display » du registre.
#[cfg(windows)]
fn adapter() -> Option<Adapter> {
    use winreg::enums::HKEY_LOCAL_MACHINE;
    use winreg::RegKey;

    const DISPLAY_CLASS: &str = r"SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}";
    let class = RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey(DISPLAY_CLASS).ok()?;
    let active = active_adapter_name();
    class
        .enum_keys()
        .flatten()
        .filter(|name| name.chars().all(|c| c.is_ascii_digit()))
        .filter_map(|name| {
            let key = class.open_subkey(&name).ok()?;
            let desc: String = key.get_value("DriverDesc").ok()?;
            if desc.contains("Basic Render") || desc.contains("Basic Display") {
                return None;
            }
            let memory = key
                .get_value::<u64, _>("HardwareInformation.qwMemorySize")
                .ok()
                .or_else(|| key.get_value::<u32, _>("HardwareInformation.MemorySize").ok().map(u64::from))
                .unwrap_or(0);
            let text = |value: &str| key.get_value::<String, _>(value).ok().filter(|text| !text.trim().is_empty());
            Some(Adapter {
                name: desc.trim().to_string(),
                memory,
                driver_version: text("DriverVersion"),
                driver_date: text("DriverDate"),
                radeon_software: text("RadeonSoftwareVersion"),
            })
        })
        // Le registre garde les cartes retirées du PC : celle qui pilote
        // l'écran principal passe d'abord, puis la plus dotée en mémoire.
        .max_by_key(|adapter| (active.as_deref() == Some(adapter.name.as_str()), adapter.memory))
}

/// Nom de la carte qui pilote l'écran principal.
#[cfg(windows)]
pub(crate) fn active_adapter_name() -> Option<String> {
    use windows_sys::Win32::Graphics::Gdi::{EnumDisplayDevicesW, DISPLAY_DEVICEW, DISPLAY_DEVICE_PRIMARY_DEVICE};

    for index in 0..16 {
        // SAFETY : structure initialisée à zéro avec sa taille, comme le demande l'API.
        let device = unsafe {
            let mut device: DISPLAY_DEVICEW = std::mem::zeroed();
            device.cb = std::mem::size_of::<DISPLAY_DEVICEW>() as u32;
            if EnumDisplayDevicesW(std::ptr::null(), index, &mut device, 0) == 0 {
                return None;
            }
            device
        };
        if device.StateFlags & DISPLAY_DEVICE_PRIMARY_DEVICE != 0 {
            let length = device.DeviceString.iter().position(|c| *c == 0).unwrap_or(device.DeviceString.len());
            return Some(String::from_utf16_lossy(&device.DeviceString[..length]).trim().to_string());
        }
    }
    None
}

#[cfg(not(windows))]
fn adapter() -> Option<Adapter> {
    None
}

/// Résolution et fréquence actuelles de l'écran principal.
#[cfg(windows)]
fn display_mode() -> Option<(u32, u32, u32)> {
    use windows_sys::Win32::Graphics::Gdi::{EnumDisplaySettingsW, DEVMODEW, ENUM_CURRENT_SETTINGS};

    // SAFETY : structure initialisée à zéro avec sa taille, comme le demande l'API.
    unsafe {
        let mut mode: DEVMODEW = std::mem::zeroed();
        mode.dmSize = std::mem::size_of::<DEVMODEW>() as u16;
        (EnumDisplaySettingsW(std::ptr::null(), ENUM_CURRENT_SETTINGS, &mut mode) != 0)
            .then_some((mode.dmPelsWidth, mode.dmPelsHeight, mode.dmDisplayFrequency))
    }
}

#[cfg(not(windows))]
fn display_mode() -> Option<(u32, u32, u32)> {
    None
}

struct Memory {
    speed: Option<u32>,
    kind: Option<String>,
    modules: u32,
}

/// Barrettes de mémoire (fréquence, type), par WMI : Windows ne les expose
/// pas autrement sans pilote. Absent si PowerShell ne répond pas.
fn memory_modules() -> Option<Memory> {
    let output = command(std::path::Path::new("powershell.exe"))
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "Get-CimInstance Win32_PhysicalMemory | Select-Object Speed,ConfiguredClockSpeed,SMBIOSMemoryType | ConvertTo-Json -Compress",
        ])
        .stdin(Stdio::null())
        .output()
        .ok()?;
    parse_memory(&String::from_utf8_lossy(&output.stdout))
}

fn parse_memory(json: &str) -> Option<Memory> {
    let value: Value = serde_json::from_str(json.trim()).ok()?;
    let modules: Vec<Value> = match value {
        Value::Array(list) => list,
        Value::Object(_) => vec![value],
        _ => return None,
    };
    let first = modules.first()?;
    let number = |key: &str| first[key].as_u64().filter(|n| *n > 0).map(|n| n as u32);
    Some(Memory {
        // Fréquence réellement configurée (profil XMP / DOCP), sinon nominale.
        speed: number("ConfiguredClockSpeed").or_else(|| number("Speed")),
        kind: match first["SMBIOSMemoryType"].as_u64() {
            Some(24) => Some("DDR3".into()),
            Some(26) => Some("DDR4".into()),
            Some(34) => Some("DDR5".into()),
            _ => None,
        },
        modules: modules.len() as u32,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_one_or_several_memory_modules() {
        let memory = parse_memory(
            r#"[{"Speed":3200,"ConfiguredClockSpeed":3200,"SMBIOSMemoryType":26},{"Speed":3200,"ConfiguredClockSpeed":3200,"SMBIOSMemoryType":26}]"#,
        )
        .unwrap();
        assert_eq!((memory.speed, memory.kind.as_deref(), memory.modules), (Some(3200), Some("DDR4"), 2));
        let memory = parse_memory(r#"{"Speed":5600,"ConfiguredClockSpeed":null,"SMBIOSMemoryType":34}"#).unwrap();
        assert_eq!((memory.speed, memory.kind.as_deref(), memory.modules), (Some(5600), Some("DDR5"), 1));
        assert!(parse_memory("").is_none());
    }

    /// Profil réel de la machine : cargo test hardware_live -- --ignored --nocapture
    #[test]
    #[ignore]
    fn hardware_live() {
        println!("{}", serde_json::to_string_pretty(&detect()).unwrap());
    }
}
