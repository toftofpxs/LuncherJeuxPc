import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Relève une donnée à intervalle régulier tant que `active` est vrai (le
 * Quick Menu ouvert sur la bonne section) : rien ne tourne menu fermé.
 * Une erreur n'efface pas la dernière valeur connue.
 */
export function usePolling<T>(load: () => Promise<T>, intervalMs: number, active: boolean, key = '') {
  const [data, setData] = useState<T | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  const latest = useRef(load)
  useEffect(() => {
    latest.current = load
  })
  const generation = useRef(0)

  const refresh = useCallback(async () => {
    const id = generation.current
    try {
      const value = await latest.current()
      if (id !== generation.current) return
      setData(value)
      setError(null)
    } catch (caught) {
      if (id !== generation.current) return
      setError(caught instanceof Error ? caught.message : String(caught))
    }
  }, [])

  useEffect(() => {
    if (!active) return
    generation.current += 1
    void Promise.resolve().then(refresh)
    const timer = window.setInterval(() => void refresh(), intervalMs)
    return () => {
      generation.current += 1
      window.clearInterval(timer)
    }
  }, [active, intervalMs, refresh, key])

  return { data, error, refresh }
}
