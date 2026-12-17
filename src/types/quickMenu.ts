/** Miroirs des structures Rust du module `quickmenu`. */

export const QUICK_MENU_SECTIONS = [
  { id: 'game', label: 'Jeu' },
  { id: 'profile', label: 'Profil et notifications' },
  { id: 'social', label: 'Amis' },
  { id: 'music', label: 'Musique' },
  { id: 'perf', label: 'Performances' },
  { id: 'downloads', label: 'Téléchargements' },
  { id: 'settings', label: 'Paramètres rapides' },
  { id: 'power', label: 'Alimentation' },
] as const

export type QuickMenuSection = (typeof QUICK_MENU_SECTIONS)[number]['id']

export type QuickMenuConfig = {
  enabled: boolean
  /** Raccourci clavier global (« Ctrl+Shift+Space »), vide : aucun. */
  hotkey: string
  guideButton: boolean
  psButton: boolean
  padCombo: 'off' | 'view_menu' | 'l3_r3' | 'lb_rb_view'
  lastSection: QuickMenuSection
  /** Jeu derrière le menu : en pause, manette neutralisée, ou rien. */
  gameInput: 'pause' | 'block' | 'keep'
}

export type QuickMenuStatus = {
  hotkeyError: string | null
  guideSupported: boolean
  gameBarUsesGuide: boolean
}

export type RunningGameInfo = {
  id: string
  /** Secondes Unix. */
  startedAt: number | null
  processes: number
  hasWindow: boolean
  responding: boolean
  wasForeground: boolean
}

export type QuickMenuContext = {
  open: boolean
  source: string
  fromHub: boolean
  exclusiveFullscreen: boolean
  games: RunningGameInfo[]
  /** Jeu suspendu derrière le menu. */
  gamePaused: boolean
  /** Pause demandée mais impossible. */
  pauseNote: 'anti_cheat' | 'refused' | null
}

/** Envoyé à chaque ouverture. */
export type QuickMenuOpened = {
  source: 'keyboard' | 'controller' | 'app'
  fromHub: boolean
  exclusiveFullscreen: boolean
  section: QuickMenuSection
}

export type PadEvent = {
  kind: 'direction' | 'button' | 'stick'
  value: string
  pad: 'xbox' | 'playstation'
}

export type MediaState = {
  title: string
  artist: string
  album: string
  appId: string
  player: string
  status: 'playing' | 'paused' | 'stopped' | 'other'
  canToggle: boolean
  canNext: boolean
  canPrevious: boolean
  canSeek: boolean
  positionMs: number | null
  durationMs: number | null
  updatedAtMs: number | null
  artwork: string | null
}

export type AudioLevel = { volume: number; muted: boolean }

export type AudioState = {
  master: AudioLevel | null
  game: AudioLevel | null
  player: AudioLevel | null
}

export type PowerState = { available: boolean; performance: boolean; detail: string | null }

export type PadDevice = {
  kind: 'xbox' | 'playstation'
  name: string
  connection: 'usb' | 'bluetooth' | 'wireless' | 'unknown'
  batteryPercent: number | null
  batteryLevel: string | null
  charging: boolean
}

export type Transfer = {
  gameId: string
  phase: 'download' | 'install'
  done: number
  total: number
  /** Octets / s ; `null` tant que le launcher n'a rien publié de nouveau. */
  speed: number | null
}

/** Demande de navigation envoyée à la fenêtre principale. */
export type HubNavigate = {
  view: string | null
  section: string | null
  gameId: string | null
  action: string | null
}

export type HubAction = 'home' | 'settings' | 'game' | 'updates' | 'profile' | 'friends' | 'performance' | 'fullscreen' | 'minimize' | 'quit' | 'restart'

export type SystemPage = 'bluetooth' | 'sound' | 'mixer' | 'gamebar' | 'power' | 'steam-downloads'
