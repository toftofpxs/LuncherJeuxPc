/**
 * Événements des amis déduits des relectures de la liste (fenêtre
 * principale) : connexion, déconnexion, jeu lancé, demande reçue, demande
 * acceptée. Le premier chargement n'annonce rien (état de départ).
 */
import { friendsActions, type FriendsState } from '../hooks/useFriends'
import { notifySocial } from './socialNotifications'

type Snapshot = {
  userId: string
  friends: Map<string, { status: string; game: string | null; started: string | null }>
  incoming: Set<string>
  outgoingTo: Set<string>
}

/** Créneau de 5 min : une connexion par créneau au plus (pas de rafale). */
const slot = () => Math.floor(Date.now() / 300_000)

function snapshot(state: FriendsState): Snapshot | null {
  if (!state.userId || !state.me) return null
  return {
    userId: state.userId,
    friends: new Map(
      state.friends.map((friend) => [
        friend.id,
        { status: friend.status, game: friend.activity?.game ?? null, started: friend.activity?.startedAt ?? null },
      ]),
    ),
    incoming: new Set(state.requests.filter((r) => r.direction === 'incoming').map((r) => r.id)),
    outgoingTo: new Set(state.requests.filter((r) => r.direction === 'outgoing').map((r) => r.player.id)),
  }
}

export function startSocialEvents(): () => void {
  let previous: Snapshot | null = null

  const check = () => {
    const state = friendsActions.current()
    // Listes pas encore lues (connexion en cours) : rien à comparer.
    const next = state.listsLoaded ? snapshot(state) : null
    if (!next) {
      if (!state.userId) previous = null
      return
    }
    if (!previous || previous.userId !== next.userId) {
      previous = next
      return
    }
    const before: Snapshot = previous

    for (const friend of state.friends) {
      const old = before.friends.get(friend.id)
      if (!old) {
        if (before.outgoingTo.has(friend.id)) {
          notifySocial('accepted', {
            title: `${friend.username} a accepté votre demande d’ami`,
            target: 'friends',
            dedupe: friend.id,
            avatarUrl: friend.avatarUrl,
          })
        }
        continue
      }
      if (old.status === 'offline' && friend.status !== 'offline') {
        notifySocial('online', { title: `${friend.username} est en ligne`, target: 'friends', dedupe: `${friend.id}:${slot()}`, avatarUrl: friend.avatarUrl })
      } else if (old.status !== 'offline' && friend.status === 'offline') {
        notifySocial('offline', { title: `${friend.username} s’est déconnecté`, target: 'friends', dedupe: `${friend.id}:${slot()}`, avatarUrl: friend.avatarUrl })
      }
      const game = friend.activity?.game ?? null
      if (game && (game !== old.game || friend.activity?.startedAt !== old.started)) {
        notifySocial('game', {
          title: `${friend.username} joue à ${game}`,
          body: friend.activity?.steamJoin ? 'Partie rejoignable depuis le Hub.' : null,
          target: 'friends',
          dedupe: `${friend.id}:${game}:${friend.activity?.startedAt ?? ''}`,
          avatarUrl: friend.avatarUrl,
        })
      }
    }

    for (const request of state.requests) {
      if (request.direction === 'incoming' && !before.incoming.has(request.id)) {
        notifySocial('request', {
          title: `${request.player.username} vous a envoyé une demande d’ami`,
          target: 'requests',
          dedupe: request.id,
          avatarUrl: request.player.avatarUrl,
        })
      }
    }
    previous = next
  }

  check()
  return friendsActions.subscribe(check)
}
