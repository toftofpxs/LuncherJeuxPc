/**
 * Types du Gaming Hub Store. Ils sont indépendants des fournisseurs (Steam,
 * IsThereAnyDeal, CheapShark…) : le backend normalise chaque source vers ces
 * formes, et l'interface ne connaît qu'elles.
 */

/** Sections du Store, dans l'ordre de navigation (LB / RB). */
export const STORE_SECTIONS = [
  { id: 'home', label: 'Accueil' },
  { id: 'discover', label: 'Découvrir' },
  { id: 'deals', label: 'Promotions' },
  { id: 'wishlist', label: 'Wishlist' },
  { id: 'search', label: 'Recherche' },
] as const

export type StoreSection = (typeof STORE_SECTIONS)[number]['id']

/** Montant dans une devise. Toujours accompagné de sa devise : on ne
 * convertit jamais un prix sans le dire. */
export type Money = {
  amount: number
  /** Code ISO 4217 (EUR par défaut). */
  currency: string
}

/** Prix de référence d'un jeu (meilleure offre vérifiée, édition standard). */
export type PriceSummary = {
  current: Money
  /** Prix hors promotion ; `null` si inconnu. */
  regular: Money | null
  /** Réduction en pourcentage (0 si aucune). */
  cut: number
  /** Boutique de la meilleure offre. */
  store: string
  /** Plus bas historique, si la source le fournit. */
  lowest: { price: Money; store: string; date: string } | null
  /** Fin de la promotion (ISO), si connue. */
  dealEndsAt: string | null
}

export type Rating = {
  /** Source affichée (« Steam », « Metacritic »…), toujours attribuée. */
  source: string
  /** Note affichée telle que la source la donne. */
  label: string
  /** Note ramenée à 0–100 pour la jauge ; `null` quand la source ne donne
   * qu'un nombre d'avis (recommandations Steam). */
  score: number | null
  /** Nombre d'avis, si connu. */
  count: number | null
  url: string | null
}

/** Paires (intitulé, valeur), dans l'ordre de la fiche. */
export type Requirements = {
  minimum: [string, string][]
  recommended: [string, string][] | null
}

export type StoreGame = {
  id: string
  title: string
  /** Fiche Steam, pour l'association avec la bibliothèque et les visuels. */
  steamAppId: string | null
  shortDescription: string
  description: string
  developer: string | null
  publisher: string | null
  genres: string[]
  /** Date de sortie (AAAA-MM-JJ) ; `null` si non annoncée. */
  releaseDate: string | null
  /** Pas encore sorti. */
  comingSoon: boolean
  /** Jaquette verticale. */
  coverUrl: string | null
  /** Visuel panoramique. */
  heroUrl: string | null
  /** Bandeau officiel (460×215), adresse exacte donnée par la boutique :
   * repli quand les grands visuels n'existent pas. */
  headerUrl: string | null
  /** Logo détouré, si disponible. */
  logoUrl: string | null
  screenshots: string[]
  /** Vidéo MP4 / WebM directement lisible ; `null` sinon. */
  trailerUrl: string | null
  /** Plateformes de jeu (Windows, Steam Deck…). */
  platforms: string[]
  /** Boutiques qui vendent le jeu. */
  stores: string[]
  free: boolean
  /** `null` : aucun prix vérifié (ne jamais en inventer un). */
  price: PriceSummary | null
  ratings: Rating[]
  requirements: Requirements | null
  /** Rang de popularité (plus petit = plus populaire). */
  popularity: number
}

/** Offre d'une boutique pour une édition précise. */
export type StoreOffer = {
  store: string
  /** « Standard », « Deluxe », « Ultimate »… jamais mélangées. */
  edition: string
  price: Money
  regular: Money | null
  cut: number
  /** Région de disponibilité (« FR », « UE »…). */
  region: string
  url: string
  /** Dernière vérification (timestamp Unix, secondes). */
  checkedAt: number
  /** DRM / plateforme d'activation (Steam, Epic, GOG…). */
  drm: string | null
}

export type PricePoint = { date: string; price: number }

export type StoreRail = {
  id: string
  title: string
  subtitle?: string
  games: StoreGame[]
}

export type StoreHome = {
  featured: StoreGame[]
  rails: StoreRail[]
  /** Source injoignable : listes issues du cache. */
  cached?: boolean
}

export type StoreSort = 'popularity' | 'price_asc' | 'price_desc' | 'cut' | 'release'

export type StoreQuery = {
  text: string
  genres: string[]
  publisher: string | null
  minPrice: number | null
  maxPrice: number | null
  freeOnly: boolean
  dealsOnly: boolean
  /** Sortie : toutes, déjà sorties, à venir, ou depuis une année. */
  release: 'any' | 'released' | 'upcoming' | 'recent'
  /** Réduction minimale (%), pour les promotions. */
  minCut: number | null
  sort: StoreSort
  /** Pagination par lots. */
  offset: number
  limit: number
}

export const DEFAULT_QUERY: StoreQuery = {
  text: '',
  genres: [],
  publisher: null,
  minPrice: null,
  maxPrice: null,
  freeOnly: false,
  dealsOnly: false,
  release: 'any',
  minCut: null,
  sort: 'popularity',
  offset: 0,
  limit: 24,
}

export type StoreResults = {
  items: StoreGame[]
  total: number
  /** Réponse issue du cache (source injoignable ou hors ligne). */
  cached: boolean
}

/** Facettes proposées par le catalogue (genres, éditeurs). */
export type StoreFacets = {
  genres: string[]
  publishers: string[]
}

export type StoreGameDetails = {
  game: StoreGame
  offers: StoreOffer[]
  history: PricePoint[]
  cached: boolean
  /** Date de la dernière actualisation des prix (timestamp Unix). */
  pricesCheckedAt: number | null
  /** Sources des prix, toujours attribuées (« Steam », « IsThereAnyDeal »). */
  sources: string[]
}

export type WishlistEntry = {
  gameId: string
  /** Timestamp Unix (secondes). */
  addedAt: number
  /** Prix cible en euros ; `null` : pas d'alerte. */
  targetPrice: number | null
  /** Une alerte a déjà été envoyée pour le prix actuel. */
  alerted: boolean
}

/** Entrée de wishlist avec le jeu (et donc son prix) résolu. */
export type WishlistItem = WishlistEntry & { game: StoreGame | null }
