import { toSrc } from '../lib/gamePresentation'
import { isVideo } from '../services/customizationService'

/**
 * Bibliothèque de fonds prédéfinis, entièrement générés en CSS (aucune image
 * sous droits, aucun téléchargement). Les fonds « animés » bougent par
 * `transform` uniquement (composité par le GPU, sans repeindre l'écran).
 */
export type WallpaperCategory = 'gaming' | 'abstract' | 'minimal' | 'futuristic'

export type WallpaperPreset = {
  id: string
  name: string
  category: WallpaperCategory
  background: string
  animated?: boolean
  /** Couleurs d'ambiance associées (accent, lueurs). */
  colors: { accent: string; glow: [string, string] }
}

export const WALLPAPER_CATEGORIES: Record<WallpaperCategory, string> = {
  gaming: 'Gaming',
  abstract: 'Abstraits',
  minimal: 'Minimalistes',
  futuristic: 'Futuristes',
}

export const WALLPAPERS: WallpaperPreset[] = [
  {
    id: 'waves',
    name: 'Vagues console',
    category: 'gaming',
    animated: true,
    background:
      'radial-gradient(120% 80% at 20% 110%, #1a6dff 0%, transparent 55%), radial-gradient(90% 70% at 85% 0%, #0a2a8a 0%, transparent 60%), linear-gradient(160deg, #020a2a 0%, #00133f 45%, #000614 100%)',
    colors: { accent: '#3d8bff', glow: ['#0b4dd6', '#00113d'] },
  },
  {
    id: 'arena',
    name: 'Arène',
    category: 'gaming',
    background:
      'radial-gradient(70% 60% at 50% 120%, #ff5a1f 0%, transparent 60%), radial-gradient(60% 50% at 10% 0%, #5a1020 0%, transparent 70%), linear-gradient(180deg, #120507 0%, #24090c 60%, #3a0f08 100%)',
    colors: { accent: '#ff7a3d', glow: ['#ff5a1f', '#3a0f08'] },
  },
  {
    id: 'forest',
    name: 'Forêt pixel',
    category: 'gaming',
    background:
      'radial-gradient(80% 60% at 70% 10%, #9be37a33 0%, transparent 60%), repeating-linear-gradient(90deg, #ffffff05 0 2px, transparent 2px 22px), linear-gradient(180deg, #0f2a18 0%, #173d22 50%, #2a2112 100%)',
    colors: { accent: '#7ed957', glow: ['#3f8f3a', '#2a2112'] },
  },
  {
    id: 'aurora',
    name: 'Aurore',
    category: 'abstract',
    animated: true,
    background:
      'radial-gradient(60% 50% at 25% 30%, #20d3a6aa 0%, transparent 70%), radial-gradient(55% 45% at 70% 25%, #6a5cffaa 0%, transparent 70%), radial-gradient(70% 60% at 50% 100%, #0b3d6b 0%, transparent 70%), linear-gradient(180deg, #03060f 0%, #071022 100%)',
    colors: { accent: '#4fe0c0', glow: ['#20d3a6', '#6a5cff'] },
  },
  {
    id: 'nebula',
    name: 'Nébuleuse',
    category: 'abstract',
    animated: true,
    background:
      'radial-gradient(45% 40% at 30% 40%, #ff4fa3aa 0%, transparent 70%), radial-gradient(50% 45% at 72% 60%, #5b3cffaa 0%, transparent 70%), radial-gradient(30% 25% at 60% 20%, #ffb35c55 0%, transparent 70%), linear-gradient(135deg, #090414 0%, #120826 100%)',
    colors: { accent: '#ff6fb5', glow: ['#ff4fa3', '#5b3cff'] },
  },
  {
    id: 'ember',
    name: 'Braises',
    category: 'abstract',
    background:
      'radial-gradient(80% 60% at 80% 90%, #ff8a3d88 0%, transparent 65%), radial-gradient(60% 50% at 10% 20%, #c2185b55 0%, transparent 70%), linear-gradient(200deg, #160806 0%, #2b0d08 100%)',
    colors: { accent: '#ffb547', glow: ['#ff8a3d', '#c2185b'] },
  },
  {
    id: 'slate',
    name: 'Ardoise',
    category: 'minimal',
    background: 'linear-gradient(180deg, #1b2029 0%, #0d1016 100%)',
    colors: { accent: '#c9d4e6', glow: ['#2a3140', '#0d1016'] },
  },
  {
    id: 'mist',
    name: 'Brume',
    category: 'minimal',
    background: 'radial-gradient(100% 80% at 50% 0%, #3b4558 0%, transparent 70%), linear-gradient(180deg, #161a22 0%, #0b0d12 100%)',
    colors: { accent: '#a9b8d6', glow: ['#3b4558', '#0b0d12'] },
  },
  {
    id: 'paper',
    name: 'Papier',
    category: 'minimal',
    background: 'radial-gradient(120% 100% at 50% 0%, #ffffff 0%, transparent 70%), linear-gradient(180deg, #e9ecf2 0%, #d5dbe6 100%)',
    colors: { accent: '#2f6fe0', glow: ['#c9d6f2', '#eef1f7'] },
  },
  {
    id: 'neon-grid',
    name: 'Grille néon',
    category: 'futuristic',
    animated: true,
    background:
      'linear-gradient(180deg, transparent 55%, #ff2bd622 55.2%, transparent 56%), repeating-linear-gradient(90deg, #2ef2ff22 0 1px, transparent 1px 64px), repeating-linear-gradient(0deg, #ff2bd61a 0 1px, transparent 1px 64px), radial-gradient(60% 40% at 50% 55%, #ff2bd655 0%, transparent 70%), linear-gradient(180deg, #07020f 0%, #1a0629 60%, #2a0838 100%)',
    colors: { accent: '#ff2bd6', glow: ['#ff2bd6', '#2ef2ff'] },
  },
  {
    id: 'circuit',
    name: 'Circuit',
    category: 'futuristic',
    background:
      'repeating-linear-gradient(45deg, #2ef2ff0d 0 2px, transparent 2px 40px), repeating-linear-gradient(-45deg, #2ef2ff0a 0 2px, transparent 2px 40px), radial-gradient(70% 60% at 50% 50%, #0b3a4a 0%, transparent 75%), linear-gradient(180deg, #02080c 0%, #041219 100%)',
    colors: { accent: '#2ef2ff', glow: ['#0b8fa8', '#041219'] },
  },
  {
    id: 'horizon',
    name: 'Horizon synthwave',
    category: 'futuristic',
    animated: true,
    background:
      'radial-gradient(30% 22% at 50% 62%, #ffcf5c 0%, #ff6a3d 45%, transparent 75%), linear-gradient(180deg, #0d0221 0%, #3b0a4f 50%, #ff3d7f 62%, #12021f 62.4%, #12021f 100%)',
    colors: { accent: '#ff6a3d', glow: ['#ff3d7f', '#3b0a4f'] },
  },
]

export const wallpaperPreset = (source: string): WallpaperPreset | undefined =>
  source.startsWith('preset:') ? WALLPAPERS.find((w) => `preset:${w.id}` === source) : undefined

/** Calque de fond prêt à afficher. */
export type BackdropVisual = {
  key: string
  /** Valeur CSS `background-image` (ou `background` pour un preset). */
  background?: string
  video?: string
  animated?: boolean
  /** Images candidates, de la plus nette à la plus sûre : le fond prend la
   * première qui charge et adapte son cadrage à sa taille réelle. */
  images?: string[]
}

/** Fond d'une source (preset, URL ou fichier importé). */
export function visualOf(source: string): BackdropVisual | null {
  if (!source) return null
  const preset = wallpaperPreset(source)
  if (preset) return { key: source, background: preset.background, animated: preset.animated }
  const src = toSrc(source)
  if (!src) return null
  if (isVideo(source)) return { key: source, video: src }
  return { key: source, background: `url("${src}")`, images: [src] }
}
