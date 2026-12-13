/**
 * Amis, messages et invitations.
 *
 * Fournisseur par défaut : le compte Gaming Hub (amis et demandes), si le
 * service en ligne est configuré ; sinon le fournisseur local, qui ne
 * renvoie que des listes vides et le dit (`connected: false`).
 * Un autre fournisseur (Steam, Discord…) n'aura qu'à
 * implémenter `SocialProvider` et être passé à `setSocialProvider` : le
 * Quick Menu et les autres écrans n'ont rien d'autre à changer.
 */
import { friendsActions } from '../hooks/useFriends'
import { chatActions } from '../hooks/useChat'
import { chatService } from './chatService'
import { friendsConfigured, friendsService } from './friendsService'

export type Presence = 'online' | 'busy' | 'away' | 'offline'

export type Friend = {
  id: string
  name: string
  avatarUrl: string | null
  presence: Presence
  /** Jeu en cours, s'il le partage. */
  playing: string | null
}

export type Message = {
  id: string
  friendId: string
  /** Envoyé par l'utilisateur (sinon reçu). */
  outgoing: boolean
  text: string
  /** Secondes Unix. */
  sentAt: number
  read: boolean
}

export type Invitation = {
  id: string
  kind: 'friend' | 'game'
  fromName: string
  /** Jeu concerné (invitation à jouer). */
  game: string | null
  receivedAt: number
}

export type SocialSnapshot = {
  /** Un service en ligne est relié (sinon les listes sont vides par nature). */
  connected: boolean
  /** Nom du service (« Gaming Hub », « Steam »…), `null` : aucun. */
  provider: string | null
  friends: Friend[]
  /** Dernier message de chaque conversation, les plus récents d'abord. */
  conversations: Message[]
  invitations: Invitation[]
}

export interface SocialProvider {
  snapshot(): Promise<SocialSnapshot>
  sendMessage(friendId: string, text: string): Promise<void>
  answerInvitation(id: string, accept: boolean): Promise<void>
  /** Nouveau message ou changement de présence. */
  subscribe(listener: () => void): () => void
}

const localProvider: SocialProvider = {
  snapshot: async () => ({ connected: false, provider: null, friends: [], conversations: [], invitations: [] }),
  sendMessage: () => Promise.reject(new Error('Aucun service de messagerie n’est relié au Gaming Hub.')),
  answerInvitation: () => Promise.reject(new Error('Aucun service en ligne n’est relié au Gaming Hub.')),
  subscribe: () => () => {},
}

/** Amis, demandes et messages du compte Gaming Hub (voir `friendsService`, `chatService`). */
const hubProvider: SocialProvider = {
  snapshot: async () => {
    const current = friendsActions.current()
    if (!current.userId) return { connected: false, provider: 'Gaming Hub', friends: [], conversations: [], invitations: [] }
    const [conversations] = await Promise.all([chatService.conversations(), friendsActions.reloadLists()])
    const { friends, requests } = friendsActions.current()
    return {
      connected: true,
      provider: 'Gaming Hub',
      friends: friends.map((friend) => ({
        id: friend.id,
        name: friend.username,
        avatarUrl: friend.avatarUrl,
        presence: friend.status,
        playing: friend.activity?.game ?? null,
      })),
      conversations: conversations
        .filter((c) => c.last)
        .map((c) => ({
          id: c.last!.id,
          friendId: c.friend.id,
          outgoing: c.last!.outgoing,
          text: `${c.friend.username} : ${c.last!.body}`,
          sentAt: Math.floor(Date.parse(c.last!.createdAt) / 1000),
          read: c.last!.outgoing || c.unread === 0,
        })),
      invitations: requests
        .filter((request) => request.direction === 'incoming')
        .map((request) => ({
          id: request.id,
          kind: 'friend' as const,
          fromName: request.player.username,
          game: null,
          receivedAt: Math.floor(Date.parse(request.createdAt) / 1000),
        })),
    }
  },
  sendMessage: async (friendId, text) => {
    await chatService.send(friendId, text, crypto.randomUUID())
  },
  answerInvitation: async (id, accept) => {
    await friendsService.respond(id, accept)
    await friendsActions.reloadLists()
  },
  subscribe: (listener) => {
    const stopFriends = friendsActions.subscribe(listener)
    const stopChat = chatActions.subscribe(listener)
    return () => {
      stopFriends()
      stopChat()
    }
  },
}

let provider: SocialProvider = friendsConfigured ? hubProvider : localProvider
const providerListeners = new Set<() => void>()

export function setSocialProvider(next: SocialProvider | null) {
  provider = next ?? localProvider
  providerListeners.forEach((listener) => listener())
}

export const socialService = {
  snapshot: () => provider.snapshot(),
  sendMessage: (friendId: string, text: string) => provider.sendMessage(friendId, text),
  answerInvitation: (id: string, accept: boolean) => provider.answerInvitation(id, accept),
  subscribe(listener: () => void) {
    providerListeners.add(listener)
    const stop = provider.subscribe(listener)
    return () => {
      providerListeners.delete(listener)
      stop()
    }
  },
}
