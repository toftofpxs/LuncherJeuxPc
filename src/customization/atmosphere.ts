import { useEffect, useState } from 'react'
import { backdropSources, fallbackGradient, steamArt } from '../lib/gamePresentation'
import { atmosphereOf, useAtmospheres } from '../settings/store'
import type { GameAtmosphere, Preferences } from '../settings/types'
import type { Game } from '../types/game'
import { hslToHex, rgbToHsl, toRgb } from './color'
import { paletteFor } from './palette'
import type { DynamicColors } from './themes'
import { visualOf, wallpaperPreset, type BackdropVisual } from './wallpapers'

/**
 * Dynamic Game Atmosphere : ce que le jeu sélectionné impose à l'interface
 * (fond, couleurs), d'après les réglages globaux et ceux
 * du jeu (« Personnaliser l'ambiance »).
 */

/** Visuels du jeu, du plus fidèle au plus sûr (sources brutes : URL ou chemin). */
export function artworkSources(game: Game): string[] {
  const list = [
    game.backdropUrl,
    steamArt(game, 'library_hero.jpg'),
    game.headerUrl,
    steamArt(game, 'header.jpg'),
    steamArt(game, 'capsule_616x353.jpg'),
    game.coverUrl,
  ]
  return [...new Set(list.filter((source): source is string => !!source))]
}

/** Grands visuels du jeu proposés comme fonds (les petites bannières et la
 * jaquette, trop peu définies pour un plein écran, n'en font pas partie). */
export function backgroundChoices(game: Game): string[] {
  const list = [game.backdropUrl, steamArt(game, 'library_hero.jpg')]
  return [...new Set(list.filter((source): source is string => !!source))]
}

/** Identifiant Steam du jeu (ses captures d'écran servent de fonds). */
export const steamAppIdOf = (game: Game) => game.steamAppId ?? (game.platform === 'steam' ? game.platformId : null)

/** Lueurs d'ambiance tirées d'une couleur imposée à la main. */
function colorsFromAccent(accent: string): DynamicColors {
  const rgb = toRgb(accent)
  if (!rgb) return null
  const [h, s] = rgbToHsl(rgb)
  return { accent, glow: [hslToHex(h, Math.max(0.4, s), 0.4), hslToHex((h + 30) % 360, Math.max(0.3, s * 0.8), 0.24)] }
}

/** Le jeu impose-t-il son univers (réglage global, du jeu, partie en cours) ? */
export function atmosphereActive(preferences: Preferences, atmosphere: GameAtmosphere, gameRunning: boolean) {
  if (!preferences.atmosphere || !atmosphere.enabled) return false
  return !(gameRunning && preferences.atmosphereWhilePlaying === 'off')
}

const ROTATE_MS = 20_000

/** Fond et couleurs à afficher pour le jeu sélectionné. */
export function useGameAtmosphere(game: Game | undefined, preferences: Preferences, gameRunning: boolean) {
  useAtmospheres() // Re-rendu à chaque modification des ambiances.
  const atmosphere = atmosphereOf(game?.id)
  const active = !!game && atmosphereActive(preferences, atmosphere, gameRunning)

  // Alternance entre plusieurs fonds choisis pour le jeu (compteur propre à
  // chaque jeu : il repart de zéro quand on en sélectionne un autre).
  const gameId = game?.id ?? ''
  const [rotation, setRotation] = useState({ gameId: '', index: 0 })
  const rotating = active && atmosphere.rotate && atmosphere.backgrounds.length > 1
  useEffect(() => {
    if (!rotating) return
    const timer = window.setInterval(
      () => setRotation((current) => ({ gameId, index: current.gameId === gameId ? current.index + 1 : 1 })),
      ROTATE_MS,
    )
    return () => window.clearInterval(timer)
  }, [rotating, gameId])
  const rotationIndex = rotation.gameId === gameId ? rotation.index : 0

  const custom = active && atmosphere.backgrounds.length ? atmosphere.backgrounds[rotationIndex % atmosphere.backgrounds.length] : ''

  let visual: BackdropVisual | null = visualOf(preferences.wallpaper)
  if (preferences.backdrop === 'solid') visual = null
  else if (preferences.backdrop !== 'wallpaper' && game && active) {
    visual = (custom && visualOf(custom)) || { key: game.id, background: fallbackGradient(game), images: backdropSources(game) }
  }

  // Couleurs : extraites (et mises en cache) du visuel affiché.
  const wantsAuto = active && preferences.atmosphereColors && atmosphere.autoColors
  const sourcesKey = game && wantsAuto ? (custom ? [custom] : artworkSources(game)).join('|') : ''
  const [palette, setPalette] = useState<{ key: string; colors: DynamicColors } | null>(null)
  useEffect(() => {
    if (!sourcesKey) return
    let cancelled = false
    // Petit délai : défiler vite dans la rangée n'analyse pas chaque jaquette.
    const timer = window.setTimeout(() => {
      void paletteFor(sourcesKey.split('|')).then((result) => {
        if (!cancelled) setPalette({ key: sourcesKey, colors: result })
      })
    }, 180)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [sourcesKey])

  let dynamic: DynamicColors = null
  if (active && preferences.atmosphereColors) {
    if (atmosphere.autoColors) {
      // Tant que la nouvelle palette n'est pas prête, la précédente reste
      // affichée : la transition se fait d'une couleur de jeu à l'autre.
      dynamic = palette?.colors ?? null
    } else if (atmosphere.accent) {
      dynamic = colorsFromAccent(atmosphere.accent)
    }
  } else if (!active && preferences.backdrop !== 'solid') {
    // Fond global prédéfini : ses lueurs accompagnent l'interface.
    const preset = wallpaperPreset(preferences.wallpaper)
    if (preset) dynamic = { accent: preferences.accent, glow: preset.colors.glow }
  }

  return { visual, dynamic, atmosphere, active }
}
