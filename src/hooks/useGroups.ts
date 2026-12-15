import { useSyncExternalStore } from 'react'
import { friendlyError, friendsConfigured, type FriendEntry } from '../services/friendsService'
import {
  groupService,
  isGroupMuted,
  replyPreviewOf,
  validGif,
  type ChatGroup,
  type GroupInvitation,
  type GroupMember,
  type GroupMessage,
  type GroupPendingInvite,
  type GroupRole,
  type InviteResult,
  type GroupGif,
  type GroupReaction,
  type PreparedImage,
  type RawGroupMessage,
} from '../services/groupService'
import { isQuickMenuWindow } from '../services/quickMenuService'
import { notifySocial } from '../social/socialNotifications'
import { friendsActions } from './useFriends'
import { stickerById } from '../social/stickers'

/**
 * Conversations (groupes et conversations privées) : état partagé (liste,
 * invitations reçues, détail et messages de la conversation ouverte), tenu
 * à jour en temps réel. Une conversation privée est un « groupe » de type
 * 'direct' avec un ami (`partner`) : mêmes messages, mêmes fonctions.
 *
 * - Groupes, membres, invitations : chaque événement déclenche une
 *   relecture par les fonctions SQL.
 * - Messages : un seul abonnement pour tous mes groupes ; un message texte
 *   reçu s'ajoute sans requête (auteur connu par la liste des membres),
 *   met à jour l'aperçu et le compteur de non lus du groupe.
 * - Envoi : affiché aussitôt (« Envoi… »), confirmé par le serveur ;
 *   échec réseau → nouvel essai à la reconnexion, sans doublon.
 */
export type GroupDetails = {
  members: GroupMember[]
  pending: GroupPendingInvite[]
  loading: boolean
  error: string | null
}

export type GroupThread = {
  messages: GroupMessage[]
  /** Des messages plus anciens restent à charger. */
  hasMore: boolean
  loading: boolean
  error: string | null
  /** Lu jusqu'ici à l'ouverture : séparateur « Nouveaux messages » (`null` : aucun). */
  readMarker: string | null
}

export type GroupsState = {
  userId: string | null
  groups: ChatGroup[]
  invitations: GroupInvitation[]
  /** Liens signés des images de groupe, par chemin. */
  images: Record<string, string>
  loaded: boolean
  details: Record<string, GroupDetails>
  threads: Record<string, GroupThread>
  /** Conversation ouverte dans Social › Messages. */
  activeId: string | null
  /** Connexion temps réel des messages : `offline` tant qu'elle n'est pas (r)établie. */
  connection: 'connecting' | 'live' | 'offline'
  error: string | null
}

let state: GroupsState = {
  userId: null,
  groups: [],
  invitations: [],
  images: {},
  loaded: false,
  details: {},
  threads: {},
  activeId: null,
  connection: 'connecting',
  error: null,
}
const listeners = new Set<() => void>()
const set = (patch: Partial<GroupsState>) => {
  state = { ...state, ...patch }
  listeners.forEach((listener) => listener())
}
const setDetails = (groupId: string, patch: Partial<GroupDetails>) => {
  const current = state.details[groupId] ?? { members: [], pending: [], loading: false, error: null }
  set({ details: { ...state.details, [groupId]: { ...current, ...patch } } })
}
const setThread = (groupId: string, patch: Partial<GroupThread>) => {
  const current = state.threads[groupId] ?? { messages: [], hasMore: true, loading: false, error: null, readMarker: null }
  set({ threads: { ...state.threads, [groupId]: { ...current, ...patch } } })
}
const setGroup = (groupId: string, update: (group: ChatGroup) => ChatGroup) =>
  set({ groups: state.groups.map((group) => (group.id === groupId ? update(group) : group)) })

const PAGE = 50
const order = (a: GroupMessage, b: GroupMessage) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
/** Ajoute ou remplace des messages (par identifiant), dans l'ordre. */
function merge(messages: GroupMessage[], incoming: GroupMessage[]) {
  const byId = new Map(messages.map((message) => [message.id, message]))
  for (const message of incoming) byId.set(message.id, message)
  return [...byId.values()].sort(order)
}
/** Liens signés des images des messages (ceux qui manquent, en un appel). */
async function resolveImages(messages: GroupMessage[], force = false) {
  const paths = messages.flatMap((message) => message.attachments.map((item) => item.path)).filter((path) => path && (force || !state.images[path]))
  if (paths.length === 0) return
  const urls = await groupService.mediaUrls(paths).catch(() => ({}))
  if (Object.keys(urls).length > 0) set({ images: { ...state.images, ...urls } })
}

const confirmed = (messages: GroupMessage[]) => messages.filter((message) => !message.pending && !message.failed)
const byActivity = (a: ChatGroup, b: ChatGroup) => b.lastActivityAt.localeCompare(a.lastActivityAt)

/** La page des messages est affichée (fenêtre active, section Messages). */
let viewing = false
const isSeen = (groupId: string) =>
  viewing && state.activeId === groupId && document.visibilityState === 'visible' && document.hasFocus()

/* ---------------- Chargement ---------------- */

/** Invitations déjà connues : seules les nouvelles sont notifiées. */
let knownInvitations: Set<string> | null = null

async function load() {
  const userId = state.userId
  if (!userId) return
  try {
    const [groups, invitations] = await Promise.all([groupService.groups(), groupService.invitations()])
    if (state.userId !== userId) return
    const paths = [...groups, ...invitations].map((item) => item.avatarPath).filter((path): path is string => Boolean(path))
    const images = paths.length > 0 ? await groupService.mediaUrls(paths).catch(() => ({})) : {}
    if (state.userId !== userId) return
    const activeGone = state.activeId && !groups.some((group) => group.id === state.activeId)
    notifyMembership(groups)
    // Groupe affiché : ses messages restent lus.
    const shown = groups.map((group) => (isSeen(group.id) && group.unread > 0 ? { ...group, unread: 0 } : group))
    set({ groups: shown, invitations, images: { ...state.images, ...images }, loaded: true, error: null, ...(activeGone ? { activeId: null } : {}) })
    for (const group of groups) if (group.unread > 0 && isSeen(group.id)) void markRead(group.id)
    notifyInvitations(invitations)
  } catch (error) {
    set({ loaded: true, error: friendlyError(error) })
  }
}

async function loadDetails(groupId: string) {
  setDetails(groupId, { loading: true, error: null })
  try {
    const direct = state.groups.find((group) => group.id === groupId)?.kind === 'direct'
    const [members, pending] = await Promise.all([groupService.members(groupId), direct ? [] : groupService.pending(groupId)])
    setDetails(groupId, { members, pending, loading: false })
  } catch (error) {
    setDetails(groupId, { loading: false, error: friendlyError(error) })
  }
}

async function loadLatestMessages(groupId: string) {
  setThread(groupId, { loading: true, error: null })
  try {
    const page = await groupService.messages(groupId, undefined, PAGE)
    void resolveImages(page)
    const thread = state.threads[groupId]
    // Pages plus anciennes déjà chargées, envois en cours ou échoués : gardés.
    const keepOlder = Boolean(thread && confirmed(thread.messages).length > 0)
    setThread(groupId, {
      messages: merge(thread?.messages ?? [], page),
      hasMore: keepOlder ? thread!.hasMore : page.length === PAGE,
      loading: false,
    })
  } catch (error) {
    setThread(groupId, { loading: false, error: friendlyError(error) })
  }
}

async function loadOlderMessages(groupId: string) {
  const thread = state.threads[groupId]
  if (!thread || thread.loading || !thread.hasMore) return
  const oldest = confirmed(thread.messages)[0]
  setThread(groupId, { loading: true, error: null })
  try {
    const page = await groupService.messages(groupId, oldest, PAGE)
    void resolveImages(page)
    setThread(groupId, { messages: merge(state.threads[groupId]?.messages ?? [], page), hasMore: page.length === PAGE, loading: false })
  } catch (error) {
    setThread(groupId, { loading: false, error: friendlyError(error) })
  }
}

async function markRead(groupId: string) {
  setGroup(groupId, (group) => ({ ...group, unread: 0 }))
  await groupService.markRead(groupId).catch(() => {})
}

/* ---------------- Notifications ---------------- */

function notifyInvitations(invitations: GroupInvitation[]) {
  const ids = new Set(invitations.map((invitation) => invitation.id))
  const previous = knownInvitations
  knownInvitations = ids
  // Premier chargement : rien de nouveau à signaler.
  if (!previous || isQuickMenuWindow) return
  for (const invitation of invitations) {
    if (previous.has(invitation.id)) continue
    notifySocial('group', {
      title: `${invitation.inviter.username} vous invite dans un groupe`,
      body: `« ${invitation.name} » · ${invitation.memberCount} membre${invitation.memberCount > 1 ? 's' : ''}`,
      target: 'messages',
      dedupe: `invite:${invitation.id}`,
      avatarUrl: invitation.inviter.avatarUrl,
    })
  }
}

/** Groupes déjà connus et mon rôle : retrait et nomination sont signalés. */
let knownGroups: Map<string, { name: string; role: GroupRole }> | null = null
/** Groupes quittés ou supprimés par moi : pas de « vous avez été retiré ». */
const leaving = new Set<string>()

function notifyMembership(groups: ChatGroup[]) {
  const previous = knownGroups
  knownGroups = new Map(groups.filter((group) => group.kind === 'group').map((group) => [group.id, { name: group.name, role: group.myRole }]))
  if (!previous || isQuickMenuWindow) return
  for (const [id, before] of previous) {
    const now = knownGroups.get(id)
    if (!now && !leaving.has(id)) {
      notifySocial('group', {
        title: `Vous ne faites plus partie de « ${before.name} »`,
        body: 'Un administrateur vous a retiré du groupe, ou le groupe a été supprimé.',
        target: 'messages',
        dedupe: `removed:${id}:${Date.now()}`,
      })
    } else if (now && before.role === 'member' && now.role === 'admin') {
      notifySocial('group', {
        title: `Vous êtes administrateur de « ${now.name} »`,
        body: 'Vous pouvez inviter, retirer des membres et modifier le groupe.',
        target: `groups/${id}`,
        dedupe: `promoted:${id}:${Date.now()}`,
      })
    }
  }
  for (const id of leaving) if (!knownGroups.has(id)) leaving.delete(id)
}

/** Texte d'un message, ou ce qui a été envoyé (sticker, GIF, image). */
export const messageText = (message: Pick<GroupMessage, 'body' | 'sticker' | 'gif' | 'attachments'>) =>
  message.body ||
  (message.sticker
    ? `Sticker « ${stickerById(message.sticker)?.label ?? '…'} »`
    : message.gif
      ? 'GIF'
      : message.attachments.length > 1
        ? `📷 ${message.attachments.length} images`
        : '📷 Image')

/** Aperçu du dernier message d'une conversation (liste, menu rapide). */
export const previewText = (last: NonNullable<ChatGroup['last']>) =>
  last.body ||
  (last.sticker ? `Sticker « ${stickerById(last.sticker)?.label ?? '…'} »` : last.gif ? 'GIF' : last.images > 1 ? `📷 ${last.images} images` : '📷 Image')

/** Un groupe très actif ne notifie qu'une fois toutes les 30 s. */
const lastMessageNotice = new Map<string, number>()
function notifyMessage(group: ChatGroup, message: Pick<GroupMessage, 'id' | 'body' | 'sticker' | 'gif' | 'attachments'> & { sender?: GroupMessage['sender'] }) {
  if (isQuickMenuWindow || isGroupMuted(group)) return
  if (group.kind === 'direct') {
    if (group.unread !== 1 || !group.partner) return
    const text = messageText(message)
    notifySocial('message', {
      title: `${group.partner.username} vous a écrit`,
      body: text.length > 140 ? `${text.slice(0, 140)}…` : text,
      target: `messages/${group.partner.id}`,
      dedupe: `${group.partner.id}:${message.id}`,
      avatarUrl: group.partner.avatarUrl,
    })
    return
  }
  const now = Date.now()
  if (now - (lastMessageNotice.get(group.id) ?? 0) < 30_000) return
  lastMessageNotice.set(group.id, now)
  const text = messageText(message)
  const unread = group.unread
  notifySocial('group', {
    title: unread > 1 ? `${unread} nouveaux messages dans « ${group.name} »` : `Nouveau message dans « ${group.name} »`,
    body: `${message.sender?.username ?? 'Un membre'} : ${text.length > 120 ? `${text.slice(0, 120)}…` : text}`,
    target: `groups/${group.id}`,
    dedupe: `message:${group.id}:${message.id}`,
    avatarUrl: message.sender?.avatarUrl ?? null,
  })
}

/* ---------------- Temps réel ---------------- */

let reloadTimer: ReturnType<typeof setTimeout> | undefined
/** Plusieurs événements d'affilée (création + invitations) : une relecture. */
function scheduleReload() {
  clearTimeout(reloadTimer)
  reloadTimer = setTimeout(() => {
    void load()
    if (state.activeId && state.details[state.activeId]) void loadDetails(state.activeId)
  }, 200)
}

const threadTimers = new Map<string, ReturnType<typeof setTimeout>>()
/** Relecture de la dernière page d'un fil (message système, auteur inconnu). */
function scheduleThreadReload(groupId: string) {
  clearTimeout(threadTimers.get(groupId))
  threadTimers.set(groupId, setTimeout(() => void loadLatestMessages(groupId), 150))
}

function onEvent(event: { table: string; kind: 'INSERT' | 'UPDATE' | 'DELETE'; row: Record<string, unknown> }) {
  const me = state.userId
  // Mon invitation acceptée par un ami : il a rejoint le groupe.
  if (event.table === 'group_invitations' && event.kind === 'UPDATE' && event.row.inviter === me && event.row.status === 'accepted' && !isQuickMenuWindow) {
    const group = state.groups.find((item) => item.id === event.row.conversation_id)
    const friend = friendsActions.current().friends.find((item) => item.id === event.row.invitee)
    if (group && friend) {
      notifySocial('group', {
        title: `${friend.username} a rejoint « ${group.name} »`,
        body: 'Invitation acceptée',
        target: `groups/${group.id}`,
        dedupe: `joined:${String(event.row.id)}`,
        avatarUrl: friend.avatarUrl,
      })
    }
  }
  scheduleReload()
}

/* ---------------- Réactions ---------------- */

/** Messages dont les réactions ont changé, relus par groupe (rafales regroupées). */
const reactionQueue = new Map<string, Set<string>>()
let reactionTimer: ReturnType<typeof setTimeout> | undefined

function setReactions(groupId: string, messageId: string, reactions: GroupReaction[]) {
  const thread = state.threads[groupId]
  if (!thread?.messages.some((message) => message.id === messageId)) return
  setThread(groupId, { messages: thread.messages.map((message) => (message.id === messageId ? { ...message, reactions } : message)) })
}

function onReactionEvent(messageId: string, groupId: string | null) {
  // Groupe inconnu (retrait : seule la clé arrive) : celui du fil qui contient le message.
  const owner = groupId ?? Object.keys(state.threads).find((id) => state.threads[id].messages.some((message) => message.id === messageId))
  if (!owner || !state.threads[owner]?.messages.some((message) => message.id === messageId)) return
  const queue = reactionQueue.get(owner) ?? new Set<string>()
  queue.add(messageId)
  reactionQueue.set(owner, queue)
  clearTimeout(reactionTimer)
  reactionTimer = setTimeout(() => {
    const batches = [...reactionQueue.entries()]
    reactionQueue.clear()
    for (const [group, ids] of batches) {
      void groupService
        .reactionsFor(group, [...ids])
        .then((found) => {
          for (const id of ids) setReactions(group, id, found[id] ?? [])
        })
        .catch(() => {})
    }
  }, 150)
}

/** Ma réaction appliquée tout de suite (compteur, « mine », mon pseudo). */
function toggledLocally(reactions: GroupReaction[], emoji: string, myName: string): GroupReaction[] {
  const existing = reactions.find((item) => item.emoji === emoji)
  if (!existing) return [...reactions, { emoji, count: 1, mine: true, users: [myName] }]
  if (existing.mine) {
    return existing.count <= 1
      ? reactions.filter((item) => item.emoji !== emoji)
      : reactions.map((item) => (item.emoji === emoji ? { ...item, count: item.count - 1, mine: false, users: item.users.filter((name) => name !== myName) } : item))
  }
  return reactions.map((item) => (item.emoji === emoji ? { ...item, count: item.count + 1, mine: true, users: [...item.users, myName] } : item))
}

/** Auteur d'un message reçu : moi, ou un membre déjà connu. */
function senderOf(groupId: string, senderId: string | null): GroupMessage['sender'] | undefined {
  if (!senderId) return null
  const me = friendsActions.current().me
  if (me && senderId === me.id) return { username: me.username, avatarUrl: me.avatarUrl }
  const member = state.details[groupId]?.members.find((item) => item.id === senderId)
  if (member) return { username: member.username, avatarUrl: member.avatarUrl }
  const partner = state.groups.find((item) => item.id === groupId)?.partner
  return partner && partner.id === senderId ? { username: partner.username, avatarUrl: partner.avatarUrl } : undefined
}

function onMessageRow(kind: 'INSERT' | 'UPDATE', row: RawGroupMessage) {
  const groupId = row.conversation_id
  const group = state.groups.find((item) => item.id === groupId)
  if (!group) {
    // Conversation encore inconnue (premier message d'un ami, groupe rejoint) :
    // liste relue ; un message privé reçu est signalé.
    if (kind === 'INSERT' && row.kind === 'text' && row.sender && row.sender !== state.userId) {
      void load().then(() => {
        const found = state.groups.find((item) => item.id === groupId)
        if (found?.kind === 'direct' && !isSeen(groupId)) {
          notifyMessage(found, {
            body: row.body,
            sticker: row.sticker ?? null,
            gif: validGif(row.gif),
            attachments: Array.from({ length: row.attachment_count ?? 0 }, (_, index) => ({ id: String(index), path: '', mime: '', width: 1, height: 1, bytes: 0 })),
            id: row.id,
          })
        }
      })
    } else {
      scheduleReload()
    }
    return
  }
  const thread = state.threads[groupId]

  if (kind === 'UPDATE') {
    // Modification ou suppression : le texte change, l'auteur et la place restent.
    if (thread?.messages.some((message) => message.id === row.id)) {
      setThread(groupId, {
        messages: thread.messages.map((message) =>
          message.id === row.id ? { ...message, body: row.deleted_at ? null : row.body, editedAt: row.edited_at, deletedAt: row.deleted_at, attachments: row.deleted_at ? [] : message.attachments, gif: row.deleted_at ? null : message.gif, sticker: row.deleted_at ? null : message.sticker, reactions: row.deleted_at ? [] : message.reactions, reply: row.deleted_at ? null : message.reply } : message,
        ),
      })
    }
    // Réponses à ce message : l'extrait suit la modification ou la suppression.
    const current = state.threads[groupId]
    if (current?.messages.some((message) => message.reply?.id === row.id)) {
      setThread(groupId, {
        messages: current.messages.map((message) =>
          message.reply?.id === row.id
            ? { ...message, reply: row.deleted_at ? { ...message.reply, body: null, images: 0, gif: false, sticker: null, deleted: true } : { ...message.reply, body: row.body?.slice(0, 140) ?? null } }
            : message,
        ),
      })
    }
    if (group.last?.id === row.id) {
      if (row.deleted_at) scheduleReload()
      else if (row.body) setGroup(groupId, (item) => ({ ...item, last: item.last && { ...item.last, body: row.body! } }))
    }
    return
  }

  if (row.kind === 'system') {
    if (thread) scheduleThreadReload(groupId)
    setGroup(groupId, (item) => ({ ...item, lastActivityAt: row.created_at }))
    set({ groups: [...state.groups].sort(byActivity) })
    return
  }

  const sender = senderOf(groupId, row.sender)
  const message: GroupMessage = {
    id: row.id,
    groupId,
    senderId: row.sender,
    sender: sender ?? null,
    kind: 'text',
    body: row.body,
    system: null,
    actorName: null,
    targetName: null,
    createdAt: row.created_at,
    editedAt: row.edited_at,
    deletedAt: row.deleted_at,
    attachments: [],
    gif: validGif(row.gif),
    sticker: row.sticker ?? null,
    reactions: [],
    reply: null,
  }
  const images = row.attachment_count ?? 0
  // Réponse : extrait pris du message cité s'il est déjà chargé.
  const quoted = row.reply_to ? thread?.messages.find((item) => item.id === row.reply_to) : undefined
  if (quoted) message.reply = replyPreviewOf(quoted)
  if (thread) {
    // Images (métadonnées dans leur propre table) ou message cité absent : relus.
    if (sender === undefined || images > 0 || (row.reply_to && !quoted)) scheduleThreadReload(groupId)
    else setThread(groupId, { messages: merge(thread.messages, [message]) })
  }
  const me = state.userId
  const fromOther = row.sender !== me
  const seen = isSeen(groupId)
  const alreadyCounted = group.last?.id === row.id
  const updated: ChatGroup = {
    ...group,
    lastActivityAt: row.created_at > group.lastActivityAt ? row.created_at : group.lastActivityAt,
    last: !group.last || group.last.at <= row.created_at
      ? { id: row.id, body: row.body ?? '', images, gif: Boolean(message.gif), sticker: message.sticker, senderName: sender?.username ?? null, fromMe: !fromOther, at: row.created_at }
      : group.last,
    unread: group.unread + (fromOther && !seen && !alreadyCounted ? 1 : 0),
    // Comme sur le serveur : un message d'un autre sort le groupe des archives (sauf sourdine).
    archivedAt: fromOther && !isGroupMuted(group) ? null : group.archivedAt,
  }
  set({ groups: state.groups.map((item) => (item.id === groupId ? updated : item)).sort(byActivity) })
  if (fromOther && seen) void markRead(groupId)
  else if (fromOther && !alreadyCounted) notifyMessage(updated, message)
}

/* ---------------- Envoi ---------------- */

/** Images préparées des messages en cours d'envoi (gardées pour un nouvel essai). */
const outgoing = new Map<string, PreparedImage[]>()

function patchMessage(groupId: string, messageId: string, update: (message: GroupMessage) => GroupMessage) {
  const thread = state.threads[groupId]
  if (thread) setThread(groupId, { messages: thread.messages.map((item) => (item.id === messageId ? update(item) : item)) })
}

function releaseLocal(message: GroupMessage | undefined) {
  for (const item of message?.attachments ?? []) if (item.localUrl) URL.revokeObjectURL(item.localUrl)
}

async function deliver(groupId: string, message: GroupMessage) {
  try {
    // Images d'abord (celles déjà déposées lors d'un essai précédent ne sont pas renvoyées).
    const prepared = outgoing.get(message.id) ?? []
    const attachments = [...message.attachments]
    for (let index = 0; index < attachments.length; index++) {
      if (attachments[index].path) continue
      const image = prepared[index]
      if (!image) throw new Error('Image introuvable : retirez ce message et renvoyez-la.')
      const path = await groupService.uploadMessageImage(groupId, image)
      attachments[index] = { ...attachments[index], path }
      patchMessage(groupId, message.id, (item) => ({ ...item, attachments: item.attachments.map((a, i) => (i === index ? { ...a, path } : a)) }))
    }
    const saved = await groupService.send(
      groupId,
      message.body ?? '',
      message.id,
      attachments.map((item) => ({ path: item.path, width: item.width, height: item.height })),
      message.gif,
      message.sticker,
      message.reply?.id ?? null,
    )
    if (saved.attachments.length > 0) await resolveImages([saved])
    const local = state.threads[groupId]?.messages.find((item) => item.id === message.id)
    releaseLocal(local)
    outgoing.delete(message.id)
    const thread = state.threads[groupId]
    if (thread) setThread(groupId, { messages: merge(thread.messages, [saved]) })
    setGroup(groupId, (group) => ({
      ...group,
      lastActivityAt: saved.createdAt > group.lastActivityAt ? saved.createdAt : group.lastActivityAt,
      last: !group.last || group.last.at <= saved.createdAt ? { id: saved.id, body: saved.body ?? '', images: saved.attachments.length, gif: Boolean(saved.gif), sticker: saved.sticker, senderName: saved.sender?.username ?? null, fromMe: true, at: saved.createdAt } : group.last,
    }))
    set({ groups: [...state.groups].sort(byActivity) })
  } catch (error) {
    const reason = friendlyError(error)
    const retryable = !navigator.onLine || /injoignable|patientez/i.test(reason)
    const thread = state.threads[groupId]
    if (thread) {
      setThread(groupId, {
        messages: thread.messages.map((item) => (item.id === message.id ? { ...item, pending: false, failed: { reason, retryable } } : item)),
      })
    }
  }
}

/* ---------------- Cycle de vie ---------------- */

let stopLive: (() => void) | null = null
let started = false

function startFor(userId: string | null) {
  if (userId === state.userId) return
  stopLive?.()
  stopLive = null
  knownInvitations = null
  knownGroups = null
  leaving.clear()
  lastMessageNotice.clear()
  set({ userId, groups: [], invitations: [], images: {}, loaded: false, details: {}, threads: {}, activeId: null, connection: 'connecting', error: null })
  if (!userId) return
  void load()

  const resync = () => {
    scheduleReload()
    for (const groupId of Object.keys(state.threads)) scheduleThreadReload(groupId)
    // Envois interrompus par la coupure : nouvel essai (sans doublon côté serveur).
    for (const [groupId, thread] of Object.entries(state.threads)) {
      for (const message of thread.messages) if (message.failed?.retryable) groupActions.retry(groupId, message.id)
    }
  }
  let groupsLive = false
  let messagesLive = false
  const stopGroups = groupService.subscribe(userId, onEvent, (status) => {
    if (status === 'live') {
      if (groupsLive) resync()
      groupsLive = true
    }
  })
  const stopMessages = groupService.subscribeMessages(
    userId,
    onMessageRow,
    (status) => {
      if (status === 'live') {
        // Reconnexion : messages arrivés pendant la coupure relus.
        if (messagesLive) resync()
        messagesLive = true
      }
      if (state.connection !== status) set({ connection: status })
    },
    onReactionEvent,
  )
  const onOnline = () => resync()
  const onFocus = () => {
    const active = state.activeId && state.groups.find((group) => group.id === state.activeId)
    if (active && active.unread > 0 && isSeen(active.id)) void markRead(active.id)
  }
  window.addEventListener('online', onOnline)
  window.addEventListener('focus', onFocus)
  document.addEventListener('visibilitychange', onFocus)
  stopLive = () => {
    stopGroups()
    stopMessages()
    window.removeEventListener('online', onOnline)
    window.removeEventListener('focus', onFocus)
    document.removeEventListener('visibilitychange', onFocus)
  }
}

function start() {
  if (started || !friendsConfigured) return
  started = true
  startFor(friendsActions.current().userId)
  friendsActions.subscribe(() => startFor(friendsActions.current().userId))
}

function subscribe(listener: () => void) {
  start()
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useGroups(): GroupsState {
  return useSyncExternalStore(subscribe, () => state)
}

/** Image d'un groupe (lien signé), `null` : initiales. */
export const groupImage = (groups: GroupsState, path: string | null) => (path ? (groups.images[path] ?? null) : null)

/** Non lus comptés dans les badges : ni sourdine, ni archives. */
export const countedUnread = (group: ChatGroup) => (isGroupMuted(group) || group.archivedAt ? 0 : group.unread)

/** Messages de groupe non lus comptés dans les badges (conversations privées : `unreadTotal` de useChat). */
export const groupUnreadTotal = (groups: GroupsState) =>
  groups.groups.reduce((sum, group) => sum + (group.kind === 'group' ? countedUnread(group) : 0), 0)

/**
 * L'ami d'une conversation privée, à jour : amitié et statut pris dans la
 * liste d'amis en direct (la liste des conversations peut dater un peu).
 */
export function livePartner(group: ChatGroup, friends: FriendEntry[]) {
  const partner = group.partner
  if (group.kind !== 'direct' || !partner) return null
  const friend = friends.find((item) => item.id === partner.id)
  return { ...partner, isFriend: Boolean(friend), status: friend?.status ?? partner.status }
}

/** Conversation privée avec cet ami, s'il y en a une. */
export const directWith = (groups: GroupsState, friendId: string) =>
  groups.groups.find((group) => group.kind === 'direct' && group.partner?.id === friendId)

/** Ouvertures de conversations privées en cours (une seule requête par ami). */
const openingDirect = new Map<string, Promise<string>>()

/* ---------------- Actions ---------------- */

/** Image choisie : envoyée, puis enregistrée ; l'ancienne est retirée. */
async function applyAvatar(groupId: string, name: string, file: File | null, previous: string | null) {
  const path = file ? await groupService.uploadAvatar(groupId, file) : null
  try {
    await groupService.update(groupId, name, path)
  } catch (error) {
    if (path) await groupService.removeFiles([path]).catch(() => {})
    throw error
  }
  if (previous && previous !== path) await groupService.removeFiles([previous]).catch(() => {})
}

/**
 * Avant la suppression d'un groupe : ses images sont retirées tant que
 * l'administrateur en a encore le droit (après, le stockage les refuse).
 * L'image est d'abord détachée : si la suppression échoue ensuite, le groupe
 * reste simplement sans image.
 */
async function clearImages(group: ChatGroup) {
  const files = await groupService.groupFiles(group.id).catch(() => [] as string[])
  if (files.length === 0) return
  if (group.avatarPath) await groupService.update(group.id, group.name, null).catch(() => {})
  await groupService.removeFiles(files).catch(() => {})
}

export const groupActions = {
  open(groupId: string | null) {
    start()
    set({ activeId: groupId })
    if (!groupId) return
    const group = state.groups.find((item) => item.id === groupId)
    // Séparateur « Nouveaux messages » : là où la lecture s'était arrêtée.
    setThread(groupId, { readMarker: group && group.unread > 0 ? group.lastReadAt : null })
    void loadDetails(groupId)
    void loadLatestMessages(groupId)
    if (group && group.unread > 0 && isSeen(groupId)) void markRead(groupId)
  },
  /** Identifiant de la conversation privée avec cet ami (créée au besoin, amis seulement). */
  async ensureDirect(friendId: string): Promise<string> {
    start()
    const existing = directWith(state, friendId)
    if (existing) return existing.id
    let pending = openingDirect.get(friendId)
    if (!pending) {
      pending = groupService
        .openDirect(friendId)
        .then(async (id) => {
          if (!state.groups.some((group) => group.id === id)) await load()
          return id
        })
        .finally(() => openingDirect.delete(friendId))
      openingDirect.set(friendId, pending)
    }
    return pending
  },
  /** Ouvre la conversation privée avec cet ami (créée au besoin). */
  async openDirect(friendId: string) {
    const existing = directWith(state, friendId)
    if (existing) {
      groupActions.open(existing.id)
      return
    }
    try {
      groupActions.open(await groupActions.ensureDirect(friendId))
    } catch (error) {
      set({ error: friendlyError(error) })
    }
  },
  /** La section Messages est affichée (`false` : quittée). */
  setViewing(value: boolean) {
    viewing = value
    const active = value && state.activeId ? state.groups.find((group) => group.id === state.activeId) : undefined
    if (active && active.unread > 0 && isSeen(active.id)) void markRead(active.id)
  },
  reload: () => scheduleReload(),
  /** Relit la dernière page d'un fil déjà ouvert. */
  reloadThread: (groupId: string) => {
    if (state.threads[groupId]) scheduleThreadReload(groupId)
  },
  /** Fil d'un groupe tel qu'il est maintenant (hors rendu). */
  thread: (groupId: string) => state.threads[groupId],
  loadDetails,
  loadOlderMessages,

  /**
   * Texte et/ou images (déjà préparées), ou un GIF ou un sticker seul ;
   * affiché aussitôt, envoyé ensuite.
   */
  send(groupId: string, text: string, images: PreparedImage[] = [], gif: GroupGif | null = null, sticker: string | null = null, replyTo: GroupMessage | null = null) {
    if (sticker) gif = null
    const body = gif || sticker ? '' : text.trim()
    const me = friendsActions.current().me
    if ((!body && images.length === 0 && !gif && !sticker) || !me) return
    if (gif || sticker) images = []
    const message: GroupMessage = {
      id: crypto.randomUUID(),
      groupId,
      senderId: me.id,
      sender: { username: me.username, avatarUrl: me.avatarUrl },
      kind: 'text',
      body,
      system: null,
      actorName: null,
      targetName: null,
      createdAt: new Date().toISOString(),
      editedAt: null,
      deletedAt: null,
      attachments: images.map((image) => ({
        id: crypto.randomUUID(),
        path: '',
        mime: image.mime,
        width: image.width,
        height: image.height,
        bytes: image.blob.size,
        localUrl: URL.createObjectURL(image.blob),
      })),
      gif,
      sticker,
      reactions: [],
      reply: replyTo ? replyPreviewOf(replyTo) : null,
      pending: true,
    }
    if (images.length > 0) outgoing.set(message.id, images)
    setThread(groupId, { messages: merge(state.threads[groupId]?.messages ?? [], [message]), readMarker: null })
    void deliver(groupId, message)
  },
  retry(groupId: string, messageId: string) {
    const thread = state.threads[groupId]
    const message = thread?.messages.find((item) => item.id === messageId)
    if (!thread || !message?.failed) return
    setThread(groupId, { messages: thread.messages.map((item) => (item.id === messageId ? { ...item, pending: true, failed: undefined } : item)) })
    void deliver(groupId, { ...message, pending: true, failed: undefined })
  },
  discard(groupId: string, messageId: string) {
    const thread = state.threads[groupId]
    const message = thread?.messages.find((item) => item.id === messageId)
    // Images déjà déposées pour ce message jamais envoyé : effacées.
    const uploaded = message?.attachments.map((item) => item.path).filter(Boolean) ?? []
    if (uploaded.length > 0) void groupService.removeFiles(uploaded).catch(() => {})
    releaseLocal(message)
    outgoing.delete(messageId)
    if (thread) setThread(groupId, { messages: thread.messages.filter((item) => item.id !== messageId) })
  },
  /** Ajoute ou retire ma réaction (affichée aussitôt, annulée si refusée). */
  async toggleReaction(groupId: string, messageId: string, emoji: string) {
    const message = state.threads[groupId]?.messages.find((item) => item.id === messageId)
    const me = friendsActions.current().me
    if (!message || !me || message.pending || message.failed || message.deletedAt) return
    const before = message.reactions
    setReactions(groupId, messageId, toggledLocally(before, emoji, me.username))
    try {
      setReactions(groupId, messageId, await groupService.toggleReaction(messageId, emoji))
    } catch (error) {
      setReactions(groupId, messageId, before)
      throw error
    }
  },
  /** Lien signé expiré (image qui ne s'affiche plus) : nouveau lien. */
  refreshImage(path: string) {
    groupService.forgetUrl(path)
    void groupService.mediaUrls([path]).then((urls) => {
      if (urls[path] && urls[path] !== state.images[path]) set({ images: { ...state.images, ...urls } })
    })
  },

  /** Modification de son message : affichée aussitôt, annulée si le serveur refuse. */
  async edit(groupId: string, messageId: string, text: string) {
    const body = text.trim()
    const thread = state.threads[groupId]
    const before = thread?.messages.find((item) => item.id === messageId)
    if (!thread || !before || !body || body === before.body) return
    const patch = (value: Partial<GroupMessage>) => {
      const current = state.threads[groupId]
      if (current) setThread(groupId, { messages: current.messages.map((item) => (item.id === messageId ? { ...item, ...value } : item)) })
    }
    patch({ body, editedAt: new Date().toISOString() })
    try {
      await groupService.edit(messageId, body)
    } catch (error) {
      patch({ body: before.body, editedAt: before.editedAt })
      throw error
    }
  },

  async deleteMessage(groupId: string, messageId: string) {
    const thread = state.threads[groupId]
    const before = thread?.messages.find((item) => item.id === messageId)
    if (!thread || !before) return
    const patch = (value: Partial<GroupMessage>) => {
      const current = state.threads[groupId]
      if (current) setThread(groupId, { messages: current.messages.map((item) => (item.id === messageId ? { ...item, ...value } : item)) })
    }
    patch({ body: null, deletedAt: new Date().toISOString(), attachments: [], gif: null, sticker: null, reactions: [] })
    try {
      const paths = await groupService.deleteMessage(messageId)
      // Images du message effacées du stockage (l'auteur en a le droit).
      if (paths.length > 0) void groupService.removeFiles(paths).catch(() => {})
      if (state.groups.find((group) => group.id === groupId)?.last?.id === messageId) scheduleReload()
    } catch (error) {
      patch({ body: before.body, deletedAt: before.deletedAt, attachments: before.attachments, gif: before.gif, sticker: before.sticker, reactions: before.reactions })
      throw error
    }
  },

  /** Crée le groupe, envoie les invitations, puis l'image si elle est choisie. */
  /** Notifications : 0 réactive, -1 jusqu'à réactivation, sinon minutes. */
  async mute(groupId: string, minutes: number) {
    const before = state.groups.find((group) => group.id === groupId)
    if (!before) return
    setGroup(groupId, (group) => ({ ...group, mutedUntil: minutes === 0 ? null : minutes < 0 ? 'infinity' : new Date(Date.now() + minutes * 60_000).toISOString() }))
    try {
      const until = await groupService.mute(groupId, minutes)
      setGroup(groupId, (group) => ({ ...group, mutedUntil: until }))
    } catch (error) {
      setGroup(groupId, (group) => ({ ...group, mutedUntil: before.mutedUntil }))
      throw error
    }
  },
  async pin(groupId: string, pinned: boolean) {
    const before = state.groups.find((group) => group.id === groupId)
    if (!before) return
    setGroup(groupId, (group) => ({ ...group, pinnedAt: pinned ? new Date().toISOString() : null, archivedAt: pinned ? null : group.archivedAt }))
    try {
      await groupService.pin(groupId, pinned)
    } catch (error) {
      setGroup(groupId, (group) => ({ ...group, pinnedAt: before.pinnedAt, archivedAt: before.archivedAt }))
      throw error
    }
  },
  async archive(groupId: string, archived: boolean) {
    const before = state.groups.find((group) => group.id === groupId)
    if (!before) return
    setGroup(groupId, (group) => ({ ...group, archivedAt: archived ? new Date().toISOString() : null, pinnedAt: archived ? null : group.pinnedAt }))
    try {
      await groupService.archive(groupId, archived)
    } catch (error) {
      setGroup(groupId, (group) => ({ ...group, archivedAt: before.archivedAt, pinnedAt: before.pinnedAt }))
      throw error
    }
  },

  async create(name: string, friendIds: string[], avatar: File | null): Promise<{ id: string; results: InviteResult[]; avatarError: string | null }> {
    const created = await groupService.create(name, friendIds)
    let avatarError: string | null = null
    if (avatar) {
      try {
        await applyAvatar(created.id, name, avatar, null)
      } catch (error) {
        avatarError = friendlyError(error)
      }
    }
    await load()
    groupActions.open(created.id)
    return { ...created, avatarError }
  },

  async invite(groupId: string, friendIds: string[]) {
    const results = await groupService.invite(groupId, friendIds)
    await Promise.all([load(), loadDetails(groupId)])
    return results
  },

  async cancelInvitation(groupId: string, invitationId: string) {
    await groupService.cancelInvitation(invitationId)
    await Promise.all([load(), loadDetails(groupId)])
  },

  /** Réponse à une invitation ; acceptée, le groupe s'ouvre. */
  async respond(invitationId: string, accept: boolean) {
    set({ invitations: state.invitations.filter((invitation) => invitation.id !== invitationId) })
    try {
      const groupId = await groupService.respond(invitationId, accept)
      await load()
      if (groupId) groupActions.open(groupId)
    } catch (error) {
      await load()
      throw error
    }
  },

  /** `avatar` : `undefined` garde l'image, `null` la retire, un fichier la remplace. */
  async update(groupId: string, name: string, avatar: File | null | undefined) {
    const group = state.groups.find((item) => item.id === groupId)
    if (!group) throw new Error(friendlyError('not_group_member'))
    if (avatar === undefined) await groupService.update(groupId, name, group.avatarPath)
    else await applyAvatar(groupId, name, avatar, group.avatarPath)
    await load()
  },

  async removeMember(groupId: string, memberId: string) {
    await groupService.removeMember(groupId, memberId)
    await Promise.all([load(), loadDetails(groupId)])
  },

  async setRole(groupId: string, memberId: string, role: GroupRole) {
    await groupService.setRole(groupId, memberId, role)
    await Promise.all([load(), loadDetails(groupId)])
  },

  async leave(groupId: string) {
    leaving.add(groupId)
    const group = state.groups.find((item) => item.id === groupId)
    // Dernier membre (donc administrateur) : le groupe disparaît, son image aussi.
    if (group && group.memberCount <= 1 && group.myRole === 'admin') await clearImages(group)
    const outcome = await groupService.leave(groupId).catch((error) => {
      leaving.delete(groupId)
      throw error
    })
    if (state.activeId === groupId) groupActions.open(null)
    await load()
    return outcome
  },

  async remove(groupId: string) {
    leaving.add(groupId)
    const group = state.groups.find((item) => item.id === groupId)
    if (group) await clearImages(group)
    await groupService.remove(groupId).catch((error) => {
      leaving.delete(groupId)
      throw error
    })
    if (state.activeId === groupId) groupActions.open(null)
    await load()
  },

  current: () => {
    start()
    return state
  },
  subscribe,
}
