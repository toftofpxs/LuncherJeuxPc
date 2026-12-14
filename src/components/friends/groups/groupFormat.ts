import type { FriendEntry } from '../../../services/friendsService'
import { OUTCOME_TEXT, type InviteResult } from '../../../services/groupService'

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
