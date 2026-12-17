/** Habillage des thèmes de profil (couleurs partagées par les aperçus et le profil). */
import type { CSSProperties } from 'react'

/** Couleurs d'un thème : accent, deux teintes de fond. */
export const THEMES: Record<string, { accent: string; from: string; to: string }> = {
  theme_midnight: { accent: '#b9c6e4', from: '#1a2340', to: '#0a0e1a' },
  theme_cyberpunk: { accent: '#f5e663', from: '#1d2a2e', to: '#07090b' },
  theme_neon: { accent: '#ff4fd8', from: '#2b0d3d', to: '#0b0612' },
  theme_deep_space: { accent: '#8f9bff', from: '#1b1d5c', to: '#05061a' },
  theme_pitlane: { accent: '#ff4b3e', from: '#2a1414', to: '#0d0b0b' },
  theme_glacier: { accent: '#9fe3ff', from: '#173a52', to: '#08131c' },
  theme_gold: { accent: '#ffcf6b', from: '#2b2210', to: '#070604' },
}

/** Variables CSS d'un thème de profil porté (accent et teintes de fond). */
export function themeStyle(theme: string | null | undefined): CSSProperties | undefined {
  const palette = theme ? THEMES[theme] : undefined
  return palette ? ({ '--ptheme-accent': palette.accent, '--ptheme-from': palette.from, '--ptheme-to': palette.to } as CSSProperties) : undefined
}
