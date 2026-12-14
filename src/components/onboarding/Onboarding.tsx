import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { playSfx } from '../../audio/sfx'
import type { PadButton } from '../../hooks/useGamepad'
import { rumble } from '../../lib/haptics'
import type { PadKind } from '../../lib/inputState'
import { candidates, findInDirection, type Direction } from '../../lib/spatialNav'
import type { Profile } from '../../settings/types'
import type { Game } from '../../types/game'
import { Avatar } from '../Avatar'
import { ChevronLeftIcon, ChevronRightIcon } from '../Icons'
import { HintBar } from '../PadGlyph'
import { CoverWall, CustomizeDemo, ExperienceDemo, HomeDemo, LibraryDemo, OverlayDemo } from './OnboardingDemos'
import './onboarding.css'

/**
 * Guide de bienvenue (« Get Started ») : sept étapes plein écran, chacune
 * avec une démonstration manipulable, au clavier, à la souris ou à la
 * manette. Ouvert à la première connexion d'un compte, ou depuis
 * Paramètres › Préférences générales.
 */

/** Commandes transmises par la fenêtre principale (manette). */
export type OnboardingControls = {
  direction: (direction: Direction) => void
  button: (button: PadButton) => void
}

type StepDef = {
  id: string
  /** Teinte de l'ambiance lumineuse de l'étape. */
  hue: number
  eyebrow: string
  title: string
  lead?: string
  points?: string[]
}

const ONBOARDING_STEPS: StepDef[] = [
  { id: 'welcome', hue: 222, eyebrow: '', title: 'Bienvenue dans Gaming Hub.' },
  {
    id: 'library',
    hue: 200,
    eyebrow: 'Bibliothèque',
    title: 'Tous vos jeux, réunis.',
    lead: 'Gaming Hub repère les jeux installés sur ce PC et les range au même endroit, avec leurs visuels et leurs infos.',
    points: ['Steam, Epic Games, Xbox, Ubisoft Connect, EA App, Rockstar', 'Un jeu manquant ? Ajoutez son .exe à la main', 'Lancement en un clic, quelle que soit la plateforme'],
  },
  {
    id: 'home',
    hue: 262,
    eyebrow: 'Accueil',
    title: 'Votre point de départ.',
    lead: 'Vos derniers jeux en tête, leur univers en plein écran. Sélectionnez un jeu pour essayer.',
    points: ['Jeux récents, favoris et catégories', 'Fond et couleurs du jeu sélectionné', 'Infos du jeu juste en dessous'],
  },
  {
    id: 'experience',
    hue: 168,
    eyebrow: 'Votre expérience',
    title: 'Jouez en sachant tout.',
    lead: 'Performances, statistiques et nouvelles de vos jeux, sans ouvrir d’autre application.',
  },
  {
    id: 'overlay',
    hue: 290,
    eyebrow: 'Overlay',
    title: 'Le Hub, sans quitter la partie.',
    lead: 'L’overlay s’ouvre par-dessus votre jeu et se pilote entièrement à la manette.',
  },
  {
    id: 'customize',
    hue: 320,
    eyebrow: 'Personnalisation',
    title: 'À votre image.',
    lead: 'Thèmes, fonds, sons, animations : chaque détail se règle dans les Paramètres.',
  },
  { id: 'ready', hue: 222, eyebrow: '', title: 'Votre univers gaming est prêt.' },
]

const LAST = ONBOARDING_STEPS.length - 1
const LEAVE_MS = 520
const EXIT_MS = 900

type Props = {
  games: Game[]
  scanning: boolean
  profile: Profile
  /** Étape d'ouverture (reprise d'un guide commencé). */
  startStep: number
  /** Animations réduites ou coupées (Paramètres › Animations). */
  motion: 'full' | 'reduced' | 'off'
  padKind: PadKind
  showHints: boolean
  controlsRef: RefObject<OnboardingControls | null>
  onStep: (step: number) => void
  onFinish: (skipped: boolean, step: number) => void
}

export function Onboarding({ games, scanning, profile, startStep, motion, padKind, showHints, controlsRef, onStep, onFinish }: Props) {
  const [step, setStep] = useState(() => Math.min(Math.max(startStep, 0), LAST))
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
      if (exiting || target === step || target < 0 || target > LAST) return
      playSfx(target > step ? 'tab' : 'back')
      setDirection(target > step ? 1 : -1)
      if (animated) setLeaving({ step, key: ++counter.current })
      setStep(target)
      onStep(target)
    },
    [step, exiting, animated, onStep],
  )
  const next = useCallback(() => goTo(step + 1), [goTo, step])
  const previous = useCallback(() => goTo(step - 1), [goTo, step])

  const finish = useCallback(
    (skipped: boolean) => {
      if (exiting) return
      playSfx(skipped ? 'close' : 'launch')
      setExiting(true)
      window.setTimeout(() => onFinish(skipped, step), animated ? EXIT_MS : 0)
    },
    [exiting, animated, onFinish, step],
  )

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
      const arrows: Record<string, Direction> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }
      const dir = arrows[event.key]
      if (dir) {
        event.preventDefault()
        if (!navigate(dir) && !event.repeat) playSfx('edge')
      } else if (event.key === 'PageDown') {
        event.preventDefault()
        if (step === LAST) finish(false)
        else next()
      } else if (event.key === 'PageUp' || event.key === 'Escape' || event.key === 'Backspace') {
        event.preventDefault()
        previous()
      } else if (event.key === 'Tab') {
        // Le focus reste dans le guide.
        const pool = rootRef.current ? candidates([rootRef.current]) : []
        if (!pool.length) return
        const index = pool.indexOf(document.activeElement as HTMLElement)
        const target = pool[(index + (event.shiftKey ? -1 : 1) + pool.length) % pool.length]
        event.preventDefault()
        target.focus({ preventScroll: true })
      }
      event.stopPropagation()
    }
    window.addEventListener('keydown', onKeyDown, { capture: true })
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true })
  }, [navigate, next, previous, finish, step])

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
          if (step === LAST) finish(false)
          else next()
          void rumble('tab')
        }
      },
    }
    return () => {
      controlsRef.current = null
    }
  }, [controlsRef, navigate, next, previous, finish, step])

  useEffect(() => {
    primaryRef.current?.focus({ preventScroll: true })
  }, [])

  const def = ONBOARDING_STEPS[step]
  const name = profile.name.trim() || 'Joueur'

  const renderStep = (index: number): ReactNode => {
    const item = ONBOARDING_STEPS[index]
    switch (item.id) {
      case 'welcome':
        return (
          <div className="onb-hero">
            <div className="onb-hero__who">
              <Avatar profile={profile} size="medium" showStatus={false} />
              <span>{name}</span>
            </div>
            <h1 className="onb-hero__title">
              {item.title.split(' ').map((word, i) => (
                <span key={i} style={{ '--i': i } as React.CSSProperties}>
                  {word}
                </span>
              ))}
            </h1>
            <p className="onb-hero__tagline">
              <span style={{ '--i': 0 } as React.CSSProperties}>Tous vos jeux.</span>
              <span style={{ '--i': 1 } as React.CSSProperties}>Une seule interface.</span>
              <span style={{ '--i': 2 } as React.CSSProperties}>Votre univers gaming.</span>
            </p>
          </div>
        )
      case 'ready':
        return (
          <div className="onb-hero onb-hero--ready">
            <span className="onb-hero__mark" aria-hidden="true" />
            <h1 className="onb-hero__title">
              {item.title.split(' ').map((word, i) => (
                <span key={i} style={{ '--i': i } as React.CSSProperties}>
                  {word}
                </span>
              ))}
            </h1>
            <p className="onb-hero__lead">
              Retrouvez tous vos jeux au même endroit et profitez pleinement de votre expérience Gaming Hub.
            </p>
            <p className="onb-hero__replay">Ce guide reste disponible dans Paramètres › Préférences générales.</p>
          </div>
        )
      default:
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
            <div className="onb-visual">
              {item.id === 'library' && <LibraryDemo games={games} scanning={scanning} />}
              {item.id === 'home' && <HomeDemo games={games} />}
              {item.id === 'experience' && <ExperienceDemo games={games} />}
              {item.id === 'overlay' && <OverlayDemo games={games} motion={animated} />}
              {item.id === 'customize' && <CustomizeDemo />}
            </div>
          </div>
        )
    }
  }

  const hero = def.id === 'welcome' || def.id === 'ready'
  return (
    <div
      ref={rootRef}
      className={`onb ${exiting ? 'is-exiting' : ''} ${hero ? 'is-hero' : ''}`}
      style={{ '--onb-hue': def.hue, '--dir': direction } as React.CSSProperties}
      role="dialog"
      aria-modal="true"
      aria-label="Guide de bienvenue de Gaming Hub"
      data-step={def.id}
    >
      <div className="onb__bg" aria-hidden="true">
        <CoverWall games={games} converge={def.id === 'ready'} />
        <div className="onb__aurora" />
        <div className="onb__vignette" />
      </div>

      <header className="onb__top">
        <span className="onb__brand">Gaming Hub</span>
        <nav className="onb__progress" aria-label="Étapes du guide">
          {ONBOARDING_STEPS.map((item, index) => (
            <button
              key={item.id}
              type="button"
              className={`onb__dot ${index === step ? 'is-current' : ''} ${index < step ? 'is-done' : ''}`}
              aria-label={`Étape ${index + 1} sur ${ONBOARDING_STEPS.length}${item.eyebrow ? ` : ${item.eyebrow}` : ''}`}
              aria-current={index === step ? 'step' : undefined}
              onClick={() => goTo(index)}
            >
              <span />
            </button>
          ))}
        </nav>
        {step < LAST ? (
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

      <footer className="onb__nav">
        {step > 0 && step < LAST ? (
          <button type="button" className="onb-button onb-button--ghost" onClick={previous}>
            <ChevronLeftIcon />
            Précédent
          </button>
        ) : (
          <span />
        )}
        <span className="onb__counter" aria-hidden="true">
          {step + 1} / {ONBOARDING_STEPS.length}
        </span>
        <button
          ref={primaryRef}
          type="button"
          className="onb-button onb-button--primary"
          data-sound="none"
          onClick={() => (step === LAST ? finish(false) : next())}
        >
          {step === 0 ? 'Découvrir Gaming Hub' : step === LAST ? 'Entrer dans Gaming Hub' : 'Suivant'}
          {step < LAST && <ChevronRightIcon />}
        </button>
      </footer>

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
