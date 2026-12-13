export type Platform = 'steam' | 'epic' | 'ubisoft' | 'ea' | 'xbox' | 'rockstar' | 'other' | 'custom'

/** Miroir de la struct Rust `Game` (src-tauri/src/models.rs). */
export type Achievement = {
  name: string
  description: string | null
  icon: string | null
  achieved: boolean
  /** Timestamp Unix en secondes. */
  unlockedAt: number | null
  /** Pourcentage mondial de joueurs l'ayant débloqué (si la plateforme le fournit). */
  rarity?: number | null
}

export type Achievements = {
  total: number
  unlocked: number
  /** Débloqués d'abord. Peut contenir moins d'entrées que `total`. */
  items: Achievement[]
}

export type Game = {
  id: string
  title: string
  platform: Platform
  platformId: string
  installPath: string | null
  executable: string | null
  launchUri: string | null
  coverUrl: string | null
  backdropUrl: string | null
  /** Fiche Steam associée, y compris pour un jeu d'une autre plateforme. */
  steamAppId: string | null
  /** Bandeau de la fiche Steam, visuel de secours. */
  headerUrl: string | null
  description: string | null
  publisher: string | null
  releaseYear: number | null
  genres: string[]
  favorite: boolean
  /** Timestamp Unix en secondes. */
  lastPlayed: number | null
  playCount: number
  /** Temps de jeu total en minutes (plateforme + mesuré par le launcher). */
  playtimeMinutes: number
  achievements: Achievements | null
  /** FPS moyen relevé par AMD Software. */
  averageFps: number | null
  developer: string | null
  /** Date de sortie, AAAA-MM-JJ. */
  releaseDate: string | null
  sizeBytes: number | null
  installedVersion: string | null
  /** Date de la dernière mise à jour installée (timestamp Unix). */
  lastUpdated: number | null
  /** Temps de jeu corrigé à la main (la plateforme ne l'expose pas sur le PC). */
  playtimeAdjusted?: boolean
  addedAt: number
}

/** Annonce officielle (actualité ou note de patch). */
export type NewsItem = {
  title: string
  url: string
  /** Timestamp Unix en secondes. */
  date: number
  summary: string
  body: string
  isPatch: boolean
}

export type GameNews = {
  /** `null` : aucune source d'actualités pour ce jeu. */
  source: string | null
  items: NewsItem[]
  fetchedAt: number | null
  /** Source injoignable : contenu issu du cache. */
  stale: boolean
}

/** Jeu masqué de la bibliothèque. */
export type HiddenGame = { id: string; title: string; platform: Platform }

/** Session lancée depuis le Gaming Hub. */
export type Session = {
  startedAt: number
  /** `null` : durée non mesurée. */
  durationSeconds: number | null
}

export type GameSession = Session & { gameId: string }

/** Catégories de l'accueil, dans l'ordre des onglets. Seules celles qui
 * contiennent au moins un jeu sont affichées. Les genres viennent des fiches
 * Steam ; les plateformes et « Récents » sont toujours connus. */
export const CATEGORIES = [
  'ALL',
  'FAVORITES',
  'RECENT',
  'ACTION',
  'ADVENTURE',
  'ROLEPLAYING',
  'FPS',
  'RACING',
  'SPORTS',
  'SIMULATION',
  'STRATEGY',
  'CASUAL',
  'INDIE',
  'MMO',
  'FREE_TO_PLAY',
  'EARLY_ACCESS',
  'PLATFORM_STEAM',
  'PLATFORM_EPIC',
  'PLATFORM_XBOX',
  'PLATFORM_UBISOFT',
  'PLATFORM_EA',
  'PLATFORM_ROCKSTAR',
  'PLATFORM_OTHER',
  'PLATFORM_CUSTOM',
] as const

export type Category = (typeof CATEGORIES)[number]

export const CATEGORY_LABELS: Record<Category, string> = {
  ALL: 'Jeux',
  FAVORITES: 'Favoris',
  RECENT: 'Récents',
  ACTION: 'Action',
  ADVENTURE: 'Aventure',
  ROLEPLAYING: 'RPG',
  FPS: 'FPS',
  RACING: 'Course',
  SPORTS: 'Sport',
  SIMULATION: 'Simulation',
  STRATEGY: 'Stratégie',
  CASUAL: 'Détente',
  INDIE: 'Indé',
  MMO: 'MMO',
  FREE_TO_PLAY: 'Free-to-play',
  EARLY_ACCESS: 'Accès anticipé',
  PLATFORM_STEAM: 'Steam',
  PLATFORM_EPIC: 'Epic Games',
  PLATFORM_XBOX: 'Xbox',
  PLATFORM_UBISOFT: 'Ubisoft',
  PLATFORM_EA: 'EA',
  PLATFORM_ROCKSTAR: 'Rockstar',
  PLATFORM_OTHER: 'Autres jeux',
  PLATFORM_CUSTOM: 'Ajoutés',
}

/** Première catégorie de plateforme (séparateur dans la barre d'onglets). */
export const isPlatformCategory = (category: Category) => category.startsWith('PLATFORM_')

export const PLATFORM_LABELS: Record<Platform, string> = {
  steam: 'Steam',
  epic: 'Epic Games',
  ubisoft: 'Ubisoft Connect',
  ea: 'EA App',
  xbox: 'Xbox',
  rockstar: 'Rockstar Games',
  other: 'PC',
  custom: 'PC',
}
