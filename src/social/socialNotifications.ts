/**
 * Point d'entrée unique des notifications sociales : chaque événement passe
 * par `notifySocial`, qui applique les réglages (interrupteur général et
 * catégorie), l'enregistre dans le centre de notifications (historique, lu /
 * non lu, clic) et, quand le Hub n'est pas au premier plan, l'affiche dans la
 * fenêtre flottante (au-dessus du jeu). Hub au premier plan : la bannière
 * habituelle du Hub s'en charge.
 */
import { getPreferences } from '../settings/store'
import type { Preferences } from '../settings/types'
import { systemService } from '../services/libraryService'
import { isQuickMenuWindow } from '../services/quickMenuService'

export type SocialCategory = 'online' | 'offline' | 'game' | 'message' | 'request' | 'accepted' | 'group'

export const CATEGORY_PREFERENCE: Record<SocialCategory, keyof Preferences> = {
  online: 'notifyFriendOnline',
  offline: 'notifyFriendOffline',
  game: 'notifyFriendGame',
  message: 'notifyMessages',
  request: 'notifyFriendRequests',
  accepted: 'notifyRequestAccepted',
  group: 'notifyGroups',
}

export type SocialEvent = {
  title: string
  body?: string | null
  /** Écran à ouvrir : « messages/<id> », « groups/<id> », « requests », « friends ». */
  target: string
  /** Une seule notification par clé. */
  dedupe: string
  avatarUrl?: string | null
}

export function notifySocial(category: SocialCategory, event: SocialEvent) {
  // Une seule fenêtre émet (la principale) : pas de doublon depuis le Quick Menu.
  if (isQuickMenuWindow) return
  const preferences = getPreferences()
  if (preferences.notifySocial === false || preferences[CATEGORY_PREFERENCE[category]] === false) return
  const foreground = document.visibilityState === 'visible' && document.hasFocus()
  void systemService
    .pushSocial({
      category,
      title: event.title,
      body: event.body ?? null,
      target: event.target,
      dedupe: `${category}:${event.dedupe}`,
      avatarUrl: event.avatarUrl ?? null,
      toast: preferences.notifyBanners !== false && !foreground,
    })
    .catch(() => {})
}
