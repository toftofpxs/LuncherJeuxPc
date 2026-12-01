import { useCallback, useEffect, useRef, useState } from 'react'
import { perfService } from '../services/perfService'
import type { LiveSession, PerfSession, SessionEnded } from '../types/perf'

/** Relevés gardés à l'écran (5 minutes). */
const LIVE_HISTORY = 300

/** Abonnement à un événement du moteur, détaché au démontage. */
function useSubscription(subscribe: () => Promise<() => void>) {
  useEffect(() => {
    let cancelled = false
    let stop: (() => void) | undefined
    void subscribe().then((unlisten) => {
      if (cancelled) unlisten()
      else stop = unlisten
    })
    return () => {
      cancelled = true
      stop?.()
    }
    // L'abonnement est créé une fois : `subscribe` ne capture que des setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
}

/**
 * Analyse en cours. `withSamples` : suit aussi les relevés seconde par
 * seconde (écran Live) ; sinon seul l'état (début, fin) est suivi.
 */
export function useLiveSession(withSamples: boolean): LiveSession | null {
  const [live, setLive] = useState<LiveSession | null>(null)

  const reload = useCallback(() => {
    perfService
      .status()
      .then(setLive)
      .catch(() => setLive(null))
  }, [])

  useEffect(() => {
    void Promise.resolve().then(reload)
  }, [reload])
  // Les relevés ne sont suivis que sur l'écran Live ; en y arrivant, les
  // dernières minutes sont rechargées d'un coup.
  const wanted = useRef(withSamples)
  useEffect(() => {
    wanted.current = withSamples
    if (withSamples) reload()
  }, [withSamples, reload])
  useSubscription(() => perfService.onState(reload))
  useSubscription(() =>
    perfService.onTick((tick) => {
      if (!wanted.current) return
      setLive((current) =>
        current && {
          ...current,
          waiting: false,
          fpsStatus: tick.fpsStatus,
          fpsDetail: tick.fpsDetail,
          freezes: tick.freezes,
          stutters: tick.stutters,
          samples: [...current.samples, tick.sample].slice(-LIVE_HISTORY),
        },
      )
    }),
  )
  return live
}

/** Sessions terminées (toutes, ou celles d'un jeu), rechargées à chaque fin de session. */
export function usePerfSessions(gameId?: string) {
  const [sessions, setSessions] = useState<PerfSession[] | null>(null)
  const reload = useCallback(() => {
    perfService
      .sessions(gameId)
      .then(setSessions)
      .catch(() => setSessions([]))
  }, [gameId])
  useEffect(() => {
    void Promise.resolve().then(reload)
  }, [reload])
  // La dernière version de `reload` (le jeu affiché peut changer).
  const latest = useRef(reload)
  useEffect(() => {
    latest.current = reload
  })
  useSubscription(() => perfService.onSessionEnded(() => latest.current()))
  return { sessions, reload }
}

/** Prévient quand un rapport vient d'être enregistré. */
export function useSessionEnded(callback: (ended: SessionEnded) => void) {
  const latest = useRef(callback)
  useEffect(() => {
    latest.current = callback
  })
  useSubscription(() => perfService.onSessionEnded((ended) => latest.current(ended)))
}
