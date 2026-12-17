import { useEffect, useState } from 'react'
import { friendlyError } from '../services/friendsService'

/**
 * Chargement d'une donnée du serveur, relu quand `deps` change. Les données
 * précédentes restent affichées pendant la relecture (pas de clignotement).
 */
export function useRemote<T>(load: () => Promise<T>, deps: unknown[]): { data: T | null; error: string | null } {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    load().then(
      (next) => {
        if (!alive) return
        setData(next)
        setError(null)
      },
      (failure) => alive && setError(friendlyError(failure)),
    )
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return { data, error }
}
