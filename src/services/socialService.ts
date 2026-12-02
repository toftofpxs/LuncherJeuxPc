/**
 * Amis, messages et invitations.
 *
 * Le Gaming Hub n'a pas encore de service en ligne : le fournisseur local
 * ci-dessous ne renvoie que des listes vides et le dit (`connected: false`).
 * Un futur fournisseur (serveur du Hub, Steam, Discord…) n'aura qu'à
 * implémenter `SocialProvider` et être passé à `setSocialProvider` : le
 * Quick Menu et les autres écrans n'ont rien d'autre à changer.
 */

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

let provider: SocialProvider = localProvider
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
