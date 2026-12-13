import { mockGames } from '../data/mockGames'
import type { Game, GameNews, GameSession, HiddenGame, Session } from '../types/game'
import type { AppNotification, DiskInfo, SystemSnapshot } from '../types/system'
import type { UpdateInfo } from '../types/updates'
import type { ClipLibrary, ReplayConfig, ReplayStatus, ReplayToast } from '../types/replay'

/**
 * Seul point de contact entre l'interface et le backend Rust.
 * Dans un simple navigateur (sans Tauri), une bibliothèque de démo en mémoire
 * prend le relais pour pouvoir travailler l'UI.
 */
export interface LibraryService {
  getGames(): Promise<Game[]>
  scan(): Promise<Game[]>
  /** Identifiants des jeux dont un processus tourne. */
  runningGames(): Promise<string[]>
  launch(id: string): Promise<void>
  setFavorite(id: string, favorite: boolean): Promise<void>
  /** Ouvre un sélecteur de fichier ; `null` si l'utilisateur annule. */
  addCustomGame(): Promise<Game[] | null>
  removeGame(id: string): Promise<Game[]>
  /** Annonces officielles du jeu (actualités, notes de patch). */
  getNews(id: string): Promise<GameNews>
  /** Sessions lancées depuis le Gaming Hub, les plus récentes d'abord. */
  getSessions(id: string): Promise<Session[]>
  /** Sessions des 180 derniers jours, tous jeux confondus (500 au plus). */
  recentSessions(): Promise<GameSession[]>
  openExternal(url: string): Promise<void>
  openInstallFolder(id: string): Promise<void>
  /** Jeux masqués de la bibliothèque (toujours installés). */
  getHiddenGames(): Promise<HiddenGame[]>
  /** Masque ou réaffiche un jeu ; renvoie la bibliothèque visible. */
  setHidden(id: string, hidden: boolean): Promise<Game[]>
  /** Corrige le temps de jeu total (minutes) ; `null` : calcul automatique. */
  setPlaytime(id: string, minutes: number | null): Promise<Game[]>
  clearActivityHistory(): Promise<void>
  /** Remet à zéro les statistiques mesurées par le Hub. */
  resetHubStatistics(): Promise<Game[]>
  /** Appelé quand le backend enrichit la bibliothèque (métadonnées). */
  onLibraryUpdated(callback: () => void): Promise<() => void>
}

export const isDesktop = '__TAURI_INTERNALS__' in window

const tauriService: LibraryService = {
  async getGames() {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<Game[]>('get_games')
  },
  async runningGames() {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<string[]>('get_running_games')
  },
  async scan() {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<Game[]>('scan_library')
  },
  async launch(id) {
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('launch_game', { id })
  },
  async setFavorite(id, favorite) {
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('set_favorite', { id, favorite })
  },
  async addCustomGame() {
    const { open } = await import('@tauri-apps/plugin-dialog')
    const path = await open({
      title: 'Choisir un jeu',
      multiple: false,
      filters: [{ name: 'Exécutable', extensions: ['exe'] }],
    })
    if (typeof path !== 'string') return null
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<Game[]>('add_custom_game', { path })
  },
  async removeGame(id) {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<Game[]>('remove_game', { id })
  },
  async getNews(id) {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<GameNews>('get_game_news', { id })
  },
  async getSessions(id) {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<Session[]>('get_game_sessions', { id })
  },
  async recentSessions() {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<GameSession[]>('get_recent_sessions')
  },
  async openExternal(url) {
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('open_external', { url })
  },
  async openInstallFolder(id) {
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('open_install_folder', { id })
  },
  async getHiddenGames() {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<HiddenGame[]>('get_hidden_games')
  },
  async setHidden(id, hidden) {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<Game[]>('set_game_hidden', { id, hidden })
  },
  async setPlaytime(id, minutes) {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<Game[]>('set_game_playtime', { id, minutes })
  },
  async clearActivityHistory() {
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('clear_activity_history')
  },
  async resetHubStatistics() {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<Game[]>('reset_hub_statistics')
  },
  async onLibraryUpdated(callback) {
    const { listen } = await import('@tauri-apps/api/event')
    return listen('library-updated', callback)
  },
}

let demoGames = mockGames
let demoHidden: Game[] = []

const demoService: LibraryService = {
  async getGames() {
    return demoGames
  },
  async runningGames() {
    return []
  },
  async scan() {
    return demoGames
  },
  async launch() {
    throw new Error('Mode démo : lancez l’application desktop (npm run app:dev) pour démarrer un jeu.')
  },
  async setFavorite(id, favorite) {
    demoGames = demoGames.map((game) => (game.id === id ? { ...game, favorite } : game))
  },
  async addCustomGame() {
    throw new Error('Mode démo : l’ajout de jeux nécessite l’application desktop.')
  },
  async removeGame(id) {
    demoGames = demoGames.filter((game) => game.id !== id)
    return demoGames
  },
  async getNews() {
    return { source: null, items: [], fetchedAt: null, stale: false }
  },
  async getSessions() {
    return []
  },
  async recentSessions() {
    return []
  },
  async openExternal(url) {
    window.open(url, '_blank', 'noopener')
  },
  async openInstallFolder() {
    throw new Error('Mode démo : l’ouverture de dossiers nécessite l’application desktop.')
  },
  async getHiddenGames() {
    return demoHidden.map(({ id, title, platform }) => ({ id, title, platform }))
  },
  async setHidden(id, hidden) {
    if (hidden) {
      demoHidden = [...demoHidden, ...demoGames.filter((game) => game.id === id)]
      demoGames = demoGames.filter((game) => game.id !== id)
    } else {
      demoGames = [...demoGames, ...demoHidden.filter((game) => game.id === id)]
      demoHidden = demoHidden.filter((game) => game.id !== id)
    }
    return demoGames
  },
  async setPlaytime(id, minutes) {
    demoGames = demoGames.map((game) =>
      game.id === id ? { ...game, playtimeMinutes: minutes ?? 0, playtimeAdjusted: minutes !== null } : game,
    )
    return demoGames
  },
  async clearActivityHistory() {},
  async resetHubStatistics() {
    demoGames = demoGames.map((game) => ({ ...game, playCount: 0 }))
    return demoGames
  },
  async onLibraryUpdated() {
    return () => {}
  },
}

export const libraryService: LibraryService = isDesktop ? tauriService : demoService

/** Clés des paramètres persistés (liste blanche côté Rust : `SETTING_KEYS`). */
export type SettingKey = 'preferences' | 'profile' | 'atmospheres' | 'presets' | 'palettes'

/** Paramètres persistés. */
export interface SettingsService {
  get(key: SettingKey): Promise<unknown>
  /** `null` efface la valeur enregistrée. */
  save(key: SettingKey, value: unknown): Promise<void>
  /** Ouvre un sélecteur d'image et l'importe ; `null` si annulé. */
  importImage(kind: 'avatar' | 'banner'): Promise<string | null>
  appVersion(): Promise<string | null>
  dataFolder(): Promise<string | null>
  openDataFolder(): Promise<void>
}

const tauriSettings: SettingsService = {
  async get(key) {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke('get_setting', { key })
  },
  async save(key, value) {
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('save_setting', { key, value })
  },
  async importImage(kind) {
    const { open } = await import('@tauri-apps/plugin-dialog')
    const path = await open({
      title: kind === 'avatar' ? 'Choisir une photo de profil' : 'Choisir une bannière',
      multiple: false,
      filters: [{ name: 'Image', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }],
    })
    if (typeof path !== 'string') return null
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<string>('import_profile_image', { kind, path })
  },
  async appVersion() {
    const { getVersion } = await import('@tauri-apps/api/app')
    return getVersion()
  },
  async dataFolder() {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<string>('get_data_folder')
  },
  async openDataFolder() {
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('open_data_folder')
  },
}

// Mode démo : le stockage du navigateur peut être indisponible (navigation
// privée…), l'interface fonctionne alors sans persistance.
const demoSettings: SettingsService = {
  async get(key) {
    try {
      const raw = window.localStorage.getItem(`gaming-hub:${key}`)
      return raw ? JSON.parse(raw) : null
    } catch {
      return null
    }
  },
  async save(key, value) {
    try {
      if (value === null) window.localStorage.removeItem(`gaming-hub:${key}`)
      else window.localStorage.setItem(`gaming-hub:${key}`, JSON.stringify(value))
    } catch {
      // Sans stockage, le réglage vaut pour la session en cours.
    }
  },
  async importImage() {
    throw new Error('Mode démo : l’import d’images nécessite l’application desktop.')
  },
  async appVersion() {
    return null
  },
  async dataFolder() {
    return null
  },
  async openDataFolder() {
    throw new Error('Mode démo : aucun dossier de données.')
  },
}

export const settingsService: SettingsService = isDesktop ? tauriSettings : demoSettings

/** Fenêtre de l'application (plein écran). */
export const windowService = {
  async setFullscreen(fullscreen: boolean) {
    if (isDesktop) {
      const { getCurrentWindow } = await import('@tauri-apps/api/window')
      await getCurrentWindow().setFullscreen(fullscreen)
      return
    }
    // Mode démo : API plein écran du navigateur (refusée hors geste de
    // l'utilisateur, d'où l'erreur ignorée).
    try {
      if (fullscreen && !document.fullscreenElement) await document.documentElement.requestFullscreen()
      if (!fullscreen && document.fullscreenElement) await document.exitFullscreen()
    } catch {
      // Sans effet : le réglage reste enregistré.
    }
  },
  async isFullscreen(): Promise<boolean> {
    if (!isDesktop) return !!document.fullscreenElement
    const { getCurrentWindow } = await import('@tauri-apps/api/window')
    return getCurrentWindow().isFullscreen()
  },
}

export type AutostartStatus = { enabled: boolean; devBuild: boolean }

/** Démarrage avec Windows et petite question « Envie de jouer ? ». */
export const startupService = {
  async status(): Promise<AutostartStatus | null> {
    if (!isDesktop) return null
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<AutostartStatus>('get_autostart')
  },
  async setEnabled(enabled: boolean): Promise<AutostartStatus> {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<AutostartStatus>('set_autostart', { enabled })
  },
  async testPrompt() {
    if (!isDesktop) throw new Error('Mode démo : la question s’affiche avec l’application desktop.')
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('test_autostart_prompt')
  },
  /** `null` en mode démo ; sinon, présence du désinstalleur à côté de l'exe. */
  async uninstallInfo(): Promise<{ hasUninstaller: boolean } | null> {
    if (!isDesktop) return null
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<{ hasUninstaller: boolean }>('get_uninstall_info')
  },
  /** Lance le désinstalleur Windows et ferme le Hub. */
  async uninstall() {
    if (!isDesktop) throw new Error('Mode démo : rien à désinstaller.')
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('run_uninstaller')
  },
  async answer(play: boolean) {
    if (!isDesktop) return
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('autostart_answer', { play })
  },
}

/** Fenêtre de la question de démarrage (ou `?prompt` en mode démo). */
export const isPromptWindow =
  (window as { __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } } })
    .__TAURI_INTERNALS__?.metadata?.currentWindow?.label === 'prompt' ||
  new URLSearchParams(window.location.search).has('prompt')

/** Performances, stockage et notifications (phase 3). */
export interface SystemService {
  snapshot(): Promise<SystemSnapshot>
  disks(): Promise<DiskInfo[]>
  notifications(): Promise<AppNotification[]>
  /** Sans `id` : tout marquer comme lu. */
  markRead(id?: number): Promise<void>
  clearNotifications(): Promise<void>
  onNotificationsUpdated(callback: () => void): Promise<() => void>
  /** Message reçu, demande d'ami : notification du centre (une par `dedupe`). */
  pushSocial(event: {
    category: string
    title: string
    body: string | null
    target: string
    dedupe: string
    avatarUrl: string | null
    toast: boolean
  }): Promise<void>
}

const tauriSystem: SystemService = {
  async snapshot() {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<SystemSnapshot>('get_system_snapshot')
  },
  async disks() {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<DiskInfo[]>('get_disks')
  },
  async notifications() {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<AppNotification[]>('get_notifications')
  },
  async markRead(id) {
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('mark_notifications_read', { id: id ?? null })
  },
  async clearNotifications() {
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('clear_notifications')
  },
  async onNotificationsUpdated(callback) {
    const { listen } = await import('@tauri-apps/api/event')
    return listen('notifications-updated', callback)
  },
  async pushSocial(event) {
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('push_social_notification', { ...event })
  },
}

// Mode démo (navigateur) : valeurs d'exemple pour travailler l'interface.
// L'application desktop n'utilise jamais ces données.
const GB = 1024 ** 3
let demoTick = 0
let demoNotifications: AppNotification[] = [
  {
    id: 2,
    kind: 'update',
    title: `${mockGames[0]?.title ?? 'Jeu'} a été mis à jour`,
    body: 'Version 1.6 → 1.7',
    gameId: mockGames[0]?.id ?? null,
    url: null,
    createdAt: Math.floor(Date.now() / 1000) - 3600,
    read: false,
  },
  {
    id: 1,
    kind: 'new_game',
    title: 'Nouveau jeu détecté',
    body: 'Il a été ajouté à votre bibliothèque.',
    gameId: mockGames[1]?.id ?? null,
    url: null,
    createdAt: Math.floor(Date.now() / 1000) - 86400 * 2,
    read: true,
  },
]

const demoSystem: SystemService = {
  async snapshot() {
    demoTick += 1
    const wave = (offset: number, base: number, amplitude: number) =>
      Math.max(0, Math.min(100, base + Math.sin((demoTick + offset) / 3) * amplitude))
    return {
      cpu: {
        name: 'Processeur (démo)',
        physicalCores: 8,
        threads: 16,
        usage: wave(0, 24, 10),
        perCore: Array.from({ length: 16 }, (_, i) => wave(i * 2, 20 + (i % 4) * 6, 14)),
        frequencyMhz: 3800,
      },
      memory: { total: 32 * GB, used: 14 * GB + wave(3, 50, 30) * 0.01 * GB, swapTotal: 2 * GB, swapUsed: 0 },
      gpu: { name: 'Carte graphique (démo)', usage: wave(5, 18, 12), vramUsed: 1.4 * GB, vramTotal: 8 * GB },
      temperatures: [],
      uptimeSeconds: 3600 + demoTick,
      games: [],
    }
  },
  async disks() {
    return [
      { name: 'Disque système', mountPoint: 'C:\\', total: 1000 * GB, available: 240 * GB, kind: 'ssd', removable: false, fileSystem: 'NTFS' },
      { name: 'Jeux', mountPoint: 'D:\\', total: 2000 * GB, available: 820 * GB, kind: 'hdd', removable: false, fileSystem: 'NTFS' },
    ]
  },
  async notifications() {
    return demoNotifications
  },
  async markRead(id) {
    demoNotifications = demoNotifications.map((n) => (id === undefined || n.id === id ? { ...n, read: true } : n))
  },
  async clearNotifications() {
    demoNotifications = []
  },
  async onNotificationsUpdated() {
    return () => {}
  },
  async pushSocial() {},
}

export const systemService: SystemService = isDesktop ? tauriSystem : demoSystem

/** Mises à jour : lecture locale de l'état des launchers, demandes aux launchers. */
export interface UpdateService {
  states(): Promise<UpdateInfo[]>
  check(id: string): Promise<UpdateInfo>
  /** Demande la mise à jour au launcher officiel (ou l'ouvre). */
  request(id: string): Promise<UpdateInfo>
  notifyFinished(count: number): Promise<void>
}

const tauriUpdates: UpdateService = {
  async states() {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<UpdateInfo[]>('get_update_states')
  },
  async check(id) {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<UpdateInfo>('check_game_update', { id })
  },
  async request(id) {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<UpdateInfo>('request_game_update', { id })
  },
  async notifyFinished(count) {
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('notify_updates_finished', { count })
  },
}

// Mode démo : quelques états d'exemple, sans aucun launcher.
const demoUpdate = (id: string): UpdateInfo => {
  const game = mockGames.find((g) => g.id === id)
  const steam = game?.platform === 'steam'
  const available = steam && id.length % 2 === 0
  return {
    gameId: id,
    status: steam ? (available ? 'available' : 'up_to_date') : 'unavailable',
    installedVersion: steam ? 'Build 1000' : null,
    availableVersion: available ? 'Build 1001' : null,
    progress: null,
    detail: steam ? 'Démo : état simulé.' : 'Démo : vérification indisponible pour cette plateforme.',
    action: steam ? 'request' : game?.platform === 'custom' ? 'none' : 'open_launcher',
    canAuto: steam,
    checkedAt: Math.floor(Date.now() / 1000),
  }
}
const demoUpdates: UpdateService = {
  async states() {
    return []
  },
  async check(id) {
    await new Promise((resolve) => setTimeout(resolve, 120))
    return demoUpdate(id)
  },
  async request(id) {
    return { ...demoUpdate(id), status: 'pending', detail: 'Démo : aucun launcher sollicité.' }
  },
  async notifyFinished() {},
}

export const updateService: UpdateService = isDesktop ? tauriUpdates : demoUpdates

/** Instant Replay : la capture tourne dans le backend, l'interface ne fait
 * que la régler et afficher son état. */
export interface ReplayService {
  config(): Promise<ReplayConfig>
  /** Renvoie les réglages tels qu'enregistrés (valeurs invalides corrigées). */
  setConfig(config: ReplayConfig): Promise<ReplayConfig>
  status(): Promise<ReplayStatus>
  saveNow(): Promise<void>
  /** Active ou arrête l’enregistrement en continu (mode manuel). */
  toggle(): Promise<void>
  installFfmpeg(): Promise<void>
  /** Sans chemin : dossier des clips. */
  open(path?: string): Promise<void>
  /** Sélecteur de dossier ; `null` si l'utilisateur annule. */
  chooseFolder(): Promise<string | null>
  onStatus(callback: () => void): Promise<() => void>
  lastToast(): Promise<ReplayToast | null>
  onToast(callback: (toast: ReplayToast) => void): Promise<() => void>
}

const tauriReplay: ReplayService = {
  async config() {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<ReplayConfig>('get_replay_config')
  },
  async setConfig(config) {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<ReplayConfig>('set_replay_config', { config })
  },
  async status() {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<ReplayStatus>('get_replay_status')
  },
  async toggle() {
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('toggle_replay_buffer')
  },
  async saveNow() {
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('save_replay_clip')
  },
  async installFfmpeg() {
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('install_ffmpeg')
  },
  async open(path) {
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('open_replay_folder', { path: path ?? null })
  },
  async chooseFolder() {
    const { open } = await import('@tauri-apps/plugin-dialog')
    const path = await open({ title: 'Dossier des clips', directory: true, multiple: false })
    return typeof path === 'string' ? path : null
  },
  async onStatus(callback) {
    const { listen } = await import('@tauri-apps/api/event')
    return listen('replay-status', callback)
  },
  async lastToast() {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<ReplayToast | null>('get_replay_toast')
  },
  async onToast(callback) {
    const { listen } = await import('@tauri-apps/api/event')
    return listen<ReplayToast>('replay-toast', (event) => callback(event.payload))
  },
}

const DEMO_REPLAY: ReplayConfig = {
  mode: 'manual',
  toggleHotkey: 'Alt+F9',
  revision: 1,
  duration: 30,
  resolution: 'native',
  fps: 60,
  quality: 'high',
  codec: 'hevc',
  desktopAudio: true,
  microphone: false,
  hotkey: 'Alt+F10',
  padCombo: 'view_rb',
  folder: null,
  notify: true,
  monitor: 0,
}
let demoReplay = DEMO_REPLAY
const demoReplayService: ReplayService = {
  async config() {
    return demoReplay
  },
  async setConfig(config) {
    demoReplay = config
    return config
  },
  async status() {
    return {
      state: 'missing',
      message: 'Mode démo : la capture n’existe que dans l’application desktop.',
      ffmpeg: null,
      ffmpegVersion: null,
      pipeline: null,
      hardware: null,
      output: null,
      bufferedSeconds: 0,
      bufferBytes: 0,
      game: null,
      hotkeyError: null,
      padConnected: false,
      active: false,
      saving: false,
      installing: false,
      installReceived: 0,
      installTotal: null,
      installError: null,
      folder: 'Vidéos › Gaming Hub',
      clips: [],
    }
  },
  async saveNow() {},
  async toggle() {},
  async installFfmpeg() {
    throw new Error('Mode démo : rien à installer.')
  },
  async open() {},
  async chooseFolder() {
    return null
  },
  async onStatus() {
    return () => {}
  },
  async lastToast() {
    return null
  },
  async onToast() {
    return () => {}
  },
}

export const replayService: ReplayService = isDesktop ? tauriReplay : demoReplayService

/** Fenêtre de notification de l'Instant Replay (ou `?replay-toast` en démo). */
export const isReplayToastWindow =
  (window as { __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } } })
    .__TAURI_INTERNALS__?.metadata?.currentWindow?.label === 'replay-toast' ||
  new URLSearchParams(window.location.search).has('replay-toast')

/** Galerie : vidéos du dossier des clips. */
export interface GalleryService {
  list(): Promise<ClipLibrary>
  /** Lecteur vidéo par défaut de Windows. */
  openExternal(path: string): Promise<void>
  reveal(path: string): Promise<void>
  /** Vers la corbeille. */
  remove(path: string): Promise<void>
  onUpdated(callback: () => void): Promise<() => void>
}

const tauriGallery: GalleryService = {
  async list() {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<ClipLibrary>('list_clip_files')
  },
  async openExternal(path) {
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('open_clip_file', { path })
  },
  async reveal(path) {
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('reveal_clip_file', { path })
  },
  async remove(path) {
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('delete_clip_file', { path })
  },
  async onUpdated(callback) {
    const { listen } = await import('@tauri-apps/api/event')
    return listen('clips-updated', callback)
  },
}

const demoGallery: GalleryService = {
  async list() {
    return { folder: 'Vidéos › Gaming Hub', items: [], ffmpeg: false }
  },
  async openExternal() {},
  async reveal() {},
  async remove() {},
  async onUpdated() {
    return () => {}
  },
}

export const galleryService: GalleryService = isDesktop ? tauriGallery : demoGallery
