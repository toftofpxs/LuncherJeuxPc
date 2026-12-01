//! Vibrations de la manette Sony DualSense (PS5) par HID, sans DS4Windows ni
//! Steam Input. Format des rapports de sortie d'après le pilote Linux
//! `hid-playstation` (drivers/hid/hid-playstation.c) :
//!
//! - USB : rapport 0x02, puis la partie commune ;
//! - Bluetooth : rapport 0x31, numéro de séquence, étiquette 0x10, partie
//!   commune, puis CRC32 (graine 0xA2) sur les 74 premiers octets.
//!
//! Partie commune : `valid_flag0`, `valid_flag1`, moteur droit (aigu),
//! moteur gauche (grave), … `valid_flag2` à l'octet 38. La vibration
//! « compatible » est demandée par les deux mécanismes (anciens et récents
//! micrologiciels) ; ni les voyants ni la barre lumineuse ne sont touchés.

use std::sync::Mutex;
use std::time::{Duration, Instant};

use windows_sys::Win32::Devices::DeviceAndDriverInstallation::{
    SetupDiDestroyDeviceInfoList, SetupDiEnumDeviceInterfaces, SetupDiGetClassDevsW, SetupDiGetDeviceInterfaceDetailW,
    DIGCF_DEVICEINTERFACE, DIGCF_PRESENT, SP_DEVICE_INTERFACE_DATA, SP_DEVICE_INTERFACE_DETAIL_DATA_W,
};
use windows_sys::Win32::Devices::HumanInterfaceDevice::{
    HidD_FreePreparsedData, HidD_GetHidGuid, HidD_GetPreparsedData, HidP_GetCaps, HIDP_CAPS,
};
use windows_sys::Win32::Foundation::{CloseHandle, GENERIC_READ, GENERIC_WRITE, HANDLE, INVALID_HANDLE_VALUE};
use windows_sys::Win32::Storage::FileSystem::{CreateFileW, WriteFile, FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING};

const SONY: &str = "vid_054c";
/// DualSense et DualSense Edge.
const PRODUCTS: [&str; 2] = ["pid_0ce6", "pid_0df2"];
/// Service HID Bluetooth classique dans le chemin du périphérique.
const BLUETOOTH_HID: &str = "{00001124-0000-1000-8000-00805f9b34fb}";

const FLAG0_COMPATIBLE_VIBRATION: u8 = 0x01;
const FLAG0_HAPTICS_SELECT: u8 = 0x02;
const FLAG2_COMPATIBLE_VIBRATION2: u8 = 0x04;
const BT_REPORT_LEN: usize = 78;
/// Nouvelle recherche de manettes au plus toutes les 2 s (branchement).
const RESCAN: Duration = Duration::from_secs(2);

struct Pad {
    handle: HANDLE,
    report_len: usize,
    bluetooth: bool,
}

// Les poignées Windows sont utilisables depuis n'importe quel fil.
unsafe impl Send for Pad {}

impl Drop for Pad {
    fn drop(&mut self) {
        unsafe { CloseHandle(self.handle) };
    }
}

struct State {
    pads: Vec<Pad>,
    scanned: Option<Instant>,
    sequence: u8,
}

static STATE: Mutex<State> = Mutex::new(State { pads: Vec::new(), scanned: None, sequence: 0 });

fn wide_to_string(wide: &[u16]) -> String {
    let end = wide.iter().position(|c| *c == 0).unwrap_or(wide.len());
    String::from_utf16_lossy(&wide[..end])
}

/// Chemins des interfaces HID présentes.
fn hid_paths() -> Vec<String> {
    let mut paths = Vec::new();
    unsafe {
        let mut guid = std::mem::zeroed();
        HidD_GetHidGuid(&mut guid);
        let set = SetupDiGetClassDevsW(&guid, std::ptr::null(), std::ptr::null_mut(), DIGCF_PRESENT | DIGCF_DEVICEINTERFACE);
        if set == -1 {
            return paths;
        }
        for index in 0.. {
            let mut interface: SP_DEVICE_INTERFACE_DATA = std::mem::zeroed();
            interface.cbSize = std::mem::size_of::<SP_DEVICE_INTERFACE_DATA>() as u32;
            if SetupDiEnumDeviceInterfaces(set, std::ptr::null(), &guid, index, &mut interface) == 0 {
                break;
            }
            let mut required = 0u32;
            SetupDiGetDeviceInterfaceDetailW(set, &interface, std::ptr::null_mut(), 0, &mut required, std::ptr::null_mut());
            if required == 0 {
                continue;
            }
            // Tampon aligné sur 4 octets pour la structure à taille variable.
            let mut buffer = vec![0u32; (required as usize).div_ceil(4)];
            let detail = buffer.as_mut_ptr() as *mut SP_DEVICE_INTERFACE_DETAIL_DATA_W;
            (*detail).cbSize = std::mem::size_of::<SP_DEVICE_INTERFACE_DETAIL_DATA_W>() as u32;
            if SetupDiGetDeviceInterfaceDetailW(set, &interface, detail, required, std::ptr::null_mut(), std::ptr::null_mut()) != 0 {
                let path_ptr = std::ptr::addr_of!((*detail).DevicePath) as *const u16;
                let length = (required as usize - 4) / 2;
                paths.push(wide_to_string(std::slice::from_raw_parts(path_ptr, length)));
            }
        }
        SetupDiDestroyDeviceInfoList(set);
    }
    paths
}

pub fn is_dualsense(path: &str) -> bool {
    let lower = path.to_lowercase();
    lower.contains(SONY) && PRODUCTS.iter().any(|product| lower.contains(product))
}

fn open(path: &str) -> Option<Pad> {
    let wide: Vec<u16> = path.encode_utf16().chain(std::iter::once(0)).collect();
    unsafe {
        let handle = CreateFileW(
            wide.as_ptr(),
            GENERIC_READ | GENERIC_WRITE,
            FILE_SHARE_READ | FILE_SHARE_WRITE,
            std::ptr::null(),
            OPEN_EXISTING,
            0,
            std::ptr::null_mut(),
        );
        if handle == INVALID_HANDLE_VALUE {
            return None;
        }
        let mut preparsed = 0;
        let mut caps: HIDP_CAPS = std::mem::zeroed();
        let ok = HidD_GetPreparsedData(handle, &mut preparsed) && HidP_GetCaps(preparsed, &mut caps) >= 0;
        if preparsed != 0 {
            HidD_FreePreparsedData(preparsed);
        }
        // Seule l'interface qui accepte des rapports de sortie nous intéresse.
        if !ok || caps.OutputReportByteLength == 0 {
            CloseHandle(handle);
            return None;
        }
        let bluetooth = path.to_lowercase().contains(BLUETOOTH_HID);
        let report_len = usize::from(caps.OutputReportByteLength);
        Some(Pad { handle, report_len: if bluetooth { report_len.max(BT_REPORT_LEN) } else { report_len.max(48) }, bluetooth })
    }
}

/// Rapport de sortie USB (identifiant 0x02).
pub fn usb_report(len: usize, strong: u8, weak: u8) -> Vec<u8> {
    let mut report = vec![0u8; len.max(48)];
    report[0] = 0x02;
    write_common(&mut report[1..], strong, weak);
    report
}

/// Rapport de sortie Bluetooth (identifiant 0x31, séquence, CRC32).
pub fn bluetooth_report(sequence: u8, strong: u8, weak: u8) -> Vec<u8> {
    let mut report = vec![0u8; BT_REPORT_LEN];
    report[0] = 0x31;
    report[1] = (sequence & 0x0f) << 4;
    report[2] = 0x10;
    write_common(&mut report[3..], strong, weak);
    let crc = crc32(&[&[0xa2], &report[..BT_REPORT_LEN - 4]].concat());
    report[BT_REPORT_LEN - 4..].copy_from_slice(&crc.to_le_bytes());
    report
}

fn write_common(common: &mut [u8], strong: u8, weak: u8) {
    common[0] = FLAG0_COMPATIBLE_VIBRATION | FLAG0_HAPTICS_SELECT;
    common[1] = 0;
    common[2] = weak; // moteur droit, aigu
    common[3] = strong; // moteur gauche, grave
    common[38] = FLAG2_COMPATIBLE_VIBRATION2;
}

/// CRC32 (IEEE 802.3), celui qu'attend la manette en Bluetooth.
pub fn crc32(data: &[u8]) -> u32 {
    let mut crc = 0xffff_ffffu32;
    for byte in data {
        crc ^= u32::from(*byte);
        for _ in 0..8 {
            crc = if crc & 1 != 0 { (crc >> 1) ^ 0xedb8_8320 } else { crc >> 1 };
        }
    }
    !crc
}

/// Règle les moteurs (0–255) de toutes les DualSense ; renvoie combien
/// l'ont reçu.
pub fn set_motors(strong: u8, weak: u8) -> usize {
    let mut state = STATE.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let stale = state.scanned.is_none_or(|at| at.elapsed() > RESCAN);
    if state.pads.is_empty() && stale {
        state.pads = hid_paths().iter().filter(|path| is_dualsense(path)).filter_map(|path| open(path)).collect();
        state.scanned = Some(Instant::now());
    }
    let sequence = state.sequence;
    state.sequence = sequence.wrapping_add(1);
    let mut reached = 0;
    let mut failed = false;
    for pad in &state.pads {
        let report = if pad.bluetooth { bluetooth_report(sequence, strong, weak) } else { usb_report(pad.report_len, strong, weak) };
        let mut written = 0u32;
        let ok = unsafe { WriteFile(pad.handle, report.as_ptr(), report.len() as u32, &mut written, std::ptr::null_mut()) } != 0;
        if ok {
            reached += 1;
        } else {
            failed = true;
        }
    }
    // Manette débranchée : on refera la recherche au prochain appel.
    if failed {
        state.pads.clear();
    }
    reached
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crc32_matches_reference() {
        // Valeur de référence du CRC32 IEEE pour « 123456789 ».
        assert_eq!(crc32(b"123456789"), 0xcbf4_3926);
    }

    #[test]
    fn usb_report_layout() {
        let report = usb_report(64, 200, 100);
        assert_eq!(report.len(), 64);
        assert_eq!(report[0], 0x02);
        assert_eq!(report[1], 0x03, "vibration compatible + sélection");
        assert_eq!((report[3], report[4]), (100, 200), "moteur droit (aigu) puis gauche (grave)");
        assert_eq!(report[39], 0x04, "drapeau de vibration des micrologiciels récents");
        assert!(report[2] == 0 && report[40..].iter().all(|b| *b == 0), "voyants et barre lumineuse intacts");
    }

    #[test]
    fn bluetooth_report_layout() {
        let report = bluetooth_report(3, 255, 0);
        assert_eq!(report.len(), 78);
        assert_eq!(&report[..3], &[0x31, 0x30, 0x10]);
        assert_eq!(report[6], 255);
        let crc = crc32(&[&[0xa2], &report[..74]].concat());
        assert_eq!(&report[74..], &crc.to_le_bytes());
    }

    #[test]
    fn recognizes_dualsense_paths() {
        assert!(is_dualsense(r"\\?\hid#vid_054c&pid_0ce6&mi_03#8&3087572&0&0000#{4d1e55b2-f16f-11cf-88cb-001111000030}"));
        assert!(!is_dualsense(r"\\?\hid#vid_045e&pid_0b12#..."));
    }

    /// Sur la machine, manette DualSense branchée :
    /// `cargo test -- --ignored --nocapture dualsense_diagnostic` (vibre 1 s).
    #[test]
    #[ignore]
    fn dualsense_diagnostic() {
        let paths = hid_paths();
        let pads: Vec<&String> = paths.iter().filter(|p| is_dualsense(p)).collect();
        println!("{} interfaces HID, {} de DualSense", paths.len(), pads.len());
        for path in &pads {
            let opened = open(path);
            println!("  {path} → {}", match &opened {
                Some(pad) => format!("ouverte, rapport de sortie {} octets, {}", pad.report_len, if pad.bluetooth { "Bluetooth" } else { "USB" }),
                None => "pas de rapport de sortie (autre interface) ou accès refusé".into(),
            });
        }
        let reached = set_motors(200, 200);
        println!("vibration envoyée à {reached} manette(s)");
        std::thread::sleep(Duration::from_millis(1000));
        set_motors(0, 0);
    }
}
