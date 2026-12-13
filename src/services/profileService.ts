/**
 * Profil joueur Gaming Hub : fiche d'un joueur, présentation (bannière,
 * description, couleur, visibilité) et bibliothèque publiée. Voir
 * `supabase/migrations/20261216000000_profiles.sql`.
 */
import type { LibraryEntry, LibrarySnapshot, RecentAchievement } from '../social/librarySnapshot'
import {
  avatarUrl,
  friendlyError,
  rpc,
  supabase,
  type ActivityPlatform,
  type LibraryVisibility,
  type OnlineStatus,
} from './friendsService'

export type Relation = 'self' | 'friend' | 'sent' | 'received' | 'none'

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
  visibility: LibraryVisibility
  relation: Relation
  requestId: string | null
  /** `null` : réservé à ses amis. */
  status: OnlineStatus | null
  activity: { game: string; platform: ActivityPlatform | null; startedAt: string | null } | null
  /** Bibliothèque, statistiques et nombre d'amis visibles. */
  canViewLibrary: boolean
  friendsCount: number | null
  /** `null` : non visible ou jamais publiée. */
  gamesCount: number | null
  playtimeMinutes: number | null
  achievementsUnlocked: number | null
  achievementsTotal: number | null
  publishedAt: string | null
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
  library_visibility: LibraryVisibility
  relation: Relation
  request_id: string | null
  status: OnlineStatus | null
  activity_game: string | null
  activity_platform: ActivityPlatform | null
  activity_started: string | null
  can_view_library: boolean
  friends_count: number | null
  games_count: number | null
  playtime_minutes: number | string | null
  achievements_unlocked: number | string | null
  achievements_total: number | string | null
  published_at: string | null
}

const num = (value: number | string | null) => (value === null ? null : Number(value))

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

export const profileService = {
  async get(id: string): Promise<PlayerPage | null> {
    const rows = await rpc<PageRow[]>('player_profile', { target: id })
    const row = rows[0]
    if (!row) return null
    return {
      id: row.id,
      username: row.username,
      hubId: row.hub_id,
      avatarUrl: avatarUrl(row.avatar_path),
      bannerUrl: avatarUrl(row.banner_path),
      bio: row.bio,
      accentColor: row.accent_color,
      createdAt: row.created_at,
      visibility: row.library_visibility,
      relation: row.relation,
      requestId: row.request_id,
      status: row.status,
      activity: row.activity_game
        ? { game: row.activity_game, platform: row.activity_platform, startedAt: row.activity_started }
        : null,
      canViewLibrary: row.can_view_library,
      friendsCount: row.friends_count,
      gamesCount: row.games_count,
      playtimeMinutes: num(row.playtime_minutes),
      achievementsUnlocked: num(row.achievements_unlocked),
      achievementsTotal: num(row.achievements_total),
      publishedAt: row.published_at,
    }
  },

  /** Bibliothèque publiée d'un joueur (vide si elle n'est pas visible). */
  async library(id: string): Promise<LibrarySnapshot> {
    const db = supabase()
    const [games, achievements] = await Promise.all([
      db
        .from('library_games')
        .select('game_key, title, platform, cover_url, playtime_minutes, last_played, achievements_unlocked, achievements_total')
        .eq('user_id', id)
        .limit(2000),
      db.from('library_achievements').select('game_key, name, icon_url, unlocked_at').eq('user_id', id).order('unlocked_at', { ascending: false }).limit(30),
    ])
    if (games.error) throw new Error(friendlyError(games.error))
    if (achievements.error) throw new Error(friendlyError(achievements.error))
    type GameRow = {
      game_key: string
      title: string
      platform: ActivityPlatform
      cover_url: string | null
      playtime_minutes: number | null
      last_played: string | null
      achievements_unlocked: number | null
      achievements_total: number | null
    }
    type AchievementRow = { game_key: string; name: string; icon_url: string | null; unlocked_at: string }
    return {
      games: (games.data as GameRow[]).map(
        (row): LibraryEntry => ({
          key: row.game_key,
          title: row.title,
          platform: row.platform,
          coverUrl: row.cover_url,
          playtimeMinutes: row.playtime_minutes,
          lastPlayed: row.last_played,
          unlocked: row.achievements_unlocked,
          total: row.achievements_total,
        }),
      ),
      achievements: (achievements.data as AchievementRow[]).map(
        (row): RecentAchievement => ({ key: row.game_key, name: row.name, iconUrl: row.icon_url, unlockedAt: row.unlocked_at }),
      ),
    }
  },

  updateDetails: (details: { bio: string; bannerPath: string | null; accentColor: string | null; visibility: LibraryVisibility }) =>
    rpc<void>('update_profile_details', {
      new_bio: details.bio,
      new_banner_path: details.bannerPath,
      new_accent_color: details.accentColor,
      new_visibility: details.visibility,
    }),

  /** Envoie la bannière et renvoie son chemin (à passer à `updateDetails`). */
  async uploadBanner(userId: string, file: File): Promise<string> {
    const blob = await wideBanner(file)
    const path = `${userId}/banner-${Date.now()}.webp`
    const { error } = await supabase().storage.from('avatars').upload(path, blob, { contentType: 'image/webp' })
    if (error) throw new Error(friendlyError(error))
    return path
  },

  publish: (snapshot: LibrarySnapshot) =>
    rpc<void>('publish_library', {
      games: snapshot.games.map((game) => ({
        key: game.key,
        title: game.title,
        platform: game.platform,
        cover_url: game.coverUrl,
        playtime_minutes: game.playtimeMinutes,
        last_played: game.lastPlayed,
        unlocked: game.unlocked,
        total: game.total,
      })),
      achievements: snapshot.achievements.map((item) => ({
        key: item.key,
        name: item.name,
        icon_url: item.iconUrl,
        unlocked_at: item.unlockedAt,
      })),
    }),
}
