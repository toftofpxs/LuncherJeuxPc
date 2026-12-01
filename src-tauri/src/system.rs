//! Surveillance du système pour la page Performances et liste des disques
//! pour la page Stockage. Tout vient de sources locales : sysinfo pour le
//! processeur, la mémoire et les disques, les compteurs de performance de
//! Windows (PDH) pour le GPU et les zones thermiques. Une mesure absente est
//! renvoyée comme telle (`None`), jamais estimée.

use std::collections::HashMap;
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;
use sysinfo::{
    CpuRefreshKind, DiskKind, Disks, MemoryRefreshKind, ProcessRefreshKind, ProcessesToUpdate,
    RefreshKind, System, UpdateKind,
};

use crate::tracker::Target;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CpuStats {
    pub name: String,
    pub physical_cores: Option<usize>,
    pub threads: usize,
    /// Charge totale, en %.
    pub usage: f32,
    pub per_core: Vec<f32>,
    pub frequency_mhz: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryStats {
    pub total: u64,
    pub used: u64,
    pub swap_total: u64,
    pub swap_used: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GpuStats {
    pub name: Option<String>,
    /// Charge du moteur le plus sollicité (comme le Gestionnaire des tâches).
    pub usage: Option<f32>,
    pub vram_used: Option<u64>,
    pub vram_total: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Temperature {
    pub label: String,
    pub celsius: f32,
}

/// Jeu lancé depuis le Hub et toujours en cours d'exécution.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunningGame {
    pub id: String,
    pub title: String,
    /// Part du processeur entier, en %.
    pub cpu: f32,
    pub memory: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub cpu: CpuStats,
    pub memory: MemoryStats,
    pub gpu: Option<GpuStats>,
    pub temperatures: Vec<Temperature>,
    pub uptime_seconds: u64,
    pub games: Vec<RunningGame>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskInfo {
    pub name: String,
    pub mount_point: String,
    pub total: u64,
    pub available: u64,
    /// `ssd`, `hdd` ou `unknown`.
    pub kind: &'static str,
    pub removable: bool,
    pub file_system: String,
}

/// Jeu suivi par le tracker, avec de quoi reconnaître ses processus.
pub struct Tracked {
    pub title: String,
    pub target: Target,
}

pub struct Monitor {
    system: System,
    last_refresh: Option<Instant>,
    gpu_name: Option<String>,
    vram_total: Option<u64>,
    #[cfg(windows)]
    counters: Option<pdh::Counters>,
}

impl Default for Monitor {
    fn default() -> Self {
        let (gpu_name, vram_total) = gpu_adapter().unzip();
        Monitor {
            system: System::new_with_specifics(
                RefreshKind::nothing()
                    .with_cpu(CpuRefreshKind::everything())
                    .with_memory(MemoryRefreshKind::everything()),
            ),
            last_refresh: None,
            gpu_name,
            vram_total,
            #[cfg(windows)]
            counters: pdh::Counters::open(),
        }
    }
}

impl Monitor {
    /// Relevé instantané. Les charges sont des moyennes depuis l'appel
    /// précédent : le premier appel prend deux mesures rapprochées.
    pub fn snapshot(&mut self, tracked: &HashMap<String, Tracked>) -> Snapshot {
        let first = self
            .last_refresh
            .is_none_or(|at| at.elapsed() > Duration::from_secs(10));
        self.refresh(tracked);
        if first {
            thread::sleep(sysinfo::MINIMUM_CPU_UPDATE_INTERVAL.max(Duration::from_millis(250)));
            self.refresh(tracked);
        }
        self.last_refresh = Some(Instant::now());

        let cpus = self.system.cpus();
        let threads = cpus.len().max(1);
        let cpu = CpuStats {
            name: cpus
                .first()
                .map(|cpu| cpu.brand().trim().to_string())
                .filter(|name| !name.is_empty())
                .unwrap_or_else(|| "Processeur".into()),
            physical_cores: self.system.physical_core_count(),
            threads,
            usage: self.system.global_cpu_usage(),
            per_core: cpus.iter().map(|cpu| cpu.cpu_usage()).collect(),
            frequency_mhz: cpus.iter().map(|cpu| cpu.frequency()).max().unwrap_or(0),
        };
        let memory = MemoryStats {
            total: self.system.total_memory(),
            used: self.system.used_memory(),
            swap_total: self.system.total_swap(),
            swap_used: self.system.used_swap(),
        };

        #[cfg(windows)]
        let (usage, vram_used, temperatures) = match &self.counters {
            Some(counters) => (counters.gpu_usage(), counters.vram_used(), counters.temperatures()),
            None => (None, None, Vec::new()),
        };
        #[cfg(not(windows))]
        let (usage, vram_used, temperatures) = (None, None, Vec::new());

        let gpu = (self.gpu_name.is_some() || usage.is_some()).then(|| GpuStats {
            name: self.gpu_name.clone(),
            usage,
            vram_used,
            vram_total: self.vram_total,
        });

        let games = tracked
            .iter()
            .filter_map(|(id, game)| {
                let processes: Vec<_> = self
                    .system
                    .processes()
                    .values()
                    .filter(|p| game.target.matches(p.exe(), &p.name().to_string_lossy()))
                    .collect();
                (!processes.is_empty()).then(|| RunningGame {
                    id: id.clone(),
                    title: game.title.clone(),
                    cpu: processes.iter().map(|p| p.cpu_usage()).sum::<f32>() / threads as f32,
                    memory: processes.iter().map(|p| p.memory()).sum(),
                })
            })
            .collect();

        Snapshot {
            cpu,
            memory,
            gpu,
            temperatures,
            uptime_seconds: System::uptime(),
            games,
        }
    }

    fn refresh(&mut self, tracked: &HashMap<String, Tracked>) {
        self.system.refresh_cpu_all();
        self.system.refresh_memory();
        // Les processus ne sont relevés que si un jeu est en cours.
        if !tracked.is_empty() {
            self.system.refresh_processes_specifics(
                ProcessesToUpdate::All,
                true,
                ProcessRefreshKind::nothing()
                    .with_cpu()
                    .with_memory()
                    .with_exe(UpdateKind::OnlyIfNotSet),
            );
        }
        #[cfg(windows)]
        if let Some(counters) = &self.counters {
            counters.collect();
        }
    }
}

/// Compteurs GPU de Windows seuls, pour l'analyse des performances en jeu
/// (relevé léger, une fois par seconde).
pub struct GpuProbe {
    pub name: Option<String>,
    pub vram_total: Option<u64>,
    #[cfg(windows)]
    counters: Option<pdh::Counters>,
}

impl GpuProbe {
    pub fn open() -> Self {
        let (name, vram_total) = gpu_adapter().unzip();
        GpuProbe {
            name,
            vram_total: vram_total.filter(|bytes| *bytes > 0),
            #[cfg(windows)]
            counters: pdh::Counters::open(),
        }
    }

    /// Charge (moyenne depuis l'appel précédent), mémoire vidéo utilisée et
    /// zones thermiques ACPI.
    pub fn read(&self) -> (Option<f32>, Option<u64>, Vec<Temperature>) {
        #[cfg(windows)]
        if let Some(counters) = &self.counters {
            counters.collect();
            return (counters.gpu_usage(), counters.vram_used(), counters.temperatures());
        }
        (None, None, Vec::new())
    }
}

/// Disques fixes et amovibles, sans doublon de point de montage.
pub fn disks() -> Vec<DiskInfo> {
    let disks = Disks::new_with_refreshed_list();
    let mut seen = std::collections::HashSet::new();
    disks
        .list()
        .iter()
        .filter(|disk| disk.total_space() > 0)
        .filter_map(|disk| {
            let mount_point = disk.mount_point().to_string_lossy().into_owned();
            seen.insert(mount_point.to_lowercase()).then(|| DiskInfo {
                name: disk.name().to_string_lossy().trim().to_string(),
                mount_point,
                total: disk.total_space(),
                available: disk.available_space(),
                kind: match disk.kind() {
                    DiskKind::SSD => "ssd",
                    DiskKind::HDD => "hdd",
                    DiskKind::Unknown(_) => "unknown",
                },
                removable: disk.is_removable(),
                file_system: disk.file_system().to_string_lossy().into_owned(),
            })
        })
        .collect()
}

/// Nom et mémoire dédiée de la carte graphique principale, lus dans la
/// classe « Display » du registre (la carte qui a le plus de mémoire).
#[cfg(windows)]
fn gpu_adapter() -> Option<(String, u64)> {
    use winreg::enums::HKEY_LOCAL_MACHINE;
    use winreg::RegKey;

    const DISPLAY_CLASS: &str =
        r"SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}";
    let class = RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey(DISPLAY_CLASS).ok()?;
    let active = crate::perf::hardware::active_adapter_name();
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
                .or_else(|| {
                    key.get_value::<u32, _>("HardwareInformation.MemorySize")
                        .ok()
                        .map(u64::from)
                })
                .unwrap_or(0);
            Some((desc.trim().to_string(), memory))
        })
        // Le registre garde les cartes retirées : la carte de l'écran principal d'abord.
        .max_by_key(|(name, memory)| (active.as_deref() == Some(name.as_str()), *memory))
}

#[cfg(not(windows))]
fn gpu_adapter() -> Option<(String, u64)> {
    None
}

/// Agrège les compteurs « GPU Engine » comme le Gestionnaire des tâches :
/// somme par type de moteur et par carte, puis le moteur le plus chargé.
/// Les noms d'instance ressemblent à
/// `pid_1234_luid_0x0_0xD1F2_phys_0_eng_0_engtype_3D`.
pub fn aggregate_engines<'a>(samples: impl Iterator<Item = (&'a str, f64)>) -> Option<f32> {
    let mut by_engine: HashMap<String, f64> = HashMap::new();
    let mut any = false;
    for (name, value) in samples {
        any = true;
        let luid = name
            .split("_luid_")
            .nth(1)
            .and_then(|rest| rest.split("_phys_").next())
            .unwrap_or("");
        let engine = name.split("_engtype_").nth(1).unwrap_or("");
        *by_engine.entry(format!("{luid}/{engine}")).or_default() += value;
    }
    any.then(|| by_engine.values().copied().fold(0.0, f64::max).clamp(0.0, 100.0) as f32)
}

#[cfg(windows)]
mod pdh {
    use windows_sys::Win32::System::Performance::{
        PdhAddEnglishCounterW, PdhCloseQuery, PdhCollectQueryData, PdhGetFormattedCounterArrayW,
        PdhOpenQueryW, PDH_CSTATUS_NEW_DATA, PDH_CSTATUS_VALID_DATA, PDH_FMT, PDH_FMT_COUNTERVALUE_ITEM_W,
        PDH_FMT_DOUBLE, PDH_FMT_LARGE, PDH_HCOUNTER, PDH_HQUERY, PDH_MORE_DATA,
    };

    use super::{aggregate_engines, Temperature};

    /// Ne plafonne pas les valeurs à 100 (la somme des moteurs peut dépasser).
    const PDH_FMT_NOCAP100: PDH_FMT = 0x8000;

    pub struct Counters {
        query: PDH_HQUERY,
        engine: Option<PDH_HCOUNTER>,
        memory: Option<PDH_HCOUNTER>,
        thermal: Option<PDH_HCOUNTER>,
    }

    // Les poignées PDH ne sont utilisées que sous le verrou du moniteur.
    unsafe impl Send for Counters {}

    fn wide(text: &str) -> Vec<u16> {
        text.encode_utf16().chain(Some(0)).collect()
    }

    impl Counters {
        pub fn open() -> Option<Self> {
            let mut query: PDH_HQUERY = std::ptr::null_mut();
            // SAFETY : appels documentés de pdh.dll, poignée vérifiée.
            if unsafe { PdhOpenQueryW(std::ptr::null(), 0, &mut query) } != 0 {
                return None;
            }
            let add = |path: &str| {
                let mut counter: PDH_HCOUNTER = std::ptr::null_mut();
                let path = wide(path);
                (unsafe { PdhAddEnglishCounterW(query, path.as_ptr(), 0, &mut counter) } == 0)
                    .then_some(counter)
            };
            let counters = Counters {
                engine: add(r"\GPU Engine(*)\Utilization Percentage"),
                memory: add(r"\GPU Adapter Memory(*)\Dedicated Usage"),
                thermal: add(r"\Thermal Zone Information(*)\Temperature"),
                query,
            };
            counters.collect();
            Some(counters)
        }

        pub fn collect(&self) {
            unsafe { PdhCollectQueryData(self.query) };
        }

        /// Valeurs de toutes les instances d'un compteur générique.
        fn read(&self, counter: Option<PDH_HCOUNTER>, format: PDH_FMT) -> Vec<(String, f64, i64)> {
            let Some(counter) = counter else {
                return Vec::new();
            };
            let mut size = 0u32;
            let mut count = 0u32;
            let status = unsafe {
                PdhGetFormattedCounterArrayW(counter, format, &mut size, &mut count, std::ptr::null_mut())
            };
            if status != PDH_MORE_DATA || size == 0 {
                return Vec::new();
            }
            // Tampon aligné sur 8 octets : il contient des structures puis les noms.
            let mut buffer = vec![0u64; (size as usize).div_ceil(8)];
            let items = buffer.as_mut_ptr() as *mut PDH_FMT_COUNTERVALUE_ITEM_W;
            if unsafe { PdhGetFormattedCounterArrayW(counter, format, &mut size, &mut count, items) } != 0 {
                return Vec::new();
            }
            // SAFETY : PDH a écrit `count` éléments au début du tampon.
            let items = unsafe { std::slice::from_raw_parts(items, count as usize) };
            items
                .iter()
                .filter(|item| {
                    item.FmtValue.CStatus == PDH_CSTATUS_VALID_DATA
                        || item.FmtValue.CStatus == PDH_CSTATUS_NEW_DATA
                })
                .map(|item| {
                    let name = unsafe { wide_to_string(item.szName) };
                    let value = unsafe { item.FmtValue.Anonymous.doubleValue };
                    let large = unsafe { item.FmtValue.Anonymous.largeValue };
                    (name, value, large)
                })
                .collect()
        }

        pub fn gpu_usage(&self) -> Option<f32> {
            let samples = self.read(self.engine, PDH_FMT_DOUBLE | PDH_FMT_NOCAP100);
            aggregate_engines(samples.iter().map(|(name, value, _)| (name.as_str(), *value)))
        }

        /// Mémoire dédiée utilisée sur la carte qui en utilise le plus.
        pub fn vram_used(&self) -> Option<u64> {
            self.read(self.memory, PDH_FMT_LARGE)
                .iter()
                .map(|(_, _, bytes)| (*bytes).max(0) as u64)
                .max()
        }

        /// Zones thermiques ACPI (en kelvins). Beaucoup de PC n'en ont pas.
        pub fn temperatures(&self) -> Vec<Temperature> {
            self.read(self.thermal, PDH_FMT_DOUBLE)
                .into_iter()
                .filter(|(_, kelvin, _)| *kelvin > 200.0 && *kelvin < 400.0)
                .map(|(name, kelvin, _)| Temperature {
                    label: format!("Zone thermique {}", name.trim_start_matches(r"\_TZ.")),
                    celsius: (kelvin - 273.15) as f32,
                })
                .collect()
        }
    }

    impl Drop for Counters {
        fn drop(&mut self) {
            unsafe { PdhCloseQuery(self.query) };
        }
    }

    unsafe fn wide_to_string(ptr: *const u16) -> String {
        if ptr.is_null() {
            return String::new();
        }
        let mut len = 0;
        while *ptr.add(len) != 0 {
            len += 1;
        }
        String::from_utf16_lossy(std::slice::from_raw_parts(ptr, len))
    }
}

#[cfg(test)]
mod tests {
    use super::aggregate_engines;

    #[test]
    fn aggregates_gpu_engines_like_task_manager() {
        let samples = [
            ("pid_1_luid_0x0_0xA_phys_0_eng_0_engtype_3D", 30.0),
            ("pid_2_luid_0x0_0xA_phys_0_eng_0_engtype_3D", 25.0),
            ("pid_2_luid_0x0_0xA_phys_0_eng_3_engtype_VideoDecode", 70.0),
            ("pid_3_luid_0x0_0xB_phys_0_eng_0_engtype_3D", 90.0),
        ];
        // 3D de la carte A = 55, décodage = 70, 3D de la carte B = 90.
        assert_eq!(aggregate_engines(samples.into_iter()), Some(90.0));
        assert_eq!(aggregate_engines(std::iter::empty()), None);
    }


    /// Relevé réel de la machine : cargo test live_snapshot -- --ignored --nocapture
    #[test]
    #[ignore]
    fn live_snapshot() {
        let mut monitor = super::Monitor::default();
        let tracked = std::collections::HashMap::new();
        let _ = monitor.snapshot(&tracked);
        std::thread::sleep(std::time::Duration::from_secs(1));
        let snapshot = monitor.snapshot(&tracked);
        println!("{}", serde_json::to_string_pretty(&snapshot).unwrap());
        println!("{}", serde_json::to_string_pretty(&super::disks()).unwrap());
    }
}
