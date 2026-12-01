import { customizationService } from '../services/customizationService'
import { settingsService } from '../services/libraryService'
import { hslToHex, rgbToHsl, type Rgb } from './color'
import { wallpaperPreset } from './wallpapers'

/**
 * Couleurs dominantes d'un visuel de jeu, pour Dynamic Game Atmosphere.
 * L'image est réduite à 64 × 36 pixels, les teintes regroupées par familles,
 * puis la plus présente *et* la plus vive devient l'accent. Résultat mis en
 * cache en mémoire et dans les paramètres (clé « palettes ») : chaque image
 * n'est analysée qu'une fois, même après redémarrage.
 */
export type Palette = {
  /** Couleur d'accentuation lisible sur fond sombre. */
  accent: string
  /** Deux lueurs d'ambiance (couleur principale, couleur secondaire). */
  glow: [string, string]
}

const MAX_ENTRIES = 600
const memory = new Map<string, Palette | null>()
let stored: Record<string, Palette> | null = null
let storedLoading: Promise<void> | null = null
let saveTimer = 0

function loadStored(): Promise<void> {
  storedLoading ??= settingsService
    .get('palettes')
    .then((value) => {
      stored = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, Palette>) : {}
    })
    .catch(() => {
      stored = {}
    })
  return storedLoading
}

function remember(source: string, palette: Palette) {
  if (!stored) stored = {}
  stored[source] = palette
  const keys = Object.keys(stored)
  if (keys.length > MAX_ENTRIES) for (const key of keys.slice(0, keys.length - MAX_ENTRIES)) delete stored[key]
  window.clearTimeout(saveTimer)
  saveTimer = window.setTimeout(() => void settingsService.save('palettes', stored).catch(() => {}), 2000)
}

/** Une analyse à la fois : naviguer vite dans la rangée ne lance pas dix décodages. */
let queue: Promise<unknown> = Promise.resolve()
const serial = <T,>(task: () => Promise<T>): Promise<T> => {
  const run = queue.then(task, task)
  queue = run.catch(() => {})
  return run
}

async function analyze(source: string): Promise<Palette | null> {
  const blob = await customizationService.imageBlob(source)
  const bitmap = await createImageBitmap(blob, { resizeWidth: 64, resizeHeight: 36, resizeQuality: 'low' })
  const canvas = new OffscreenCanvas(64, 36)
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return null
  context.drawImage(bitmap, 0, 0)
  bitmap.close()
  return extract(context.getImageData(0, 0, 64, 36).data)
}

type Bucket = { weight: number; r: number; g: number; b: number; n: number }

/** Regroupe les pixels par teinte (24 familles) et isole les gris. */
export function extract(data: Uint8ClampedArray): Palette | null {
  const buckets: Bucket[] = Array.from({ length: 24 }, () => ({ weight: 0, r: 0, g: 0, b: 0, n: 0 }))
  let grayWeight = 0
  let total = 0
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue
    const rgb: Rgb = [data[i], data[i + 1], data[i + 2]]
    const [h, s, l] = rgbToHsl(rgb)
    total += 1
    if (l < 0.08 || l > 0.94 || s < 0.15) {
      grayWeight += 1
      continue
    }
    // Les couleurs vives et moyennement claires pèsent plus que les ternes.
    const weight = s * (1 - Math.abs(l - 0.5) * 1.4)
    const bucket = buckets[Math.floor(h / 15) % 24]
    bucket.weight += weight
    bucket.r += rgb[0]
    bucket.g += rgb[1]
    bucket.b += rgb[2]
    bucket.n += 1
  }
  if (!total) return null
  const ranked = buckets
    .map((bucket, index) => ({ ...bucket, index }))
    .filter((bucket) => bucket.n > 0)
    .sort((a, b) => b.weight - a.weight)
  const colorful = ranked.reduce((sum, bucket) => sum + bucket.n, 0) / total
  if (!ranked.length || colorful < 0.04 || grayWeight / total > 0.97) {
    // Image presque monochrome : accent froid et discret.
    return { accent: '#dfe6f0', glow: ['#3a4250', '#151922'] }
  }
  const average = (bucket: Bucket): Rgb => [bucket.r / bucket.n, bucket.g / bucket.n, bucket.b / bucket.n]
  const main = ranked[0]
  // Secondaire : la famille la plus forte à au moins 45° de la principale.
  const second =
    ranked.find((bucket) => {
      const distance = Math.abs(bucket.index - main.index)
      return Math.min(distance, 24 - distance) >= 3
    }) ?? ranked[1] ?? main
  const [h1, s1] = rgbToHsl(average(main))
  const [h2, s2] = rgbToHsl(average(second))
  return {
    // Accent : assez saturé et assez clair pour rester lisible sur l'interface sombre.
    accent: hslToHex(h1, Math.max(0.55, Math.min(0.95, s1 + 0.15)), 0.62),
    glow: [hslToHex(h1, Math.max(0.45, s1), 0.42), hslToHex(h2, Math.max(0.35, s2), 0.3)],
  }
}

/** Palette du premier visuel lisible de la liste ; `null` si aucun. */
export async function paletteFor(sources: string[]): Promise<Palette | null> {
  for (const source of sources) {
    const preset = wallpaperPreset(source)
    if (preset) return preset.colors
    if (memory.has(source)) {
      const known = memory.get(source)
      if (known) return known
      continue
    }
    await loadStored()
    const cached = stored?.[source]
    if (cached) {
      memory.set(source, cached)
      return cached
    }
    try {
      const palette = await serial(() => analyze(source))
      memory.set(source, palette)
      if (palette) {
        remember(source, palette)
        return palette
      }
    } catch {
      // Image introuvable ou illisible : on essaie la suivante, sans réessayer celle-ci.
      memory.set(source, null)
    }
  }
  return null
}
