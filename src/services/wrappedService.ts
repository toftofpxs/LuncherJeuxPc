/**
 * Gaming Wrapped : données locales (sessions chronométrées par le Hub,
 * relevés mensuels du temps fourni par les plateformes, captures d'écran) et
 * bilans mensuels enregistrés sur le compte
 * (`supabase/migrations/20270102000000_wrapped.sql`), un par PC.
 */
import type { Platform } from '../types/game'
import { rpc } from './friendsService'
import { isDesktop, libraryService } from './libraryService'

export type LocalSession = { gameId: string; startedAt: number; durationSeconds: number | null }

export type LocalGame = {
  id: string
  title: string
  platform: Platform
  coverUrl: string | null
  headerUrl: string | null
  steamAppId: string | null
  installed: boolean
  genres: string[]
  addedAt: number
}

/** Premier relevé du mois (`month` « AAAA-MM »), ou valeur actuelle (« now »). */
export type PlaytimeMark = { month: string; gameId: string; minutes: number; observedAt: number }

export type LocalHistory = { sessions: LocalSession[]; games: LocalGame[]; marks: PlaytimeMark[] }

export type Screenshot = {
  path: string
  thumb: string | null
  game: string
  gameId: string | null
  takenAt: number
  source: 'steam' | 'windows' | 'hub'
}

export type RemoteReport = { device: string; period: string; data: unknown; updatedAt: string }

const DEVICE_KEY = 'gh-wrapped-device'

/** Identifiant aléatoire de ce PC (aucune donnée matérielle). */
export function deviceId(): string {
  let id = localStorage.getItem(DEVICE_KEY)
  if (!id || !/^[0-9a-f-]{36}$/.test(id)) {
    id = crypto.randomUUID()
    localStorage.setItem(DEVICE_KEY, id)
  }
  return id
}

export const wrappedService = {
  /** Relève le temps des plateformes pour `month` (une fois par mois), puis renvoie l'historique. */
  async localHistory(month: string): Promise<LocalHistory> {
    if (isDesktop) {
      const { invoke } = await import('@tauri-apps/api/core')
      return invoke<LocalHistory>('wrapped_history', { month })
    }
    // Mode démo : sessions et jeux d'exemple.
    const [games, sessions] = await Promise.all([libraryService.getGames(), libraryService.recentSessions().catch(() => [])])
    return {
      sessions: [...sessions].sort((a, b) => a.startedAt - b.startedAt),
      games: games.map((game) => ({
        id: game.id,
        title: game.title,
        platform: game.platform,
        coverUrl: game.coverUrl,
        headerUrl: game.headerUrl,
        steamAppId: game.steamAppId,
        installed: true,
        genres: game.genres,
        addedAt: game.addedAt,
      })),
      marks: [],
    }
  },

  /** Captures prises entre `from` et `to` (secondes Unix). */
  async screenshots(from: number, to: number): Promise<Screenshot[]> {
    if (!isDesktop) return []
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<Screenshot[]>('list_screenshots', { from, to })
  },

  remote: async (): Promise<RemoteReport[]> => {
    const rows = await rpc<{ device: string; period: string; data: unknown; updated_at: string }[]>('my_wrapped')
    return (rows ?? []).map((row) => ({ device: row.device, period: row.period, data: row.data, updatedAt: row.updated_at }))
  },
  save: (reports: { period: string; data: unknown }[]) => rpc<number>('save_wrapped', { device_id: deviceId(), reports }),
  clear: () => rpc<number>('clear_wrapped', { device_id: null }),
}
