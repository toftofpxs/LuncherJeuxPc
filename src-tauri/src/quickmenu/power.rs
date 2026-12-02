//! Mode performances : le « Mode d'alimentation » de Windows (Paramètres ›
//! Système › Alimentation), c'est-à-dire la surcouche « Performances
//! optimales » du plan Équilibré. Fonctions de powrprof.dll chargées à
//! l'exécution (`PowerGetEffectiveOverlayScheme` /
//! `PowerSetActiveOverlayScheme`, présentes depuis Windows 10 1709).
//! Windows n'applique ces surcouches qu'avec le plan Équilibré : un autre
//! plan actif (Performances élevées…) est signalé tel quel.

use serde::Serialize;
use windows_sys::core::GUID;
use windows_sys::Win32::Foundation::LocalFree;
use windows_sys::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};

const BALANCED: GUID = GUID::from_u128(0x381b4222_f694_41f0_9685_ff5bb260df2e);
const HIGH_PERFORMANCE: GUID = GUID::from_u128(0x8c5e7fda_e8bf_4a96_9a85_a6e23a8c635c);
const ULTIMATE: GUID = GUID::from_u128(0xe9a42b02_d5df_448d_aa00_03f14749eb61);
/// Surcouches du plan Équilibré.
const OVERLAY_BEST_PERFORMANCE: GUID = GUID::from_u128(0xded574b5_45a0_4f42_8737_46345c09c238);
const OVERLAY_RECOMMENDED: GUID = GUID::from_u128(0);

type GetActiveScheme = unsafe extern "system" fn(*mut core::ffi::c_void, *mut *mut GUID) -> u32;
type GetOverlay = unsafe extern "system" fn(*mut GUID) -> u32;
type SetOverlay = unsafe extern "system" fn(*const GUID) -> u32;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PowerState {
    /// Le mode peut être basculé depuis le Hub.
    pub available: bool,
    pub performance: bool,
    /// Explication quand le mode ne peut pas être changé.
    pub detail: Option<String>,
}

struct Api {
    get_active: GetActiveScheme,
    get_overlay: Option<GetOverlay>,
    set_overlay: Option<SetOverlay>,
}

fn api() -> Option<Api> {
    let name: Vec<u16> = "powrprof.dll\0".encode_utf16().collect();
    unsafe {
        let library = LoadLibraryW(name.as_ptr());
        if library.is_null() {
            return None;
        }
        let get_active = GetProcAddress(library, c"PowerGetActiveScheme".as_ptr() as *const u8)?;
        let get_overlay = GetProcAddress(library, c"PowerGetEffectiveOverlayScheme".as_ptr() as *const u8);
        let set_overlay = GetProcAddress(library, c"PowerSetActiveOverlayScheme".as_ptr() as *const u8);
        Some(Api {
            get_active: std::mem::transmute::<_, GetActiveScheme>(get_active),
            get_overlay: get_overlay.map(|f| std::mem::transmute::<_, GetOverlay>(f)),
            set_overlay: set_overlay.map(|f| std::mem::transmute::<_, SetOverlay>(f)),
        })
    }
}

fn same(a: &GUID, b: &GUID) -> bool {
    a.data1 == b.data1 && a.data2 == b.data2 && a.data3 == b.data3 && a.data4 == b.data4
}

fn active_scheme(api: &Api) -> Option<GUID> {
    unsafe {
        let mut scheme: *mut GUID = std::ptr::null_mut();
        if (api.get_active)(std::ptr::null_mut(), &mut scheme) != 0 || scheme.is_null() {
            return None;
        }
        let value = *scheme;
        LocalFree(scheme as _);
        Some(value)
    }
}

pub fn state() -> PowerState {
    let unavailable = |detail: &str| PowerState { available: false, performance: false, detail: Some(detail.into()) };
    let Some(api) = api() else { return unavailable("Gestion de l'alimentation indisponible sur ce PC.") };
    let Some(scheme) = active_scheme(&api) else { return unavailable("Plan d'alimentation illisible.") };
    if same(&scheme, &HIGH_PERFORMANCE) || same(&scheme, &ULTIMATE) {
        return PowerState {
            available: false,
            performance: true,
            detail: Some("Un plan d'alimentation « Performances » est déjà actif dans Windows.".into()),
        };
    }
    if !same(&scheme, &BALANCED) {
        return unavailable("Plan d'alimentation personnalisé : réglez-le dans les options d'alimentation de Windows.");
    }
    let (Some(get), Some(_)) = (api.get_overlay, api.set_overlay) else {
        return unavailable("Cette version de Windows ne propose pas de mode d'alimentation.");
    };
    let mut overlay = OVERLAY_RECOMMENDED;
    if unsafe { get(&mut overlay) } != 0 {
        return unavailable("Mode d'alimentation illisible.");
    }
    PowerState { available: true, performance: same(&overlay, &OVERLAY_BEST_PERFORMANCE), detail: None }
}

pub fn set(performance: bool) -> Result<PowerState, String> {
    let current = state();
    if !current.available {
        return Err(current.detail.unwrap_or_else(|| "Mode d'alimentation indisponible.".into()));
    }
    let api = api().ok_or("Gestion de l'alimentation indisponible.")?;
    let set = api.set_overlay.ok_or("Mode d'alimentation indisponible.")?;
    let target = if performance { OVERLAY_BEST_PERFORMANCE } else { OVERLAY_RECOMMENDED };
    if unsafe { set(&target) } != 0 {
        return Err("Windows a refusé le changement de mode d'alimentation.".into());
    }
    Ok(state())
}
