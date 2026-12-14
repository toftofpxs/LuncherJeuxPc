import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { playSfx } from '../../audio/sfx'
import type { PadButton } from '../../hooks/useGamepad'
import { rumble } from '../../lib/haptics'
import type { PadKind } from '../../lib/inputState'
import { candidates, findInDirection, type Direction } from '../../lib/spatialNav'
import { ChevronLeftIcon, ChevronRightIcon } from '../Icons'
import { HintBar } from '../PadGlyph'
import './onboarding.css'

/**
 * Coque commune des guides de découverte (Gaming, Social) : étapes plein
 * écran en fondu enchaîné, progression, « Passer le guide », navigation au
 * clavier, à la souris et à la manette. Chaque guide fournit ses étapes,
 * son fond et ses démonstrations.
 */

/** Commandes transmises par la fenêtre principale (manette). */
export type OnboardingControls = {
  direction: (direction: Direction) => void
  button: (button: PadButton) => void
}

export type GuideStep = {
  id: string
  /** Teinte de l'ambiance lumineuse de l'étape. */
  hue: number
  eyebrow: string
  title: string
  lead?: string
  points?: string[]
  /** Écran centré (ouverture, arrivée) plutôt que texte + démonstration. */
  hero?: boolean
}

/** Fin du guide : passé, action principale ou action secondaire de la dernière étape. */
export type GuideResult = { skipped: boolean; step: number; action: 'primary' | 'secondary' }

/** Réglages communs passés par la fenêtre principale. */
export type GuideHostProps = {
  /** Étape d'ouverture (reprise d'un guide commencé). */
  startStep: number
  /** Animations réduites ou coupées (Paramètres › Animations). */
  motion: 'full' | 'reduced' | 'off'
  padKind: PadKind
  showHints: boolean
  controlsRef: RefObject<OnboardingControls | null>
  onStep: (step: number) => void
  onFinish: (result: GuideResult) => void
}

type Props = GuideHostProps & {
  /** Univers présenté : ambiance et nom affiché en haut à gauche. */
  universe: 'gaming' | 'social'
  label: string
  brand: ReactNode
  steps: GuideStep[]
  background: (step: GuideStep) => ReactNode
  renderHero: (step: GuideStep) => ReactNode
  renderVisual: (step: GuideStep) => ReactNode
  firstLabel: string
  lastLabel: string
  /** Seconde action de la dernière étape (ex. « Retour à mon espace Gaming »). */
  secondaryLastLabel?: string
}

const LEAVE_MS = 520
const EXIT_MS = 900

export function GuideShell({
  universe,
  label,
  brand,
  steps,
  background,
  renderHero,
  renderVisual,
  firstLabel,
  lastLabel,
  secondaryLastLabel,
  startStep,
  motion,
  padKind,
  showHints,
  controlsRef,
  onStep,
  onFinish,
}: Props) {
  const last = steps.length - 1
  const [step, setStep] = useState(() => Math.min(Math.max(startStep, 0), last))
  // Étape qui s'efface pendant l'arrivée de la suivante (fondu enchaîné).
  const [leaving, setLeaving] = useState<{ step: number; key: number } | null>(null)
  const [direction, setDirection] = useState(1)
  const [exiting, setExiting] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const primaryRef = useRef<HTMLButtonElement>(null)
  const counter = useRef(0)
  const animated = motion !== 'off'

  const goTo = useCallback(
    (target: number) => {
      if (exiting || target === step || target < 0 || target > last) return
      playSfx(target > step ? 'tab' : 'back')
      setDirection(target > step ? 1 : -1)
      if (animated) setLeaving({ step, key: ++counter.current })
      setStep(target)
      onStep(target)
    },
    [step, last, exiting, animated, onStep],
  )
  const next = useCallback(() => goTo(step + 1), [goTo, step])
  const previous = useCallback(() => goTo(step - 1), [goTo, step])

  const finish = useCallback(
    (skipped: boolean, action: GuideResult['action'] = 'primary') => {
      if (exiting) return
      playSfx(skipped ? 'close' : 'launch')
      setExiting(true)
      window.setTimeout(() => onFinish({ skipped, step, action }), animated ? EXIT_MS : 0)
    },
    [exiting, animated, onFinish, step],
  )
  const advance = useCallback(() => (step === last ? finish(false) : next()), [step, last, finish, next])

  useEffect(() => {
    if (!leaving) return
    const timer = window.setTimeout(() => setLeaving(null), LEAVE_MS)
    return () => window.clearTimeout(timer)
  }, [leaving])

  // Nouvelle étape : si le focus a disparu avec l'ancienne, il revient sur
  // l'action principale (Entrée / A continue tout de suite).
  useEffect(() => {
    const active = document.activeElement
    if (!active || active === document.body || !rootRef.current?.contains(active) || active.closest('[inert]')) {
      primaryRef.current?.focus({ preventScroll: true })
    }
  }, [step])

  /** Flèches et croix : élément le plus proche dans la direction, dans le guide. */
  const navigate = useCallback((dir: Direction) => {
    const root = rootRef.current
    if (!root) return false
    const pool = candidates([root])
    const current = document.activeElement
    if (!(current instanceof HTMLElement) || !pool.includes(current)) {
      primaryRef.current?.focus({ preventScroll: true })
      return true
    }
    // Depuis la barre du bas (↑) ou du haut (↓) : d'abord la démonstration
    // de l'étape, avant l'autre barre.
    const fromBar =
      (dir === 'up' && current.closest('.onb__nav')) || (dir === 'down' && current.closest('.onb__top'))
    const content = fromBar ? pool.filter((element) => element.closest('.onb__step.is-entering')) : []
    const target = (content.length ? findInDirection(current, dir, content) : null) ?? findInDirection(current, dir, pool)
    if (!target) return false
    target.focus({ preventScroll: true })
    return true
  }, [])

  // Clavier : le guide garde la main tant qu'il est ouvert.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'F11') return
      const target = event.target
      const typing = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement
      const arrows: Record<string, Direction> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }
      const dir = arrows[event.key]
      // Dans un champ de démonstration, ←/→ déplacent le curseur.
      if (dir && !(typing && (dir === 'left' || dir === 'right'))) {
        event.preventDefault()
        if (!navigate(dir) && !event.repeat) playSfx('edge')
      } else if (event.key === 'PageDown') {
        event.preventDefault()
        advance()
      } else if (event.key === 'PageUp' || (event.key === 'Escape' && !typing)) {
        event.preventDefault()
        previous()
      } else if (event.key === 'Escape' && typing) {
        ;(target as HTMLElement).blur()
        primaryRef.current?.focus({ preventScroll: true })
      } else if (event.key === 'Tab') {
        // Le focus reste dans le guide.
        const pool = rootRef.current ? candidates([rootRef.current]) : []
        if (!pool.length) return
        const index = pool.indexOf(document.activeElement as HTMLElement)
        const next = pool[(index + (event.shiftKey ? -1 : 1) + pool.length) % pool.length]
        event.preventDefault()
        next.focus({ preventScroll: true })
      }
      // Les champs de démonstration gardent leurs touches (Entrée envoie) ;
      // le reste de l'application ne reçoit rien.
      if (!(typing && rootRef.current?.contains(target as Node))) event.stopPropagation()
    }
    window.addEventListener('keydown', onKeyDown, { capture: true })
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true })
  }, [navigate, advance, previous])

  // Manette (relayée par la fenêtre principale).
  useEffect(() => {
    controlsRef.current = {
      direction: (dir) => {
        if (navigate(dir)) void rumble('move')
        else void rumble('edge')
      },
      button: (button) => {
        if (button === 'south') {
          const active = document.activeElement
          if (active instanceof HTMLElement && rootRef.current?.contains(active)) active.click()
          else primaryRef.current?.focus({ preventScroll: true })
          void rumble('select')
        } else if (button === 'east' || button === 'lb') {
          previous()
          void rumble('back')
        } else if (button === 'rb' || button === 'start') {
          advance()
          void rumble('tab')
        }
      },
    }
    return () => {
      controlsRef.current = null
    }
  }, [controlsRef, navigate, advance, previous])

  useEffect(() => {
    primaryRef.current?.focus({ preventScroll: true })
  }, [])

  const def = steps[step]

  const renderStep = (index: number): ReactNode => {
    const item = steps[index]
    if (item.hero) return renderHero(item)
    return (
      <div className="onb-split">
        <div className="onb-copy">
          <p className="onb-copy__eyebrow">
            <span>{String(index).padStart(2, '0')}</span>
            {item.eyebrow}
          </p>
          <h2 className="onb-copy__title">{item.title}</h2>
          {item.lead && <p className="onb-copy__lead">{item.lead}</p>}
          {item.points && (
            <ul className="onb-copy__points">
              {item.points.map((point, i) => (
                <li key={point} style={{ '--i': i } as React.CSSProperties}>
                  {point}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="onb-visual">{renderVisual(item)}</div>
      </div>
    )
  }

  const primary = (
    <button ref={primaryRef} type="button" className="onb-button onb-button--primary" data-sound="none" onClick={advance}>
      {step === 0 ? firstLabel : step === last ? lastLabel : 'Suivant'}
      {step < last && <ChevronRightIcon />}
    </button>
  )

  return (
    <div
      ref={rootRef}
      className={`onb onb--${universe} ${exiting ? 'is-exiting' : ''} ${def.hero ? 'is-hero' : ''}`}
      style={{ '--onb-hue': def.hue, '--dir': direction } as React.CSSProperties}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      data-step={def.id}
    >
      <div className="onb__bg" aria-hidden="true">
        {background(def)}
        <div className="onb__aurora" />
        <div className="onb__vignette" />
      </div>

      <header className="onb__top">
        <span className="onb__brand">{brand}</span>
        <nav className="onb__progress" aria-label="Étapes du guide">
          {steps.map((item, index) => (
            <button
              key={item.id}
              type="button"
              className={`onb__dot ${index === step ? 'is-current' : ''} ${index < step ? 'is-done' : ''}`}
              aria-label={`Étape ${index + 1} sur ${steps.length}${item.eyebrow ? ` : ${item.eyebrow}` : ''}`}
              aria-current={index === step ? 'step' : undefined}
              onClick={() => goTo(index)}
            >
              <span />
            </button>
          ))}
        </nav>
        {step < last ? (
          <button type="button" className="onb__skip" onClick={() => finish(true)}>
            Passer le guide
          </button>
        ) : (
          <span className="onb__skip is-placeholder" />
        )}
      </header>

      <main className="onb__stage" aria-live="polite">
        {leaving && (
          <section key={`leave-${leaving.key}`} className="onb__step is-leaving" inert>
            {renderStep(leaving.step)}
          </section>
        )}
        <section key={`step-${step}`} className="onb__step is-entering">
          {renderStep(step)}
        </section>
      </main>

      {def.hero ? (
        <footer className="onb__nav is-centered">
          {step === last && secondaryLastLabel && (
            <button type="button" className="onb-button onb-button--ghost onb-button--large" onClick={() => finish(false, 'secondary')}>
              {secondaryLastLabel}
            </button>
          )}
          {primary}
        </footer>
      ) : (
        <footer className="onb__nav">
          {step > 0 ? (
            <button type="button" className="onb-button onb-button--ghost" onClick={previous}>
              <ChevronLeftIcon />
              Précédent
            </button>
          ) : (
            <span />
          )}
          <span className="onb__counter" aria-hidden="true">
            {step + 1} / {steps.length}
          </span>
          {primary}
        </footer>
      )}

      {showHints && (
        <HintBar
          kind={padKind}
          hints={[
            { buttons: ['south'], label: 'Choisir' },
            { buttons: ['lb', 'rb'], label: 'Étapes' },
            { buttons: ['east'], label: 'Précédent' },
          ]}
        />
      )}
    </div>
  )
}
