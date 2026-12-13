/**
 * Bibliothèque d'un joueur telle qu'elle apparaît sur son profil : jeux,
 * succès et sessions. Uniquement des données réellement connues (jeux
 * détectés sur le PC, jeux possédés relevés sur le compte Steam lié, temps de
 * jeu et succès fournis par les plateformes, sessions mesurées par le Hub).
 * Un temps de jeu à 0 ou des succès absents restent « inconnus » : rien
 * n'est déduit.
 */
import type { ActivityPlatform } from '../services/friendsService'
import type { Game, GameSession } from '../types/game'

/**
 * `installed` : installé sur le PC du joueur. `detected` : détecté par son
 * Hub sans être installé. `account` : possédé sur son compte Steam lié, sans
 * être détecté sur son PC.
 */
export type GameSource = 'installed' | 'detected' | 'account'

export type LibraryEntry = {
  /** « <plateforme>:<identifiant> ». */
  key: string
  title: string
  platform: ActivityPlatform
  coverUrl: string | null
  source: GameSource
  /** Présent sur le compte Steam lié (Steam Web API). */
  confirmed: boolean
  favorite: boolean
  /** FPS moyen relevé par AMD Software. */
  averageFps: number | null
  /** `null` : inconnu (ou non visible). */
  playtimeMinutes: number | null
  /** ISO, `null` : jamais lancé (ou inconnu). */
  lastPlayed: string | null
  unlocked: number | null
  total: number | null
}

export type ProfileAchievement = {
  key: string
  name: string
  iconUrl: string | null
  achieved: boolean
  /** ISO, `null` : verrouillé ou date inconnue. */
  unlockedAt: string | null
  /** Pourcentage mondial de joueurs l'ayant débloqué (Steam). */
  rarity: number | null
}

export type ProfileSession = {
  key: string
  /** ISO. */
  startedAt: string
  /** `null` : durée non mesurée (ou non visible). */
  minutes: number | null
}

export type LibrarySnapshot = {
  games: LibraryEntry[]
  /** Succès débloqués de tous les jeux (et verrouillés pour soi). */
  achievements: ProfileAchievement[]
  sessions: ProfileSession[]
}

/** Ce que l'on a le droit de voir du joueur (tout, pour soi). */
export type Visibility = {
  library: boolean
  playtime: boolean
  activity: boolean
  history: boolean
  achievements: boolean
  stats: boolean
}

export const SEE_ALL: Visibility = { library: true, playtime: true, activity: true, history: true, achievements: true, stats: true }

const MAX_GAMES = 2000
const MAX_ACHIEVEMENTS = 20000
const MAX_SESSIONS = 500

/** Adresse distante seulement : une image locale n'est visible que sur ce PC. */
const remote = (url: string | null | undefined) => (url && url.startsWith('https://') && url.length < 500 ? url : null)

export function gameKey(game: Pick<Game, 'platform' | 'platformId' | 'id'>): string {
  return `${game.platform}:${(game.platformId || game.id).slice(0, 120)}`
}

export function localSnapshot(games: Game[], sessions: GameSession[] = []): LibrarySnapshot {
  const seen = new Set<string>()
  const keys = new Map<string, string>()
  const entries: LibraryEntry[] = []
  const achievements: ProfileAchievement[] = []
  for (const game of games) {
    const key = gameKey(game)
    const title = game.title.trim().slice(0, 120)
    if (seen.has(key) || !title || entries.length >= MAX_GAMES) continue
    seen.add(key)
    keys.set(game.id, key)
    const progress = game.achievements && game.achievements.total > 0 ? game.achievements : null
    entries.push({
      key,
      title,
      platform: game.platform,
      coverUrl: remote(game.coverUrl) ?? remote(game.headerUrl),
      source: 'installed',
      confirmed: false,
      favorite: game.favorite,
      averageFps: game.averageFps && game.averageFps >= 1 && game.averageFps <= 1000 ? Math.round(game.averageFps * 10) / 10 : null,
      playtimeMinutes: game.playtimeMinutes > 0 ? Math.round(game.playtimeMinutes) : null,
      lastPlayed: game.lastPlayed ? new Date(game.lastPlayed * 1000).toISOString() : null,
      unlocked: progress ? Math.min(progress.unlocked, progress.total) : null,
      total: progress ? progress.total : null,
    })
    const names = new Set<string>()
    for (const item of progress?.items ?? []) {
      const name = item.name.trim().slice(0, 200)
      if (!name || names.has(name) || achievements.length >= MAX_ACHIEVEMENTS) continue
      names.add(name)
      const rarity = typeof item.rarity === 'number' && item.rarity >= 0 && item.rarity <= 100 ? Math.round(item.rarity * 10) / 10 : null
      achievements.push({
        key,
        name,
        iconUrl: remote(item.icon),
        achieved: item.achieved,
        unlockedAt: item.achieved && item.unlockedAt ? new Date(item.unlockedAt * 1000).toISOString() : null,
        rarity,
      })
    }
  }
  achievements.sort((a, b) => (b.unlockedAt ?? '').localeCompare(a.unlockedAt ?? ''))
  const recent = sessions
    .filter((session) => keys.has(session.gameId))
    .slice(0, MAX_SESSIONS)
    .map(
      (session): ProfileSession => ({
        key: keys.get(session.gameId)!,
        startedAt: new Date(session.startedAt * 1000).toISOString(),
        minutes: session.durationSeconds === null ? null : Math.min(100000, Math.round(session.durationSeconds / 60)),
      }),
    )
  return { games: entries, achievements, sessions: recent }
}

/* ------------------------------------------------------------------ */
/* Calculs (uniquement sur des données connues)                        */
/* ------------------------------------------------------------------ */

export type LibraryTotals = {
  games: number
  /** `null` : aucun temps de jeu connu. */
  playtimeMinutes: number | null
  /** Jeux dont le temps de jeu est connu. */
  timedGames: number
  unlocked: number
  total: number
  /** Jeux avec des succès connus, tous débloqués. */
  completed: number
  /** Jeux avec des succès connus. */
  tracked: number
}

export function totals(snapshot: LibrarySnapshot): LibraryTotals {
  let playtime = 0
  let timed = 0
  let unlocked = 0
  let total = 0
  let completed = 0
  let tracked = 0
  for (const game of snapshot.games) {
    if (game.playtimeMinutes !== null) {
      playtime += game.playtimeMinutes
      timed++
    }
    if (game.total) {
      tracked++
      unlocked += game.unlocked ?? 0
      total += game.total
      if ((game.unlocked ?? 0) >= game.total) completed++
    }
  }
  return { games: snapshot.games.length, playtimeMinutes: timed ? playtime : null, timedGames: timed, unlocked, total, completed, tracked }
}

export const isCompleted = (game: LibraryEntry) => game.total !== null && game.total > 0 && (game.unlocked ?? 0) >= game.total

export const mostPlayed = (games: LibraryEntry[], count = 5) =>
  games.filter((game) => game.playtimeMinutes).sort((a, b) => b.playtimeMinutes! - a.playtimeMinutes!).slice(0, count)

/** Succès débloqués du plus rare au plus courant (rareté connue seulement). */
export const rarest = (achievements: ProfileAchievement[], count = 6) =>
  achievements.filter((item) => item.achieved && item.rarity !== null).sort((a, b) => a.rarity! - b.rarity!).slice(0, count)

export const latestUnlocked = (achievements: ProfileAchievement[], count = 6) =>
  achievements.filter((item) => item.achieved && item.unlockedAt).sort((a, b) => b.unlockedAt!.localeCompare(a.unlockedAt!)).slice(0, count)

/** Minutes mesurées sur les `days` derniers jours ; `null` : aucune durée connue. */
export function playedSince(sessions: ProfileSession[], days: number): { minutes: number | null; sessions: number } {
  const since = Date.now() - days * 86_400_000
  let minutes = 0
  let known = 0
  let count = 0
  for (const session of sessions) {
    if (Date.parse(session.startedAt) < since) continue
    count++
    if (session.minutes !== null) {
      minutes += session.minutes
      known++
    }
  }
  return { minutes: known ? minutes : null, sessions: count }
}

/** Jeux lancés depuis `days` jours, du plus récent au plus ancien. */
export function recentlyPlayed(games: LibraryEntry[], days: number): LibraryEntry[] {
  const since = new Date(Date.now() - days * 86_400_000).toISOString()
  return games.filter((game) => game.lastPlayed && game.lastPlayed >= since).sort((a, b) => b.lastPlayed!.localeCompare(a.lastPlayed!))
}
