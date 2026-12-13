/** Miroirs des structs Rust de src-tauri/src/system.rs et models.rs. */

export type CpuStats = {
  name: string
  physicalCores: number | null
  threads: number
  /** Charge totale, en %. */
  usage: number
  perCore: number[]
  frequencyMhz: number
}

export type MemoryStats = {
  total: number
  used: number
  swapTotal: number
  swapUsed: number
}

export type GpuStats = {
  name: string | null
  /** `null` : compteur indisponible. */
  usage: number | null
  vramUsed: number | null
  vramTotal: number | null
}

export type Temperature = { label: string; celsius: number }

export type RunningGame = {
  id: string
  title: string
  /** Part du processeur entier, en %. */
  cpu: number
  memory: number
}

export type SystemSnapshot = {
  cpu: CpuStats
  memory: MemoryStats
  gpu: GpuStats | null
  temperatures: Temperature[]
  uptimeSeconds: number
  games: RunningGame[]
}

export type DiskInfo = {
  name: string
  mountPoint: string
  total: number
  available: number
  kind: 'ssd' | 'hdd' | 'unknown'
  removable: boolean
  fileSystem: string
}

export type NotificationKind = 'new_game' | 'update' | 'patch' | 'news' | 'session' | 'performance' | 'hub_update' | 'social'

export type AppNotification = {
  id: number
  kind: NotificationKind
  title: string
  body: string | null
  gameId: string | null
  url: string | null
  /** Timestamp Unix en secondes. */
  createdAt: number
  read: boolean
}
