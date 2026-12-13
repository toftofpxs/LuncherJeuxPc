/**
 * Partage du jeu en cours avec les amis (fenêtre principale seulement).
 * Toutes les 20 s, même Hub réduit : jeux de la bibliothèque dont un
 * processus tourne → `set_activity`. Réglage « Partager mon jeu en cours »
 * désactivé : l'activité est effacée et plus rien n'est envoyé.
 *
 * Jeu Steam et compte Steam lié : la fonction Edge `steam-presence` relit
 * la présence Steam publique (toutes les 60 s) pour signaler un salon ou un
 * serveur rejoignable.
 */
import { getPreferences } from '../settings/store'
import { accountService, type ActivityPlatform } from '../services/friendsService'
import { libraryService } from '../services/libraryService'

const TICK_MS = 20_000
/** Même activité renvoyée de temps en temps (effacée par une déconnexion). */
const REPUBLISH_MS = 120_000
const STEAM_MS = 60_000

export type SteamPresenceState = 'unknown' | 'not_configured' | 'not_linked' | 'private' | 'ok'

let steamState: SteamPresenceState = 'unknown'
const steamListeners = new Set<() => void>()
/** Dernier retour de la fonction Steam (affiché dans la page Amis). */
export const steamPresence = {
  get: () => steamState,
  subscribe(listener: () => void) {
    steamListeners.add(listener)
    return () => steamListeners.delete(listener)
  },
}
const setSteamState = (next: SteamPresenceState) => {
  if (next === steamState) return
  steamState = next
  steamListeners.forEach((listener) => listener())
}

export function startActivityPublisher(): () => void {
  let lastKey: string | null = null
  let lastPublish = 0
  let lastSteam = 0
  let running = false

  const tick = async () => {
    if (running) return
    running = true
    try {
      let activity: { game: string; platform: ActivityPlatform; platformId: string | null } | null = null
      if (getPreferences().shareActivity !== false) {
        const ids = await libraryService.runningGames()
        if (ids.length > 0) {
          const games = await libraryService.getGames()
          const game = games.find((item) => ids.includes(item.id))
          if (game) activity = { game: game.title, platform: game.platform, platformId: game.platformId || null }
        }
      }
      const key = activity ? `${activity.platform}:${activity.platformId}:${activity.game}` : ''
      const now = Date.now()
      if (key !== lastKey || now - lastPublish > REPUBLISH_MS) {
        await accountService.setActivity(activity)
        if (key !== lastKey) lastSteam = 0
        lastKey = key
        lastPublish = now
      }
      if (activity?.platform === 'steam' && steamState !== 'not_configured' && now - lastSteam > STEAM_MS) {
        lastSteam = now
        const result = await accountService.refreshSteamPresence()
        setSteamState(!result.configured ? 'not_configured' : result.linked === false ? 'not_linked' : result.visible === false ? 'private' : 'ok')
      }
    } catch {
      // Hors ligne : prochain relevé.
    } finally {
      running = false
    }
  }

  void tick()
  const timer = window.setInterval(() => void tick(), TICK_MS)
  const onOnline = () => {
    lastPublish = 0
    void tick()
  }
  window.addEventListener('online', onOnline)
  return () => {
    window.clearInterval(timer)
    window.removeEventListener('online', onOnline)
  }
}

/** À appeler après un changement de réglage ou de lien Steam : relevé immédiat. */
export function resetSteamPresenceState() {
  setSteamState('unknown')
}
