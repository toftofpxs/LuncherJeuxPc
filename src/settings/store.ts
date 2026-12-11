import { useSyncExternalStore } from 'react'
import { settingsService, type SettingKey } from '../services/libraryService'
import {
  CUSTOMIZATION_KEYS,
  DEFAULT_ATMOSPHERE,
  DEFAULT_PREFERENCES,
  DEFAULT_PROFILE,
  type GameAtmosphere,
  type Preferences,
  type Preset,
  type Profile,
} from './types'

/**
 * Source unique des préférences, du profil, des ambiances par jeu et des
 * presets. Chargée une fois au démarrage, enregistrée à chaque modification
 * (SQLite dans l'application desktop, stockage du navigateur en mode démo).
 */
type State = {
  preferences: Preferences
  profile: Profile
  /** Réglages d'ambiance modifiés, par identifiant de jeu. */
  atmospheres: Record<string, Partial<GameAtmosphere>>
  presets: Preset[]
  loaded: boolean
}

let state: State = {
  preferences: DEFAULT_PREFERENCES,
  profile: DEFAULT_PROFILE,
  atmospheres: {},
  presets: [],
  loaded: false,
}
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((listener) => listener())

export const subscribeSettings = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Fusionne une valeur enregistrée avec les valeurs par défaut (champs ajoutés
 * depuis, ou valeurs invalides). */
function merge<T extends object>(defaults: T, stored: unknown): T {
  if (!stored || typeof stored !== 'object') return defaults
  const result = { ...defaults }
  for (const key of Object.keys(defaults) as (keyof T)[]) {
    const value = (stored as Partial<T>)[key]
    const fallback = defaults[key]
    if (
      value !== undefined &&
      (fallback === null || typeof value === typeof fallback) &&
      Array.isArray(value) === Array.isArray(fallback)
    ) {
      result[key] = value as T[keyof T]
    }
  }
  return result
}

/** Valeurs d'anciennes versions converties. */
function migratePreferences(preferences: Preferences): Preferences {
  // « Tout garder » (0.2.10) gardait aussi le son, retiré depuis : même effet que « Visuel seul ».
  if ((preferences.atmosphereWhilePlaying as string) === 'keep') preferences = { ...preferences, atmosphereWhilePlaying: 'visual' }
  // « Assombri » (0.2.x) : visuel du jeu avec une luminosité réduite.
  if (preferences.backdrop === 'dimmed') {
    return { ...preferences, backdrop: 'artwork', wallpaperBrightness: Math.min(preferences.wallpaperBrightness, 50) }
  }
  return preferences
}

function readAtmospheres(stored: unknown): Record<string, Partial<GameAtmosphere>> {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {}
  const result: Record<string, Partial<GameAtmosphere>> = {}
  for (const [id, value] of Object.entries(stored)) {
    if (value && typeof value === 'object') result[id] = value as Partial<GameAtmosphere>
  }
  return result
}

function readPresets(stored: unknown): Preset[] | null {
  if (!Array.isArray(stored)) return null
  return stored
    .filter((item): item is Preset => !!item && typeof item === 'object' && typeof item.id === 'string' && typeof item.name === 'string')
    .map((item) => ({
      id: item.id,
      name: item.name.slice(0, 40),
      updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : Date.now(),
      values: pickCustomization(item.values),
    }))
}

/** Ne garde que les réglages de personnalisation valides. */
export function pickCustomization(values: unknown): Partial<Preferences> {
  if (!values || typeof values !== 'object') return {}
  const merged = merge(DEFAULT_PREFERENCES, values)
  const result: Partial<Preferences> = {}
  for (const key of CUSTOMIZATION_KEYS) {
    if (key in (values as object)) (result as Record<string, unknown>)[key] = merged[key]
  }
  return result
}

export function currentCustomization(): Partial<Preferences> {
  const result: Partial<Preferences> = {}
  for (const key of CUSTOMIZATION_KEYS) (result as Record<string, unknown>)[key] = state.preferences[key]
  return result
}

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`

/** Presets proposés au premier lancement (modifiables et supprimables). */
function starterPresets(): Preset[] {
  const now = Date.now()
  const make = (name: string, values: Partial<Preferences>): Preset => ({ id: newId(), name, updatedAt: now, values })
  return [
    make('My Gaming Setup', currentCustomization()),
    make('Cyberpunk Mode', {
      theme: 'cyberpunk',
      accent: '#ff2bd6',
      selectionColor: '#2ef2ff',
      navStyle: 'pill',
      soundPack: 'cyberpunk',
      glass: 70,
      wallpaper: 'preset:neon-grid',
    }),
    make('Midnight Mode', { theme: 'midnight', accent: '#7aa2ff', soundPack: 'minimal', wallpaper: 'preset:aurora' }),
    make('PlayStation Experience', {
      theme: 'playstation',
      accent: '#3d8bff',
      soundPack: 'playstation',
      navStyle: 'underline',
      atmosphere: true,
      atmosphereColors: true,
      wallpaper: 'preset:waves',
    }),
    make('Minimal Mode', {
      theme: 'amoled',
      accent: '#ffffff',
      soundPack: 'minimal',
      glass: 20,
      blur: 30,
      navStyle: 'minimal',
      motion: 'reduced',
    }),
  ]
}

let loading: Promise<void> | null = null

/** Relit les réglages enregistrés : une autre fenêtre (le Quick Menu) suit
 * ainsi les changements faits dans la fenêtre principale. Lecture seule :
 * rien n'est réécrit. */
export function reloadSettings(): Promise<void> {
  loading = null
  return loadSettings()
}

export function loadSettings(): Promise<void> {
  loading ??= Promise.all(
    (['preferences', 'profile', 'atmospheres', 'presets'] as const).map((key) => settingsService.get(key).catch(() => null)),
  ).then(([preferences, profile, atmospheres, presets]) => {
    state = {
      preferences: migratePreferences(merge(DEFAULT_PREFERENCES, preferences)),
      profile: merge(DEFAULT_PROFILE, profile),
      atmospheres: readAtmospheres(atmospheres),
      presets: [],
      loaded: true,
    }
    const storedPresets = readPresets(presets)
    state.presets = storedPresets ?? starterPresets()
    if (!storedPresets) persist('presets', state.presets)
    emit()
  })
  return loading
}

// Les écritures sont regroupées : faire glisser un réglage n'écrit qu'une fois.
const timers = new Map<string, number>()
function persist(key: SettingKey, value: unknown) {
  window.clearTimeout(timers.get(key))
  timers.set(
    key,
    window.setTimeout(() => {
      settingsService.save(key, value).catch((error) => console.error('Enregistrement impossible', error))
    }, 250),
  )
}

export function updatePreferences(patch: Partial<Preferences>) {
  state = { ...state, preferences: { ...state.preferences, ...patch } }
  persist('preferences', state.preferences)
  emit()
}

export function updateProfile(patch: Partial<Profile>) {
  state = { ...state, profile: { ...state.profile, ...patch } }
  persist('profile', state.profile)
  emit()
}

export function resetPreferences() {
  state = { ...state, preferences: DEFAULT_PREFERENCES }
  window.clearTimeout(timers.get('preferences'))
  settingsService.save('preferences', null).catch(() => {})
  emit()
}

/** Remet thème, couleurs, fonds, sons, animations et ambiances par jeu à
 * leurs valeurs d'origine ; le reste des préférences et le profil sont gardés. */
export function resetCustomization() {
  const defaults: Partial<Preferences> = {}
  for (const key of CUSTOMIZATION_KEYS) (defaults as Record<string, unknown>)[key] = DEFAULT_PREFERENCES[key]
  updatePreferences(defaults)
  state = { ...state, atmospheres: {} }
  persist('atmospheres', {})
  emit()
}

/* ---------- Ambiance par jeu ---------- */

export function atmosphereOf(gameId: string | undefined): GameAtmosphere {
  const stored = gameId ? state.atmospheres[gameId] : undefined
  return stored ? merge(DEFAULT_ATMOSPHERE, stored) : DEFAULT_ATMOSPHERE
}

export function updateAtmosphere(gameId: string, patch: Partial<GameAtmosphere>) {
  const next = { ...state.atmospheres[gameId], ...patch }
  state = { ...state, atmospheres: { ...state.atmospheres, [gameId]: next } }
  persist('atmospheres', state.atmospheres)
  emit()
}

/** « Restaurer les paramètres automatiques » d'un jeu. */
export function resetAtmosphere(gameId: string) {
  const { [gameId]: _removed, ...rest } = state.atmospheres
  state = { ...state, atmospheres: rest }
  persist('atmospheres', rest)
  emit()
}

export function useAtmospheres(): Record<string, Partial<GameAtmosphere>> {
  return useSyncExternalStore(subscribeSettings, () => state.atmospheres)
}

/* ---------- Presets ---------- */

function setPresets(presets: Preset[]) {
  state = { ...state, presets }
  persist('presets', presets)
  emit()
}

export const presetActions = {
  create(name: string) {
    const preset: Preset = { id: newId(), name: name.trim().slice(0, 40) || 'Mon preset', updatedAt: Date.now(), values: currentCustomization() }
    setPresets([...state.presets, preset])
    return preset
  },
  rename(id: string, name: string) {
    setPresets(state.presets.map((p) => (p.id === id ? { ...p, name: name.trim().slice(0, 40) || p.name } : p)))
  },
  /** Remplace le contenu du preset par la configuration actuelle. */
  overwrite(id: string) {
    setPresets(state.presets.map((p) => (p.id === id ? { ...p, values: currentCustomization(), updatedAt: Date.now() } : p)))
  },
  remove(id: string) {
    setPresets(state.presets.filter((p) => p.id !== id))
  },
  apply(id: string) {
    const preset = state.presets.find((p) => p.id === id)
    if (preset) updatePreferences(pickCustomization(preset.values))
  },
}

export function usePresets(): Preset[] {
  return useSyncExternalStore(subscribeSettings, () => state.presets)
}

/* ---------- Export / import ---------- */

const EXPORT_FORMAT = 'gaming-hub-customization'

export function exportCustomization() {
  return {
    format: EXPORT_FORMAT,
    version: 1,
    exportedAt: new Date().toISOString(),
    preferences: currentCustomization(),
    profile: state.profile,
    atmospheres: state.atmospheres,
    presets: state.presets,
  }
}

/** Applique une configuration exportée ; renvoie ce qui a été importé. */
export function importCustomization(data: unknown): string[] {
  if (!data || typeof data !== 'object' || (data as { format?: unknown }).format !== EXPORT_FORMAT) {
    throw new Error('Ce fichier n’est pas une configuration exportée par le Gaming Hub.')
  }
  const source = data as Record<string, unknown>
  const imported: string[] = []
  const preferences = pickCustomization(source.preferences)
  if (Object.keys(preferences).length) {
    updatePreferences(preferences)
    imported.push('apparence, sons et animations')
  }
  if (source.profile && typeof source.profile === 'object') {
    updateProfile(merge(DEFAULT_PROFILE, { ...state.profile, ...(source.profile as object) }))
    imported.push('profil')
  }
  const atmospheres = readAtmospheres(source.atmospheres)
  if (Object.keys(atmospheres).length) {
    state = { ...state, atmospheres: { ...state.atmospheres, ...atmospheres } }
    persist('atmospheres', state.atmospheres)
    imported.push('ambiances des jeux')
  }
  const presets = readPresets(source.presets)
  if (presets?.length) {
    const known = new Set(state.presets.map((p) => p.id))
    setPresets([...state.presets, ...presets.filter((p) => !known.has(p.id))])
    imported.push('presets')
  }
  emit()
  return imported
}

/** Lecture hors composant (après `loadSettings`). */
export function getPreferences(): Preferences {
  return state.preferences
}

export function usePreferences(): Preferences {
  return useSyncExternalStore(subscribeSettings, () => state.preferences)
}

export function useProfile(): Profile {
  return useSyncExternalStore(subscribeSettings, () => state.profile)
}

/** `true` une fois les préférences et le profil lus. */
export function useSettingsLoaded(): boolean {
  return useSyncExternalStore(subscribeSettings, () => state.loaded)
}
