import type { FriendEntry } from '../../../services/friendsService'
import { OUTCOME_TEXT, type ChatGroup, type GroupReply, type InviteResult } from '../../../services/groupService'
import { stickerById } from '../../../social/stickers'

/** Comparaison sans casse ni accents (« éli » trouve « Eli »). */
export const fold = (text: string) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()

/** Résumé des invitations non envoyées, `null` si toutes sont parties. */
export function skippedSummary(results: InviteResult[], friends: FriendEntry[]): string | null {
  const skipped = results.filter((result) => result.outcome !== 'invited' && result.outcome !== 'already_invited' && result.outcome !== 'already_member')
  if (skipped.length === 0) return null
  const name = (id: string) => friends.find((friend) => friend.id === id)?.username ?? 'Un joueur'
  return `Non invités : ${skipped.map((result) => `${name(result.userId)} (${OUTCOME_TEXT[result.outcome]})`).join(', ')}.`
}

export const membersLabel = (count: number) => `${count} membre${count > 1 ? 's' : ''}`

/** Ce que montre l'extrait d'un message cité. */
export function replyExcerpt(reply: GroupReply): string {
  if (reply.deleted) return 'Message supprimé'
  if (reply.body) return reply.body
  if (reply.sticker) return `Sticker « ${stickerById(reply.sticker)?.label ?? '…'} »`
  if (reply.gif) return 'GIF'
  if (reply.images > 0) return reply.images > 1 ? `📷 ${reply.images} images` : '📷 Image'
  return 'Message'
}

/** « Tom », « Tom et Uli », « Tom, Uli et 3 autres ». */
export function reactorsLabel(users: string[], count: number): string {
  const others = count - users.length
  if (count <= 0) return ''
  if (users.length === 0) return `${count} joueur${count > 1 ? 's' : ''}`
  if (others > 0) return `${users.join(', ')} et ${others} autre${others > 1 ? 's' : ''}`
  if (users.length === 1) return users[0]
  return `${users.slice(0, -1).join(', ')} et ${users[users.length - 1]}`
}

/** « jusqu'à 18:30 », « jusqu'à demain 09:00 », « jusqu'à réactivation ». */
export function muteLabel(group: Pick<ChatGroup, 'mutedUntil'>): string {
  if (!group.mutedUntil) return ''
  if (group.mutedUntil === 'infinity') return 'jusqu’à réactivation'
  const end = new Date(group.mutedUntil)
  const today = new Date()
  const hour = end.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
  if (end.toDateString() === today.toDateString()) return `jusqu’à ${hour}`
  return `jusqu’au ${end.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric' })} à ${hour}`
}
