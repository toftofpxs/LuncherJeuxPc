//! Manettes Sony (DualSense, DualSense Edge, DualShock 4) lues directement
//! en HID, sans DS4Windows ni Steam Input : c'est la seule façon de voir la
//! touche PS. Chaque manette a son fil de lecture (lecture partagée : le jeu
//! et Steam continuent de la lire normalement).
//!
//! Formats des rapports d'entrée d'après le pilote Linux `hid-playstation`
//! et SDL (`SDL_hidapi_ps5.c`, `SDL_hidapi_ps4.c`) :
//! - DualSense USB : 0x01, données complètes à partir de l'octet 1 ;
//! - DualSense Bluetooth : 0x01 « simplifié » tant que le mode complet n'est
//!   pas activé, puis 0x31 (données complètes à partir de l'octet 2) ;
//! - DualShock 4 USB : 0x01 (octet 1) ; Bluetooth : 0x11 (octet 3) ou 0x01.

use std::collections::HashMap;
use std::sync::Mutex;
use std::thread;
use std::time::Duration;

use super::pad::{self, PadState};

const SONY: &str = "vid_054c";
const DUALSENSE: [&str; 2] = ["pid_0ce6", "pid_0df2"];
const DUALSHOCK4: [&str; 3] = ["pid_05c4", "pid_09cc", "pid_0ba0"];
/// Service HID Bluetooth classique dans le chemin du périphérique.
const BLUETOOTH_HID: &str = "{00001124-0000-1000-8000-00805f9b34fb}";
const RESCAN: Duration = Duration::from_secs(2);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Model {
    DualSense,
    DualShock4,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Battery {
    pub percent: u8,
    pub charging: bool,
}

#[derive(Debug, Clone)]
pub struct Device {
    pub model: Model,
    pub bluetooth: bool,
    pub state: PadState,
    pub battery: Option<Battery>,
}

static DEVICES: Mutex<Option<HashMap<String, Device>>> = Mutex::new(None);

fn with_devices<T>(f: impl FnOnce(&mut HashMap<String, Device>) -> T) -> T {
    let mut guard = DEVICES.lock().unwrap();
    f(guard.get_or_insert_with(HashMap::new))
}

pub fn model_of(path: &str) -> Option<Model> {
    let lower = path.to_lowercase();
    if !lower.contains(SONY) {
        return None;
    }
    if DUALSENSE.iter().any(|pid| lower.contains(pid)) {
        Some(Model::DualSense)
    } else if DUALSHOCK4.iter().any(|pid| lower.contains(pid)) {
        Some(Model::DualShock4)
    } else {
        None
    }
}

/// État de toutes les manettes Sony lues en ce moment.
pub fn states() -> Vec<PadState> {
    with_devices(|devices| devices.values().map(|device| device.state).collect())
}

pub fn devices() -> Vec<Device> {
    with_devices(|devices| devices.values().cloned().collect())
}

/// Manettes lues avec leur chemin (identifiant stable tant qu'elles restent
/// branchées), dans un ordre constant.
pub fn devices_by_path() -> Vec<(String, Device)> {
    let mut list =
        with_devices(|devices| devices.iter().map(|(path, device)| (path.clone(), device.clone())).collect::<Vec<_>>());
    list.sort_by(|a, b| a.0.cmp(&b.0));
    list
}

/* ---------------------------------------------------------------- */
/* Décodage des rapports (fonctions pures, testées)                   */
/* ---------------------------------------------------------------- */

/// Croix directionnelle codée en « hat » (0 = haut, puis sens horaire, 8 = rien).
fn hat(value: u8) -> u16 {
    match value & 0x0F {
        0 => pad::UP,
        1 => pad::UP | pad::RIGHT,
        2 => pad::RIGHT,
        3 => pad::DOWN | pad::RIGHT,
        4 => pad::DOWN,
        5 => pad::DOWN | pad::LEFT,
        6 => pad::LEFT,
        7 => pad::UP | pad::LEFT,
        _ => 0,
    }
}

/// Trois octets de boutons, communs aux DualSense et DualShock 4, traduits
/// dans la disposition XInput.
fn buttons(b0: u8, b1: u8, b2: u8) -> u16 {
    let mut out = hat(b0);
    let map = [
        (b0 & 0x10, pad::X),     // Carré
        (b0 & 0x20, pad::A),     // Croix
        (b0 & 0x40, pad::B),     // Rond
        (b0 & 0x80, pad::Y),     // Triangle
        (b1 & 0x01, pad::LB),    // L1
        (b1 & 0x02, pad::RB),    // R1
        (b1 & 0x10, pad::BACK),  // Créer / Share
        (b1 & 0x20, pad::START), // Options
        (b1 & 0x40, pad::LS),    // L3
        (b1 & 0x80, pad::RS),    // R3
        (b2 & 0x01, pad::GUIDE), // PS
    ];
    for (bit, button) in map {
        if bit != 0 {
            out |= button;
        }
    }
    out
}

fn axis(value: u8) -> f32 {
    ((f32::from(value) - 128.0) / 127.0).clamp(-1.0, 1.0)
}

/// Décode un rapport d'entrée ; `None` si son format n'est pas reconnu.
pub fn parse_report(model: Model, bluetooth: bool, data: &[u8]) -> Option<(PadState, Option<Battery>)> {
    // (début des sticks, position des trois octets de boutons, position des
    // gâchettes, octet d'état de la batterie). Rapports complets de la
    // DualSense : gâchettes juste après les sticks ; rapports « simples » et
    // DualShock 4 : juste après les boutons.
    let (sticks, buttons_at, triggers_at, status_at) = match (model, bluetooth, *data.first()?) {
        (Model::DualSense, false, 0x01) => (1, 8, 5, Some(53)),
        (Model::DualSense, true, 0x31) => (2, 9, 6, Some(54)),
        (Model::DualSense, true, 0x01) => (1, 5, 8, None),
        (Model::DualShock4, _, 0x01) => (1, 5, 8, None),
        (Model::DualShock4, true, 0x11) => (3, 7, 10, None),
        _ => return None,
    };
    if data.len() < buttons_at + 3 || data.len() < triggers_at + 2 {
        return None;
    }
    let b2 = data[buttons_at + 2];
    let mut extra = 0;
    if b2 & 0x02 != 0 {
        extra |= pad::EXTRA_TOUCHPAD;
    }
    if model == Model::DualSense && b2 & 0x04 != 0 {
        extra |= pad::EXTRA_MUTE;
    }
    let state = PadState {
        buttons: buttons(data[buttons_at], data[buttons_at + 1], b2),
        lx: axis(data[sticks]),
        ly: axis(data[sticks + 1]),
        rx: axis(data[sticks + 2]),
        ry: axis(data[sticks + 3]),
        lt: f32::from(data[triggers_at]) / 255.0,
        rt: f32::from(data[triggers_at + 1]) / 255.0,
        extra,
    };
    let battery = status_at.and_then(|at| data.get(at)).map(|status| {
        let level = status & 0x0F;
        let charge = (status & 0xF0) >> 4;
        Battery { percent: if charge == 2 { 100 } else { (level * 10 + 5).min(100) }, charging: charge == 1 }
    });
    Some((state, battery))
}

/* ---------------------------------------------------------------- */
/* Lecture                                                           */
/* ---------------------------------------------------------------- */

pub fn spawn() {
    thread::Builder::new().name("quick-menu-hid".into()).spawn(scan_loop).ok();
}

fn scan_loop() {
    loop {
        for (path, model) in native::sony_gamepads() {
            let known = with_devices(|devices| {
                if devices.contains_key(&path) {
                    return true;
                }
                devices.insert(
                    path.clone(),
                    Device {
                        model,
                        bluetooth: path.to_lowercase().contains(BLUETOOTH_HID),
                        state: PadState::default(),
                        battery: None,
                    },
                );
                false
            });
            if !known {
                let reader_path = path.clone();
                let started = thread::Builder::new()
                    .name("quick-menu-hid-reader".into())
                    .spawn(move || read_loop(reader_path, model));
                if started.is_err() {
                    with_devices(|devices| devices.remove(&path));
                }
            }
        }
        thread::sleep(RESCAN);
    }
}

fn read_loop(path: String, model: Model) {
    let bluetooth = path.to_lowercase().contains(BLUETOOTH_HID);
    if let Some(reader) = native::Reader::open(&path) {
        let mut buffer = vec![0u8; reader.report_len.max(64)];
        while let Some(len) = reader.read(&mut buffer) {
            if let Some((state, battery)) = parse_report(model, bluetooth, &buffer[..len]) {
                with_devices(|devices| {
                    if let Some(device) = devices.get_mut(&path) {
                        device.state = state;
                        if battery.is_some() {
                            device.battery = battery;
                        }
                    }
                });
            }
        }
    }
    // Débranchée (ou inaccessible) : oubliée, une nouvelle recherche la retrouvera.
    with_devices(|devices| devices.remove(&path));
    thread::sleep(RESCAN);
}

mod native {
    use super::{model_of, Model};
    use windows_sys::Win32::Devices::DeviceAndDriverInstallation::{
        SetupDiDestroyDeviceInfoList, SetupDiEnumDeviceInterfaces, SetupDiGetClassDevsW,
        SetupDiGetDeviceInterfaceDetailW, DIGCF_DEVICEINTERFACE, DIGCF_PRESENT, SP_DEVICE_INTERFACE_DATA,
        SP_DEVICE_INTERFACE_DETAIL_DATA_W,
    };
    use windows_sys::Win32::Devices::HumanInterfaceDevice::{
        HidD_FreePreparsedData, HidD_GetHidGuid, HidD_GetPreparsedData, HidP_GetCaps, HIDP_CAPS,
    };
    use windows_sys::Win32::Foundation::{CloseHandle, GENERIC_READ, HANDLE, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::Storage::FileSystem::{CreateFileW, ReadFile, FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING};

    fn wide_to_string(wide: &[u16]) -> String {
        let end = wide.iter().position(|c| *c == 0).unwrap_or(wide.len());
        String::from_utf16_lossy(&wide[..end])
    }

    /// Interfaces HID présentes des manettes Sony reconnues.
    pub fn sony_gamepads() -> Vec<(String, Model)> {
        let mut found = Vec::new();
        unsafe {
            let mut guid = std::mem::zeroed();
            HidD_GetHidGuid(&mut guid);
            let set = SetupDiGetClassDevsW(&guid, std::ptr::null(), std::ptr::null_mut(), DIGCF_PRESENT | DIGCF_DEVICEINTERFACE);
            if set == -1 {
                return found;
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
                let mut buffer = vec![0u64; (required as usize).div_ceil(8)];
                let detail = buffer.as_mut_ptr() as *mut SP_DEVICE_INTERFACE_DETAIL_DATA_W;
                (*detail).cbSize = std::mem::size_of::<SP_DEVICE_INTERFACE_DETAIL_DATA_W>() as u32;
                if SetupDiGetDeviceInterfaceDetailW(set, &interface, detail, required, std::ptr::null_mut(), std::ptr::null_mut()) == 0 {
                    continue;
                }
                let offset = std::mem::offset_of!(SP_DEVICE_INTERFACE_DETAIL_DATA_W, DevicePath);
                let chars = (required as usize - offset) / 2;
                let path_ptr = (detail as *const u8).add(offset) as *const u16;
                let path = wide_to_string(std::slice::from_raw_parts(path_ptr, chars));
                if let Some(model) = model_of(&path) {
                    found.push((path, model));
                }
            }
            SetupDiDestroyDeviceInfoList(set);
        }
        found
    }

    pub struct Reader {
        handle: HANDLE,
        pub report_len: usize,
    }

    // Poignée Windows utilisée par un seul fil à la fois.
    unsafe impl Send for Reader {}

    impl Drop for Reader {
        fn drop(&mut self) {
            unsafe { CloseHandle(self.handle) };
        }
    }

    impl Reader {
        /// Ouvre la collection « manette » (page 1, usage 5) en lecture partagée.
        pub fn open(path: &str) -> Option<Reader> {
            let wide: Vec<u16> = path.encode_utf16().chain(Some(0)).collect();
            unsafe {
                let handle = CreateFileW(
                    wide.as_ptr(),
                    GENERIC_READ,
                    FILE_SHARE_READ | FILE_SHARE_WRITE,
                    std::ptr::null(),
                    OPEN_EXISTING,
                    0,
                    std::ptr::null_mut(),
                );
                if handle == INVALID_HANDLE_VALUE {
                    return None;
                }
                let mut reader = Reader { handle, report_len: 0 };
                let mut preparsed = 0;
                if !HidD_GetPreparsedData(handle, &mut preparsed) {
                    return None;
                }
                let mut caps: HIDP_CAPS = std::mem::zeroed();
                let status = HidP_GetCaps(preparsed, &mut caps);
                HidD_FreePreparsedData(preparsed);
                if status != 0x0011_0000 || caps.UsagePage != 1 || !matches!(caps.Usage, 4 | 5) {
                    return None;
                }
                reader.report_len = caps.InputReportByteLength as usize;
                Some(reader)
            }
        }

        /// Prochain rapport (bloquant) ; `None` si la manette a disparu.
        pub fn read(&self, buffer: &mut [u8]) -> Option<usize> {
            let mut read = 0u32;
            let ok = unsafe {
                ReadFile(self.handle, buffer.as_mut_ptr(), buffer.len() as u32, &mut read, std::ptr::null_mut())
            };
            (ok != 0 && read > 0).then_some(read as usize)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognizes_sony_models() {
        assert_eq!(model_of(r"\\?\hid#vid_054c&pid_0ce6&mi_03#7&1"), Some(Model::DualSense));
        assert_eq!(model_of(r"\\?\HID#VID_054C&PID_09CC#7&1"), Some(Model::DualShock4));
        assert_eq!(model_of(r"\\?\hid#vid_045e&pid_0b13#7&1"), None);
    }

    #[test]
    fn dualsense_usb_report() {
        let mut data = vec![0u8; 64];
        data[0] = 0x01;
        data[1] = 128; // stick gauche centré
        data[2] = 0; // poussé vers le haut
        data[8] = 0x20 | 0x08; // Croix, croix directionnelle relâchée
        data[9] = 0x02; // R1
        data[10] = 0x01; // PS
        data[53] = 0x18; // charge, niveau 8
        data[3] = 255; // stick droit à fond à droite
        data[4] = 128;
        data[6] = 255; // R2 enfoncée
        data[10] |= 0x02 | 0x04; // pavé tactile + micro
        let (state, battery) = parse_report(Model::DualSense, false, &data).unwrap();
        assert_eq!(state.buttons, pad::A | pad::RB | pad::GUIDE);
        assert!(state.rx > 0.99 && state.ry.abs() < 0.01);
        assert!(state.rt > 0.99 && state.lt == 0.0);
        assert_eq!(state.extra, pad::EXTRA_TOUCHPAD | pad::EXTRA_MUTE);
        assert!(state.ly < -0.9 && state.lx.abs() < 0.01);
        assert_eq!(battery, Some(Battery { percent: 85, charging: true }));
    }

    #[test]
    fn dualsense_bluetooth_reports() {
        let mut full = vec![0u8; 78];
        full[0] = 0x31;
        full[9] = 0x04; // croix directionnelle : bas
        full[11] = 0x01; // PS
        full[54] = 0x20; // pleine
        let (state, battery) = parse_report(Model::DualSense, true, &full).unwrap();
        assert_eq!(state.buttons, pad::DOWN | pad::GUIDE);
        assert_eq!(battery, Some(Battery { percent: 100, charging: false }));

        let mut simple = vec![0u8; 78];
        simple[0] = 0x01;
        simple[5] = 0x08 | 0x40; // Rond
        simple[7] = 0x01; // PS
        let (state, battery) = parse_report(Model::DualSense, true, &simple).unwrap();
        assert_eq!(state.buttons, pad::B | pad::GUIDE);
        assert_eq!(battery, None);
    }

    #[test]
    fn dualshock4_reports() {
        let mut usb = vec![0u8; 64];
        usb[0] = 0x01;
        usb[5] = 0x06; // gauche
        usb[6] = 0x01; // L1
        usb[8] = 128; // L2 à moitié
        let (state, _) = parse_report(Model::DualShock4, false, &usb).unwrap();
        assert_eq!(state.buttons, pad::LEFT | pad::LB);
        assert!((state.lt - 0.5).abs() < 0.01);

        let mut bt = vec![0u8; 78];
        bt[0] = 0x11;
        bt[7] = 0x08 | 0x80; // Triangle
        bt[9] = 0x01; // PS
        bt[11] = 255; // R2
        let (state, _) = parse_report(Model::DualShock4, true, &bt).unwrap();
        assert_eq!(state.buttons, pad::Y | pad::GUIDE);
        assert!(state.rt > 0.99);
        assert!(parse_report(Model::DualShock4, false, &[0x05, 0, 0]).is_none());
    }
}
