/** Réglages de l'Instant Replay (lus et validés par le backend). */
export type ReplayConfig = {
  mode: 'manual' | 'auto' | 'always'
  /** Active / arrête l'enregistrement en continu ; vide : aucun. */
  toggleHotkey: string
  revision: number
  duration: 15 | 30 | 60 | 120
  resolution: 'native' | '1080' | '720'
  fps: 30 | 60 | 120
  quality: 'standard' | 'high' | 'max'
  codec: 'h264' | 'hevc'
  desktopAudio: boolean
  microphone: boolean
  /** « Alt+F10 », « Ctrl+Shift+S »… ; vide : pas de raccourci. */
  hotkey: string
  padCombo: 'view_rb' | 'view_lb' | 'l3_r3' | 'view_menu' | 'off'
  folder: string | null
  notify: boolean
  monitor: number
}

export type ReplayState = 'off' | 'waiting' | 'starting' | 'buffering' | 'error' | 'missing'

export type ClipCheck = {
  ok: boolean
  summary: string
  problems: string[]
  duration: number | null
  fps: number | null
  avOffsetMs: number | null
}

export type ClipRecord = {
  id: number
  path: string
  fileName: string
  game: string | null
  requested: number
  seconds: number
  sizeBytes: number
  source: 'keyboard' | 'controller' | 'app'
  createdAt: number
  timings: {
    pressToStartMs: number
    tailWaitMs: number
    assembleMs: number
    pressToReadyMs: number
  }
  checking: boolean
  check: ClipCheck | null
}

export type ReplayStatus = {
  state: ReplayState
  message: string | null
  ffmpeg: string | null
  ffmpegVersion: string | null
  pipeline: string | null
  hardware: boolean | null
  output: string | null
  bufferedSeconds: number
  bufferBytes: number
  game: string | null
  hotkeyError: string | null
  padConnected: boolean
  /** Mode manuel : enregistrement activé par l'utilisateur. */
  active: boolean
  saving: boolean
  installing: boolean
  installReceived: number
  installTotal: number | null
  installError: string | null
  folder: string
  clips: ClipRecord[]
}

export type ReplayToast = { ok: boolean; title: string; detail: string; id: number }

/** Vidéo du dossier des clips (Hub, Adrenalin ou ajoutée à la main). */
export type ClipFile = {
  path: string
  fileName: string
  /** Sous-dossier, ou jeu déduit du nom du fichier. */
  game: string
  sizeBytes: number
  /** Date de modification (secondes). */
  modified: number
  /** Miniature JPEG (chemin local), si déjà calculée. */
  thumb: string | null
  duration: number | null
  width: number | null
  height: number | null
  codec: string | null
  /** Miniature et informations en cours de calcul. */
  pending: boolean
}

export type ClipLibrary = { folder: string; items: ClipFile[]; ffmpeg: boolean }
