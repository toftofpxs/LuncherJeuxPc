//! Mesures matérielles AMD par ADLX (bibliothèque `amdadlx64.dll` installée
//! avec le pilote Radeon) : charge, température, fréquence, puissance et
//! mémoire vidéo de la carte graphique.
//!
//! ADLX expose des interfaces C (pointeur vers une table de fonctions) ; les
//! positions ci-dessous suivent l'ordre des en-têtes du SDK (`ISystem.h`,
//! `IPerformanceMonitoring.h`), stable d'une version à l'autre : les
//! nouvelles fonctions y sont toujours ajoutées à la fin. Sur un PC sans
//! carte AMD, `open` renvoie `None` et le Hub se rabat sur les compteurs de
//! Windows.

#![cfg(windows)]

use std::ffi::c_void;

use windows_sys::Win32::Foundation::{FreeLibrary, HMODULE};
use windows_sys::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};

type Object = *mut c_void;

/// Version d'ADLX demandée : 1.0, que tous les pilotes fournissent.
const ADLX_VERSION: u64 = 1 << 48;

mod slot {
    pub const RELEASE: usize = 1;
    // IADLXSystem
    pub const SYSTEM_GET_GPUS: usize = 1;
    pub const SYSTEM_GET_PERFORMANCE_SERVICES: usize = 9;
    // IADLXGPUList
    pub const LIST_SIZE: usize = 3;
    pub const LIST_AT: usize = 11;
    // IADLXGPU
    pub const GPU_TOTAL_VRAM: usize = 11;
    // IADLXPerformanceMonitoringServices
    pub const SERVICES_CURRENT_GPU_METRICS: usize = 18;
    // IADLXGPUMetrics
    pub const METRICS_USAGE: usize = 4;
    pub const METRICS_CLOCK: usize = 5;
    pub const METRICS_TEMPERATURE: usize = 7;
    pub const METRICS_HOTSPOT: usize = 8;
    pub const METRICS_POWER: usize = 9;
    pub const METRICS_BOARD_POWER: usize = 10;
    pub const METRICS_VRAM: usize = 12;
}

/// Fonction d'une interface ADLX, à la position donnée de sa table.
unsafe fn method<F: Copy>(object: Object, index: usize) -> F {
    let table = *(object as *const *const *const c_void);
    std::mem::transmute_copy(&*table.add(index))
}

unsafe fn release(object: Object) {
    if !object.is_null() {
        let release: unsafe extern "system" fn(Object) -> i32 = method(object, slot::RELEASE);
        release(object);
    }
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct GpuMetrics {
    pub usage: Option<f32>,
    pub temperature: Option<f32>,
    pub hotspot: Option<f32>,
    pub clock_mhz: Option<u32>,
    /// Puissance de la carte entière si le pilote la donne, sinon de la puce.
    pub watts: Option<f32>,
    pub vram_mb: Option<u32>,
}

pub struct Adlx {
    library: HMODULE,
    services: Object,
    gpu: Object,
    pub vram_total_mb: Option<u32>,
}

impl Adlx {
    pub fn open() -> Option<Self> {
        let name: Vec<u16> = "amdadlx64.dll".encode_utf16().chain(Some(0)).collect();
        // SAFETY : fonctions exportées documentées par le SDK ADLX ; chaque
        // pointeur renvoyé est vérifié avant usage.
        unsafe {
            let library = LoadLibraryW(name.as_ptr());
            if library.is_null() {
                return None;
            }
            let fail = |library| {
                FreeLibrary(library);
                None
            };
            let Some(initialize) = GetProcAddress(library, c"ADLXInitialize".as_ptr().cast()) else {
                return fail(library);
            };
            let initialize: unsafe extern "C" fn(u64, *mut Object) -> i32 = std::mem::transmute(initialize);
            let mut system: Object = std::ptr::null_mut();
            // 0 : ADLX_OK ; 1 et 2 : déjà initialisé.
            if !(0..=2).contains(&initialize(ADLX_VERSION, &mut system)) || system.is_null() {
                return fail(library);
            }
            let mut adlx = Adlx { library, services: std::ptr::null_mut(), gpu: std::ptr::null_mut(), vram_total_mb: None };

            let get_services: unsafe extern "system" fn(Object, *mut Object) -> i32 =
                method(system, slot::SYSTEM_GET_PERFORMANCE_SERVICES);
            let get_gpus: unsafe extern "system" fn(Object, *mut Object) -> i32 = method(system, slot::SYSTEM_GET_GPUS);
            let mut list: Object = std::ptr::null_mut();
            if get_services(system, &mut adlx.services) != 0
                || adlx.services.is_null()
                || get_gpus(system, &mut list) != 0
                || list.is_null()
            {
                return None;
            }
            // La carte qui a le plus de mémoire vidéo (la carte dédiée).
            let size: unsafe extern "system" fn(Object) -> u32 = method(list, slot::LIST_SIZE);
            let at: unsafe extern "system" fn(Object, u32, *mut Object) -> i32 = method(list, slot::LIST_AT);
            for index in 0..size(list) {
                let mut gpu: Object = std::ptr::null_mut();
                if at(list, index, &mut gpu) != 0 || gpu.is_null() {
                    continue;
                }
                let total_vram: unsafe extern "system" fn(Object, *mut u32) -> i32 = method(gpu, slot::GPU_TOTAL_VRAM);
                let mut vram = 0u32;
                let vram = (total_vram(gpu, &mut vram) == 0 && vram > 0).then_some(vram);
                if adlx.gpu.is_null() || vram > adlx.vram_total_mb {
                    release(adlx.gpu);
                    adlx.gpu = gpu;
                    adlx.vram_total_mb = vram;
                } else {
                    release(gpu);
                }
            }
            release(list);
            (!adlx.gpu.is_null()).then_some(adlx)
        }
    }

    /// Mesures instantanées ; chaque valeur que le pilote ne fournit pas
    /// reste à `None`.
    pub fn read(&self) -> GpuMetrics {
        // SAFETY : interfaces obtenues dans `open`, libérées dans `drop`.
        unsafe {
            let current: unsafe extern "system" fn(Object, Object, *mut Object) -> i32 =
                method(self.services, slot::SERVICES_CURRENT_GPU_METRICS);
            let mut metrics: Object = std::ptr::null_mut();
            if current(self.services, self.gpu, &mut metrics) != 0 || metrics.is_null() {
                return GpuMetrics::default();
            }
            let double = |index: usize| {
                let get: unsafe extern "system" fn(Object, *mut f64) -> i32 = method(metrics, index);
                let mut value = 0f64;
                (get(metrics, &mut value) == 0 && value.is_finite()).then_some(value as f32)
            };
            let int = |index: usize| {
                let get: unsafe extern "system" fn(Object, *mut i32) -> i32 = method(metrics, index);
                let mut value = 0i32;
                (get(metrics, &mut value) == 0 && value > 0).then_some(value as u32)
            };
            let positive = |value: Option<f32>| value.filter(|v| *v > 0.0);
            let result = GpuMetrics {
                usage: double(slot::METRICS_USAGE).map(|usage| usage.clamp(0.0, 100.0)),
                temperature: positive(double(slot::METRICS_TEMPERATURE)),
                hotspot: positive(double(slot::METRICS_HOTSPOT)),
                clock_mhz: int(slot::METRICS_CLOCK),
                watts: positive(double(slot::METRICS_BOARD_POWER)).or_else(|| positive(double(slot::METRICS_POWER))),
                vram_mb: int(slot::METRICS_VRAM),
            };
            release(metrics);
            result
        }
    }
}

impl Drop for Adlx {
    fn drop(&mut self) {
        // SAFETY : libération dans l'ordre inverse de l'acquisition.
        unsafe {
            release(self.gpu);
            release(self.services);
            if let Some(terminate) = GetProcAddress(self.library, c"ADLXTerminate".as_ptr().cast()) {
                let terminate: unsafe extern "C" fn() -> i32 = std::mem::transmute(terminate);
                terminate();
            }
            FreeLibrary(self.library);
        }
    }
}

#[cfg(test)]
mod tests {
    /// Relevé réel de la carte AMD : cargo test adlx_live -- --ignored --nocapture
    #[test]
    #[ignore]
    fn adlx_live() {
        let Some(adlx) = super::Adlx::open() else {
            println!("ADLX indisponible sur ce PC.");
            return;
        };
        println!("Mémoire vidéo totale : {:?} Mo", adlx.vram_total_mb);
        for _ in 0..3 {
            println!("{:?}", adlx.read());
            std::thread::sleep(std::time::Duration::from_millis(500));
        }
    }
}
