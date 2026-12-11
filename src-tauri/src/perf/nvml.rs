//! Mesures matérielles NVIDIA par NVML (`nvml.dll`, installée avec le pilote
//! GeForce dans `System32`) : charge, température, fréquence, puissance et
//! mémoire vidéo de la carte graphique. Équivalent NVIDIA d'`adlx`.
//!
//! NVML expose une API C stable (fonctions exportées, structures simples).
//! Sur un PC sans carte NVIDIA, `open` renvoie `None` et le Hub se rabat sur
//! les compteurs de Windows.

#![cfg(windows)]

use std::ffi::c_void;

use windows_sys::Win32::Foundation::{FreeLibrary, HMODULE};
use windows_sys::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};

use super::adlx::GpuMetrics;

type Device = *mut c_void;
/// `nvmlReturn_t` : 0 = `NVML_SUCCESS`.
type Status = i32;

#[repr(C)]
#[derive(Default)]
struct Memory {
    total: u64,
    free: u64,
    used: u64,
}

#[repr(C)]
#[derive(Default)]
struct Utilization {
    gpu: u32,
    memory: u32,
}

const TEMPERATURE_GPU: i32 = 0;
const CLOCK_GRAPHICS: i32 = 0;
const MIB: u64 = 1024 * 1024;

struct Functions {
    shutdown: unsafe extern "C" fn() -> Status,
    memory: unsafe extern "C" fn(Device, *mut Memory) -> Status,
    utilization: unsafe extern "C" fn(Device, *mut Utilization) -> Status,
    temperature: unsafe extern "C" fn(Device, i32, *mut u32) -> Status,
    clock: unsafe extern "C" fn(Device, i32, *mut u32) -> Status,
    power: unsafe extern "C" fn(Device, *mut u32) -> Status,
}

pub struct Nvml {
    library: HMODULE,
    functions: Functions,
    device: Device,
    pub vram_total_mb: Option<u32>,
}

// SAFETY : NVML est sûre entre fils (documentation NVML, « Thread Safety ») ;
// l'objet n'est utilisé que par le fil de collecte.
unsafe impl Send for Nvml {}

fn load() -> HMODULE {
    let wide = |text: &str| text.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
    // SAFETY : chargement d'une DLL système par son nom ou son chemin complet.
    unsafe {
        let library = LoadLibraryW(wide("nvml.dll").as_ptr());
        if !library.is_null() {
            return library;
        }
        // Anciens pilotes : NVML n'était installée qu'avec NVSMI.
        let program_files = std::env::var("ProgramW6432")
            .or_else(|_| std::env::var("ProgramFiles"))
            .unwrap_or_else(|_| r"C:\Program Files".into());
        LoadLibraryW(wide(&format!(r"{program_files}\NVIDIA Corporation\NVSMI\nvml.dll")).as_ptr())
    }
}

impl Nvml {
    pub fn open() -> Option<Self> {
        let library = load();
        if library.is_null() {
            return None;
        }
        // SAFETY : fonctions exportées documentées par NVML, signatures de
        // `nvml.h` ; chaque pointeur est vérifié avant usage.
        unsafe {
            macro_rules! function {
                ($name:literal) => {
                    match GetProcAddress(library, concat!($name, "\0").as_ptr()) {
                        Some(pointer) => std::mem::transmute::<_, _>(pointer),
                        None => {
                            FreeLibrary(library);
                            return None;
                        }
                    }
                };
            }
            let init: unsafe extern "C" fn() -> Status = function!("nvmlInit_v2");
            let count: unsafe extern "C" fn(*mut u32) -> Status = function!("nvmlDeviceGetCount_v2");
            let handle: unsafe extern "C" fn(u32, *mut Device) -> Status = function!("nvmlDeviceGetHandleByIndex_v2");
            let functions = Functions {
                shutdown: function!("nvmlShutdown"),
                memory: function!("nvmlDeviceGetMemoryInfo"),
                utilization: function!("nvmlDeviceGetUtilizationRates"),
                temperature: function!("nvmlDeviceGetTemperature"),
                clock: function!("nvmlDeviceGetClockInfo"),
                power: function!("nvmlDeviceGetPowerUsage"),
            };
            if init() != 0 {
                FreeLibrary(library);
                return None;
            }
            let mut nvml = Nvml { library, functions, device: std::ptr::null_mut(), vram_total_mb: None };
            let mut devices = 0u32;
            if count(&mut devices) != 0 {
                return None; // `drop` arrête NVML et libère la bibliothèque.
            }
            // La carte qui a le plus de mémoire vidéo (la carte dédiée).
            for index in 0..devices {
                let mut device: Device = std::ptr::null_mut();
                if handle(index, &mut device) != 0 || device.is_null() {
                    continue;
                }
                let mut memory = Memory::default();
                let vram = ((nvml.functions.memory)(device, &mut memory) == 0 && memory.total > 0)
                    .then(|| (memory.total / MIB) as u32);
                if nvml.device.is_null() || vram > nvml.vram_total_mb {
                    nvml.device = device;
                    nvml.vram_total_mb = vram;
                }
            }
            (!nvml.device.is_null()).then_some(nvml)
        }
    }

    /// Mesures instantanées ; chaque valeur que le pilote ne fournit pas
    /// reste à `None`.
    pub fn read(&self) -> GpuMetrics {
        let f = &self.functions;
        let device = self.device;
        // SAFETY : carte obtenue dans `open`, NVML initialisée jusqu'à `drop`.
        unsafe {
            let mut utilization = Utilization::default();
            let usage = ((f.utilization)(device, &mut utilization) == 0).then_some(utilization.gpu.min(100) as f32);
            let mut temperature = 0u32;
            let temperature =
                ((f.temperature)(device, TEMPERATURE_GPU, &mut temperature) == 0 && temperature > 0).then_some(temperature as f32);
            let mut clock = 0u32;
            let clock_mhz = ((f.clock)(device, CLOCK_GRAPHICS, &mut clock) == 0 && clock > 0).then_some(clock);
            let mut milliwatts = 0u32;
            let watts = ((f.power)(device, &mut milliwatts) == 0 && milliwatts > 0).then_some(milliwatts as f32 / 1000.0);
            let mut memory = Memory::default();
            let vram_mb = ((f.memory)(device, &mut memory) == 0 && memory.total > 0).then_some((memory.used / MIB) as u32);
            GpuMetrics {
                usage,
                temperature,
                // NVML ne donne pas le point chaud sur les cartes grand public.
                hotspot: None,
                clock_mhz,
                watts,
                vram_mb,
            }
        }
    }
}

impl Drop for Nvml {
    fn drop(&mut self) {
        // SAFETY : arrêt de NVML puis libération de la bibliothèque chargée dans `open`.
        unsafe {
            (self.functions.shutdown)();
            FreeLibrary(self.library);
        }
    }
}

#[cfg(test)]
mod tests {
    /// Relevé réel de la carte NVIDIA : cargo test nvml_live -- --ignored --nocapture
    #[test]
    #[ignore]
    fn nvml_live() {
        let Some(nvml) = super::Nvml::open() else {
            println!("NVML indisponible sur ce PC.");
            return;
        };
        println!("Mémoire vidéo totale : {:?} Mo", nvml.vram_total_mb);
        for _ in 0..3 {
            println!("{:?}", nvml.read());
            std::thread::sleep(std::time::Duration::from_millis(500));
        }
    }
}
