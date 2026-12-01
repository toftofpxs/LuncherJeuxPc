import { useCallback, useEffect, useRef, useState } from 'react'
import { libraryService } from '../services/libraryService'

const POLL_MS = 5000
/** Relevés rapprochés après un lancement : le launcher met quelques
 * secondes à démarrer le jeu. */
const AFTER_LAUNCH_MS = [3000, 8000, 15000, 30000]

/**
 * Jeux en cours d'exécution (processus présents dans leur dossier),
 * lancés depuis le Hub ou non. Relevé seulement quand la fenêtre est
 * visible : une fenêtre réduite n'a rien à afficher.
 */
export function useRunningGames() {
  const [running, setRunning] = useState<ReadonlySet<string>>(() => new Set())
  const timers = useRef<number[]>([])

  const refresh = useCallback(async () => {
    try {
      const ids = await libraryService.runningGames()
      setRunning((current) =>
        ids.length === current.size && ids.every((id) => current.has(id)) ? current : new Set(ids),
      )
    } catch {
      // Relevé suivant.
    }
  }, [])

  useEffect(() => {
    void Promise.resolve().then(refresh)
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh()
    }, POLL_MS)
    const onVisible = () => !document.hidden && void refresh()
    document.addEventListener('visibilitychange', onVisible)
    const pending = timers.current
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      pending.forEach((id) => window.clearTimeout(id))
    }
  }, [refresh])

  /** À appeler juste après un lancement. */
  const watchLaunch = useCallback(() => {
    timers.current.forEach((id) => window.clearTimeout(id))
    timers.current = AFTER_LAUNCH_MS.map((delay) => window.setTimeout(() => void refresh(), delay))
  }, [refresh])

  return { running, watchLaunch }
}
