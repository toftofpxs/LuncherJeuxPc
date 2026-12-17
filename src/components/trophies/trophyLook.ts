/** Habillage des profils de trophées : couleurs portées, titres, dates. */
import type { CSSProperties } from 'react'
import type { Loadout } from '../../services/trophyService'

/** Couleur de profil : accent des pages de trophées et couleur du pseudo. */
export const PROFILE_COLORS: Record<string, string> = {
  color_cobalt: '#4f7dff',
  color_emerald: '#2fbf71',
  color_amber: '#f0a23a',
  color_violet: '#9b6bff',
  color_pearl: '#eadfc3',
  color_neon_pink: '#ff4fd8',
  color_cyan: '#2de2e6',
}

/** Titre porté (nom de l'objet, sinon rien). */
export function titleOf(loadout: Loadout | undefined, names: Map<string, string>): string | null {
  const id = loadout?.title
  return id ? (names.get(id) ?? null) : null
}

/** Style d'accent tiré de la couleur portée. */
export function accentStyle(loadout: Loadout | undefined): CSSProperties | undefined {
  const color = loadout?.color ? PROFILE_COLORS[loadout.color] : undefined
  return color ? ({ '--accent': color, '--trophy-accent': color } as CSSProperties) : undefined
}

export const shortDate = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })
