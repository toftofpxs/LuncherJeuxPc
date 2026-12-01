import { DEMO_CATALOG, demoHistory, demoOffers } from '../data/storeDemo'
import { applyQuery, isOnSale } from '../lib/storePresentation'
import { isDesktop } from './libraryService'
import type {
  StoreFacets,
  StoreGame,
  StoreGameDetails,
  StoreHome,
  StoreQuery,
  StoreResults,
  WishlistEntry,
} from '../types/store'

/** Ce que l'accueil du Store sait de la bibliothèque, pour les recommandations. */
export type LibraryProfile = {
  /** Genres des jeux installés, du plus joué au moins joué. */
  genres: string[]
  /** Identifiants Steam déjà possédés (exclus des recommandations). */
  ownedSteamIds: string[]
}

/**
 * Seul point de contact entre les pages du Store et leurs données. Les pages
 * ne savent pas d'où viennent les jeux : l'implémentation de démo ci-dessous
 * sera remplacée par le backend Rust (`src-tauri/src/store/`) sans toucher
 * aux composants.
 */
export interface StoreService {
  /** Données fictives : l'interface l'affiche en permanence. */
  readonly demo: boolean
  home(profile: LibraryProfile, signal?: AbortSignal): Promise<StoreHome>
  facets(signal?: AbortSignal): Promise<StoreFacets>
  search(query: StoreQuery, signal?: AbortSignal): Promise<StoreResults>
  details(id: string, signal?: AbortSignal): Promise<StoreGameDetails>
  /** Jeux par identifiant (wishlist). Les inconnus sont omis. */
  games(ids: string[], signal?: AbortSignal): Promise<StoreGame[]>
  wishlist(): Promise<WishlistEntry[]>
  addToWishlist(id: string): Promise<WishlistEntry[]>
  removeFromWishlist(id: string): Promise<WishlistEntry[]>
  setTargetPrice(id: string, price: number | null): Promise<WishlistEntry[]>
}

/* ---------------- Démo ---------------- */

const abortError = () => new DOMException('Requête annulée', 'AbortError')

/** Latence simulée, pour voir les états de chargement ; annulable. */
function delay<T>(value: () => T, signal?: AbortSignal, ms = 260 + Math.random() * 260): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError())
    const timer = window.setTimeout(() => {
      try {
        resolve(value())
      } catch (error) {
        reject(error)
      }
    }, ms)
    signal?.addEventListener('abort', () => {
      window.clearTimeout(timer)
      reject(abortError())
    })
  })
}

const WISHLIST_KEY = 'gaminghub.store.wishlist'

function readWishlist(): WishlistEntry[] {
  try {
    const raw = localStorage.getItem(WISHLIST_KEY)
    const parsed = raw ? (JSON.parse(raw) as WishlistEntry[]) : []
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function writeWishlist(entries: WishlistEntry[]): WishlistEntry[] {
  try {
    localStorage.setItem(WISHLIST_KEY, JSON.stringify(entries))
  } catch {
    // Stockage indisponible : la wishlist reste en mémoire pour la session.
  }
  return entries
}

const released = DEMO_CATALOG.filter((game) => !game.comingSoon)
const top = (games: StoreGame[], count = 12) => games.slice(0, count)

const demoService: StoreService = {
  demo: true,
  home(profile, signal) {
    return delay(() => {
      const owned = new Set(profile.ownedSteamIds)
      const liked = new Set(profile.genres.slice(0, 4))
      const recommended = released
        .filter((game) => !game.steamAppId || !owned.has(game.steamAppId))
        .map((game) => ({ game, score: game.genres.filter((genre) => liked.has(genre)).length }))
        .filter(({ score }) => score > 0)
        .sort((a, b) => b.score - a.score || a.game.popularity - b.game.popularity)
        .map(({ game }) => game)
      const paid = released.filter((game) => game.price)
      return {
        featured: [...released]
          .filter((game) => game.heroUrl)
          .sort((a, b) => (b.price?.cut ?? 0) * 0.4 - a.popularity - ((a.price?.cut ?? 0) * 0.4 - b.popularity))
          .slice(0, 5),
        rails: [
          { id: 'trending', title: 'Tendances du moment', games: top(released) },
          {
            id: 'new',
            title: 'Nouveautés',
            games: top([...released].sort((a, b) => (b.releaseDate ?? '').localeCompare(a.releaseDate ?? ''))),
          },
          {
            id: 'deals',
            title: 'Meilleures promotions',
            games: top(released.filter(isOnSale).sort((a, b) => (b.price?.cut ?? 0) - (a.price?.cut ?? 0))),
          },
          { id: 'free', title: 'Jeux gratuits', games: top(released.filter((game) => game.free)) },
          { id: 'upcoming', title: 'Prochaines sorties', games: top(DEMO_CATALOG.filter((game) => game.comingSoon)) },
          { id: 'indie', title: 'Jeux indépendants', games: top(released.filter((game) => game.genres.includes('Indé'))) },
          {
            id: 'for-you',
            title: 'Recommandés pour vous',
            subtitle: profile.genres.length ? `D’après vos genres : ${profile.genres.slice(0, 3).join(', ')}` : undefined,
            games: top(recommended),
          },
          {
            id: 'top-sellers',
            title: 'Meilleures ventes',
            games: top([...paid].sort((a, b) => (a.popularity % 7) - (b.popularity % 7) || a.popularity - b.popularity)),
          },
        ].filter((rail) => rail.games.length > 0),
      }
    }, signal)
  },
  facets(signal) {
    return delay(() => {
      const genres = new Map<string, number>()
      for (const game of DEMO_CATALOG) for (const genre of game.genres) genres.set(genre, (genres.get(genre) ?? 0) + 1)
      return {
        genres: [...genres.entries()].sort((a, b) => b[1] - a[1]).map(([genre]) => genre),
        publishers: [...new Set(DEMO_CATALOG.map((game) => game.publisher).filter((p): p is string => !!p))].sort((a, b) =>
          a.localeCompare(b, 'fr'),
        ),
      }
    }, signal, 120)
  },
  search(query, signal) {
    return delay(() => {
      const all = applyQuery(DEMO_CATALOG, query)
      return { items: all.slice(query.offset, query.offset + query.limit), total: all.length, cached: false }
    }, signal)
  },
  details(id, signal) {
    return delay(() => {
      const game = DEMO_CATALOG.find((candidate) => candidate.id === id)
      if (!game) throw new Error('Ce jeu est introuvable dans le catalogue.')
      const offers = demoOffers(game)
      return {
        game,
        offers,
        history: demoHistory(game),
        cached: false,
        pricesCheckedAt: offers.length ? Math.max(...offers.map((offer) => offer.checkedAt)) : null,
        sources: ['Démonstration'],
      }
    }, signal)
  },
  games(ids, signal) {
    return delay(() => ids.map((id) => DEMO_CATALOG.find((game) => game.id === id)).filter((g): g is StoreGame => !!g), signal, 150)
  },
  async wishlist() {
    return readWishlist()
  },
  async addToWishlist(id) {
    const entries = readWishlist()
    if (entries.some((entry) => entry.gameId === id)) return entries
    return writeWishlist([{ gameId: id, addedAt: Math.floor(Date.now() / 1000), targetPrice: null, alerted: false }, ...entries])
  },
  async removeFromWishlist(id) {
    return writeWishlist(readWishlist().filter((entry) => entry.gameId !== id))
  },
  async setTargetPrice(id, price) {
    return writeWishlist(
      readWishlist().map((entry) => (entry.gameId === id ? { ...entry, targetPrice: price, alerted: false } : entry)),
    )
  },
}

/* ---------------- Application (backend Rust) ---------------- */

async function call<T>(command: string, args?: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  if (signal?.aborted) throw abortError()
  const { invoke } = await import('@tauri-apps/api/core')
  const result = await invoke<T>(command, args)
  // La commande Rust ne s'interrompt pas, mais une réponse devenue inutile
  // (filtre changé, page quittée) n'est jamais affichée.
  if (signal?.aborted) throw abortError()
  return result
}

/** La wishlist des versions de démonstration était gardée par le
 * navigateur : elle est reprise une fois dans la base, puis effacée. */
let migration: Promise<void> | null = null
function migrateLocalWishlist(): Promise<void> {
  migration ??= (async () => {
    const local = readWishlist()
    if (local.length === 0) return
    for (const entry of [...local].reverse()) {
      await call('store_wishlist_add', { id: entry.gameId }).catch(() => {})
      if (entry.targetPrice !== null) {
        await call('store_wishlist_set_target', { id: entry.gameId, price: entry.targetPrice }).catch(() => {})
      }
    }
    try {
      localStorage.removeItem(WISHLIST_KEY)
    } catch {
      // Sans importance : les entrées sont déjà dans la base.
    }
  })()
  return migration
}

const tauriService: StoreService = {
  demo: false,
  home: (profile, signal) => call('store_home', { profile }, signal),
  facets: (signal) => call('store_facets', undefined, signal),
  search: (query, signal) => call('store_search', { query }, signal),
  details: (id, signal) => call('store_details', { id }, signal),
  games: (ids, signal) => call('store_games', { ids }, signal),
  async wishlist() {
    await migrateLocalWishlist()
    return call('store_wishlist')
  },
  addToWishlist: (id) => call('store_wishlist_add', { id }),
  removeFromWishlist: (id) => call('store_wishlist_remove', { id }),
  setTargetPrice: (id, price) => call('store_wishlist_set_target', { id, price }),
}

export const storeService: StoreService = isDesktop ? tauriService : demoService
