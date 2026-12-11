/** Miroirs des structs Rust de src-tauri/src/perf (model.rs, hardware.rs, mod.rs). */

/** Relevé d'une seconde de session. `null` : mesure indisponible. */
export type PerfSample = {
  t: number
  focused: boolean
  fps: number | null
  frametime: number | null
  frametimeMax: number | null
  hitches: number
  dropped: number
  cpu: number
  cpuCoreMax: number
  cpuMhz: number | null
  cpuTemp: number | null
  gpu: number | null
  gpuTemp: number | null
  gpuHotspot: number | null
  gpuMhz: number | null
  gpuWatts: number | null
  vramMb: number | null
  ramMb: number
  gameRamMb: number | null
  gameCpu: number | null
}

/** `ok`, ou pourquoi les images ne sont pas mesurées. */
export type FpsStatus = 'starting' | 'ok' | 'not_installed' | 'access_denied' | 'no_frames' | 'error'

export type LiveSession = {
  sessionId: number | null
  gameId: string
  title: string
  startedAt: number
  mode: 'auto' | 'manual'
  /** Le jeu n'a pas encore démarré. */
  waiting: boolean
  fpsStatus: FpsStatus
  fpsDetail: string | null
  gpuSource: 'adlx' | 'nvml' | 'pdh' | 'none'
  freezes: number
  stutters: number
  samples: PerfSample[]
}

export type PerfTick = {
  sample: PerfSample
  fpsStatus: FpsStatus
  fpsDetail: string | null
  freezes: number
  stutters: number
}

export type SessionEnded = { sessionId: number | null; gameId: string; title: string }

/** Courbes d'une session terminée, en colonnes. */
export type Timeline = {
  t: number[]
  fps: (number | null)[]
  frametime: (number | null)[]
  frametimeMax: (number | null)[]
  cpu: number[]
  cpuCoreMax: number[]
  cpuMhz: (number | null)[]
  gpu: (number | null)[]
  gpuTemp: (number | null)[]
  gpuHotspot: (number | null)[]
  gpuMhz: (number | null)[]
  gpuWatts: (number | null)[]
  vramMb: (number | null)[]
  ramMb: number[]
  gameRamMb: (number | null)[]
}

export type PerfSummary = {
  durationSeconds: number
  frames: number
  fpsAvg: number | null
  fpsMin: number | null
  fpsMax: number | null
  low1: number | null
  low01: number | null
  frametimeAvg: number | null
  frametimeP99: number | null
  frametimeMax: number | null
  droppedFrames: number | null
  stutters: number
  microFreezes: number
  freezes: number
  fpsDrops: number
  score: number | null
  cpuAvg: number
  cpuMax: number
  cpuCoreMaxAvg: number
  cpuTempMax: number | null
  cpuMhzAvg: number | null
  gpuAvg: number | null
  gpuMax: number | null
  gpuTempAvg: number | null
  gpuTempMax: number | null
  gpuHotspotMax: number | null
  gpuWattsAvg: number | null
  gpuWattsMax: number | null
  gpuMhzAvg: number | null
  vramMaxMb: number | null
  vramTotalMb: number | null
  ramMaxMb: number
  ramTotalMb: number
  gameRamMaxMb: number | null
}

export type EventKind =
  | 'fps_drop'
  | 'stutter'
  | 'micro_freeze'
  | 'freeze'
  | 'freeze_repeated'
  | 'frametime_unstable'
  | 'gpu_saturated'
  | 'cpu_saturated'
  | 'vram_high'
  | 'ram_high'
  | 'overheat'
  | 'clock_drop'

export type Severity = 'low' | 'medium' | 'high'

export type PerfEvent = {
  kind: EventKind
  /** Secondes depuis le début de la session. */
  t: number
  /** Heure exacte (timestamp Unix). */
  at: number
  durationMs: number
  severity: Severity
  count: number
  metrics: {
    fps: number | null
    frametimeMs: number | null
    cpu: number | null
    cpuCoreMax: number | null
    gpu: number | null
    gpuTemp: number | null
    vramPercent: number | null
    ramPercent: number | null
  }
  /** Ce qui a été mesuré. */
  detected: string
  /** Cause possible, jamais une certitude. */
  hypothesis: string | null
}

export type Finding = { kind: 'fact' | 'hypothesis'; title: string; text: string }

export type Limiter = 'gpu' | 'cpu' | 'vram' | 'ram' | 'thermal' | 'capped' | 'balanced' | 'unknown'

export type PerfReport = {
  summary: PerfSummary
  events: PerfEvent[]
  findings: Finding[]
  diagnosis: string
  limiter: Limiter
  background: { name: string; cpu: number; memoryMb: number }[]
  sources: { fpsStatus: FpsStatus; fpsDetail: string | null; gpu: 'adlx' | 'nvml' | 'pdh' | 'none'; cpuTemp: boolean }
  resolution: [number, number] | null
  cpuName: string | null
  gpuName: string | null
  driverVersion: string | null
  refreshHz: number | null
}

export type PerfSession = {
  id: number
  gameId: string
  title: string
  startedAt: number
  durationSeconds: number
  mode: 'auto' | 'manual'
  score: number | null
  fpsAvg: number | null
  low1: number | null
  /** Freezes et micro-freezes. */
  freezes: number
  fpsDrops: number
  gpuTempMax: number | null
  gpuWattsAvg: number | null
  limiter: Limiter
  adviceStatus: 'pending' | 'applied' | 'ignored'
  /** Optimisation en place pendant la session. */
  optimizationId: number | null
}

export type SessionDetail = { session: PerfSession; report: PerfReport; timeline: Timeline | null }

export type Recommendation = {
  key: string
  label: string
  current: string | null
  recommended: string
  reason: string
  impact: string
  visual: string
  gain: string | null
}

export type ConfigChange = { key: string; label: string; from: string; to: string }

export type Advice = {
  sessionId: number
  gameId: string
  level: 'none' | 'headroom' | 'light' | 'moderate' | 'heavy'
  verdict: string
  recommendations: Recommendation[]
  tips: string[]
  configFile: string | null
  configFormat: string | null
  changes: ConfigChange[]
  manualReason: string | null
  status: PerfSession['adviceStatus']
}

export type Optimization = {
  id: number
  gameId: string
  sessionId: number | null
  appliedAt: number
  restoredAt: number | null
  filePath: string
  changes: ConfigChange[]
}

export type HardwareProfile = {
  cpuName: string
  cpuCores: number | null
  cpuThreads: number
  cpuMhz: number
  gpuName: string | null
  gpuVramBytes: number | null
  gpuVendor: 'amd' | 'nvidia' | 'intel' | 'other'
  driverVersion: string | null
  driverDate: string | null
  radeonSoftware: string | null
  ramBytes: number
  ramSpeedMhz: number | null
  ramType: string | null
  ramModules: number | null
  displayWidth: number | null
  displayHeight: number | null
  displayHz: number | null
  os: string | null
  detectedAt: number
}

export type PerfTools = {
  presentmon: {
    installed: boolean
    path: string | null
    version: string | null
    access: 'ok' | 'denied' | 'unknown'
  }
  adlx: boolean
  nvml: boolean
}

export const PERF_SECTIONS = [
  { id: 'live', label: 'Performance Live' },
  { id: 'reports', label: 'Rapports' },
  { id: 'optimizations', label: 'Optimisations' },
  { id: 'history', label: 'Historique' },
  { id: 'hardware', label: 'Configuration PC' },
] as const

export type PerfSection = (typeof PERF_SECTIONS)[number]['id']

/** Où ouvrir la page Performances depuis le reste de l'application. */
export type PerfTarget = { section: PerfSection; gameId?: string; sessionId?: number }

export const EVENT_LABELS: Record<EventKind, string> = {
  fps_drop: 'Chute de FPS',
  stutter: 'Saccades',
  micro_freeze: 'Micro-freeze',
  freeze: 'Freeze',
  freeze_repeated: 'Freezes répétés',
  frametime_unstable: 'Temps d’image irrégulier',
  gpu_saturated: 'Carte graphique à fond',
  cpu_saturated: 'Processeur saturé',
  vram_high: 'Mémoire vidéo presque pleine',
  ram_high: 'Mémoire vive presque pleine',
  overheat: 'Température élevée',
  clock_drop: 'Baisse de fréquence GPU',
}

export const SEVERITY_LABELS: Record<Severity, string> = { low: 'Mineur', medium: 'Modéré', high: 'Important' }

export const LIMITER_LABELS: Record<Limiter, string> = {
  gpu: 'Carte graphique',
  cpu: 'Processeur',
  vram: 'Mémoire vidéo',
  ram: 'Mémoire vive',
  thermal: 'Température',
  capped: 'FPS plafonnés',
  balanced: 'Aucun',
  unknown: 'Indéterminé',
}

/** Source des capteurs de la carte graphique, pour les textes. */
export const GPU_SOURCE_LABELS: Record<LiveSession['gpuSource'], string> = {
  adlx: 'AMD ADLX',
  nvml: 'NVIDIA NVML',
  pdh: 'les compteurs de performance de Windows',
  none: 'aucune source',
}
