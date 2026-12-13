/**
 * Publication de la bibliothèque sur le profil (fenêtre principale, compte
 * connecté). 20 s après la connexion puis toutes les 15 min, seulement si
 * quelque chose a changé (ou une fois par jour) : jeux, sessions des 180
 * derniers jours et succès. Bibliothèque « Moi seul » : rien n'est envoyé
 * (le serveur a déjà effacé ce qui était publié).
 *
 * Une fois par jour, le serveur relève aussi les jeux possédés sur le compte
 * Steam lié (fonction Edge `steam-library`), s'il y en a un.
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
let steamAt = 0
let running = false

async function publish(force = false) {
  const me = friendsActions.current().me
  if (running || !me || me.libraryVisibility === 'private') return
  running = true
  try {
    const [games, sessions] = await Promise.all([libraryService.getGames(), libraryService.recentSessions().catch(() => [])])
    const snapshot = localSnapshot(games, sessions)
    const key = JSON.stringify(snapshot)
    if (force || key !== lastKey || Date.now() - lastAt >= REFRESH_MS) {
      await profileService.publish(snapshot)
      lastKey = key
      lastAt = Date.now()
    }
    if (force || Date.now() - steamAt >= REFRESH_MS) {
      steamAt = Date.now()
      await profileService.syncSteamLibrary().catch(() => {})
    }
  } catch {
    // Hors ligne, publication trop rapprochée ou migration absente : prochain passage.
  } finally {
    running = false
  }
}

export const libraryPublisher = {
  /** Après un changement de confidentialité (ou à la demande). */
  publishNow: () => publish(true),
}

export function startLibraryPublisher(): () => void {
  lastKey = null
  steamAt = 0
  const first = window.setTimeout(() => void publish(), FIRST_DELAY_MS)
  const timer = window.setInterval(() => void publish(), INTERVAL_MS)
  return () => {
    window.clearTimeout(first)
    window.clearInterval(timer)
  }
}
