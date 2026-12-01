import type { PadButton } from '../hooks/useGamepad'
import type { PadKind } from '../lib/inputState'
import { buttonName, BUTTON_TEXT } from '../lib/padLabels'

const XBOX_LETTERS: Partial<Record<PadButton, string>> = { south: 'A', east: 'B', west: 'X', north: 'Y' }

/** Symboles PlayStation dessinés en SVG (croix, rond, carré, triangle). */
function PlayStationShape({ button }: { button: PadButton }) {
  const common = { fill: 'none', stroke: 'currentColor', strokeWidth: 2.2, strokeLinecap: 'round' as const }
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      {button === 'south' && <path d="M5.5 5.5l9 9M14.5 5.5l-9 9" {...common} />}
      {button === 'east' && <circle cx="10" cy="10" r="5" {...common} />}
      {button === 'west' && <rect x="5" y="5" width="10" height="10" rx="0.6" {...common} />}
      {button === 'north' && <path d="M10 4.6l5.6 9.8H4.4z" {...common} strokeLinejoin="round" />}
    </svg>
  )
}

/** Manette générique : losange de quatre boutons, celui à presser plein. */
function GenericFace({ button }: { button: PadButton }) {
  const dots: [PadButton, number, number][] = [
    ['north', 10, 4.5],
    ['west', 4.5, 10],
    ['east', 15.5, 10],
    ['south', 10, 15.5],
  ]
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      {dots.map(([name, cx, cy]) => (
        <circle
          key={name}
          cx={cx}
          cy={cy}
          r={2.8}
          fill={name === button ? 'currentColor' : 'none'}
          stroke="currentColor"
          strokeWidth={1.3}
        />
      ))}
    </svg>
  )
}

function MenuLines() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <path d="M5 6.5h10M5 10h10M5 13.5h10" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  )
}

function ViewSquares() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <rect x="4" y="4" width="8.5" height="8.5" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <rect x="7.5" y="7.5" width="8.5" height="8.5" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  )
}

export function PadGlyph({ button, kind }: { button: PadButton; kind: PadKind }) {
  const label = buttonName(button, kind)
  const face = button === 'south' || button === 'east' || button === 'west' || button === 'north'
  let content: React.ReactNode
  let shape = 'pill'
  if (face) {
    shape = 'round'
    if (kind === 'xbox') content = XBOX_LETTERS[button]
    else if (kind === 'playstation') content = <PlayStationShape button={button} />
    else content = <GenericFace button={button} />
  } else if (button === 'ls' || button === 'rs') {
    // Sticks : un rond, comme sur la manette.
    shape = 'round glyph--stick'
    content = BUTTON_TEXT[kind][button] ?? button
  } else if ((button === 'start' || button === 'select') && kind !== 'generic') {
    shape = 'round'
    content = button === 'start' ? <MenuLines /> : <ViewSquares />
  } else {
    content = BUTTON_TEXT[kind][button] ?? button
  }
  return (
    <span className={`glyph glyph--${shape} glyph--${kind} glyph--${button}`} role="img" aria-label={label}>
      {content}
    </span>
  )
}

export type Hint = { buttons: PadButton[]; label: string }

/** Rappel des boutons utiles à l'écran courant, en bas à droite. */
export function HintBar({ hints, kind }: { hints: Hint[]; kind: PadKind }) {
  if (!hints.length) return null
  return (
    <div className="hints" aria-hidden="true">
      {hints.map((hint) => (
        <span key={hint.label} className="hints__item">
          {hint.buttons.map((button) => (
            <PadGlyph key={button} button={button} kind={kind} />
          ))}
          {hint.label}
        </span>
      ))}
    </div>
  )
}
