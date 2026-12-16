import { defaultSettings, GLOBAL_PROFILE_ID, viewFromGamepad } from '../lib/controller/pad'
import { detectPadKind } from '../lib/inputState'
import type {
  ControllerProfile,
  ControllerStatus,
  DeviceInfo,
  EngineConfig,
  LiveState,
  PadSettings,
  PadView,
} from '../types/controller'
import { isDesktop } from './libraryService'

/**
 * Page Manette ↔ backend (`src-tauri/src/controller`).
 *
 * Hors application (`npm run dev`), une version de démonstration lit la
 * manette par l'API Gamepad du navigateur et garde les profils dans le
 * stockage local : rien n'y est appliqué aux jeux, et l'interface le dit.
 */
export interface ControllerService {
  /** Remapping réellement applicable dans les jeux (application desktop). */
  readonly native: boolean
  status(): Promise<ControllerStatus>
  live(): Promise<LiveState>
  setPreview(settings: PadSettings | null): Promise<void>
  pinDevice(id: string | null): Promise<void>
  config(): Promise<EngineConfig>
  setConfig(config: EngineConfig): Promise<EngineConfig>
  profiles(): Promise<ControllerProfile[]>
  saveProfile(profile: ControllerProfile): Promise<ControllerProfile>
  deleteProfile(id: string): Promise<void>
  duplicateProfile(id: string, name?: string): Promise<ControllerProfile>
  /** Exporte vers un fichier choisi par l'utilisateur ; `false` si annulé. */
  exportProfile(profile: ControllerProfile): Promise<boolean>
  /** Importe un fichier choisi par l'utilisateur ; `null` si annulé. */
  importProfile(): Promise<ControllerProfile | null>
}

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<T>(command, args)
}

const FILE_FILTERS = [{ name: 'Profil de manette Gaming Hub', extensions: ['json'] }]

const safeFileName = (name: string) => name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'profil'

const tauriController: ControllerService = {
  native: true,
  status: () => call('controller_status'),
  live: () => call('controller_live'),
  setPreview: (settings) => call('controller_set_preview', { settings }),
  pinDevice: (id) => call('controller_pin_device', { id }),
  config: () => call('controller_get_config'),
  setConfig: (config) => call('controller_set_config', { config }),
  profiles: () => call('controller_list_profiles'),
  saveProfile: (profile) => call('controller_save_profile', { profile }),
  deleteProfile: (id) => call('controller_delete_profile', { id }),
  duplicateProfile: (id, name) => call('controller_duplicate_profile', { id, name: name ?? null }),
  async exportProfile(profile) {
    const { save } = await import('@tauri-apps/plugin-dialog')
    const path = await save({ defaultPath: `${safeFileName(profile.name)}.ghpad.json`, filters: FILE_FILTERS })
    if (!path) return false
    await call('controller_export_profile', { id: profile.id, path })
    return true
  },
  async importProfile() {
    const { open } = await import('@tauri-apps/plugin-dialog')
    const path = await open({ multiple: false, directory: false, filters: FILE_FILTERS })
    if (!path || Array.isArray(path)) return null
    return call<ControllerProfile>('controller_import_profile', { path })
  },
}

/* ------------------------------------------------------------------ */
/* Démonstration (navigateur)                                          */
/* ------------------------------------------------------------------ */

const STORAGE = 'gaming-hub:controller-demo'
const EMPTY_VIEW: PadView = { pressed: [], lx: 0, ly: 0, rx: 0, ry: 0, lt: 0, rt: 0 }

type DemoStore = { profiles: ControllerProfile[]; config: EngineConfig }

function demoStore(): DemoStore {
  const now = Math.floor(Date.now() / 1000)
  const fallback: DemoStore = {
    profiles: [
      {
        id: GLOBAL_PROFILE_ID,
        name: 'Profil global',
        gameId: null,
        family: 'any',
        favorite: false,
        createdAt: now,
        updatedAt: now,
        settings: defaultSettings(),
      },
    ],
    config: { enabled: false, autoSwitch: true, defaultProfileId: GLOBAL_PROFILE_ID, emulatePlaystation: false, forwardRumble: true },
  }
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE) ?? 'null') as DemoStore | null
    return stored?.profiles?.length ? stored : fallback
  } catch {
    return fallback
  }
}

const saveDemo = (store: DemoStore) => localStorage.setItem(STORAGE, JSON.stringify(store))

function webPads(): Gamepad[] {
  return (navigator.getGamepads?.() ?? []).filter((pad): pad is Gamepad => !!pad?.connected)
}

function webDevice(pad: Gamepad, active: boolean): DeviceInfo {
  return {
    id: `web:${pad.index}`,
    kind: detectPadKind(pad.id),
    model: 'web',
    name: pad.id.replace(/\s*\(.*?\)\s*/g, ' ').trim() || 'Manette',
    connection: 'unknown',
    batteryPercent: null,
    batteryLevel: null,
    charging: false,
    active,
  }
}

let demoSequence = 0

const demoController: ControllerService = {
  native: false,
  async status() {
    const pads = webPads()
    return {
      devices: pads.map((pad, index) => webDevice(pad, index === 0)),
      drivers: { vigem: false, vigemMessage: 'Disponible dans l’application desktop.', hidhide: false, steamRunning: false },
      engine: {
        enabled: false,
        virtualActive: false,
        virtualSlot: null,
        profileId: null,
        profileName: null,
        gameId: null,
        gameTitle: null,
        profileNeutral: true,
        rumble: null,
        error: null,
      },
    }
  },
  async live() {
    const pad = webPads()[0]
    const view = pad ? viewFromGamepad(pad) : EMPTY_VIEW
    // En démonstration, aucun profil n'est appliqué : la sortie est l'entrée.
    return { deviceId: pad ? `web:${pad.index}` : null, raw: view, output: view, sequence: ++demoSequence }
  },
  async setPreview() {},
  async pinDevice() {},
  async config() {
    return demoStore().config
  },
  async setConfig(config) {
    saveDemo({ ...demoStore(), config })
    return config
  },
  async profiles() {
    return demoStore().profiles
  },
  async saveProfile(profile) {
    const store = demoStore()
    const now = Math.floor(Date.now() / 1000)
    const saved = { ...profile, id: profile.id || `p-${Date.now().toString(16)}`, updatedAt: now, createdAt: profile.createdAt || now }
    const profiles = store.profiles
      .filter((item) => item.id !== saved.id)
      .map((item) => (saved.gameId && item.gameId === saved.gameId ? { ...item, gameId: null } : item))
    saveDemo({ ...store, profiles: [...profiles, saved] })
    return saved
  },
  async deleteProfile(id) {
    if (id === GLOBAL_PROFILE_ID) throw new Error('Le profil global ne peut pas être supprimé : réinitialisez-le plutôt.')
    const store = demoStore()
    saveDemo({ ...store, profiles: store.profiles.filter((item) => item.id !== id) })
  },
  async duplicateProfile(id, name) {
    const source = demoStore().profiles.find((item) => item.id === id)
    if (!source) throw new Error('Profil introuvable.')
    return this.saveProfile({ ...source, id: '', name: name ?? `${source.name} (copie)`, gameId: null, favorite: false, createdAt: 0 })
  },
  async exportProfile() {
    throw new Error('Mode démo : l’export de fichiers se fait dans l’application desktop.')
  },
  async importProfile() {
    throw new Error('Mode démo : l’import de fichiers se fait dans l’application desktop.')
  },
}

export const controllerService: ControllerService = isDesktop ? tauriController : demoController
