import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { storeService } from '../services/storeService'
import type { WishlistEntry } from '../types/store'

/* ---------------- Requêtes avec cache ---------------- */

type Entry = { value: unknown; at: number }

/** Cache mémoire des réponses : une page revisitée s'affiche aussitôt, puis
 * se rafraîchit en arrière-plan si la réponse a vieilli. */
const cache = new Map<string, Entry>()
const FRESH_MS = 5 * 60 * 1000

export type RequestState<T> = {
  data: T | null
  /** `loading` sans données : afficher un squelette. */
  status: 'loading' | 'ready' | 'error'
  error: string | null
  /** Les données affichées viennent du cache (rafraîchissement échoué ou en cours). */
  stale: boolean
  reload: () => void
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))
const isAbort = (error: unknown) => error instanceof DOMException && error.name === 'AbortError'

/**
 * Charge `key` avec `fetcher`. Changer de clé annule la requête précédente
 * (les réponses obsolètes ne s'affichent jamais). `null` : rien à charger.
 */
export function useStoreRequest<T>(key: string | null, fetcher: (signal: AbortSignal) => Promise<T>): RequestState<T> {
  const cached = key ? cache.get(key) : undefined
  const [state, setState] = useState<{ key: string | null; data: T | null; error: string | null; loading: boolean }>(() => ({
    key,
    data: (cached?.value as T) ?? null,
    error: null,
    loading: !cached,
  }))
  // « Réessayer » ne force que la clé pour laquelle il a été demandé : les
  // clés suivantes profitent de nouveau du cache.
  const [forced, setForced] = useState<{ key: string | null; attempt: number }>({ key: null, attempt: 0 })
  const attempt = forced.key === key ? forced.attempt : 0

  // Nouvelle clé : on repart du cache de cette clé (rendu immédiat).
  if (state.key !== key) {
    setState({ key, data: (cached?.value as T) ?? null, error: null, loading: !cached })
  }

  useEffect(() => {
    if (!key) return
    const entry = cache.get(key)
    if (entry && Date.now() - entry.at < FRESH_MS && attempt === 0) return
    const controller = new AbortController()
    setState((current) => (current.key === key ? { ...current, loading: true, error: null } : current))
    fetcher(controller.signal)
      .then((value) => {
        cache.set(key, { value, at: Date.now() })
        setState({ key, data: value, error: null, loading: false })
      })
      .catch((error) => {
        if (isAbort(error)) return
        setState((current) => (current.key === key ? { ...current, error: message(error), loading: false } : current))
      })
    return () => controller.abort()
    // Le fetcher change à chaque rendu : seule la clé décide d'un rechargement.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt])

  const reload = useCallback(
    () => setForced((current) => ({ key, attempt: current.key === key ? current.attempt + 1 : 1 })),
    [key],
  )
  const data = state.key === key ? state.data : ((cached?.value as T) ?? null)
  return {
    data,
    status: data ? 'ready' : state.error ? 'error' : 'loading',
    error: state.error,
    stale: !!data && (!!state.error || state.loading),
    reload,
  }
}

/* ---------------- Connexion et saisie ---------------- */

export function useOnline(): boolean {
  return useSyncExternalStore(
    (notify) => {
      window.addEventListener('online', notify)
      window.addEventListener('offline', notify)
      return () => {
        window.removeEventListener('online', notify)
        window.removeEventListener('offline', notify)
      }
    },
    () => navigator.onLine,
  )
}

/** Valeur retardée : la recherche ne part qu'après une pause de frappe. */
export function useDebounced<T>(value: T, ms = 300): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), ms)
    return () => window.clearTimeout(timer)
  }, [value, ms])
  return debounced
}

/* ---------------- Wishlist ---------------- */

let wishlist: WishlistEntry[] = []
let loaded = false
const listeners = new Set<() => void>()

const publish = (next: WishlistEntry[]) => {
  wishlist = next
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  if (!loaded) {
    loaded = true
    void storeService.wishlist().then(publish)
  }
  return () => listeners.delete(listener)
}

export function useWishlist() {
  const entries = useSyncExternalStore(subscribe, () => wishlist)
  return entries
}

export const wishlistActions = {
  has: (id: string) => wishlist.some((entry) => entry.gameId === id),
  async toggle(id: string): Promise<boolean> {
    const adding = !wishlistActions.has(id)
    publish(adding ? await storeService.addToWishlist(id) : await storeService.removeFromWishlist(id))
    return adding
  },
  async remove(id: string) {
    publish(await storeService.removeFromWishlist(id))
  },
  async setTarget(id: string, price: number | null) {
    publish(await storeService.setTargetPrice(id, price))
  },
}
