/**
 * Publication de la bibliothèque sur le profil (fenêtre principale, compte
 * connecté). 20 s après la connexion puis toutes les 15 min, seulement si
 * quelque chose a changé (ou une fois par jour). Visibilité « Moi seul » :
 * rien n'est envoyé (le serveur a déjà effacé la bibliothèque publiée).
 */
import { friendsActions } from '../hooks/useFriends'
import { libraryService } from '../services/libraryService'
import { profileService } from '../services/profileService'
import { localSnapshot } from './librarySnapshot'

const FIRST_DELAY_MS = 20_000
const INTERVAL_MS = 15 * 60_000
const REFRESH_MS = 24 * 60 * 60_000

let lastKey: string | null = null
let lastAt = 0
let running = false

async function publish(force = false) {
  const me = friendsActions.current().me
  if (running || !me || me.libraryVisibility === 'private') return
  running = true
  try {
    const snapshot = localSnapshot(await libraryService.getGames())
    const key = JSON.stringify(snapshot)
    if (!force && key === lastKey && Date.now() - lastAt < REFRESH_MS) return
    await profileService.publish(snapshot)
    lastKey = key
    lastAt = Date.now()
  } catch {
    // Hors ligne, publication trop rapprochée ou migration absente : prochain passage.
  } finally {
    running = false
  }
}

export const libraryPublisher = {
  /** Après un changement de visibilité (ou à la demande). */
  publishNow: () => publish(true),
}

export function startLibraryPublisher(): () => void {
  lastKey = null
  const first = window.setTimeout(() => void publish(), FIRST_DELAY_MS)
  const timer = window.setInterval(() => void publish(), INTERVAL_MS)
  return () => {
    window.clearTimeout(first)
    window.clearInterval(timer)
  }
}
