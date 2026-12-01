import type { Game } from '../types/game'
import type { Money, StoreGame, StoreQuery } from '../types/store'

/* ---------------- Prix ---------------- */

const formatters = new Map<string, Intl.NumberFormat>()

export function formatMoney(money: Money): string {
  let formatter = formatters.get(money.currency)
  if (!formatter) {
    formatter = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: money.currency })
    formatters.set(money.currency, formatter)
  }
  return formatter.format(money.amount)
}

/** Libellé de prix d'une carte : jamais de valeur inventée. */
export function priceLabel(game: StoreGame): string {
  if (game.free) return 'Gratuit'
  // Jeu offert (−100 %) : pas « 0,00 € ».
  if (game.price) return game.price.current.amount === 0 ? 'Gratuit' : formatMoney(game.price.current)
  return game.comingSoon ? 'Bientôt' : 'Prix indisponible'
}

export const isOnSale = (game: StoreGame) => !!game.price && game.price.cut > 0

export function formatStoreDate(iso: string | null, comingSoon = false): string {
  if (!iso) return comingSoon ? 'Date à confirmer' : 'Date inconnue'
  const date = new Date(`${iso}T12:00:00`)
  return new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }).format(date)
}

export function formatCheckedAt(seconds: number): string {
  const minutes = Math.round((Date.now() / 1000 - seconds) / 60)
  if (minutes < 1) return 'à l’instant'
  if (minutes < 60) return `il y a ${minutes} min`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `il y a ${hours} h`
  return new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' }).format(new Date(seconds * 1000))
}

/* ---------------- Visuels ---------------- */

function hueOf(title: string) {
  let hash = 0
  for (const char of title) hash = (hash * 31 + char.charCodeAt(0)) % 360
  return hash
}

export function storeGradient(game: StoreGame): string {
  const hue = hueOf(game.title)
  return `linear-gradient(150deg, hsl(${hue} 42% 24%) 0%, hsl(${(hue + 50) % 360} 50% 8%) 100%)`
}

/* ---------------- Recherche approximative ---------------- */

/** Minuscules, sans accents ni ponctuation ni marques (™ ®). */
export function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/** Distance d'édition bornée, où deux lettres inversées (« rign » pour
 * « ring ») comptent pour une seule faute. Au-delà de `max`, renvoie max + 1. */
export function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1
  let before: number[] = []
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const current = [i]
    let best = i
    for (let j = 1; j <= b.length; j++) {
      let cost = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cost = Math.min(cost, before[j - 2] + 1)
      current[j] = cost
      best = Math.min(best, cost)
    }
    if (best > max) return max + 1
    before = previous
    previous = current
  }
  return previous[b.length]
}

/** Pertinence d'un titre pour une recherche (0 : aucun rapport). Tolère
 * une faute de frappe par mot de 4 lettres et plus, deux à partir de 8. */
export function matchScore(title: string, query: string): number {
  const needle = normalize(query)
  if (!needle) return 1
  const haystack = normalize(title)
  if (haystack === needle) return 100
  if (haystack.startsWith(needle)) return 90
  if (haystack.includes(needle)) return 75
  const words = haystack.split(' ')
  let total = 0
  for (const token of needle.split(' ')) {
    let best = 0
    for (const word of words) {
      if (word.startsWith(token)) best = Math.max(best, 10)
      else if (token.length >= 4) {
        const tolerance = token.length >= 8 ? 2 : 1
        // Le mot peut être plus long (frappe en cours) : on compare au préfixe.
        const d = Math.min(distance(token, word, tolerance), distance(token, word.slice(0, token.length), tolerance))
        if (d <= tolerance) best = Math.max(best, 7 - d * 2)
      }
    }
    if (!best) return 0
    total += best
  }
  return Math.min(70, total * 2)
}

/* ---------------- Filtres et tris ---------------- */

const sortPrice = (game: StoreGame) => (game.free ? 0 : (game.price?.current.amount ?? Infinity))

export function applyQuery(catalog: StoreGame[], query: StoreQuery): StoreGame[] {
  const today = new Date().toISOString().slice(0, 10)
  const recent = new Date(Date.now() - 365 * 86400000).toISOString().slice(0, 10)
  const scored = catalog
    .map((game) => ({ game, score: matchScore(game.title, query.text) }))
    .filter(({ game, score }) => {
      if (!score) return false
      if (query.genres.length && !query.genres.every((genre) => game.genres.includes(genre))) return false
      if (query.publisher && game.publisher !== query.publisher) return false
      if (query.freeOnly && !game.free) return false
      if (query.dealsOnly && !isOnSale(game)) return false
      if (query.minCut !== null && (game.price?.cut ?? 0) < query.minCut) return false
      const price = sortPrice(game)
      if (query.minPrice !== null && !(price >= query.minPrice && price !== Infinity)) return false
      if (query.maxPrice !== null && !(price <= query.maxPrice)) return false
      if (query.release === 'upcoming' && !game.comingSoon) return false
      if (query.release === 'released' && game.comingSoon) return false
      if (query.release === 'recent' && (game.comingSoon || !game.releaseDate || game.releaseDate < recent || game.releaseDate > today)) {
        return false
      }
      return true
    })
  const byRelevance = query.text.trim() !== ''
  scored.sort((a, b) => {
    if (byRelevance && a.score !== b.score && query.sort === 'popularity') return b.score - a.score
    switch (query.sort) {
      case 'price_asc':
        return sortPrice(a.game) - sortPrice(b.game)
      case 'price_desc':
        return (sortPrice(b.game) === Infinity ? -1 : sortPrice(b.game)) - (sortPrice(a.game) === Infinity ? -1 : sortPrice(a.game))
      case 'cut':
        return (b.game.price?.cut ?? 0) - (a.game.price?.cut ?? 0)
      case 'release':
        return (b.game.releaseDate ?? '9999').localeCompare(a.game.releaseDate ?? '9999')
      default:
        return a.game.popularity - b.game.popularity
    }
  })
  return scored.map(({ game }) => game)
}

/* ---------------- Association avec la bibliothèque ---------------- */

// Suffixes d'édition ignorés pour comparer les titres (même liste d'esprit
// que la recherche Steam côté Rust).
const EDITION = /\b(game of the year|goty|definitive|complete|deluxe|ultimate|gold|standard|enhanced|remastered)( edition)?$/

const titleKey = (title: string) => normalize(title).replace(EDITION, '').trim()

/** Jeu installé correspondant : d'abord par identifiant Steam (fiable), puis
 * par titre normalisé identique (jamais par ressemblance approximative). */
export function findInLibrary(game: StoreGame, library: Game[]): Game | undefined {
  if (game.steamAppId) {
    const byId = library.find(
      (owned) => owned.steamAppId === game.steamAppId || (owned.platform === 'steam' && owned.platformId === game.steamAppId),
    )
    if (byId) return byId
  }
  const key = titleKey(game.title)
  return key ? library.find((owned) => titleKey(owned.title) === key) : undefined
}

/* ---------------- Sources des visuels ---------------- */

// Essayées dans l'ordre par <Art> : les grands visuels « bibliothèque »
// n'existent pas pour tous les jeux, le bandeau officiel toujours.
type Visual = Pick<StoreGame, 'coverUrl' | 'heroUrl' | 'headerUrl' | 'screenshots'>

/** Jaquette verticale (cartes, wishlist, fiche). */
export const coverSources = (game: Visual) => [game.coverUrl, game.headerUrl]
/** Grand visuel panoramique (mise en avant, bannière de la fiche). */
export const heroSources = (game: Visual) => [game.heroUrl, game.screenshots[0] ?? null, game.headerUrl]
/** Visuel 16:9 léger (cartes larges, vignettes, genres). */
export const wideSources = (game: Visual) => [game.headerUrl, game.screenshots[0] ?? null, game.heroUrl]
