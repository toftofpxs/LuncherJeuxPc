import { useState } from 'react'
import type { View } from '../lib/settingsSections'

export type Universe = 'gaming' | 'social'

/** Univers d'une page : l'accueil est le Gaming, la page Amis le Social. */
const universeOf = (view: View): Universe | null =>
  view === 'friends' ? 'social' : view === 'home' ? 'gaming' : null

/**
 * Passage d'un univers à l'autre (accueil ↔ Social) : un voile lumineux
 * traverse l'écran avec le nom de l'univers d'arrivée. Purement décoratif
 * (aucun clic intercepté), le contexte de chaque espace est conservé.
 */
export function UniverseTransition({ view, enabled }: { view: View; enabled: boolean }) {
  const universe = universeOf(view)
  const [state, setState] = useState<{ last: Universe | null; flash: { id: number; to: Universe } | null }>({
    last: universe,
    flash: null,
  })
  // Changement d'univers détecté pendant le rendu (pas d'effet en cascade).
  if (universe && universe !== state.last) {
    setState({
      last: universe,
      flash: enabled && state.last ? { id: (state.flash?.id ?? 0) + 1, to: universe } : state.flash,
    })
  }
  if (!state.flash) return null
  return (
    <div
      key={state.flash.id}
      className={`universe-flash is-${state.flash.to}`}
      aria-hidden="true"
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget) setState((current) => ({ ...current, flash: null }))
      }}
    >
      <span className="universe-flash__label">{state.flash.to === 'social' ? 'Social' : 'Gaming'}</span>
    </div>
  )
}
