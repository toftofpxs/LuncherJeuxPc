/**
 * Groupes de discussion (voir supabase/migrations/…_groups.sql).
 *
 * - Lecture et écriture par les fonctions SQL, qui vérifient l'appelant
 *   (membre, administrateur, ami invité) ; le client n'écrit jamais dans
 *   les tables.
 * - Image du groupe : bucket privé « chat-media », dossier du groupe,
 *   servie par des liens signés temporaires (mis en cache).
 * - Temps réel : groupes, membres et invitations (filtrés par RLS) ; chaque
 *   événement déclenche une relecture par les fonctions SQL.
 */
import type { RealtimeChannel } from '@supabase/supabase-js'
import { avatarUrl, friendlyError, rpc, squareAvatar, supabase, type OnlineStatus } from './friendsService'
import { isDesktop } from './libraryService'

export const GROUP_NAME_MAX = 40
/** Membres et invitations en attente, créateur compris. */
export const GROUP_MEMBERS_MAX = 50

const BUCKET = 'chat-media'

export type GroupRole = 'admin' | 'member'

/** L'ami d'une conversation privée. */
export type DirectPartner = {
  id: string
  username: string
  hubId: string
  avatarUrl: string | null
  /** Statut affiché (selon sa confidentialité ; hors ligne s'il n'est plus un ami). */
  status: OnlineStatus
  isFriend: boolean
  /** Il a lu jusqu'ici (accusé « Lu »). */
  readAt: string | null
}

/**
 * Conversation : groupe, ou conversation privée avec un ami (`kind` :
 * 'direct', `partner` renseigné, `name` : le pseudo de l'ami).
 */
export type ChatGroup = {
  id: string
  kind: 'group' | 'direct'
  partner: DirectPartner | null
  name: string
  avatarPath: string | null
  myRole: GroupRole
  memberCount: number
  pendingCount: number
  createdBy: string | null
  createdAt: string
  joinedAt: string
  lastActivityAt: string
  /** Lu jusqu'à cette date (séparateur « Nouveaux messages »). */
  lastReadAt: string
  /** Messages des autres non lus (plafonné à 100). */
  unread: number
  /** Dernier message texte, `null` : aucun. `images` : nombre d'images jointes. */
  last: { id: string; body: string; images: number; gif: boolean; sticker: string | null; senderName: string | null; fromMe: boolean; at: string } | null
  /** Notifications coupées jusqu'à cette date (« infinity » : jusqu'à réactivation), null : actives. */
  mutedUntil: string | null
  /** Épinglé (en haut de la liste) depuis cette date. */
  pinnedAt: string | null
  /** Rangé dans « Archivés » depuis cette date. */
  archivedAt: string | null
}

/** Notifications du groupe coupées en ce moment. */
export const isGroupMuted = (group: Pick<ChatGroup, 'mutedUntil'>, now = Date.now()) =>
  group.mutedUntil !== null && (group.mutedUntil === 'infinity' || Date.parse(group.mutedUntil) > now)

/** Résultat de la recherche dans un groupe. */
export type GroupSearchHit = { id: string; senderId: string | null; senderName: string | null; avatarUrl: string | null; body: string; createdAt: string }

export type GroupMember = {
  id: string
  username: string
  hubId: string
  avatarUrl: string | null
  role: GroupRole
  joinedAt: string
  isMe: boolean
  isFriend: boolean
}

export type GroupPendingInvite = {
  id: string
  invitee: { id: string; username: string; avatarUrl: string | null }
  inviterId: string
  inviterUsername: string
  createdAt: string
}

export type GroupInvitation = {
  id: string
  groupId: string
  name: string
  avatarPath: string | null
  memberCount: number
  inviter: { id: string; username: string; avatarUrl: string | null }
  createdAt: string
}

/** Image jointe à un message (fichier dans le bucket privé, métadonnées en base). */
export type GroupAttachment = {
  id: string
  /** Chemin dans « chat-media » (vide tant que l'image n'est pas déposée). */
  path: string
  mime: string
  width: number
  height: number
  bytes: number
  /** Aperçu local pendant l'envoi (lien `blob:`). */
  localUrl?: string
}

/**
 * Limites des images, identiques côté serveur (`chat_media_limits()` et
 * bucket « chat-media ») : à changer ensemble.
 */
export const MEDIA_LIMITS = {
  /** Taille d'une image envoyée (après compression). */
  maxBytes: 5 * 1024 * 1024,
  /** Taille du fichier choisi, avant compression. */
  maxSourceBytes: 25 * 1024 * 1024,
  maxPerMessage: 4,
  /** Plus grand côté après réduction (les GIF animés ne sont pas retouchés). */
  maxDimension: 2048,
  types: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'],
} as const

/** Image prête à envoyer : réencodée (sans métadonnées EXIF), sauf les GIF. */
export type PreparedImage = { blob: Blob; mime: string; ext: 'webp' | 'gif'; width: number; height: number }

/**
 * Prépare une image choisie, collée ou déposée : réduite à 2048 px de côté et
 * réencodée en WebP (position GPS et autres métadonnées retirées), qualité
 * abaissée tant qu'elle dépasse 5 Mo. Un GIF est gardé tel quel (animation),
 * dans la même limite.
 */
export async function prepareImage(file: File): Promise<PreparedImage> {
  if (!(MEDIA_LIMITS.types as readonly string[]).includes(file.type)) throw new Error('Format non pris en charge : PNG, JPEG, WebP ou GIF.')
  if (file.size > MEDIA_LIMITS.maxSourceBytes) throw new Error('Image trop lourde : 25 Mo au plus.')
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    throw new Error('Image illisible ou endommagée.')
  }
  const { width, height } = bitmap
  if (file.type === 'image/gif') {
    bitmap.close()
    if (file.size > MEDIA_LIMITS.maxBytes) throw new Error('GIF trop lourd : 5 Mo au plus (les GIF animés ne sont pas recompressés).')
    return { blob: file, mime: 'image/gif', ext: 'gif', width, height }
  }
  let scale = Math.min(1, MEDIA_LIMITS.maxDimension / Math.max(width, height))
  let quality = 0.86
  try {
    for (let attempt = 0; attempt < 4; attempt++) {
      const w = Math.max(1, Math.round(width * scale))
      const h = Math.max(1, Math.round(height * scale))
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      canvas.getContext('2d')!.drawImage(bitmap, 0, 0, w, h)
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', quality))
      if (!blob) throw new Error('Image illisible ou endommagée.')
      if (blob.size <= MEDIA_LIMITS.maxBytes) return { blob, mime: 'image/webp', ext: 'webp', width: w, height: h }
      scale *= 0.75
      quality -= 0.08
    }
  } finally {
    bitmap.close()
  }
  throw new Error('Image trop lourde, même après compression.')
}

export type GroupEvent = 'created' | 'joined' | 'left' | 'removed' | 'promoted' | 'demoted' | 'renamed' | 'avatar'

export type GroupMessage = {
  id: string
  groupId: string
  senderId: string | null
  sender: { username: string; avatarUrl: string | null } | null
  kind: 'text' | 'system'
  body: string | null
  system: { event: GroupEvent; actor?: string; target?: string; name?: string; removed?: boolean } | null
  /** Pseudos des joueurs cités (`null` : compte supprimé). */
  actorName: string | null
  targetName: string | null
  createdAt: string
  editedAt: string | null
  deletedAt: string | null
  attachments: GroupAttachment[]
  /** GIF (GIPHY) : seul dans son message. */
  gif: GroupGif | null
  /** Sticker du catalogue (identifiant) : seul dans son message. */
  sticker: string | null
  /** Réactions (ordre de la première), « mine » : j'ai réagi avec cet emoji. */
  reactions: GroupReaction[]
  /** Message cité (extrait relu par le serveur), ou null. */
  reply: GroupReply | null
  /** Envoi en cours (affiché aussitôt, confirmé par le serveur). */
  pending?: boolean
  /** Envoi échoué : message d'erreur, et si un nouvel essai a un sens. */
  failed?: { reason: string; retryable: boolean }
}

type MessageRow = {
  id: string
  conversation_id: string
  sender: string | null
  sender_username: string | null
  sender_avatar_path: string | null
  kind: 'text' | 'system'
  body: string | null
  system: GroupMessage['system']
  actor_username: string | null
  target_username: string | null
  created_at: string
  edited_at: string | null
  deleted_at: string | null
  attachments?: { id: string; path: string; mime: string; width: number; height: number; bytes: number }[] | null
  gif?: GroupGif | null
  sticker?: string | null
  reactions?: GroupReaction[] | null
  reply?: {
    id: string
    sender: string | null
    sender_username: string | null
    body: string | null
    images: number
    gif: boolean
    sticker: string | null
    deleted: boolean
  } | null
}

const toReply = (row: MessageRow['reply']): GroupReply | null =>
  row
    ? {
        id: row.id,
        senderId: row.sender,
        senderName: row.sender_username,
        body: row.body,
        images: row.images ?? 0,
        gif: Boolean(row.gif),
        sticker: row.sticker ?? null,
        deleted: Boolean(row.deleted),
      }
    : null

const toReactions = (list: unknown): GroupReaction[] =>
  Array.isArray(list)
    ? list
        .filter((item) => item && typeof item.emoji === 'string')
        .map((item) => ({ emoji: item.emoji, count: Number(item.count) || 0, mine: Boolean(item.mine), users: Array.isArray(item.users) ? item.users.filter((name: unknown) => typeof name === 'string') : [] }))
    : []

const toMessage = (row: MessageRow): GroupMessage => ({
  id: row.id,
  groupId: row.conversation_id,
  senderId: row.sender,
  sender: row.sender_username ? { username: row.sender_username, avatarUrl: avatarUrl(row.sender_avatar_path) } : null,
  kind: row.kind,
  body: row.body,
  system: row.system,
  actorName: row.actor_username,
  targetName: row.target_username,
  createdAt: row.created_at,
  editedAt: row.edited_at ?? null,
  deletedAt: row.deleted_at ?? null,
  attachments: (row.attachments ?? []).map((item) => ({ id: item.id, path: item.path, mime: item.mime, width: item.width, height: item.height, bytes: item.bytes })),
  gif: validGif(row.gif),
  sticker: row.sticker ?? null,
  reactions: toReactions(row.reactions),
  reply: toReply(row.reply),
})

/** Ligne brute de `chat_messages` reçue en temps réel (sans les pseudos). */
export type RawGroupMessage = {
  id: string
  conversation_id: string
  sender: string | null
  kind: 'text' | 'system'
  body: string | null
  system: GroupMessage['system']
  created_at: string
  edited_at: string | null
  deleted_at: string | null
  attachment_count?: number
  gif?: GroupGif | null
  sticker?: string | null
  reply_to?: string | null
}

/** Réaction à un message : emoji, nombre, si j'en suis, premiers pseudos. */
export type GroupReaction = { emoji: string; count: number; mine: boolean; users: string[] }

/** Extrait du message auquel on répond. */
export type GroupReply = {
  id: string
  senderId: string | null
  senderName: string | null
  /** Début du texte (140 caractères), null s'il n'y en a pas ou s'il est supprimé. */
  body: string | null
  images: number
  gif: boolean
  sticker: string | null
  deleted: boolean
}

/** Extrait construit sur l'appareil (envoi en cours, message reçu en direct). */
export const replyPreviewOf = (message: GroupMessage): GroupReply => ({
  id: message.id,
  senderId: message.senderId,
  senderName: message.sender?.username ?? null,
  body: message.deletedAt ? null : (message.body?.slice(0, 140) ?? null),
  images: message.deletedAt ? 0 : message.attachments.length,
  gif: !message.deletedAt && Boolean(message.gif),
  sticker: message.deletedAt ? null : message.sticker,
  deleted: Boolean(message.deletedAt),
})

export const GROUP_MESSAGE_MAX = 4000

/* ---------------- GIF (GIPHY) ---------------- */

/** GIF d'un message : identifiant GIPHY seulement (vérifié par le serveur). */
export type GroupGif = { id: string; width: number; height: number; title: string }

/** Résultat du sélecteur (fonction Edge « gif-search »). */
export type GifResult = GroupGif & { preview: { url: string; width: number; height: number } }

const GIF_ID = /^[A-Za-z0-9]{4,40}$/

/** Référence reçue (base ou temps réel) : gardée seulement si elle est propre. */
export function validGif(value: unknown): GroupGif | null {
  const gif = value as Partial<GroupGif> | null | undefined
  if (!gif || typeof gif.id !== 'string' || !GIF_ID.test(gif.id)) return null
  const width = Number(gif.width)
  const height = Number(gif.height)
  if (!(width >= 1 && height >= 1)) return null
  return { id: gif.id, width, height, title: typeof gif.title === 'string' ? gif.title : '' }
}

/**
 * Adresses d'un GIF, déduites de son identifiant (jamais une adresse reçue
 * d'un autre joueur) : version 200 px de haut pour le fil, originale pour la
 * visionneuse.
 */
export const gifUrls = (id: string) => ({
  feed: `https://media.giphy.com/media/${id}/200.webp`,
  full: `https://media.giphy.com/media/${id}/giphy.webp`,
})

export type InviteOutcome = 'invited' | 'already_member' | 'already_invited' | 'not_friend' | 'closed' | 'cooldown' | 'busy'
export type InviteResult = { userId: string; outcome: InviteOutcome }

/** Raison lisible d'une invitation non envoyée. */
export const OUTCOME_TEXT: Record<InviteOutcome, string> = {
  invited: 'invité',
  already_member: 'déjà membre',
  already_invited: 'déjà invité',
  not_friend: 'n’est plus votre ami',
  closed: 'n’accepte pas les invitations de groupe',
  cooldown: 'a refusé une invitation à ce groupe il y a moins de 24 h',
  busy: 'a trop d’invitations en attente',
}

type InviteRow = { user_id: string; outcome: InviteOutcome }
const toResults = (rows: InviteRow[] | null): InviteResult[] => (rows ?? []).map((row) => ({ userId: row.user_id, outcome: row.outcome }))

/* ---------------- Liens signés de l'image du groupe ---------------- */

const SIGNED_SECONDS = 3600
const signed = new Map<string, { url: string; expires: number }>()

/** Lien signé refusé (expiré plus tôt que prévu) : redemandé au prochain appel. */
function forgetUrl(path: string) {
  signed.delete(path)
}

const EXTENSIONS: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' }

/**
 * Télécharge une image de discussion : boîte « Enregistrer sous » dans
 * l'application, téléchargement du navigateur en mode web.
 */
export async function saveImage(url: string, mime: string, baseName: string): Promise<boolean> {
  const response = await fetch(url)
  if (!response.ok) throw new Error('Image introuvable : elle a peut-être été supprimée.')
  const blob = await response.blob()
  const extension = EXTENSIONS[blob.type] ?? EXTENSIONS[mime] ?? 'png'
  const fileName = `${baseName}.${extension}`
  if (!isDesktop) {
    const link = document.createElement('a')
    const local = URL.createObjectURL(blob)
    link.href = local
    link.download = fileName
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(local), 1000)
    return true
  }
  const { save } = await import('@tauri-apps/plugin-dialog')
  const path = await save({ title: 'Enregistrer l’image', defaultPath: fileName, filters: [{ name: 'Image', extensions: [extension] }] })
  if (!path) return false
  const { invoke } = await import('@tauri-apps/api/core')
  await invoke('save_chat_image', new Uint8Array(await blob.arrayBuffer()), { headers: { path: encodeURIComponent(path) } })
  return true
}

/** Chemins → liens signés (cache tant qu'il reste plus de 5 min de validité). */
async function mediaUrls(paths: string[]): Promise<Record<string, string>> {
  const now = Date.now()
  const out: Record<string, string> = {}
  const missing: string[] = []
  for (const path of new Set(paths)) {
    const cached = signed.get(path)
    if (cached && cached.expires - now > 5 * 60_000) out[path] = cached.url
    else missing.push(path)
  }
  if (missing.length > 0) {
    const { data, error } = await supabase().storage.from(BUCKET).createSignedUrls(missing, SIGNED_SECONDS)
    if (!error) {
      for (const item of data ?? []) {
        if (!item.path || !item.signedUrl) continue
        signed.set(item.path, { url: item.signedUrl, expires: now + SIGNED_SECONDS * 1000 })
        out[item.path] = item.signedUrl
      }
    }
  }
  return out
}

/* ---------------- Service ---------------- */

export const groupService = {
  async groups(): Promise<ChatGroup[]> {
    type Row = {
      id: string
      kind: 'group' | 'direct'
      name: string | null
      avatar_path: string | null
      my_role: GroupRole
      member_count: number
      pending_count: number
      created_by: string | null
      created_at: string
      joined_at: string
      last_activity_at: string
      last_read_at?: string
      unread_count?: number
      last_message_id?: string | null
      last_body?: string | null
      last_sender_username?: string | null
      last_from_me?: boolean | null
      last_at?: string | null
      last_attachment_count?: number | null
      last_gif?: boolean | null
      last_sticker?: string | null
      muted_until?: string | null
      pinned_at?: string | null
      archived_at?: string | null
      partner_id: string | null
      partner_username: string | null
      partner_hub_id: string | null
      partner_avatar_path: string | null
      partner_status: OnlineStatus | null
      partner_is_friend: boolean | null
      partner_read_at: string | null
    }
    // Groupes et conversations privées.
    const rows = await rpc<Row[]>('my_chats')
    return rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      partner: row.kind === 'direct' && row.partner_id
        ? {
            id: row.partner_id,
            username: row.partner_username ?? 'Joueur supprimé',
            hubId: row.partner_hub_id ?? '',
            avatarUrl: avatarUrl(row.partner_avatar_path),
            status: row.partner_status ?? 'offline',
            isFriend: Boolean(row.partner_is_friend),
            readAt: row.partner_read_at,
          }
        : null,
      name: row.name ?? row.partner_username ?? 'Joueur supprimé',
      avatarPath: row.avatar_path,
      myRole: row.my_role,
      memberCount: row.member_count,
      pendingCount: row.pending_count,
      createdBy: row.created_by,
      createdAt: row.created_at,
      joinedAt: row.joined_at,
      lastActivityAt: row.last_activity_at,
      lastReadAt: row.last_read_at ?? row.joined_at,
      unread: row.unread_count ?? 0,
      last:
        row.last_message_id && row.last_at && (row.last_body || row.last_attachment_count || row.last_gif || row.last_sticker)
          ? { id: row.last_message_id, body: row.last_body ?? '', images: row.last_attachment_count ?? 0, gif: Boolean(row.last_gif), sticker: row.last_sticker ?? null, senderName: row.last_sender_username ?? null, fromMe: Boolean(row.last_from_me), at: row.last_at }
          : null,
      mutedUntil: row.muted_until ?? null,
      pinnedAt: row.pinned_at ?? null,
      archivedAt: row.archived_at ?? null,
    }))
  },

  /** Notifications : 0 réactive, -1 jusqu'à réactivation, sinon minutes ; renvoie la fin. */
  mute: (groupId: string, minutes: number) => rpc<string | null>('mute_group', { conv: groupId, minutes }),
  pin: (groupId: string, pinned: boolean) => rpc<void>('pin_group', { conv: groupId, pinned }),
  archive: (groupId: string, archived: boolean) => rpc<void>('archive_group', { conv: groupId, archived }),
  /** Messages contenant `text` (30 par page, plus récents d'abord). */
  async searchMessages(groupId: string, text: string, before?: { at: string; id: string }): Promise<GroupSearchHit[]> {
    type Row = { id: string; sender: string | null; sender_username: string | null; sender_avatar_path: string | null; body: string; created_at: string }
    const rows = await rpc<Row[]>('search_group_messages', { conv: groupId, search_text: text, before_at: before?.at ?? null, before_id: before?.id ?? null })
    return (rows ?? []).map((row) => ({
      id: row.id,
      senderId: row.sender,
      senderName: row.sender_username,
      avatarUrl: avatarUrl(row.sender_avatar_path),
      body: row.body,
      createdAt: row.created_at,
    }))
  },

  async invitations(): Promise<GroupInvitation[]> {
    type Row = {
      id: string
      conversation_id: string
      name: string
      avatar_path: string | null
      member_count: number
      inviter_id: string
      inviter_username: string
      inviter_avatar_path: string | null
      created_at: string
    }
    const rows = await rpc<Row[]>('my_group_invitations')
    return rows.map((row) => ({
      id: row.id,
      groupId: row.conversation_id,
      name: row.name,
      avatarPath: row.avatar_path,
      memberCount: row.member_count,
      inviter: { id: row.inviter_id, username: row.inviter_username, avatarUrl: avatarUrl(row.inviter_avatar_path) },
      createdAt: row.created_at,
    }))
  },

  async members(groupId: string): Promise<GroupMember[]> {
    type Row = {
      user_id: string
      username: string
      hub_id: string
      avatar_path: string | null
      role: GroupRole
      joined_at: string
      is_me: boolean
      is_friend: boolean
    }
    const rows = await rpc<Row[]>('group_members', { conv: groupId })
    return rows.map((row) => ({
      id: row.user_id,
      username: row.username,
      hubId: row.hub_id,
      avatarUrl: avatarUrl(row.avatar_path),
      role: row.role,
      joinedAt: row.joined_at,
      isMe: row.is_me,
      isFriend: row.is_friend,
    }))
  },

  async pending(groupId: string): Promise<GroupPendingInvite[]> {
    type Row = {
      id: string
      invitee_id: string
      invitee_username: string
      invitee_avatar_path: string | null
      inviter_id: string
      inviter_username: string
      created_at: string
    }
    const rows = await rpc<Row[]>('group_pending_invitations', { conv: groupId })
    return rows.map((row) => ({
      id: row.id,
      invitee: { id: row.invitee_id, username: row.invitee_username, avatarUrl: avatarUrl(row.invitee_avatar_path) },
      inviterId: row.inviter_id,
      inviterUsername: row.inviter_username,
      createdAt: row.created_at,
    }))
  },

/** Conversation privée avec un ami : existante, ou créée (amis seulement). */
  openDirect: (friendId: string) => rpc<string>('open_direct', { friend: friendId }),

  async create(name: string, invitees: string[]): Promise<{ id: string; results: InviteResult[] }> {
    const created = await rpc<{ id: string; results: InviteRow[] }>('create_group', { group_name: name, invitees })
    return { id: created.id, results: toResults(created.results) }
  },

  invite: async (groupId: string, invitees: string[]) => toResults(await rpc<InviteRow[]>('invite_to_group', { conv: groupId, invitees })),
  cancelInvitation: (invitationId: string) => rpc<void>('cancel_group_invitation', { invitation: invitationId }),
  respond: (invitationId: string, accept: boolean) => rpc<string | null>('respond_group_invitation', { invitation: invitationId, accept }),
  update: (groupId: string, name: string, avatarPath: string | null) =>
    rpc<void>('update_group', { conv: groupId, new_name: name, new_avatar_path: avatarPath }),
  removeMember: (groupId: string, memberId: string) => rpc<void>('remove_member', { conv: groupId, member: memberId }),
  setRole: (groupId: string, memberId: string, role: GroupRole) => rpc<void>('set_member_role', { conv: groupId, member: memberId, new_role: role }),

  /** Page d'historique, renvoyée dans l'ordre chronologique. */
  async messages(groupId: string, before?: GroupMessage, count = 50): Promise<GroupMessage[]> {
    const rows = await rpc<MessageRow[]>('group_messages', {
      conv: groupId,
      before_at: before?.createdAt ?? null,
      before_id: before?.id ?? null,
      max_count: count,
    })
    return rows.map(toMessage).reverse()
  },

  async send(
    groupId: string,
    body: string,
    clientId: string,
    images: { path: string; width: number; height: number }[] = [],
    gif: GroupGif | null = null,
    sticker: string | null = null,
    replyTo: string | null = null,
  ): Promise<GroupMessage> {
    const rows = await rpc<MessageRow[]>('send_group_message', {
      conv: groupId,
      message_body: body,
      client_id: clientId,
      images,
      gif_choice: gif,
      sticker_choice: sticker,
      reply_to_id: replyTo,
    })
    return toMessage(rows[0])
  },
  edit: (messageId: string, body: string) => rpc<void>('edit_group_message', { message: messageId, body }),
  /** Supprime le message ; renvoie les images à effacer du stockage. */
  deleteMessage: async (messageId: string) => (await rpc<string[] | null>('delete_group_message', { message: messageId })) ?? [],

  /**
   * Recherche de GIF (`query` vide : tendances) par la fonction Edge
   * `gif-search` ; la clé GIPHY reste sur le serveur.
   */
  async searchGifs(query: string, offset = 0): Promise<{ items: GifResult[]; next: number | null }> {
    const { data, error } = await supabase().functions.invoke('gif-search', { body: { query, offset } })
    if (error) {
      // Corps de l'erreur (code renvoyé par la fonction) quand il est lisible.
      const context = (error as { context?: Response }).context
      const detail = context && typeof context.json === 'function' ? await context.json().catch(() => null) : null
      throw new Error(friendlyError(new Error(detail?.error ?? error.message)))
    }
    const items: GifResult[] = []
    for (const raw of (data?.items ?? []) as GifResult[]) {
      const gif = validGif(raw)
      // Aperçu : seulement sur media*.giphy.com (filtré aussi par le serveur).
      if (gif && typeof raw.preview?.url === 'string' && /^https:\/\/media[0-9]?\.giphy\.com\//.test(raw.preview.url)) {
        items.push({ ...gif, title: gif.title.slice(0, 120), preview: raw.preview })
      }
    }
    return { items, next: typeof data?.next === 'number' ? data.next : null }
  },

  /** Ajoute ou retire ma réaction ; renvoie les réactions du message. */
  toggleReaction: async (messageId: string, emoji: string) => toReactions(await rpc<unknown>('toggle_group_reaction', { message: messageId, emoji })),
  /** Réactions à jour de quelques messages d'un groupe (après un événement temps réel). */
  async reactionsFor(groupId: string, messageIds: string[]): Promise<Record<string, GroupReaction[]>> {
    const rows = await rpc<{ message_id: string; reactions: unknown }[]>('group_message_reactions', { conv: groupId, message_ids: messageIds })
    return Object.fromEntries((rows ?? []).map((row) => [row.message_id, toReactions(row.reactions)]))
  },

  /** Stickers favoris (plus récents d'abord). */
  stickerFavorites: async () => (await rpc<string[] | null>('my_sticker_favorites')) ?? [],
  /** Ajoute ou retire un favori ; renvoie la liste à jour. */
  setStickerFavorite: async (sticker: string, favorite: boolean) => (await rpc<string[] | null>('set_sticker_favorite', { sticker, favorite })) ?? [],

  /** Dépose une image de message dans le dossier du groupe ; renvoie son chemin. */
  async uploadMessageImage(groupId: string, image: PreparedImage): Promise<string> {
    const path = `${groupId}/m/${crypto.randomUUID()}.${image.ext}`
    const { error } = await supabase().storage.from(BUCKET).upload(path, image.blob, { contentType: image.mime, cacheControl: '31536000' })
    if (error) throw new Error(friendlyError(error))
    return path
  },
  markRead: (groupId: string) => rpc<void>('mark_group_read', { conv: groupId }),

  /**
   * Messages de tous mes groupes (nouveaux, modifiés, supprimés). La règle
   * RLS est vérifiée à chaque événement : seuls les membres les reçoivent.
   */
  subscribeMessages(
    userId: string,
    onRow: (kind: 'INSERT' | 'UPDATE', row: RawGroupMessage) => void,
    onStatus: (status: 'live' | 'offline') => void,
    onReaction?: (messageId: string, groupId: string | null) => void,
  ): () => void {
    const db = supabase()
    // Réaction ajoutée ou retirée : seul l'identifiant du message sert (un
    // retrait ne transporte que la clé primaire), le résumé est relu.
    const reaction = (row: Record<string, unknown> | undefined) => {
      if (onReaction && typeof row?.message_id === 'string') onReaction(row.message_id, typeof row.conversation_id === 'string' ? row.conversation_id : null)
    }
    const channel = db
      .channel(`group-messages:${userId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages' }, (payload) => onRow('INSERT', payload.new as RawGroupMessage))
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'chat_messages' }, (payload) => onRow('UPDATE', payload.new as RawGroupMessage))
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'message_reactions' }, (payload) => reaction(payload.new as Record<string, unknown>))
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'message_reactions' }, (payload) => reaction(payload.old as Record<string, unknown>))
      .subscribe((status) => onStatus(status === 'SUBSCRIBED' ? 'live' : 'offline'))
    return () => void db.removeChannel(channel)
  },

  /** Canal de saisie d'un groupe (membres seulement) : `send()` signale, `onTyping` reçoit. */
  typing(groupId: string, me: { id: string; username: string }, onTyping: (from: string, name: string, typing: boolean) => void) {
    const db = supabase()
    const channel = db.channel(`group-typing:${groupId}`, { config: { private: true, broadcast: { self: false } } })
    channel
      .on('broadcast', { event: 'typing' }, ({ payload }) => {
        const data = payload as { from?: unknown; name?: unknown; typing?: unknown }
        if (typeof data.from === 'string' && typeof data.name === 'string' && data.from !== me.id) onTyping(data.from, data.name.slice(0, 20), data.typing !== false)
      })
      .subscribe()
    return {
      send: (typing: boolean) => void channel.send({ type: 'broadcast', event: 'typing', payload: { from: me.id, name: me.username, typing } }).catch(() => {}),
      stop: () => void db.removeChannel(channel),
    }
  },

  leave: (groupId: string) => rpc<'left' | 'deleted'>('leave_group', { conv: groupId }),
  remove: (groupId: string) => rpc<void>('delete_group', { conv: groupId }),

  mediaUrls,
  forgetUrl,

  /** Envoie l'image du groupe (carré 256 px WebP, sans métadonnées) et renvoie son chemin. */
  async uploadAvatar(groupId: string, file: File): Promise<string> {
    const blob = await squareAvatar(file)
    const path = `${groupId}/group/${Date.now()}.webp`
    const { error } = await supabase().storage.from(BUCKET).upload(path, blob, { contentType: 'image/webp' })
    if (error) throw new Error(friendlyError(error))
    return path
  },

  /** Retire des images du groupe (sans erreur si elles n'existent plus). */
  async removeFiles(paths: string[]) {
    if (paths.length === 0) return
    for (const path of paths) signed.delete(path)
    await supabase().storage.from(BUCKET).remove(paths)
  },

  /** Tous les fichiers du groupe : son image et celles des messages (avant sa suppression). */
  async groupFiles(groupId: string): Promise<string[]> {
    const paths: string[] = []
    for (const folder of ['group', 'm']) {
      for (let offset = 0; offset < 20_000; offset += 1000) {
        const { data } = await supabase().storage.from(BUCKET).list(`${groupId}/${folder}`, { limit: 1000, offset })
        for (const item of data ?? []) paths.push(`${groupId}/${folder}/${item.name}`)
        if (!data || data.length < 1000) break
      }
    }
    return paths
  },

  /** Groupes, membres et invitations : `onChange` à chaque modification. */
  subscribe(
    userId: string,
    onChange: (event: { table: string; kind: 'INSERT' | 'UPDATE' | 'DELETE'; row: Record<string, unknown> }) => void,
    onStatus: (status: 'live' | 'offline') => void,
  ): () => void {
    const db = supabase()
    let channel: RealtimeChannel = db.channel(`groups:${userId}`)
    for (const table of ['conversations', 'conversation_members', 'group_invitations']) {
      channel = channel.on('postgres_changes', { event: '*', schema: 'public', table }, (payload) =>
        onChange({
          table,
          kind: payload.eventType,
          row: (payload.eventType === 'DELETE' ? payload.old : payload.new) as Record<string, unknown>,
        }),
      )
    }
    channel.subscribe((status) => onStatus(status === 'SUBSCRIBED' ? 'live' : 'offline'))
    return () => void db.removeChannel(channel)
  },
}
