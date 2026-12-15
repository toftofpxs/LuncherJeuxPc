/**
 * Messagerie privée : types de la vue « par ami » (voir `hooks/useChat`).
 *
 * Depuis la phase 10, les conversations privées sont des conversations du
 * modèle commun (`groupService`, type 'direct') : envoi, lecture, temps réel
 * et saisie passent par ce service. Les fonctions SQL d'origine
 * (`send_message`, `conversation_messages`, `my_conversations`,
 * `mark_conversation_read`) restent pour les anciennes versions du launcher.
 */
import type { OnlineStatus, PlayerProfile } from './friendsService'

export type ChatMessage = {
  id: string
  senderId: string
  receiverId: string
  /** Texte, ou ce qui a été envoyé (sticker, GIF, image). */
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
  /** Non lus hors badges (conversation en sourdine ou archivée). */
  quiet?: boolean
}
