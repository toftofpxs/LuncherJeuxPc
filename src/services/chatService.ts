/**
 * Messagerie privée entre amis (voir supabase/migrations/…_messages.sql).
 *
 * - Lecture et envoi par les fonctions SQL (`send_message` exige l'amitié).
 * - Nouveaux messages et accusés de lecture en temps réel (Realtime,
 *   filtrés par RLS : seuls les deux participants les reçoivent).
 * - Indicateur de saisie : diffusion éphémère sur un canal privé propre à
 *   la paire d'amis, rien n'est enregistré.
 */
import type { RealtimeChannel } from '@supabase/supabase-js'
import { avatarUrl, rpc, supabase, type OnlineStatus, type PlayerProfile } from './friendsService'

export const MESSAGE_MAX = 2000

export type ChatMessage = {
  id: string
  senderId: string
  receiverId: string
  body: string
  /** ISO. */
  createdAt: string
  readAt: string | null
  /** Envoi en cours (affiché aussitôt, confirmé par le serveur). */
  pending?: boolean
  /** Envoi échoué : message d'erreur, et si un nouvel essai a un sens. */
  failed?: { reason: string; retryable: boolean }
}

export type Conversation = {
  friend: PlayerProfile
  isFriend: boolean
  status: OnlineStatus
  last: { id: string; body: string; createdAt: string; outgoing: boolean; readAt: string | null } | null
  unread: number
}

type MessageRow = { id: string; sender: string; receiver: string; body: string; created_at: string; read_at: string | null }

export const toMessage = (row: MessageRow): ChatMessage => ({
  id: row.id,
  senderId: row.sender,
  receiverId: row.receiver,
  body: row.body,
  createdAt: row.created_at,
  readAt: row.read_at,
})

/** Canal de frappe d'une paire : identifiants triés (même nom des deux côtés). */
export const typingTopic = (a: string, b: string) => `typing:${[a, b].sort().join(':')}`

export const chatService = {
  async conversations(): Promise<Conversation[]> {
    type Row = {
      partner_id: string
      username: string
      hub_id: string
      avatar_path: string | null
      is_friend: boolean
      status: OnlineStatus
      last_id: string
      last_body: string
      last_at: string
      last_outgoing: boolean
      last_read_at: string | null
      unread: number
    }
    const rows = await rpc<Row[]>('my_conversations')
    return rows.map((row) => ({
      friend: { id: row.partner_id, username: row.username, hubId: row.hub_id, avatarUrl: avatarUrl(row.avatar_path) },
      isFriend: row.is_friend,
      status: row.status,
      last: { id: row.last_id, body: row.last_body, createdAt: row.last_at, outgoing: row.last_outgoing, readAt: row.last_read_at },
      unread: row.unread,
    }))
  },

  /** Page d'historique, renvoyée dans l'ordre chronologique. */
  async history(friendId: string, before?: ChatMessage, count = 50): Promise<ChatMessage[]> {
    const rows = await rpc<MessageRow[]>('conversation_messages', {
      friend: friendId,
      before_at: before?.createdAt ?? null,
      before_id: before?.id ?? null,
      max_count: count,
    })
    return rows.map(toMessage).reverse()
  },

  async send(friendId: string, body: string, clientId: string): Promise<ChatMessage> {
    const row = await rpc<MessageRow>('send_message', { target: friendId, body, client_id: clientId })
    return toMessage(row)
  },

  markRead: (friendId: string) => rpc<number>('mark_conversation_read', { friend: friendId }),

  /**
   * Messages envoyés et reçus, et accusés de lecture. `onStatus` suit la
   * connexion temps réel (pour resynchroniser après une coupure).
   */
  subscribe(
    userId: string,
    onMessage: (message: ChatMessage, kind: 'insert' | 'update') => void,
    onStatus: (status: 'live' | 'offline') => void,
  ): () => void {
    const db = supabase()
    const channel: RealtimeChannel = db
      .channel(`messages:${userId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, (payload) =>
        onMessage(toMessage(payload.new as MessageRow), 'insert'),
      )
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'messages' }, (payload) =>
        onMessage(toMessage(payload.new as MessageRow), 'update'),
      )
      .subscribe((status) => onStatus(status === 'SUBSCRIBED' ? 'live' : 'offline'))
    return () => void db.removeChannel(channel)
  },

  /** Canal de frappe avec un ami : `send()` signale la saisie, `onTyping` la reçoit. */
  typing(userId: string, friendId: string, onTyping: (typing: boolean) => void) {
    const db = supabase()
    const channel = db.channel(typingTopic(userId, friendId), { config: { private: true, broadcast: { self: false } } })
    channel
      .on('broadcast', { event: 'typing' }, ({ payload }) => {
        if ((payload as { from?: string }).from === friendId) onTyping((payload as { typing?: boolean }).typing !== false)
      })
      .subscribe()
    return {
      send: (typing: boolean) => void channel.send({ type: 'broadcast', event: 'typing', payload: { from: userId, typing } }).catch(() => {}),
      stop: () => void db.removeChannel(channel),
    }
  },
}
