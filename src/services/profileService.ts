/**
 * Profil joueur Gaming Hub : fiche d'un joueur, présentation, vitrine,
 * confidentialité, blocage, bibliothèque, succès et sessions publiés. Voir
 * `supabase/migrations/20261216000000_profiles.sql` et
 * `20261217000000_privacy.sql`.
 *
 * Tout ce qui concerne un autre joueur passe par des fonctions du serveur
 * qui masquent ce qu'il a choisi de ne pas montrer : l'interface n'a jamais
 * de données à cacher elle-même.
 */
import type { LibraryEntry, LibrarySnapshot, ProfileAchievement, ProfileSession, Visibility } from '../social/librarySnapshot'
import { avatarUrl, friendlyError, rpc, supabase, type ActivityPlatform, type OnlineStatus } from './friendsService'

export type Relation = 'self' | 'friend' | 'sent' | 'received' | 'none' | 'blocked'

export const SHOWCASE_SECTIONS = [
  { id: 'favorites', label: 'Jeux favoris' },
  { id: 'top_played', label: 'Top 5 des plus joués' },
  { id: 'performance', label: 'Meilleures performances' },
  { id: 'completed', label: 'Jeux terminés à 100 %' },
  { id: 'recent_achievements', label: 'Derniers succès' },
  { id: 'rarest', label: 'Succès les plus rares' },
] as const

export type ShowcaseId = (typeof SHOWCASE_SECTIONS)[number]['id']
export type ShowcaseItem = { id: ShowcaseId; shown: boolean }

/** Vitrine jamais réglée : toutes les sections, dans l'ordre par défaut. */
export const DEFAULT_SHOWCASE: ShowcaseItem[] = SHOWCASE_SECTIONS.map((section) => ({ id: section.id, shown: true }))

/** Complète une vitrine enregistrée avec les sections qui n'y sont pas (masquées). */
export function normalizeShowcase(items: ShowcaseItem[]): ShowcaseItem[] {
  if (items.length === 0) return DEFAULT_SHOWCASE
  const known = items.filter((item) => SHOWCASE_SECTIONS.some((section) => section.id === item.id))
  const missing = SHOWCASE_SECTIONS.filter((section) => !known.some((item) => item.id === section.id)).map((section) => ({ id: section.id, shown: false }))
  return [...known, ...missing]
}

export type PlayerPage = {
  id: string
  username: string
  hubId: string
  avatarUrl: string | null
  bannerUrl: string | null
  bio: string
  accentColor: string | null
  /** ISO. */
  createdAt: string
  relation: Relation
  requestId: string | null
  /** Accès au profil (sinon : identité seulement). */
  profileAccess: boolean
  /** `null` : non visible. */
  status: OnlineStatus | null
  activity: { game: string; platform: ActivityPlatform | null; startedAt: string | null } | null
  see: Visibility
  friendsCount: number | null
  /** `null` : non visible ou jamais publiée. */
  gamesCount: number | null
  playtimeMinutes: number | null
  achievementsUnlocked: number | null
  achievementsTotal: number | null
  publishedAt: string | null
  showcase: ShowcaseItem[]
  canRequest: boolean
  canMessage: boolean
  /** Dernier relevé des jeux possédés sur Steam (compte lié, détails publics). */
  steamSyncedAt: string | null
}

type PageRow = {
  id: string
  username: string
  hub_id: string
  avatar_path: string | null
  banner_path: string | null
  bio: string
  accent_color: string | null
  created_at: string
  relation: Relation
  request_id: string | null
  profile_access: boolean
  status: OnlineStatus | null
  activity_game: string | null
  activity_platform: ActivityPlatform | null
  activity_started: string | null
  see_library: boolean
  see_playtime: boolean
  see_activity: boolean
  see_history: boolean
  see_achievements: boolean
  see_stats: boolean
  friends_count: number | null
  games_count: number | null
  playtime_minutes: number | string | null
  achievements_unlocked: number | string | null
  achievements_total: number | string | null
  published_at: string | null
  showcase: ShowcaseItem[] | null
  can_request: boolean
  can_message: boolean
  steam_synced_at: string | null
}

type GameRow = {
  game_key: string
  title: string
  platform: ActivityPlatform
  cover_url: string | null
  source: LibraryEntry['source']
  confirmed: boolean
  favorite: boolean
  average_fps: number | null
  playtime_minutes: number | null
  last_played: string | null
  achievements_unlocked: number | null
  achievements_total: number | null
}

type AchievementRow = { game_key: string; name: string; icon_url: string | null; achieved: boolean; unlocked_at: string | null; rarity: number | null }
type SessionRow = { game_key: string; started_at: string; minutes: number | null }

/* ------------------------------------------------------------------ */
/* Confidentialité                                                     */
/* ------------------------------------------------------------------ */

export type Audience = 'public' | 'friends' | 'private'
export type RequestAudience = 'everyone' | 'friends_of_friends' | 'nobody'
export type MessageAudience = 'friends' | 'nobody'

export type PrivacySettings = {
  profile: Audience
  avatar: Audience
  bio: Audience
  library: Audience
  playtime: Audience
  activity: Audience
  history: Audience
  achievements: Audience
  stats: Audience
  online_status: Audience
  current_game: Audience
  friend_requests: RequestAudience
  messages: MessageAudience
  /** Absent avant la migration des groupes. */
  group_invites?: MessageAudience
}

export type BlockedPlayer = { id: string; username: string; hubId: string; blockedAt: string }

const num = (value: number | string | null) => (value === null ? null : Number(value))

const toAchievement = (row: AchievementRow): ProfileAchievement => ({
  key: row.game_key,
  name: row.name,
  iconUrl: row.icon_url,
  achieved: row.achieved,
  unlockedAt: row.unlocked_at,
  rarity: row.rarity === null ? null : Number(row.rarity),
})

/** Bannière : recadrée en 1500 × 500 (3:1), WebP. */
async function wideBanner(file: File): Promise<Blob> {
  if (!file.type.startsWith('image/')) throw new Error('Choisissez une image (PNG, JPEG, WebP…).')
  const bitmap = await createImageBitmap(file)
  const width = 1500
  const height = 500
  const scale = Math.max(width / bitmap.width, height / bitmap.height)
  const sw = width / scale
  const sh = height / scale
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  canvas.getContext('2d')!.drawImage(bitmap, (bitmap.width - sw) / 2, (bitmap.height - sh) / 2, sw, sh, 0, 0, width, height)
  bitmap.close()
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.82))
  if (!blob) throw new Error('Image illisible.')
  if (blob.size > 512 * 1024) throw new Error('Image trop lourde, même recadrée : choisissez-en une plus simple.')
  return blob
}

const ACHIEVEMENT_CHUNK = 2000

export const profileService = {
  /** `null` : joueur introuvable (supprimé, ou qui vous a bloqué). */
  async get(id: string): Promise<PlayerPage | null> {
    const rows = await rpc<PageRow[]>('player_profile', { target: id })
    const row = rows[0]
    if (!row) return null
    // Ancienne version de la fonction : migration de confidentialité non exécutée.
    if (row.see_library === undefined) throw new Error('player_profile : migration 20261217000000_privacy.sql manquante')
    return {
      id: row.id,
      username: row.username,
      hubId: row.hub_id,
      avatarUrl: avatarUrl(row.avatar_path),
      bannerUrl: avatarUrl(row.banner_path),
      bio: row.bio,
      accentColor: row.accent_color,
      createdAt: row.created_at,
      relation: row.relation,
      requestId: row.request_id,
      profileAccess: row.profile_access,
      status: row.status,
      activity: row.activity_game
        ? { game: row.activity_game, platform: row.activity_platform, startedAt: row.activity_started }
        : null,
      see: {
        library: row.see_library,
        playtime: row.see_playtime,
        activity: row.see_activity,
        history: row.see_history,
        achievements: row.see_achievements,
        stats: row.see_stats,
      },
      friendsCount: row.friends_count,
      gamesCount: row.games_count,
      playtimeMinutes: num(row.playtime_minutes),
      achievementsUnlocked: num(row.achievements_unlocked),
      achievementsTotal: num(row.achievements_total),
      publishedAt: row.published_at,
      showcase: normalizeShowcase(Array.isArray(row.showcase) ? row.showcase : []),
      canRequest: row.can_request,
      canMessage: row.can_message,
      steamSyncedAt: row.steam_synced_at,
    }
  },

  /** Bibliothèque, succès débloqués et sessions visibles d'un joueur. */
  async library(id: string): Promise<LibrarySnapshot> {
    const [games, achievements, sessions] = await Promise.all([
      rpc<GameRow[]>('player_library', { target: id }),
      rpc<AchievementRow[]>('player_achievements', { target: id }),
      rpc<SessionRow[]>('player_sessions', { target: id }),
    ])
    return {
      games: games.map(
        (row): LibraryEntry => ({
          key: row.game_key,
          title: row.title,
          platform: row.platform,
          coverUrl: row.cover_url,
          source: row.source,
          confirmed: row.confirmed,
          favorite: row.favorite,
          averageFps: row.average_fps === null ? null : Number(row.average_fps),
          playtimeMinutes: row.playtime_minutes,
          lastPlayed: row.last_played,
          unlocked: row.achievements_unlocked,
          total: row.achievements_total,
        }),
      ),
      achievements: achievements.map(toAchievement),
      sessions: sessions.map((row): ProfileSession => ({ key: row.game_key, startedAt: row.started_at, minutes: row.minutes })),
    }
  },

  /** Tous les succès connus d'un jeu (débloqués ou non). */
  async gameAchievements(id: string, key: string): Promise<ProfileAchievement[]> {
    return (await rpc<AchievementRow[]>('player_achievements', { target: id, game: key })).map(toAchievement)
  },

  updateDetails: (details: { bio: string; bannerPath: string | null; accentColor: string | null }) =>
    rpc<void>('update_profile_details', {
      new_bio: details.bio,
      new_banner_path: details.bannerPath,
      new_accent_color: details.accentColor,
      new_visibility: null,
    }),

  /** Envoie la bannière et renvoie son chemin (à passer à `updateDetails`). */
  async uploadBanner(userId: string, file: File): Promise<string> {
    const blob = await wideBanner(file)
    const path = `${userId}/banner-${Date.now()}.webp`
    const { error } = await supabase().storage.from('avatars').upload(path, blob, { contentType: 'image/webp' })
    if (error) throw new Error(friendlyError(error))
    return path
  },

  /** Publie jeux et sessions, puis tous les succès par paquets. */
  async publish(snapshot: LibrarySnapshot) {
    await rpc<void>('publish_library_v2', {
      games: snapshot.games.map((game) => ({
        key: game.key,
        title: game.title,
        platform: game.platform,
        cover_url: game.coverUrl,
        playtime_minutes: game.playtimeMinutes,
        last_played: game.lastPlayed,
        unlocked: game.unlocked,
        total: game.total,
        installed: game.source === 'installed',
        favorite: game.favorite,
        average_fps: game.averageFps,
      })),
      sessions: snapshot.sessions.map((session) => ({ key: session.key, started_at: session.startedAt, minutes: session.minutes })),
    })
    const items = snapshot.achievements.map((item) => ({
      key: item.key,
      name: item.name,
      icon_url: item.iconUrl,
      achieved: item.achieved,
      unlocked_at: item.unlockedAt,
      rarity: item.rarity,
    }))
    for (let start = 0; start === 0 || start < items.length; start += ACHIEVEMENT_CHUNK) {
      await rpc<void>('publish_achievements', { items: items.slice(start, start + ACHIEVEMENT_CHUNK), reset: start === 0 })
    }
  },

  /** Vitrine : sections et ordre choisis. */
  updateShowcase: (items: ShowcaseItem[]) => rpc<void>('update_showcase', { sections: items }),

  privacy: async () => (await rpc<PrivacySettings | null>('my_privacy')) ?? null,
  updatePrivacy: (settings: Partial<PrivacySettings>) => rpc<PrivacySettings>('update_privacy', { settings }),

  block: (id: string) => rpc<void>('block_user', { target: id }),
  unblock: (id: string) => rpc<void>('unblock_user', { target: id }),
  async blocks(): Promise<BlockedPlayer[]> {
    const rows = await rpc<{ id: string; username: string; hub_id: string; blocked_at: string }[]>('my_blocks')
    return rows.map((row) => ({ id: row.id, username: row.username, hubId: row.hub_id, blockedAt: row.blocked_at }))
  },

  /**
   * Relevé des jeux possédés sur le compte Steam lié (fonction Edge
   * `steam-library`, Steam Web API côté serveur ; une fois par heure au
   * plus). `configured: false` : fonction absente ou clé non renseignée.
   */
  async syncSteamLibrary(): Promise<{ configured: boolean; linked?: boolean; visible?: boolean; games?: number }> {
    const { data, error } = await supabase().functions.invoke('steam-library', { body: {} })
    if (error) {
      const status = (error as { context?: { status?: number } }).context?.status
      if (status === 404 || status === 503) return { configured: false }
      throw new Error(friendlyError(error))
    }
    return { configured: true, ...(data as { linked?: boolean; visible?: boolean; games?: number }) }
  },
}
