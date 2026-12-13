/**
 * Résumé de la bibliothèque locale tel qu'il est publié sur le profil :
 * uniquement des données réellement connues du launcher (jeux détectés,
 * temps de jeu et succès fournis par les plateformes). Un temps de jeu à 0
 * ou des succès absents restent « inconnus » : rien n'est déduit.
 */
import type { ActivityPlatform } from '../services/friendsService'
import type { Game } from '../types/game'

export type LibraryEntry = {
  /** « <plateforme>:<identifiant> ». */
  key: string
  title: string
  platform: ActivityPlatform
  coverUrl: string | null
  /** `null` : inconnu. */
  playtimeMinutes: number | null
  /** ISO, `null` : jamais lancé (ou inconnu). */
  lastPlayed: string | null
  unlocked: number | null
  total: number | null
}

export type RecentAchievement = { key: string; name: string; iconUrl: string | null; unlockedAt: string }

export type LibrarySnapshot = { games: LibraryEntry[]; achievements: RecentAchievement[] }

const MAX_GAMES = 2000
const MAX_ACHIEVEMENTS = 30

/** Adresse distante seulement : une image locale n'est visible que sur ce PC. */
const remote = (url: string | null | undefined) => (url && url.startsWith('https://') && url.length < 500 ? url : null)

export function gameKey(game: Pick<Game, 'platform' | 'platformId' | 'id'>): string {
  return `${game.platform}:${(game.platformId || game.id).slice(0, 120)}`
}

export function localSnapshot(games: Game[]): LibrarySnapshot {
  const seen = new Set<string>()
  const entries: LibraryEntry[] = []
  const achievements: RecentAchievement[] = []
  for (const game of games) {
    const key = gameKey(game)
    const title = game.title.trim().slice(0, 120)
    if (seen.has(key) || !title || entries.length >= MAX_GAMES) continue
    seen.add(key)
    const progress = game.achievements && game.achievements.total > 0 ? game.achievements : null
    entries.push({
      key,
      title,
      platform: game.platform,
      coverUrl: remote(game.coverUrl) ?? remote(game.headerUrl),
      playtimeMinutes: game.playtimeMinutes > 0 ? Math.round(game.playtimeMinutes) : null,
      lastPlayed: game.lastPlayed ? new Date(game.lastPlayed * 1000).toISOString() : null,
      unlocked: progress ? Math.min(progress.unlocked, progress.total) : null,
      total: progress ? progress.total : null,
    })
    for (const item of progress?.items ?? []) {
      if (!item.achieved || !item.unlockedAt || !item.name.trim()) continue
      achievements.push({
        key,
        name: item.name.trim().slice(0, 200),
        iconUrl: remote(item.icon),
        unlockedAt: new Date(item.unlockedAt * 1000).toISOString(),
      })
    }
  }
  achievements.sort((a, b) => b.unlockedAt.localeCompare(a.unlockedAt))
  return { games: entries, achievements: achievements.slice(0, MAX_ACHIEVEMENTS) }
}

export type LibraryTotals = {
  games: number
  /** `null` : aucun temps de jeu connu. */
  playtimeMinutes: number | null
  /** Jeux dont le temps de jeu est connu. */
  timedGames: number
  unlocked: number
  total: number
}

export function totals(snapshot: LibrarySnapshot): LibraryTotals {
  let playtime = 0
  let timed = 0
  let unlocked = 0
  let total = 0
  for (const game of snapshot.games) {
    if (game.playtimeMinutes !== null) {
      playtime += game.playtimeMinutes
      timed++
    }
    unlocked += game.unlocked ?? 0
    total += game.total ?? 0
  }
  return { games: snapshot.games.length, playtimeMinutes: timed ? playtime : null, timedGames: timed, unlocked, total }
}
