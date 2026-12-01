import { isDesktop } from './libraryService'

/** Miroirs des structs Rust de src-tauri/src/mods.rs. */
export type ModToolId = 'content_manager' | 'beammp' | 'fivem'

export type ModTool = {
  id: ModToolId
  name: string
  gameName: string
  description: string
  installed: boolean
  exe: string | null
  /** Jeu correspondant dans la bibliothèque. */
  gameId: string | null
  gameDir: string | null
  modsDir: string | null
}

export type AcItem = {
  id: string
  name: string
  detail: string | null
  author: string | null
  official: boolean
  layouts: number
  path: string
}

export type AcContent = { cars: AcItem[]; tracks: AcItem[] }

export type BeamMod = {
  key: string
  name: string
  file: string
  active: boolean
  kind: string
  size: number
  addedAt: number | null
  origin: 'manual' | 'repository' | 'multiplayer'
}

export type BeamContent = { mods: BeamMod[]; beammpCache: number; gameRunning: boolean }

export type FiveMInfo = { gameBuild: string | null; gameDir: string | null; gameDirFound: boolean; running: boolean }

const DESKTOP_ONLY = 'Disponible uniquement dans l’application de bureau Gaming Hub.'

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (!isDesktop) throw new Error(DESKTOP_ONLY)
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<T>(command, args)
}

export const modsService = {
  tools: () => (isDesktop ? call<ModTool[]>('mods_tools') : Promise.resolve([])),
  launch: (id: ModToolId) => call<void>('mods_launch_tool', { id }),
  openFolder: (id: ModToolId, path?: string) => call<void>('mods_open_folder', { id, path: path ?? null }),
  assetto: () => call<AcContent>('mods_assetto_content'),
  beamng: () => call<BeamContent>('mods_beamng_content'),
  setBeamActive: (key: string, active: boolean) => call<BeamContent>('mods_beamng_set_active', { key, active }),
  fivem: () => call<FiveMInfo>('mods_fivem_info'),
  fivemConnect: (address: string) => call<void>('mods_fivem_connect', { address }),
  fivemClearCache: () => call<void>('mods_fivem_clear_cache'),
}

export const MOD_TOOL_ORDER: ModToolId[] = ['content_manager', 'beammp', 'fivem']
