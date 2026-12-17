/**
 * Trophées, niveaux, défis hebdomadaires, récompenses et classements du
 * Gaming Hub (`supabase/migrations/20270101000000_trophies.sql`). Tout est
 * décidé par le serveur : le launcher déclare ce que lui seul connaît
 * (lancements, sessions, sections ouvertes, clés des jeux) et lit le résultat.
 */
import { avatarUrl, rpc } from './friendsService'

export type Rarity = 'bronze' | 'silver' | 'gold' | 'platinum' | 'legendary'
/** Rareté d'un objet du Gaming Hub Store. */
export type ItemRarity = 'common' | 'rare' | 'epic' | 'legendary'
export type TrophyCategory = 'discovery' | 'social' | 'gaming' | 'progression'
export type Difficulty = 'easy' | 'medium' | 'hard'
export type CosmeticKind = 'frame' | 'badge' | 'background' | 'color' | 'title' | 'icon' | 'effect' | 'banner' | 'avatar' | 'theme'
export type Visibility = 'public' | 'friends' | 'private'
export type LeaderboardScope = 'friends' | 'global'
export type LeaderboardPeriod = 'week' | 'month' | 'all'

export const RARITIES: Rarity[] = ['bronze', 'silver', 'gold', 'platinum', 'legendary']
export const RARITY_LABEL: Record<Rarity, string> = { bronze: 'Bronze', silver: 'Argent', gold: 'Or', platinum: 'Platine', legendary: 'Légendaire' }
export const ITEM_RARITIES: ItemRarity[] = ['common', 'rare', 'epic', 'legendary']
export const ITEM_RARITY_LABEL: Record<ItemRarity, string> = { common: 'Commun', rare: 'Rare', epic: 'Épique', legendary: 'Légendaire' }
/** GH Coins d'un trophée selon sa rareté (barème du serveur, `trophy_coins`). */
export const TROPHY_COINS: Record<Rarity, number> = { bronze: 10, silver: 25, gold: 50, platinum: 100, legendary: 250 }
export const CATEGORY_LABEL: Record<TrophyCategory, string> = {
  discovery: 'Découverte',
  social: 'Social',
  gaming: 'Gaming',
  progression: 'Progression',
}
export const DIFFICULTY_LABEL: Record<Difficulty, string> = { easy: 'Facile', medium: 'Intermédiaire', hard: 'Difficile' }
export const KIND_SINGULAR: Record<CosmeticKind, string> = {
  frame: 'Cadre',
  badge: 'Badge',
  background: 'Fond de profil',
  color: 'Couleur',
  title: 'Titre',
  icon: 'Icône de niveau',
  effect: 'Effet',
  banner: 'Bannière',
  avatar: 'Avatar',
  theme: 'Thème de profil',
}
export const KIND_LABEL: Record<CosmeticKind, string> = {
  frame: 'Cadres',
  badge: 'Badges',
  background: 'Fonds de profil',
  color: 'Couleurs',
  title: 'Titres',
  icon: 'Icônes de niveau',
  effect: 'Effets visuels',
  banner: 'Bannières',
  avatar: 'Avatars',
  theme: 'Thèmes',
}

export type Trophy = {
  id: string
  category: TrophyCategory
  rarity: Rarity
  name: string
  description: string
  icon: string
  xp: number
  threshold: number
  hidden: boolean
  /** ISO, `null` : verrouillé. */
  unlockedAt: string | null
  progress: number
  /** Part des joueurs du Hub qui le possèdent (0–100). */
  ownersPercent: number
}

/** Objets portés (un par emplacement) et trophées mis en avant (3 au plus). */
export type Loadout = Partial<Record<CosmeticKind, string | null>> & { featured?: string[] }

export type TrophyProfile =
  | { visible: false; userId: string; username: string }
  | {
      visible: true
      userId: string
      username: string
      avatarUrl: string | null
      xp: number
      level: number
      levelFloor: number
      nextFloor: number
      trophies: number
      total: number
      completion: number
      byRarity: Record<Rarity, number>
      challenges: number
      loadout: Loadout
      unlocked: { id: string; at: string }[]
      /** GH Coins, soi seulement. */
      coins: number | null
    }

export type Challenge = {
  id: string
  name: string
  description: string
  difficulty: Difficulty
  icon: string
  unit: 'count' | 'minutes'
  target: number
  xp: number
  progress: number
  completedAt: string | null
  weekStart: string
  endsAt: string
  coins: number
}

export type PastChallenge = Omit<Challenge, 'description' | 'endsAt' | 'coins'>

/** `admin` : ajustement de l'équipe Gaming Hub (positif ou négatif). */
export type XpEntry = { amount: number; kind: 'trophy' | 'challenge' | 'daily' | 'discovery' | 'admin'; reason: string; createdAt: string }

export type Cosmetic = {
  id: string
  kind: CosmeticKind
  name: string
  description: string
  rarity: ItemRarity
  unlock: 'default' | 'level' | 'trophy' | 'shop' | 'event'
  levelRequired: number
  trophyRequired: string | null
  trophyName: string | null
  cost: number
  owned: boolean
  equipped: boolean
}

export type LeaderboardRow = {
  userId: string
  username: string
  avatarUrl: string | null
  level: number
  xp: number
  periodXp: number
  trophies: number
  platinum: number
  gold: number
  completion: number
  challenges: number
  loadout: Loadout
  isMe: boolean
}

export type Flair = { userId: string; level: number; loadout: Loadout }

/** Résultat d'une évaluation : ce qui vient d'être obtenu. */
export type SyncResult = {
  throttled?: boolean
  unlocked: { id: string; name: string; description: string; rarity: Rarity; xp: number; coins: number; icon: string; category: TrophyCategory }[]
  challenges: { id: string; name: string; description: string; difficulty: Difficulty; xp: number; coins: number; icon: string }[]
  rewards: { id: string; name: string; kind: CosmeticKind; rarity: ItemRarity }[]
  /** GH Coins versés pendant ce passage. */
  coins: CoinGain[]
  coinsGained: number
  coinsBalance: number | null
  xpGained: number
  levelBefore: number
  level: number
}

/** Gain de GH Coins annoncé par une évaluation. `retro` : trophée ou défi obtenu avant les GH Coins. */
export type CoinGain = { kind: 'trophy' | 'challenge' | 'season' | 'event' | 'community' | 'special'; amount: number; reason: string; retro?: boolean }

/** Sections du Hub comptées pour le trophée Explorateur (liste blanche du serveur). */
export const HUB_SECTIONS = ['home', 'store', 'friends', 'clips', 'performance', 'mods', 'updates', 'settings', 'profile', 'trophies'] as const
export type HubSection = (typeof HUB_SECTIONS)[number]

const num = (value: unknown) => Number(value ?? 0)

type ProfileRow = Record<string, unknown> & { visible: boolean; user_id: string; username: string }

export const trophyService = {
  async sync(): Promise<SyncResult> {
    const raw = await rpc<Record<string, unknown>>('sync_trophies')
    return {
      throttled: raw.throttled === true,
      unlocked: (raw.unlocked as SyncResult['unlocked']) ?? [],
      challenges: (raw.challenges as SyncResult['challenges']) ?? [],
      rewards: (raw.rewards as SyncResult['rewards']) ?? [],
      xpGained: num(raw.xp_gained),
      levelBefore: num(raw.level_before) || 1,
      level: num(raw.level) || 1,
      coins: ((raw.coins as CoinGain[]) ?? []).map((item) => ({ ...item, amount: num(item.amount) })),
      coinsGained: num(raw.coins_gained),
      coinsBalance: raw.coins_balance === null || raw.coins_balance === undefined ? null : num(raw.coins_balance),
    }
  },

  discover: (section: HubSection) => rpc<boolean>('track_discovery', { section }),

  launched: (gameKey: string) => rpc<void>('track_game_launch', { game: gameKey }),

  report: (library: string[] | null, sessions: { key: string; started_at: string; minutes: number }[]) =>
    rpc<number>('report_play', { library, sessions }),

  async catalog(): Promise<Trophy[]> {
    const rows = await rpc<Record<string, unknown>[]>('trophy_catalog')
    return (rows ?? []).map((row) => ({
      id: String(row.id),
      category: row.category as TrophyCategory,
      rarity: row.rarity as Rarity,
      name: String(row.name),
      description: String(row.description),
      icon: String(row.icon),
      xp: num(row.xp),
      threshold: num(row.threshold),
      hidden: row.hidden === true,
      unlockedAt: (row.unlocked_at as string | null) ?? null,
      progress: num(row.progress),
      ownersPercent: num(row.owners_percent),
    }))
  },

  async profile(userId: string): Promise<TrophyProfile | null> {
    const row = await rpc<ProfileRow | null>('trophy_profile', { target: userId })
    if (!row) return null
    if (!row.visible) return { visible: false, userId: row.user_id, username: row.username }
    const rarity = (row.by_rarity ?? {}) as Record<Rarity, number>
    return {
      visible: true,
      userId: row.user_id,
      username: row.username,
      avatarUrl: avatarUrl((row.avatar_path as string | null) ?? null),
      xp: num(row.xp),
      level: num(row.level) || 1,
      levelFloor: num(row.level_floor),
      nextFloor: num(row.next_floor),
      trophies: num(row.trophies),
      total: num(row.total),
      completion: num(row.completion),
      byRarity: { bronze: num(rarity.bronze), silver: num(rarity.silver), gold: num(rarity.gold), platinum: num(rarity.platinum), legendary: num(rarity.legendary) },
      challenges: num(row.challenges),
      loadout: (row.loadout as Loadout) ?? {},
      unlocked: (row.unlocked as { id: string; at: string }[]) ?? [],
      coins: row.coins === null || row.coins === undefined ? null : num(row.coins),
    }
  },

  async challenges(): Promise<Challenge[]> {
    const rows = await rpc<Record<string, unknown>[]>('my_challenges')
    return (rows ?? []).map((row) => ({
      id: String(row.challenge_id),
      name: String(row.name),
      description: String(row.description),
      difficulty: row.difficulty as Difficulty,
      icon: String(row.icon),
      unit: row.unit === 'minutes' ? 'minutes' : 'count',
      target: num(row.target),
      xp: num(row.xp),
      progress: num(row.progress),
      completedAt: (row.completed_at as string | null) ?? null,
      weekStart: String(row.week_start),
      endsAt: String(row.ends_at),
      coins: num(row.coins),
    }))
  },

  async history(): Promise<PastChallenge[]> {
    const rows = await rpc<Record<string, unknown>[]>('challenge_history')
    return (rows ?? []).map((row) => ({
      id: String(row.challenge_id),
      name: String(row.name),
      difficulty: row.difficulty as Difficulty,
      icon: String(row.icon),
      unit: row.unit === 'minutes' ? 'minutes' : 'count',
      target: num(row.target),
      xp: num(row.xp),
      progress: num(row.progress),
      completedAt: (row.completed_at as string | null) ?? null,
      weekStart: String(row.week_start),
    }))
  },

  async xpHistory(): Promise<XpEntry[]> {
    const rows = await rpc<Record<string, unknown>[]>('xp_history')
    return (rows ?? []).map((row) => ({
      amount: num(row.amount),
      kind: row.kind as XpEntry['kind'],
      reason: String(row.reason),
      createdAt: String(row.created_at),
    }))
  },

  async cosmetics(): Promise<Cosmetic[]> {
    const rows = await rpc<Record<string, unknown>[]>('cosmetic_catalog')
    return (rows ?? []).map((row) => ({
      id: String(row.id),
      kind: row.kind as CosmeticKind,
      name: String(row.name),
      description: String(row.description),
      rarity: row.rarity as ItemRarity,
      unlock: row.unlock as Cosmetic['unlock'],
      levelRequired: num(row.level_required) || 1,
      trophyRequired: (row.trophy_required as string | null) ?? null,
      trophyName: (row.trophy_name as string | null) ?? null,
      cost: num(row.cost),
      owned: row.owned === true,
      equipped: row.equipped === true,
    }))
  },

  buy: async (item: string) => num(await rpc<number>('buy_cosmetic', { item })),

  equip: (slot: CosmeticKind, item: string | null) => rpc<void>('equip_cosmetic', { slot, item }),

  async leaderboard(scope: LeaderboardScope, period: LeaderboardPeriod): Promise<LeaderboardRow[]> {
    const rows = await rpc<Record<string, unknown>[]>('trophy_leaderboard', { scope, period })
    return (rows ?? []).map((row) => ({
      userId: String(row.user_id),
      username: String(row.username),
      avatarUrl: avatarUrl((row.avatar_path as string | null) ?? null),
      level: num(row.level) || 1,
      xp: num(row.xp),
      periodXp: num(row.period_xp),
      trophies: num(row.trophies),
      platinum: num(row.platinum),
      gold: num(row.gold),
      completion: num(row.completion),
      challenges: num(row.challenges),
      loadout: (row.loadout as Loadout) ?? {},
      isMe: row.is_me === true,
    }))
  },

  async flair(ids: string[]): Promise<Flair[]> {
    if (!ids.length) return []
    const rows = await rpc<Record<string, unknown>[]>('player_flair', { ids: ids.slice(0, 200) })
    return (rows ?? []).map((row) => ({ userId: String(row.user_id), level: num(row.level) || 1, loadout: (row.loadout as Loadout) ?? {} }))
  },

  async settings(): Promise<{ visibility: Visibility; globalLeaderboard: boolean }> {
    const rows = await rpc<{ visibility: Visibility; global_leaderboard: boolean }[]>('my_trophy_settings')
    const row = rows?.[0]
    return { visibility: row?.visibility ?? 'friends', globalLeaderboard: row?.global_leaderboard ?? false }
  },

  updateSettings: (visibility: Visibility, globalLeaderboard: boolean) =>
    rpc<void>('update_trophy_settings', { new_visibility: visibility, join_global: globalLeaderboard }),
}

/* ---------------- Présentation ---------------- */

/** Progression affichée : « 37 / 100 » ou « 2 h 10 / 5 h ». */
export function progressText(value: number, target: number, unit: 'count' | 'minutes' = 'count'): string {
  if (unit === 'minutes') return `${duration(value)} / ${duration(target)}`
  return `${value.toLocaleString('fr-FR')} / ${target.toLocaleString('fr-FR')}`
}

export function duration(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = Math.round(minutes % 60)
  if (!h) return `${m} min`
  return m ? `${h} h ${String(m).padStart(2, '0')}` : `${h} h`
}

/** « 3 j 4 h », « 5 h 12 min », « 8 min ». */
export function remaining(until: string, now = Date.now()): string {
  const ms = Math.max(0, Date.parse(until) - now)
  const minutes = Math.floor(ms / 60_000)
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  if (days) return `${days} j ${hours} h`
  if (hours) return `${hours} h ${String(minutes % 60).padStart(2, '0')} min`
  return `${Math.max(1, minutes)} min`
}

export const formatXp = (value: number) => value.toLocaleString('fr-FR')

/** Part d'un niveau déjà parcourue (0–1). */
export function levelProgress(profile: { xp: number; levelFloor: number; nextFloor: number }): number {
  const span = profile.nextFloor - profile.levelFloor
  return span > 0 ? Math.min(1, Math.max(0, (profile.xp - profile.levelFloor) / span)) : 1
}

/** Rareté parmi les joueurs, façon console. */
export function ownersText(percent: number): string {
  if (percent <= 0) return 'Encore aucun joueur'
  if (percent < 0.1) return 'Moins de 0,1 % des joueurs'
  return `${percent.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} % des joueurs`
}
