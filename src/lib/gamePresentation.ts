import { convertFileSrc } from '@tauri-apps/api/core'
import { isDesktop } from '../services/libraryService'
import type { Category, Game } from '../types/game'

// Genres des fiches Steam (en anglais, parfois localisés).
const GENRE_TO_CATEGORY: Record<string, Category> = {
  action: 'ACTION',
  adventure: 'ADVENTURE',
  aventure: 'ADVENTURE',
  rpg: 'ROLEPLAYING',
  strategy: 'STRATEGY',
  stratégie: 'STRATEGY',
  racing: 'RACING',
  course: 'RACING',
  sports: 'SPORTS',
  sport: 'SPORTS',
  fps: 'FPS',
  simulation: 'SIMULATION',
  casual: 'CASUAL',
  occasionnel: 'CASUAL',
  indie: 'INDIE',
  indépendant: 'INDIE',
  'massively multiplayer': 'MMO',
  'massivement multijoueur': 'MMO',
  'free to play': 'FREE_TO_PLAY',
  'free-to-play': 'FREE_TO_PLAY',
  'early access': 'EARLY_ACCESS',
  'accès anticipé': 'EARLY_ACCESS',
}

const SHOOTER_PATTERN = /first[- ]person shooter|\bfps\b/i

/** Joué depuis le Hub ou la plateforme ces 30 derniers jours. */
const RECENT_SECONDS = 30 * 86_400

export function matchesCategory(game: Game, category: Category): boolean {
  if (category === 'ALL') return true
  if (category === 'FAVORITES') return game.favorite
  if (category === 'RECENT') {
    return game.lastPlayed !== null && Date.now() / 1000 - game.lastPlayed < RECENT_SECONDS
  }
  if (category.startsWith('PLATFORM_')) {
    return game.platform === category.slice('PLATFORM_'.length).toLowerCase()
  }
  if (game.genres.some((genre) => GENRE_TO_CATEGORY[genre.toLowerCase()] === category)) {
    return true
  }
  // Les stores n'ont pas de genre « FPS » : on le déduit de la description.
  return category === 'FPS' && SHOOTER_PATTERN.test(game.description ?? '')
}

const STEAM_ART = 'https://cdn.cloudflare.steamstatic.com/steam/apps'

export const steamArt = (game: Game, file: string): string | null => {
  const appId = game.steamAppId ?? (game.platform === 'steam' ? game.platformId : null)
  return appId ? `${STEAM_ART}/${appId}/${file}` : null
}

/** Les visuels sont soit des URL, soit des fichiers locaux (jeux Xbox,
 * images du profil). */
export function toSrc(url: string | null): string | null {
  if (!url || /^https?:/i.test(url)) return url
  return isDesktop ? convertFileSrc(url) : null
}

/** Teinte stable par jeu, pour que ceux sans visuel aient chacun leur couleur. */
function hueOf(game: Game): number {
  let hash = 0
  for (const char of game.title) hash = (hash * 31 + char.charCodeAt(0)) % 360
  return hash
}

export function fallbackGradient(game: Game): string {
  const hue = hueOf(game)
  return `linear-gradient(140deg, hsl(${hue} 45% 26%) 0%, hsl(${(hue + 40) % 360} 55% 9%) 100%)`
}

// Une image CSS qui échoue à charger laisse voir la couche suivante : on empile
// donc les sources de la plus fidèle à la plus sûre, sans gestion d'erreur JS.
const layers = (urls: (string | null)[]) =>
  urls
    .filter(Boolean)
    .map((url) => `url("${url}")`)
    .join(', ')

/** Visuel de la tuile ; chaîne vide si le jeu n'a aucune image. */
export function tileImage(game: Game): string {
  return layers([toSrc(game.coverUrl), game.headerUrl, steamArt(game, 'header.jpg')])
}

/** Grand visuel de fond. */
export function backdropImage(game: Game): string {
  const images = layers([
    toSrc(game.backdropUrl),
    game.headerUrl,
    steamArt(game, 'header.jpg'),
    toSrc(game.coverUrl),
  ])
  return images ? `${images}, ${fallbackGradient(game)}` : fallbackGradient(game)
}

/** Sources du grand visuel, de la plus nette à la plus sûre (le fond essaie
 * chacune dans l'ordre et adapte le cadrage à celle qui charge). */
export function backdropSources(game: Game): string[] {
  const list = [
    steamArt(game, 'library_hero_2x.jpg'),
    toSrc(game.backdropUrl),
    steamArt(game, 'library_hero.jpg'),
    game.headerUrl,
    steamArt(game, 'header.jpg'),
    toSrc(game.coverUrl),
  ]
  return [...new Set(list.filter((url): url is string => !!url))]
}

/** Logo détouré du jeu, quand la plateforme en fournit un. */
export function logoUrl(game: Game): string | null {
  return steamArt(game, 'logo.png')
}

const HTML_ENTITIES: Record<string, string> = {
  '&quot;': '"',
  '&amp;': '&',
  '&#39;': "'",
  '&apos;': "'",
  '&lt;': '<',
  '&gt;': '>',
}

/** Les descriptions du Steam Store arrivent avec des entités HTML. */
export function decodeEntities(text: string): string {
  return text.replace(/&(quot|amp|#39|apos|lt|gt);/g, (entity) => HTML_ENTITIES[entity])
}

export function initials(title: string): string {
  const words = title.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  return words
    .slice(0, 2)
    .map((word) => word[0].toUpperCase())
    .join('')
}

export function formatPlaytime(minutes: number): string | null {
  if (minutes <= 0) return null
  if (minutes < 60) return `${minutes} min de jeu`
  const hours = minutes / 60
  const text = hours < 10 ? hours.toFixed(1).replace('.0', '').replace('.', ',') : Math.round(hours)
  return `${text} h de jeu`
}

export function formatBytes(bytes: number): string {
  const units = ['octets', 'Ko', 'Mo', 'Go', 'To']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  const digits = unit >= 3 && value < 100 ? 1 : 0
  return `${value.toLocaleString('fr-FR', { maximumFractionDigits: digits })} ${units[unit]}`
}

export function formatDuration(seconds: number): string {
  if (seconds < 60) return 'moins d’une minute'
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest ? `${hours} h ${String(rest).padStart(2, '0')}` : `${hours} h`
}

export function formatDateTime(timestamp: number): string {
  return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }).format(
    timestamp * 1000,
  )
}

/** "2025-01-16" → "16 janv. 2025". */
export function formatReleaseDate(iso: string): string {
  const [year, month, day] = iso.split('-').map(Number)
  if (!year || !month || !day) return iso
  return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium' }).format(
    new Date(year, month - 1, day),
  )
}

export function formatDate(timestamp: number): string {
  return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium' }).format(timestamp * 1000)
}

export function formatLastPlayed(timestamp: number | null): string {
  if (!timestamp) return 'Jamais lancé'
  const days = Math.floor((Date.now() / 1000 - timestamp) / 86400)
  if (days <= 0) return "Joué aujourd'hui"
  if (days === 1) return 'Joué hier'
  return `Joué il y a ${days} jours`
}
