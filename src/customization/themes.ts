import type { CSSProperties } from 'react'
import type { Preferences, ThemeId } from '../settings/types'
import { readableOn, rgbTriplet, toRgb, luminance } from './color'

export type ThemeDef = {
  id: ThemeId
  label: string
  description: string
  base: 'dark' | 'light'
  bg: string
  surface: string
  /** Couleur d'accentuation proposée avec le thème. */
  accent: string
  /** Lueurs d'ambiance par défaut (quand aucun jeu n'impose les siennes). */
  glow: [string, string]
}

export const THEMES: ThemeDef[] = [
  {
    id: 'dark',
    label: 'Dark Gaming',
    description: 'Le thème d’origine : noir profond, visuels en avant.',
    base: 'dark',
    bg: '#05070c',
    surface: '#141822',
    accent: '#ffffff',
    glow: ['#3a4a6b', '#1b2233'],
  },
  {
    id: 'playstation',
    label: 'PlayStation Inspired',
    description: 'Bleu nuit console, accent bleu vif, halo lumineux.',
    base: 'dark',
    bg: '#000a24',
    surface: '#0c1a40',
    accent: '#3d8bff',
    glow: ['#0b4dd6', '#00113d'],
  },
  {
    id: 'midnight',
    label: 'Midnight Blue',
    description: 'Marine sombre et reposant pour les sessions de nuit.',
    base: 'dark',
    bg: '#070b1a',
    surface: '#121a34',
    accent: '#7aa2ff',
    glow: ['#28407a', '#0d1430'],
  },
  {
    id: 'cyberpunk',
    label: 'Cyberpunk',
    description: 'Violet nocturne, néons rose et cyan.',
    base: 'dark',
    bg: '#0a0612',
    surface: '#22102f',
    accent: '#ff2bd6',
    glow: ['#b0179e', '#0aa6c2'],
  },
  {
    id: 'amoled',
    label: 'AMOLED Black',
    description: 'Noir absolu, contrastes nets, économe sur les écrans OLED.',
    base: 'dark',
    bg: '#000000',
    surface: '#0c0c0c',
    accent: '#ffffff',
    glow: ['#1a1a1a', '#000000'],
  },
  {
    id: 'light',
    label: 'Light Mode',
    description: 'Clair et lumineux, pour les pièces éclairées.',
    base: 'light',
    bg: '#eaedf3',
    surface: '#f8f9fc',
    accent: '#ffffff',
    glow: ['#c9d6f2', '#eef1f7'],
  },
  {
    id: 'custom',
    label: 'Custom Theme',
    description: 'Vos couleurs de fond et de panneaux.',
    base: 'dark',
    bg: '#0b1020',
    surface: '#1a2238',
    accent: '#43d17a',
    glow: ['#1f3a5c', '#0b1020'],
  },
]

export const themeOf = (id: ThemeId): ThemeDef => THEMES.find((theme) => theme.id === id) ?? THEMES[0]

/** Thème effectif (le thème personnalisé lit ses couleurs dans les préférences). */
export function resolveTheme(preferences: Pick<Preferences, 'theme' | 'customBg' | 'customSurface'>): ThemeDef {
  const theme = themeOf(preferences.theme)
  if (theme.id !== 'custom') return theme
  const bg = toRgb(preferences.customBg) ? preferences.customBg : theme.bg
  const surface = toRgb(preferences.customSurface) ? preferences.customSurface : theme.surface
  return { ...theme, bg, surface, base: luminance(bg) > 0.45 ? 'light' : 'dark' }
}

/** Couleurs imposées par l'ambiance du jeu sélectionné. */
export type DynamicColors = { accent: string; glow: [string, string] } | null

/** Variables CSS et attributs du shell dérivés des préférences. */
export function shellAppearance(preferences: Preferences, dynamic: DynamicColors = null) {
  const theme = resolveTheme(preferences)
  const light = theme.base === 'light'
  const chosen = dynamic?.accent ?? preferences.accent
  const white = chosen.toLowerCase() === '#ffffff'
  // L'accent « Blanc » devient l'encre du thème clair ; les liens gardent
  // une teinte lisible dans les deux thèmes.
  const accent = white ? (light ? '#10141e' : '#ffffff') : chosen
  const accentText = white
    ? light
      ? '#2f6fe0'
      : '#9cc4ff'
    : light
      ? `color-mix(in srgb, ${chosen} 70%, #000)`
      : chosen
  const fg = light ? '#10141e' : '#ffffff'
  const button = preferences.buttonColor && toRgb(preferences.buttonColor) ? preferences.buttonColor : fg
  const glow = dynamic?.glow ?? theme.glow
  const scale = (value: number) => Math.max(0, value) / 50

  return {
    attributes: {
      'data-theme': theme.base,
      'data-palette': theme.id,
      'data-motion': preferences.motion,
      'data-effects': preferences.effects ? 'on' : 'off',
      'data-transitions': preferences.transitions ? 'on' : 'off',
      'data-backdrop': preferences.backdrop === 'dimmed' ? 'artwork' : preferences.backdrop,
      'data-density': preferences.density,
      'data-nav': preferences.navStyle,
      'data-micro': preferences.microInteractions ? 'on' : 'off',
      'data-shade': preferences.wallpaperGradient ? 'on' : 'off',
      'data-wp-motion': preferences.wallpaperMotion ? 'on' : 'off',
    },
    style: {
      '--accent': accent,
      '--accent-text': accentText,
      '--select': preferences.selectionColor && toRgb(preferences.selectionColor) ? preferences.selectionColor : accent,
      '--button': button,
      '--button-text': readableOn(button),
      '--bg': theme.bg,
      '--paper': rgbTriplet(theme.bg),
      '--surface': rgbTriplet(theme.surface),
      '--ink': light ? '16, 20, 30' : '255, 255, 255',
      '--fg': fg,
      '--glow-1': glow[0],
      '--glow-2': glow[1],
      // 50 = valeurs d'origine de l'interface.
      '--panel-alpha': (0.55 + preferences.panelOpacity * 0.009).toFixed(3),
      '--glass-sheen': (preferences.glass * 0.0016).toFixed(3),
      '--glass-edge': (0.04 + preferences.glass * 0.0024).toFixed(3),
      '--blur-scale': scale(preferences.blur).toFixed(2),
      '--radius-scale': scale(preferences.radius).toFixed(2),
      '--wp-blur': `${(preferences.wallpaperBlur * 0.3).toFixed(1)}px`,
      '--wp-bright': (preferences.wallpaperBrightness / 100).toFixed(2),
      '--wp-opacity': (preferences.wallpaperOpacity / 100).toFixed(2),
    } as CSSProperties,
  }
}
