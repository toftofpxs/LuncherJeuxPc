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
import { groupActions, previewText } from '../hooks/useGroups'
import { friendsConfigured, friendsService } from './friendsService'
import { groupService } from './groupService'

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

/** Amis, demandes et messages du compte Gaming Hub (voir `friendsService`, `groupService`). */
const hubProvider: SocialProvider = {
  snapshot: async () => {
    const current = friendsActions.current()
    if (!current.userId) return { connected: false, provider: 'Gaming Hub', friends: [], conversations: [], invitations: [] }
    const [chats] = await Promise.all([groupService.groups(), friendsActions.reloadLists()])
    // Conversations privées avec au moins un message.
    const conversations = chats.filter((chat) => chat.kind === 'direct' && chat.partner && chat.last)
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
      conversations: conversations.map((c) => ({
        id: c.last!.id,
        friendId: c.partner!.id,
        outgoing: c.last!.fromMe,
        text: `${c.partner!.username} : ${previewText(c.last!)}`,
        sentAt: Math.floor(Date.parse(c.last!.at) / 1000),
        read: c.last!.fromMe || c.unread === 0,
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
    const conversation = await groupActions.ensureDirect(friendId)
    await groupService.send(conversation, text, crypto.randomUUID())
  },
  answerInvitation: async (id, accept) => {
    await friendsService.respond(id, accept)
    await friendsActions.reloadLists()
  },
  subscribe: (listener) => {
    const stopFriends = friendsActions.subscribe(listener)
    const stopChat = groupActions.subscribe(listener)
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
