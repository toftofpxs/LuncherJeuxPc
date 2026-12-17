import type {
  AudioState,
  HubAction,
  HubNavigate,
  MediaState,
  PadDevice,
  PadEvent,
  PowerState,
  QuickMenuConfig,
  QuickMenuContext,
  QuickMenuOpened,
  QuickMenuSection,
  QuickMenuStatus,
  SystemPage,
  Transfer,
} from '../types/quickMenu'
import { isDesktop } from './libraryService'

/**
 * Quick Menu ↔ backend (`src-tauri/src/quickmenu`). Hors application
 * (`npm run dev`, `?quick-menu`), une version de démo permet de travailler
 * l'interface : elle n'invente aucune donnée réelle (pas de faux morceau,
 * pas de faux téléchargement).
 */
export interface QuickMenuService {
  config(): Promise<QuickMenuConfig>
  setConfig(config: QuickMenuConfig): Promise<QuickMenuConfig>
  status(): Promise<QuickMenuStatus>
  setSection(section: QuickMenuSection): Promise<void>
  context(): Promise<QuickMenuContext>
  toggle(): Promise<void>
  close(): Promise<void>
  focusGame(id: string): Promise<void>
  closeGame(id: string, force: boolean): Promise<{ asked: number; killed: number }>
  hub(action: HubAction, options?: { section?: string; gameId?: string }): Promise<void>
  openSystem(page: SystemPage): Promise<void>
  media(): Promise<MediaState | null>
  mediaControl(action: 'toggle' | 'next' | 'previous' | 'seek', positionMs?: number): Promise<boolean>
  audio(gameId: string | null, player: string | null): Promise<AudioState>
  setVolume(
    target: 'master' | 'game' | 'player',
    change: { volume?: number; muted?: boolean },
    ids: { gameId?: string | null; player?: string | null },
  ): Promise<void>
  power(): Promise<PowerState>
  setPower(performance: boolean): Promise<PowerState>
  devices(): Promise<PadDevice[]>
  downloads(): Promise<Transfer[]>
  onOpened(callback: (opened: QuickMenuOpened) => void): Promise<() => void>
  onClosing(callback: () => void): Promise<() => void>
  onPad(callback: (event: PadEvent) => void): Promise<() => void>
  /** Fenêtre principale : demandes de navigation venues du menu. */
  onNavigate(callback: (navigate: HubNavigate) => void): Promise<() => void>
}

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<T>(command, args)
}

async function on<T>(event: string, callback: (payload: T) => void): Promise<() => void> {
  const { listen } = await import('@tauri-apps/api/event')
  return listen<T>(event, (message) => callback(message.payload))
}

const tauriQuickMenu: QuickMenuService = {
  config: () => call('get_quick_menu_config'),
  setConfig: (config) => call('set_quick_menu_config', { config }),
  status: () => call('quick_menu_status'),
  setSection: (section) => call('quick_menu_set_section', { section }),
  context: () => call('quick_menu_context'),
  toggle: () => call('quick_menu_toggle'),
  close: () => call('quick_menu_close'),
  focusGame: (id) => call('quick_menu_focus_game', { id }),
  closeGame: (id, force) => call('quick_menu_close_game', { id, force }),
  hub: (action, options) =>
    call('quick_menu_hub', { action, section: options?.section ?? null, gameId: options?.gameId ?? null }),
  openSystem: (page) => call('quick_menu_open_system', { page }),
  media: () => call('quick_menu_media'),
  mediaControl: (action, positionMs) => call('quick_menu_media_control', { action, positionMs: positionMs ?? null }),
  audio: (gameId, player) => call('quick_menu_audio', { gameId, player }),
  setVolume: (target, change, ids) =>
    call('quick_menu_set_volume', {
      target,
      gameId: ids.gameId ?? null,
      player: ids.player ?? null,
      volume: change.volume ?? null,
      muted: change.muted ?? null,
    }),
  power: () => call('quick_menu_power'),
  setPower: (performance) => call('quick_menu_set_power', { performance }),
  devices: () => call('quick_menu_devices'),
  downloads: () => call('quick_menu_downloads'),
  onOpened: (callback) => on('quick-menu-opened', callback),
  onClosing: (callback) => on('quick-menu-closing', () => callback()),
  onPad: (callback) => on('quick-menu-pad', callback),
  onNavigate: (callback) => on('quick-menu-navigate', callback),
}

/* ---------------------------------------------------------------- */
/* Démo (navigateur)                                                  */
/* ---------------------------------------------------------------- */

let demoConfig: QuickMenuConfig = {
  enabled: true,
  hotkey: 'Ctrl+Shift+Space',
  guideButton: true,
  psButton: true,
  padCombo: 'off',
  lastSection: 'game',
  gameInput: 'pause',
}
let demoMaster = { volume: 0.6, muted: false }
const noop = async () => () => {}
const unavailable = (what: string) => Promise.reject(new Error(`${what} : disponible dans l’application Gaming Hub.`))

const demoQuickMenu: QuickMenuService = {
  config: async () => demoConfig,
  setConfig: async (config) => (demoConfig = config),
  status: async () => ({ hotkeyError: null, guideSupported: false, gameBarUsesGuide: false }),
  setSection: async (section) => void (demoConfig = { ...demoConfig, lastSection: section }),
  context: async () => ({
    open: true,
    source: 'app',
    fromHub: true,
    exclusiveFullscreen: false,
    games: [],
    gamePaused: false,
    pauseNote: null,
  }),
  // Démo : le menu s'ouvre dans un nouvel onglet (`?quick-menu`).
  toggle: async () => void window.open('/?quick-menu', '_blank'),
  close: async () => {},
  focusGame: () => unavailable('Revenir au jeu'),
  closeGame: () => unavailable('Fermer le jeu'),
  hub: async () => {},
  openSystem: () => unavailable('Paramètres de Windows'),
  media: async () => null,
  mediaControl: async () => false,
  audio: async () => ({ master: demoMaster, game: null, player: null }),
  setVolume: async (target, change) => {
    if (target === 'master') demoMaster = { volume: change.volume ?? demoMaster.volume, muted: change.muted ?? demoMaster.muted }
  },
  power: async () => ({ available: false, performance: false, detail: 'Disponible dans l’application Gaming Hub.' }),
  setPower: () => unavailable('Mode performances'),
  devices: async () => [],
  downloads: async () => [],
  onOpened: noop,
  onClosing: noop,
  onPad: noop,
  onNavigate: noop,
}

export const quickMenuService: QuickMenuService = isDesktop ? tauriQuickMenu : demoQuickMenu

/** Fenêtre du Quick Menu (ou `?quick-menu` en démo). */
export const isQuickMenuWindow =
  (window as { __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } } })
    .__TAURI_INTERNALS__?.metadata?.currentWindow?.label === 'quick-menu' ||
  new URLSearchParams(window.location.search).has('quick-menu')
