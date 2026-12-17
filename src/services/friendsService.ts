/**
 * Compte Gaming Hub et amis, via Supabase (voir supabase/migrations).
 *
 * - Comptes : Supabase Auth (e-mail + mot de passe, haché par le service ;
 *   session renouvelée automatiquement, gardée dans le stockage local de
 *   la fenêtre).
 * - Données : uniquement par les fonctions SQL `rpc(...)`, qui vérifient
 *   l'appelant ; les tables ne sont lisibles qu'à travers les règles RLS.
 * - Temps réel : demandes, amitiés et statuts des amis (Realtime), plus
 *   une relecture périodique pour les amis devenus hors ligne sans prévenir.
 *
 * Sans configuration (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`), tout
 * reste inactif et l'interface le dit : aucun joueur n'est simulé.
 */
import { createClient, type RealtimeChannel, type Session, type SupabaseClient } from '@supabase/supabase-js'
import { isQuickMenuWindow } from './quickMenuService'

const URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim()
const ANON_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim()

export const friendsConfigured = Boolean(URL && ANON_KEY)

let client: SupabaseClient | null = null
export function supabase(): SupabaseClient {
  if (!friendsConfigured) throw new Error('Le service en ligne du Gaming Hub n’est pas configuré dans cette version.')
  client ??= createClient(URL!, ANON_KEY!, {
    auth: {
      persistSession: true,
      // La fenêtre principale renouvelle la session ; le Quick Menu la lit.
      autoRefreshToken: !isQuickMenuWindow,
      detectSessionInUrl: false,
      storageKey: 'gaming-hub:account',
    },
  })
  return client
}

/* ---------------- Types ---------------- */

export type OnlineStatus = 'online' | 'away' | 'busy' | 'offline'
/** Statut choisi : « invisible » apparaît hors ligne pour les autres. */
export type ChosenStatus = 'online' | 'away' | 'busy' | 'invisible'

export type PlayerProfile = {
  id: string
  username: string
  /** 8 chiffres ; affiché par `formatHubId`. */
  hubId: string
  avatarUrl: string | null
}

/** Qui voit la bibliothèque, les statistiques et le nombre d'amis. */
export type LibraryVisibility = 'public' | 'friends' | 'private'

export type MyProfile = PlayerProfile & {
  email: string | null
  status: ChosenStatus
  avatarPath: string | null
  bio: string
  bannerPath: string | null
  accentColor: string | null
  libraryVisibility: LibraryVisibility
}

/** Plateformes de la bibliothèque (voir `types/game.ts`). */
export type ActivityPlatform = 'steam' | 'epic' | 'ubisoft' | 'ea' | 'xbox' | 'rockstar' | 'other' | 'custom'

/** Salon ou serveur Steam rejoignable, relevé par la fonction Edge `steam-presence`. */
export type SteamJoin = { appid: string; lobby: string | null; server: string | null; steam_id: string }

/** Jeu en cours d'un ami (partagé par son launcher). */
export type FriendActivity = {
  game: string
  platform: ActivityPlatform | null
  /** Identifiant du jeu sur sa plateforme (appid Steam…). */
  platformId: string | null
  startedAt: string | null
  steamJoin: SteamJoin | null
}

export type FriendEntry = PlayerProfile & {
  status: OnlineStatus
  /** Dernier signe de vie (ISO), `null` : inconnu ou invisible. */
  lastSeen: string | null
  since: string
  activity: FriendActivity | null
}

export type FriendRequest = {
  id: string
  direction: 'incoming' | 'outgoing'
  player: PlayerProfile
  createdAt: string
}

export type Relation = 'none' | 'friend' | 'sent' | 'received'

export type SearchResult = PlayerProfile & { relation: Relation; requestId: string | null }

export const STATUS_TEXT: Record<OnlineStatus | 'invisible', string> = {
  online: 'En ligne',
  away: 'Absent',
  busy: 'Occupé',
  offline: 'Hors ligne',
  invisible: 'Invisible',
}

export const formatHubId = (hubId: string) => `GH-${hubId.slice(0, 4)}-${hubId.slice(4)}`

export const USERNAME_RULE = /^[A-Za-z0-9_.-]{3,20}$/

/* ---------------- Erreurs lisibles ---------------- */

const MESSAGES: Record<string, string> = {
  invalid_username: 'Pseudo invalide : 3 à 20 caractères, lettres, chiffres, « _ », « . » ou « - ».',
  username_taken: 'Ce pseudo est déjà pris.',
  invalid_avatar: 'Image d’avatar refusée.',
  invalid_banner: 'Image de bannière refusée.',
  invalid_color: 'Couleur invalide.',
  bio_too_long: 'Description trop longue (300 caractères au plus).',
  invalid_visibility: 'Choix de visibilité invalide.',
  library_private: 'Bibliothèque privée : rien n’est publié.',
  too_many_games: 'Bibliothèque trop grande pour être publiée (2000 jeux au plus).',
  too_many_sessions: 'Trop de sessions à publier (500 au plus).',
  too_many_achievements: 'Trop de succès à publier.',
  publish_library_first: 'Bibliothèque à republier avant les succès.',
  requests_closed: 'Ce joueur n’accepte pas de demandes d’ami de votre part.',
  messages_closed: 'Ce joueur ne reçoit pas de messages pour le moment.',
  not_a_group: 'Une conversation privée ne se quitte pas : archivez-la pour la ranger.',
  invalid_settings: 'Réglage de confidentialité invalide.',
  invalid_showcase: 'Vitrine invalide.',
  invalid_status: 'Statut inconnu.',
  invalid_target: 'Impossible de s’ajouter soi-même.',
  unknown_player: 'Ce joueur n’existe plus.',
  already_friends: 'Vous êtes déjà amis.',
  already_sent: 'Demande déjà envoyée.',
  too_many_requests: 'Trop de demandes en attente : annulez-en avant d’en envoyer d’autres.',
  unknown_request: 'Cette demande n’existe plus.',
  not_authenticated: 'Session expirée : reconnectez-vous.',
  account_suspended: 'Compte suspendu : cette action est indisponible.',
  feature_disabled: 'Fonctionnalité momentanément désactivée par l’équipe Gaming Hub. Réessayez plus tard.',
  invalid_category: 'Signalement incomplet : choisissez un motif.',
  description_too_long: 'Description trop longue (1000 caractères au plus).',
  too_many_messages: 'Dix messages au plus peuvent être joints au signalement.',
  invalid_messages: 'Seuls des messages reçus de ce joueur peuvent être joints.',
  rate_limited: 'Trop de signalements envoyés aujourd’hui : réessayez demain.',
  not_friends: 'Vous n’êtes plus amis : la conversation est en lecture seule.',
  invalid_message: 'Message vide ou trop long (2000 caractères au plus).',
  too_fast: 'Vous envoyez trop de messages à la suite : patientez quelques secondes.',
  invalid_steam_id: 'Identifiant Steam invalide.',
  // Groupes de discussion.
  invalid_group_name: 'Nom de groupe invalide : 1 à 40 caractères.',
  invalid_group_avatar: 'Image du groupe refusée.',
  too_many_groups: 'Limite de groupes atteinte : 10 créations par jour et 100 groupes au plus.',
  too_many_invitations: 'Trop d’invitations envoyées : réessayez dans une heure.',
  group_full: 'Ce groupe est complet (50 membres et invitations en attente au plus).',
  not_group_admin: 'Seuls les administrateurs du groupe peuvent faire cela.',
  not_group_member: 'Vous ne faites plus partie de ce groupe.',
  unknown_invitation: 'Cette invitation n’existe plus.',
  unknown_member: 'Ce joueur ne fait plus partie du groupe.',
  founder_protected: 'Le fondateur du groupe ne peut être ni retiré ni rétrogradé par un autre administrateur.',
  last_admin: 'Le groupe doit garder au moins un administrateur : nommez-en un autre d’abord.',
  invalid_role: 'Rôle inconnu.',
  invalid_group_message: 'Message vide ou trop long (4000 caractères au plus).',
  unknown_message: 'Ce message n’existe plus ou ne peut plus être modifié.',
  invalid_attachment: 'Image refusée : fichier manquant, format ou taille non autorisés.',
  too_many_attachments: '4 images au plus par message.',
  too_many_images: 'Trop d’images envoyées : patientez une minute (20 par minute au plus).',
  invalid_gif: 'GIF refusé : il s’envoie seul, sans texte ni image.',
  invalid_mute: 'Durée de sourdine invalide.',
  too_many_pinned: '5 groupes épinglés au plus : désépinglez-en un d’abord.',
  invalid_search: 'Recherche : 2 à 100 caractères.',
  invalid_reaction: 'Réaction refusée : choisissez un emoji.',
  too_many_reactions: 'Trop de réactions sur ce message (10 par joueur, 20 emojis différents au plus).',
  invalid_reply: 'Le message auquel vous répondez n’existe plus.',
  unknown_sticker: 'Ce sticker n’est plus disponible.',
  invalid_sticker: 'Un sticker s’envoie seul, sans texte ni image.',
  too_many_favorites: '40 stickers favoris au plus : retirez-en un d’abord.',
  gif_not_configured: 'Les GIF ne sont pas encore disponibles.',
  gif_unreachable: 'GIPHY ne répond pas : réessayez dans un instant.',
  gif_busy: 'GIPHY est très sollicité : réessayez dans un instant.',
  // Trophées, défis et récompenses.
  not_enough_credits: 'GH Coins insuffisants pour cet objet.',
  not_enough_coins: 'GH Coins insuffisants pour cet objet.',
  not_available: 'Cet objet n’est pas en vente en ce moment.',
  level_too_low: 'Niveau Gaming Hub insuffisant pour cet objet.',
  already_owned: 'Cet objet est déjà dans votre inventaire.',
  not_for_sale: 'Cet objet se gagne, il ne s’achète pas.',
  unknown_item: 'Cet objet n’est plus disponible.',
  not_owned: 'Objet absent de votre inventaire.',
  invalid_slot: 'Emplacement de personnalisation inconnu.',
  invalid_loadout: 'Personnalisation invalide.',
  too_many_featured: '3 trophées mis en avant au plus.',
  trophy_not_owned: 'Seuls les trophées obtenus peuvent être mis en avant.',
  invalid_section: 'Section inconnue.',
  invalid_game: 'Jeu non reconnu.',
  invalid_scope: 'Classement inconnu.',
  invalid_period: 'Période de classement inconnue.',
  // Migration pas encore exécutée sur le projet Supabase.
  'Could not find the function': 'Fonction pas encore disponible : le service en ligne du Hub doit être mis à jour.',
  'Invalid login credentials': 'E-mail ou mot de passe incorrect.',
  'Email not confirmed': 'Adresse e-mail pas encore confirmée : ouvrez le lien reçu par e-mail.',
  'User already registered': 'Un compte existe déjà avec cette adresse e-mail.',
  'Database error saving new user': 'Inscription refusée : pseudo invalide ou déjà pris.',
  // E-mails de compte (fonction Edge auth-email, Resend).
  email_rate_limited: 'Trop d’e-mails demandés : patientez une minute (5 par heure au plus).',
  email_send_failed: 'L’e-mail n’a pas pu être envoyé. Réessayez dans quelques minutes.',
  email_not_configured: 'L’envoi d’e-mails n’est pas encore configuré sur le service Gaming Hub.',
  'For security purposes, you can only request this': 'Trop d’e-mails demandés : patientez une minute (5 par heure au plus).',
  'A user with this email address has already been registered': 'Cette adresse e-mail est déjà utilisée par un autre compte.',
  email_exists: 'Cette adresse e-mail est déjà utilisée par un autre compte.',
  'New email address should be different': 'C’est déjà l’adresse de votre compte.',
  'Unable to validate email address': 'Adresse e-mail invalide.',
}

export function friendlyError(error: unknown): string {
  const raw = error instanceof Error ? error.message : typeof error === 'object' && error && 'message' in error ? String((error as { message: unknown }).message) : String(error)
  for (const [key, text] of Object.entries(MESSAGES)) if (raw.includes(key)) return text
  if (/Error sending .*email/i.test(raw)) return MESSAGES.email_send_failed
  if (/fetch|network|Failed to fetch|NetworkError/i.test(raw)) return 'Service en ligne injoignable : vérifiez la connexion Internet.'
  if (/rate limit/i.test(raw)) return 'Trop de tentatives : réessayez dans quelques minutes.'
  if (/Password should be/i.test(raw)) return 'Mot de passe trop faible : 8 caractères au moins.'
  return raw
}

export async function rpc<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase().rpc(name, args)
  if (error) throw new Error(friendlyError(error))
  return data as T
}

/* ---------------- Avatars ---------------- */

export function avatarUrl(path: string | null): string | null {
  if (!path) return null
  return supabase().storage.from('avatars').getPublicUrl(path).data.publicUrl
}

type ProfileRow = { id: string; username: string; hub_id: string; avatar_path: string | null }
const toPlayer = (row: ProfileRow): PlayerProfile => ({
  id: row.id,
  username: row.username,
  hubId: row.hub_id,
  avatarUrl: avatarUrl(row.avatar_path),
})

/** Image choisie → carré de 256 px en WebP (léger, sans métadonnées). */
export async function squareAvatar(file: File): Promise<Blob> {
  if (!file.type.startsWith('image/')) throw new Error('Choisissez une image (PNG, JPEG, WebP…).')
  const bitmap = await createImageBitmap(file)
  const side = Math.min(bitmap.width, bitmap.height)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 256
  canvas.getContext('2d')!.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 256, 256)
  bitmap.close()
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.85))
  if (!blob) throw new Error('Image illisible.')
  return blob
}

/* ---------------- Compte ---------------- */

/** Connexion refusée : l'adresse du compte n'est pas encore vérifiée. */
export class UnverifiedEmailError extends Error {
  constructor() {
    super(MESSAGES['Email not confirmed'])
  }
}

const isNetworkError = (error: unknown) => /fetch|network|NetworkError|Failed to fetch/i.test(String((error as { message?: unknown })?.message ?? error))

/** Durée de validité des liens envoyés (supabase/functions/auth-email). */
export const EMAIL_LINK_VALIDITY = { verify: '24 heures', reset: '1 heure', emailChange: '1 heure' } as const
/** Délai entre deux e-mails du même type (limite du serveur). */
export const EMAIL_COOLDOWN_S = 60

export const accountService = {
  async session(): Promise<Session | null> {
    if (!friendsConfigured) return null
    const { data } = await supabase().auth.getSession()
    return data.session
  },

  onSessionChange(listener: (session: Session | null) => void): () => void {
    if (!friendsConfigured) return () => {}
    const { data } = supabase().auth.onAuthStateChange((_event, session) => listener(session))
    return () => data.subscription.unsubscribe()
  },

  usernameAvailable: (name: string) => rpc<boolean>('username_available', { name }),

  /** `true` : compte ouvert ; `false` : e-mail de confirmation envoyé. */
  async signUp(email: string, password: string, username: string): Promise<boolean> {
    if (!USERNAME_RULE.test(username)) throw new Error(MESSAGES.invalid_username)
    if (password.length < 8) throw new Error('Mot de passe trop court : 8 caractères au moins.')
    if (!(await accountService.usernameAvailable(username))) throw new Error(MESSAGES.username_taken)
    const { data, error } = await supabase().auth.signUp({ email, password, options: { data: { username } } })
    if (error) throw new Error(friendlyError(error))
    // Adresse déjà inscrite : Supabase renvoie un compte sans identité.
    if (data.user && data.user.identities?.length === 0) throw new Error(MESSAGES['User already registered'])
    return data.session !== null
  },

  async signIn(email: string, password: string) {
    const { error } = await supabase().auth.signInWithPassword({ email, password })
    if (error?.code === 'email_not_confirmed' || error?.message.includes('Email not confirmed')) throw new UnverifiedEmailError()
    if (error) throw new Error(friendlyError(error))
  },

  /**
   * Renvoie l'e-mail de vérification. Supabase Auth crée la demande et
   * appelle le hook `auth-email`, qui envoie l'e-mail avec Resend (la clé
   * Resend n'est jamais dans l'application).
   */
  async resendVerification(email: string) {
    const { error } = await supabase().auth.resend({ type: 'signup', email })
    if (error) throw new Error(friendlyError(error))
  },

  /**
   * Mot de passe oublié. La réponse est la même que l'adresse ait un compte
   * ou non : seule une panne de connexion est signalée.
   */
  async requestPasswordReset(email: string) {
    try {
      const { error } = await supabase().auth.resetPasswordForEmail(email)
      if (error && isNetworkError(error)) throw error
    } catch (error) {
      if (isNetworkError(error)) throw new Error(friendlyError(error))
    }
  },

  /** Adresse actuelle du compte, relue sur le serveur. */
  async email(): Promise<string | null> {
    const { data, error } = await supabase().auth.getUser()
    if (error) throw new Error(friendlyError(error))
    return data.user?.email ?? null
  },

  /**
   * Changement d'adresse : un lien est envoyé à la nouvelle adresse ; le
   * compte ne change qu'une fois ce lien ouvert.
   */
  async changeEmail(newEmail: string) {
    const { error } = await supabase().auth.updateUser({ email: newEmail })
    if (error) throw new Error(friendlyError(error))
  },

  /** Relit la session (nouvelle adresse confirmée entre-temps). */
  async refreshAccount() {
    await supabase().auth.refreshSession()
  },

  async signOut() {
    await rpc('go_offline').catch(() => {})
    await supabase().auth.signOut()
  },

  async me(): Promise<MyProfile | null> {
    const session = await accountService.session()
    if (!session) return null
    const db = supabase()
    const profileQuery = (columns: string) => db.from('profiles').select(columns).eq('id', session.user.id).maybeSingle()
    let [profile, presence] = await Promise.all([
      profileQuery('id, username, hub_id, avatar_path, bio, banner_path, accent_color, library_visibility'),
      db.from('presence').select('status').eq('user_id', session.user.id).maybeSingle(),
    ])
    // Migration des profils pas encore exécutée : colonnes de base seulement.
    if (profile.error?.code === '42703') profile = await profileQuery('id, username, hub_id, avatar_path')
    if (profile.error) throw new Error(friendlyError(profile.error))
    if (!profile.data) return null
    const row = profile.data as unknown as ProfileRow & { bio: string | null; banner_path: string | null; accent_color: string | null; library_visibility: LibraryVisibility | null }
    return {
      ...toPlayer(row),
      avatarPath: row.avatar_path,
      bio: row.bio ?? '',
      bannerPath: row.banner_path ?? null,
      accentColor: row.accent_color ?? null,
      libraryVisibility: row.library_visibility ?? 'friends',
      email: session.user.email ?? null,
      status: ((presence.data as { status?: ChosenStatus } | null)?.status ?? 'online') as ChosenStatus,
    }
  },

  updateProfile: (username: string, avatarPath: string | null) =>
    rpc<void>('update_profile', { new_username: username, new_avatar_path: avatarPath }),

  /** Envoie l'image et renvoie son chemin (à passer à `updateProfile`). */
  async uploadAvatar(userId: string, file: File): Promise<string> {
    const blob = await squareAvatar(file)
    // Nouveau nom à chaque envoi : pas d'ancienne image servie depuis un cache.
    const path = `${userId}/${Date.now()}.webp`
    const { error } = await supabase().storage.from('avatars').upload(path, blob, { contentType: 'image/webp' })
    if (error) throw new Error(friendlyError(error))
    return path
  },

  async removeAvatarFile(path: string) {
    await supabase().storage.from('avatars').remove([path])
  },

  setStatus: (status: ChosenStatus) => rpc<void>('heartbeat', { new_status: status }),
  heartbeat: () => rpc<void>('heartbeat'),
  goOffline: () => rpc<void>('go_offline'),

  /** Jeu en cours (`null` : aucun), visible des amis seulement. */
  setActivity: (activity: { game: string; platform: ActivityPlatform; platformId: string | null } | null) =>
    rpc<void>('set_activity', {
      game: activity?.game ?? null,
      platform: activity?.platform ?? null,
      platform_id: activity?.platformId ?? null,
    }),

  /** Compte Steam lié (SteamID64), `null` : aucun. */
  steamLink: () => rpc<string | null>('my_steam_link'),
  linkSteam: (steamId: string) => rpc<void>('link_steam', { steam_id: steamId }),
  unlinkSteam: () => rpc<void>('unlink_steam'),

  /**
   * Demande au serveur de relire la présence Steam publique (fonction Edge
   * `steam-presence`, clé Steam Web API côté serveur). `configured: false` :
   * fonction absente ou clé non renseignée.
   */
  async refreshSteamPresence(): Promise<{ configured: boolean; linked?: boolean; visible?: boolean; joinable?: boolean }> {
    const { data, error } = await supabase().functions.invoke('steam-presence', { body: {} })
    if (error) {
      const status = (error as { context?: { status?: number } }).context?.status
      if (status === 404 || status === 503) return { configured: false }
      throw new Error(friendlyError(error))
    }
    return { configured: true, ...(data as { linked?: boolean; visible?: boolean; joinable?: boolean }) }
  },
}

/* ---------------- Amis ---------------- */

export const friendsService = {
  async friends(): Promise<FriendEntry[]> {
    type Row = ProfileRow & {
      status: OnlineStatus
      last_seen: string | null
      since: string
      activity_game: string | null
      activity_platform: ActivityPlatform | null
      activity_platform_id: string | null
      activity_started: string | null
      steam_join: SteamJoin | null
    }
    const rows = await rpc<Row[]>('my_friends')
    return rows.map((row) => ({
      ...toPlayer(row),
      status: row.status,
      lastSeen: row.last_seen,
      since: row.since,
      activity: row.activity_game
        ? {
            game: row.activity_game,
            platform: row.activity_platform,
            platformId: row.activity_platform_id,
            startedAt: row.activity_started,
            steamJoin: row.steam_join,
          }
        : null,
    }))
  },

  async requests(): Promise<FriendRequest[]> {
    type Row = { id: string; direction: 'incoming' | 'outgoing'; user_id: string; username: string; hub_id: string; avatar_path: string | null; created_at: string }
    const rows = await rpc<Row[]>('my_requests')
    return rows.map((row) => ({
      id: row.id,
      direction: row.direction,
      player: toPlayer({ id: row.user_id, username: row.username, hub_id: row.hub_id, avatar_path: row.avatar_path }),
      createdAt: row.created_at,
    }))
  },

  async search(query: string): Promise<SearchResult[]> {
    type Row = ProfileRow & { relation: Relation; request_id: string | null }
    const rows = await rpc<Row[]>('search_players', { query })
    return rows.map((row) => ({ ...toPlayer(row), relation: row.relation, requestId: row.request_id }))
  },

  /** `'accepted'` : l'autre joueur avait déjà fait une demande. */
  sendRequest: (target: string) => rpc<'sent' | 'accepted'>('send_friend_request', { target }),
  respond: (request: string, accept: boolean) => rpc<void>('respond_friend_request', { request, accept }),
  cancel: (request: string) => rpc<void>('cancel_friend_request', { request }),
  remove: (friend: string) => rpc<void>('remove_friend', { friend }),

  /**
   * Prévient à chaque changement qui concerne le joueur : demande reçue,
   * acceptée, ami supprimé, statut d'un ami. Les règles RLS filtrent les
   * événements côté serveur.
   */
  subscribe(userId: string, onChange: (kind: 'requests' | 'friends' | 'presence', row: Record<string, unknown>) => void): () => void {
    const db = supabase()
    const channel: RealtimeChannel = db
      .channel(`friends:${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'friend_requests' }, (payload) =>
        onChange('requests', (payload.new ?? payload.old) as Record<string, unknown>),
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'friendships' }, (payload) =>
        onChange('friends', (payload.new ?? payload.old) as Record<string, unknown>),
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'friend_presence' }, (payload) =>
        onChange('presence', payload.new as Record<string, unknown>),
      )
      .subscribe()
    return () => void db.removeChannel(channel)
  },
}
