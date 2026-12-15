import { useSyncExternalStore } from 'react'
import type { ChatMessage, Conversation } from '../services/chatService'
import type { ChatGroup, GroupMessage } from '../services/groupService'
import { friendlyError } from '../services/friendsService'
import { countedUnread, directWith, groupActions, messageText, previewText, type GroupsState } from './useGroups'

/**
 * Messagerie privée, vue « par ami ». Depuis la phase 10, les conversations
 * privées sont des conversations du modèle commun (\`useGroups\`, type
 * 'direct') : ce module n'en est qu'une lecture simplifiée (texte seul, une
 * image ou un GIF décrits) pour le menu rapide, les badges et les liens
 * « Envoyer un message ». La page Messages affiche la vue complète.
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
  /** Fils chargés, par ami. */
  threads: Record<string, Thread>
  /** Ami de la conversation privée ouverte. */
  activeId: string | null
  connection: 'connecting' | 'live' | 'offline'
  error: string | null
}

const toMessage = (group: ChatGroup, friendId: string, me: string, message: GroupMessage): ChatMessage => {
  const mine = message.senderId === me
  const readUpTo = mine ? group.partner?.readAt : group.lastReadAt
  return {
    id: message.id,
    senderId: message.senderId ?? friendId,
    receiverId: mine ? friendId : me,
    body: messageText(message),
    createdAt: message.createdAt,
    readAt: readUpTo && readUpTo >= message.createdAt ? readUpTo : null,
    pending: message.pending,
    failed: message.failed,
  }
}

let cache: { source: GroupsState; value: ChatState } | null = null

/** Lecture « par ami » de l'état des conversations (recalculée quand il change). */
function derive(source: GroupsState): ChatState {
  if (cache?.source === source) return cache.value
  const me = source.userId ?? ''
  const conversations: Conversation[] = []
  const threads: Record<string, Thread> = {}
  let activeId: string | null = null
  for (const group of source.groups) {
    const partner = group.partner
    if (group.kind !== 'direct' || !partner) continue
    if (group.id === source.activeId) activeId = partner.id
    if (group.last) {
      conversations.push({
        friend: { id: partner.id, username: partner.username, hubId: partner.hubId, avatarUrl: partner.avatarUrl },
        isFriend: partner.isFriend,
        status: partner.status,
        last: {
          id: group.last.id,
          body: previewText(group.last),
          createdAt: group.last.at,
          outgoing: group.last.fromMe,
          readAt: group.last.fromMe && partner.readAt && partner.readAt >= group.last.at ? partner.readAt : null,
        },
        unread: group.unread,
        quiet: countedUnread(group) === 0 && group.unread > 0,
      })
    }
    const thread = source.threads[group.id]
    if (thread) {
      threads[partner.id] = {
        messages: thread.messages.filter((message) => message.kind === 'text' && !message.deletedAt).map((message) => toMessage(group, partner.id, me, message)),
        hasMore: thread.hasMore,
        loading: thread.loading,
        error: thread.error,
      }
    }
  }
  const value: ChatState = {
    userId: source.userId,
    conversations,
    loaded: source.loaded,
    threads,
    activeId,
    connection: source.connection,
    error: source.error,
  }
  cache = { source, value }
  return value
}

export function useChat(): ChatState {
  return useSyncExternalStore(groupActions.subscribe, () => derive(groupActions.current()))
}

/** Messages privés non lus comptés dans les badges (ni sourdine, ni archives). */
export const unreadTotal = (chat: ChatState) => chat.conversations.reduce((sum, c) => sum + (c.quiet ? 0 : c.unread), 0)

const conversationOf = (friendId: string) => directWith(groupActions.current(), friendId)?.id

export const chatActions = {
  /** Ouvre la conversation privée avec cet ami (créée au besoin) ; \`null\` la ferme. */
  open(friendId: string | null) {
    const state = groupActions.current()
    if (friendId) void groupActions.openDirect(friendId)
    else if (state.groups.find((group) => group.id === state.activeId)?.kind === 'direct') groupActions.open(null)
  },
  /** La page des messages est affichée (`false` : quittée). */
  setViewing: (value: boolean) => groupActions.setViewing(value),
  loadOlder(friendId: string) {
    const id = conversationOf(friendId)
    if (id) void groupActions.loadOlderMessages(id)
  },
  reload() {
    groupActions.reload()
    const state = groupActions.current()
    if (state.activeId) groupActions.reloadThread(state.activeId)
  },
  /** Envoie un texte à cet ami (conversation créée au besoin). */
  send(friendId: string, text: string) {
    const id = conversationOf(friendId)
    if (id) {
      groupActions.send(id, text)
      return
    }
    void groupActions
      .ensureDirect(friendId)
      .then((created) => groupActions.send(created, text))
      .catch((error) => console.warn('Message non envoyé :', friendlyError(error)))
  },
  retry(friendId: string, messageId: string) {
    const id = conversationOf(friendId)
    if (id) groupActions.retry(id, messageId)
  },
  discard(friendId: string, messageId: string) {
    const id = conversationOf(friendId)
    if (id) groupActions.discard(id, messageId)
  },
  current: () => derive(groupActions.current()),
  subscribe: groupActions.subscribe,
}
