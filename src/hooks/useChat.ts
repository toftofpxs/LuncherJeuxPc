import { useSyncExternalStore } from 'react'
import { chatService, type ChatMessage, type Conversation } from '../services/chatService'
import { friendlyError, friendsConfigured } from '../services/friendsService'
import { notifySocial } from '../social/socialNotifications'
import { isQuickMenuWindow } from '../services/quickMenuService'
import { friendsActions } from './useFriends'

/**
 * Messagerie : état partagé (liste des conversations, fils ouverts) tenu à
 * jour en temps réel. Après une coupure (réseau, veille), tout est relu à
 * la reconnexion et les envois échoués pour cause de réseau repartent.
 */
export type Thread = {
  messages: ChatMessage[]
  /** Des messages plus anciens restent à charger. */
  hasMore: boolean
  loading: boolean
  error: string | null
}

export type ChatState = {
  userId: string | null
  conversations: Conversation[]
  loaded: boolean
  threads: Record<string, Thread>
  /** Conversation ouverte dans la page Amis. */
  activeId: string | null
  /** Connexion temps réel : `offline` tant qu'elle n'est pas (r)établie. */
  connection: 'connecting' | 'live' | 'offline'
  error: string | null
}

const PAGE = 50

let state: ChatState = {
  userId: null,
  conversations: [],
  loaded: false,
  threads: {},
  activeId: null,
  connection: 'connecting',
  error: null,
}
const listeners = new Set<() => void>()
const set = (patch: Partial<ChatState>) => {
  state = { ...state, ...patch }
  listeners.forEach((listener) => listener())
}
const setThread = (friendId: string, patch: Partial<Thread>) => {
  const current = state.threads[friendId] ?? { messages: [], hasMore: true, loading: false, error: null }
  set({ threads: { ...state.threads, [friendId]: { ...current, ...patch } } })
}

/** La conversation est sous les yeux du joueur (page ouverte, fenêtre active). */
let viewing = false
const isSeen = (friendId: string) =>
  viewing && state.activeId === friendId && document.visibilityState === 'visible' && document.hasFocus()

const order = (a: ChatMessage, b: ChatMessage) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)

/** Ajoute ou remplace des messages (par identifiant), dans l'ordre. */
function merge(messages: ChatMessage[], incoming: ChatMessage[]) {
  const byId = new Map(messages.map((message) => [message.id, message]))
  for (const message of incoming) byId.set(message.id, message)
  return [...byId.values()].sort(order)
}

/* ---------------- Chargement ---------------- */

async function loadConversations() {
  if (!state.userId) return
  try {
    const conversations = await chatService.conversations()
    // Conversation ouverte : ses messages deviennent lus à l'affichage.
    set({
      conversations: conversations.map((c) => (isSeen(c.friend.id) ? { ...c, unread: 0 } : c)),
      loaded: true,
      error: null,
    })
    for (const c of conversations) if (c.unread > 0 && isSeen(c.friend.id)) void markRead(c.friend.id)
  } catch (error) {
    set({ error: friendlyError(error), loaded: true })
  }
}

async function loadLatest(friendId: string) {
  setThread(friendId, { loading: true, error: null })
  try {
    const page = await chatService.history(friendId, undefined, PAGE)
    const thread = state.threads[friendId]
    // Pages déjà chargées et envois en cours ou échoués : gardés, les
    // messages du serveur remplacent les copies locales de même identifiant.
    setThread(friendId, {
      messages: merge(thread?.messages ?? [], page),
      hasMore: thread?.messages.some((m) => !m.pending && !m.failed) ? thread.hasMore : page.length === PAGE,
      loading: false,
    })
  } catch (error) {
    setThread(friendId, { loading: false, error: friendlyError(error) })
  }
}

async function loadOlder(friendId: string) {
  const thread = state.threads[friendId]
  if (!thread || thread.loading || !thread.hasMore) return
  const oldest = thread.messages.find((m) => !m.pending && !m.failed)
  setThread(friendId, { loading: true, error: null })
  try {
    const page = await chatService.history(friendId, oldest, PAGE)
    setThread(friendId, { messages: merge(state.threads[friendId]?.messages ?? [], page), hasMore: page.length === PAGE, loading: false })
  } catch (error) {
    setThread(friendId, { loading: false, error: friendlyError(error) })
  }
}

async function markRead(friendId: string) {
  const now = new Date().toISOString()
  set({ conversations: state.conversations.map((c) => (c.friend.id === friendId ? { ...c, unread: 0 } : c)) })
  const thread = state.threads[friendId]
  if (thread) {
    setThread(friendId, {
      messages: thread.messages.map((m) => (m.senderId === friendId && !m.readAt ? { ...m, readAt: now } : m)),
    })
  }
  await chatService.markRead(friendId).catch(() => {})
}

/* ---------------- Temps réel ---------------- */

function upsertConversation(friendId: string, message: ChatMessage, countUnread: boolean) {
  const existing = state.conversations.find((c) => c.friend.id === friendId)
  if (!existing) {
    // Premier message avec ce joueur : sa fiche vient du serveur.
    void loadConversations()
    return
  }
  const isLatest = !existing.last || existing.last.id === message.id || existing.last.createdAt <= message.createdAt
  const updated: Conversation = {
    ...existing,
    last: isLatest
      ? { id: message.id, body: message.body, createdAt: message.createdAt, outgoing: message.senderId !== friendId, readAt: message.readAt }
      : existing.last,
    unread: existing.unread + (countUnread ? 1 : 0),
  }
  set({ conversations: [updated, ...state.conversations.filter((c) => c !== existing)].sort((a, b) => (b.last?.createdAt ?? '').localeCompare(a.last?.createdAt ?? '')) })
}

function notifyMessage(friendId: string, message: ChatMessage, firstUnread: boolean) {
  if (isQuickMenuWindow || !firstUnread) return
  const conversation = state.conversations.find((c) => c.friend.id === friendId)
  const name = conversation?.friend.username ?? 'Un ami'
  const preview = message.body.length > 140 ? `${message.body.slice(0, 140)}…` : message.body
  // Une notification par série de messages non lus.
  notifySocial('message', {
    title: `${name} vous a écrit`,
    body: preview,
    target: `messages/${friendId}`,
    dedupe: `${friendId}:${message.id}`,
    avatarUrl: conversation?.friend.avatarUrl ?? null,
  })
}

function onRealtime(message: ChatMessage, kind: 'insert' | 'update') {
  const me = state.userId
  if (!me) return
  const friendId = message.senderId === me ? message.receiverId : message.senderId
  const incoming = message.senderId === friendId
  const thread = state.threads[friendId]
  if (thread) setThread(friendId, { messages: merge(thread.messages, [message]) })

  if (kind === 'update') {
    set({
      conversations: state.conversations.map((c) =>
        c.friend.id === friendId && c.last?.id === message.id ? { ...c, last: { ...c.last, readAt: message.readAt } } : c,
      ),
    })
    return
  }
  const seen = incoming && isSeen(friendId)
  const before = state.conversations.find((c) => c.friend.id === friendId)?.unread ?? 0
  upsertConversation(friendId, message, incoming && !seen && !message.readAt)
  if (seen) void markRead(friendId)
  else if (incoming && !message.readAt) notifyMessage(friendId, message, before === 0)
}

/* ---------------- Envoi ---------------- */

async function deliver(friendId: string, message: ChatMessage) {
  try {
    const saved = await chatService.send(friendId, message.body, message.id)
    const thread = state.threads[friendId]
    if (thread) setThread(friendId, { messages: merge(thread.messages, [saved]) })
    upsertConversation(friendId, saved, false)
  } catch (error) {
    const reason = friendlyError(error)
    const retryable = !navigator.onLine || /injoignable|patientez/i.test(reason)
    const thread = state.threads[friendId]
    if (thread) {
      setThread(friendId, {
        messages: thread.messages.map((m) => (m.id === message.id ? { ...m, pending: false, failed: { reason, retryable } } : m)),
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
  set({ userId, conversations: [], loaded: false, threads: {}, activeId: null, connection: 'connecting', error: null })
  if (!userId) return
  void loadConversations()

  let wasLive = false
  const resync = () => {
    void loadConversations()
    for (const friendId of Object.keys(state.threads)) void loadLatest(friendId)
    // Envois interrompus par la coupure : nouvel essai (sans doublon côté serveur).
    for (const [friendId, thread] of Object.entries(state.threads)) {
      for (const m of thread.messages) if (m.failed?.retryable) void chatActions.retry(friendId, m.id)
    }
  }
  const stopRealtime = chatService.subscribe(userId, onRealtime, (status) => {
    if (status === 'live') {
      if (wasLive || state.connection === 'offline') resync()
      wasLive = true
    }
    if (state.connection !== status) set({ connection: status })
  })
  const onOnline = () => resync()
  const onFocus = () => {
    if (state.activeId && isSeen(state.activeId)) {
      const c = state.conversations.find((item) => item.friend.id === state.activeId)
      if (c && c.unread > 0) void markRead(state.activeId)
    }
  }
  window.addEventListener('online', onOnline)
  window.addEventListener('focus', onFocus)
  document.addEventListener('visibilitychange', onFocus)
  stopLive = () => {
    stopRealtime()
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

export function useChat(): ChatState {
  return useSyncExternalStore(subscribe, () => state)
}

export const unreadTotal = (chat: ChatState) => chat.conversations.reduce((sum, c) => sum + c.unread, 0)

export const chatActions = {
  /** Ouvre une conversation (charge son historique, marque les messages lus). */
  open(friendId: string | null) {
    start()
    set({ activeId: friendId })
    if (!friendId) return
    if (!state.threads[friendId]) void loadLatest(friendId)
    const c = state.conversations.find((item) => item.friend.id === friendId)
    if (c && c.unread > 0 && isSeen(friendId)) void markRead(friendId)
  },
  /** La page des messages est affichée (`false` : quittée). */
  setViewing(value: boolean) {
    viewing = value
    if (value && state.activeId) {
      const c = state.conversations.find((item) => item.friend.id === state.activeId)
      if (c && c.unread > 0 && isSeen(state.activeId)) void markRead(state.activeId)
    }
  },
  loadOlder,
  reload: () => {
    void loadConversations()
    if (state.activeId) void loadLatest(state.activeId)
  },
  send(friendId: string, text: string) {
    const body = text.trim()
    if (!body || !state.userId) return
    const message: ChatMessage = {
      id: crypto.randomUUID(),
      senderId: state.userId,
      receiverId: friendId,
      body,
      createdAt: new Date().toISOString(),
      readAt: null,
      pending: true,
    }
    const thread = state.threads[friendId]
    setThread(friendId, { messages: merge(thread?.messages ?? [], [message]) })
    void deliver(friendId, message)
  },
  retry(friendId: string, messageId: string) {
    const thread = state.threads[friendId]
    const message = thread?.messages.find((m) => m.id === messageId)
    if (!thread || !message?.failed) return
    setThread(friendId, { messages: thread.messages.map((m) => (m.id === messageId ? { ...m, pending: true, failed: undefined } : m)) })
    void deliver(friendId, { ...message, pending: true, failed: undefined })
  },
  discard(friendId: string, messageId: string) {
    const thread = state.threads[friendId]
    if (thread) setThread(friendId, { messages: thread.messages.filter((m) => m.id !== messageId) })
  },
  current: () => {
    start()
    return state
  },
  subscribe,
}
