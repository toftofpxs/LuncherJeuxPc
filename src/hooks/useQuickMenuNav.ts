import { useEffect, useRef } from 'react'
import { nudgeRange } from '../lib/rangeInput'
import { setInputMode } from '../lib/inputState'
import { isTextField, type KeyboardTarget } from '../lib/textFields'
import { candidates, findInDirection, reveal, type Direction } from '../lib/spatialNav'
import { quickMenuService } from '../services/quickMenuService'
import type { PadEvent } from '../types/quickMenu'

type Actions = {
  /** B / Rond / Échap. */
  onBack: () => void
  /** LB / RB, Page préc. / Page suiv. */
  onSwitchSection: (offset: -1 | 1) => void
  /** Y / Triangle : lecture / pause. */
  onNorth?: () => void
  /** LT / RT : morceau précédent / suivant. */
  onTrack?: (offset: -1 | 1) => void
  /** Stick droit ↑ / ↓ : volume de la musique. */
  onVolume?: (step: 1 | -1) => void
  onPadKind?: (kind: PadEvent['pad']) => void
  /** A sur un champ de texte : ouvrir le clavier virtuel. */
  onTextField?: (field: KeyboardTarget) => void
  /** Bouton pris en charge avant la navigation (clavier virtuel ouvert) ; `true` : traité. */
  onPadButton?: (button: string) => boolean
}

/** Zone de navigation : le clavier virtuel ou la boîte de confirmation s'ils sont ouverts. */
function scope(root: HTMLElement): HTMLElement {
  return root.querySelector<HTMLElement>('.vkeyboard') ?? document.querySelector<HTMLElement>('.dialog') ?? root
}

/** Déplace le focus dans la direction donnée, à l'intérieur du menu. */
export function moveFocus(root: HTMLElement, direction: Direction) {
  const zone = scope(root)
  const pool = candidates([zone])
  if (pool.length === 0) return
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null
  // Curseur : ←/→ le règlent.
  if (active instanceof HTMLInputElement && active.type === 'range' && (direction === 'left' || direction === 'right')) {
    nudgeRange(active, direction === 'left' ? -1 : 1)
    return
  }
  if (!active || !pool.includes(active)) {
    const first = zone.querySelector<HTMLElement>('[data-qm-primary]') ?? pool[0]
    first?.focus()
    return
  }
  const nav = zone.querySelector<HTMLElement>('.qm-nav')
  const inNav = !!nav?.contains(active)
  // Sur la barre des sections, ←/→ restent sur la barre.
  const horizontal = direction === 'left' || direction === 'right'
  let target = findInDirection(active, direction, inNav && horizontal ? pool.filter((el) => nav!.contains(el)) : pool)
  if (target && nav) {
    if (!inNav && nav.contains(target)) {
      // On entre dans la barre par l'icône de la section affichée.
      target = nav.querySelector<HTMLElement>('.qm-nav__item.is-active') ?? target
    } else if (inNav && !nav.contains(target)) {
      // Et dans la section par son action principale.
      target = zone.querySelector<HTMLElement>('.qm__content [data-qm-primary]:not([disabled])') ?? target
    }
  }
  if (target) {
    target.focus({ preventScroll: true })
    reveal(target, 'smooth')
  }
}

/**
 * Navigation du Quick Menu : flèches du clavier et événements de manette
 * envoyés par le backend (lus en arrière-plan, voir `quickmenu/pad.rs`).
 */
export function useQuickMenuNav(rootRef: React.RefObject<HTMLElement | null>, enabled: boolean, actions: Actions) {
  const latest = useRef(actions)
  useEffect(() => {
    latest.current = actions
  })

  useEffect(() => {
    if (!enabled) return
    const keys: Record<string, Direction> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }
    const onKeyDown = (event: KeyboardEvent) => {
      const root = rootRef.current
      if (!root || event.defaultPrevented) return
      const direction = keys[event.key]
      if (direction) {
        event.preventDefault()
        moveFocus(root, direction)
      } else if (event.key === 'Escape') {
        // Une boîte de confirmation gère son propre Échap (capture).
        event.preventDefault()
        latest.current.onBack()
      } else if (event.key === 'PageUp' || event.key === 'PageDown') {
        event.preventDefault()
        latest.current.onSwitchSection(event.key === 'PageUp' ? -1 : 1)
      }
    }
    window.addEventListener('keydown', onKeyDown)

    const stop = quickMenuService.onPad((event) => {
      const root = rootRef.current
      if (!root) return
      setInputMode('pad')
      latest.current.onPadKind?.(event.pad)
      if (event.kind === 'direction') {
        moveFocus(root, event.value as Direction)
        return
      }
      if (event.kind === 'stick') {
        latest.current.onVolume?.(event.value === 'rs_up' ? 1 : -1)
        return
      }
      if (latest.current.onPadButton?.(event.value)) return
      switch (event.value) {
        case 'south': {
          const active = document.activeElement
          if (active instanceof HTMLElement && root.contains(active) && active !== document.body) {
            // Champ de texte : A ouvre le clavier virtuel (comme dans le Hub).
            if (isTextField(active) && latest.current.onTextField) latest.current.onTextField(active)
            else active.click()
          }
          else moveFocus(root, 'down')
          break
        }
        case 'east':
          // Même chemin que la touche Échap (ferme d'abord une confirmation).
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
          break
        case 'lb':
        case 'rb':
          if (!document.querySelector('.dialog')) latest.current.onSwitchSection(event.value === 'lb' ? -1 : 1)
          break
        case 'north':
          latest.current.onNorth?.()
          break
        case 'lt':
        case 'rt':
          latest.current.onTrack?.(event.value === 'lt' ? -1 : 1)
          break
        default:
          break
      }
    })
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      void stop.then((unlisten) => unlisten())
    }
  }, [enabled, rootRef])
}
