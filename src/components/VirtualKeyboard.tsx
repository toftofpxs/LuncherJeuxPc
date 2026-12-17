import { useCallback, useEffect, useImperativeHandle, useState, type Ref } from 'react'
import { createPortal } from 'react-dom'
import type { KeyboardTarget } from '../lib/textFields'
import './VirtualKeyboard.css'

/**
 * Clavier virtuel pour saisir du texte à la manette (recherche, pseudo,
 * prix…). Il écrit dans le vrai champ (événement `input` natif) : la page
 * réagit exactement comme à une frappe au clavier (recherche différée,
 * filtres…). Ses touches sont des boutons, parcourus par la navigation
 * spatiale existante.
 */

/** Actions déclenchées par les boutons de la manette (voir App). */
export type KeyboardHandle = {
  backspace: () => void
  space: () => void
  moveCaret: (offset: number) => void
  toggleShift: () => void
  submit: () => void
}

type Key =
  | { id: string; kind: 'char'; label: string; value: string; wide?: number }
  | { id: string; kind: 'action'; label: string; action: Action; wide?: number }

type Action = 'shift' | 'backspace' | 'space' | 'left' | 'right' | 'letters' | 'accents' | 'symbols' | 'done' | 'clear'
type Layer = 'letters' | 'accents' | 'symbols'

const chars = (text: string): Key[] => [...text].map((c) => ({ id: c, kind: 'char', label: c, value: c }))
const act = (id: Action, label: string, wide?: number): Key => ({ id, kind: 'action', label, action: id, wide })

const BOTTOM: Key[] = [act('left', '‹'), act('right', '›'), act('space', 'Espace', 4), act('clear', 'Effacer tout', 2), act('done', 'OK', 2)]

const LAYOUTS: Record<Layer, Key[][]> = {
  letters: [
    chars('1234567890'),
    chars('azertyuiop'),
    chars('qsdfghjklm'),
    [act('shift', '⇧', 1.5), ...chars("wxcvbn'-"), act('backspace', '⌫', 1.5)],
    [act('accents', 'éà'), act('symbols', '&?'), ...BOTTOM],
  ],
  accents: [
    chars('éèêëàâäù'),
    chars('ûüçîïôöœ'),
    chars('æÿ«»…’–'),
    [act('shift', '⇧', 1.5), ...chars('.,:;!?'), act('backspace', '⌫', 1.5)],
    [act('letters', 'abc'), act('symbols', '&?'), ...BOTTOM],
  ],
  symbols: [
    chars('1234567890'),
    chars('!?@#&*()_'),
    chars('+=/%€$"<>'),
    [...chars('.,:;[]{}~'), act('backspace', '⌫', 1.5)],
    [act('letters', 'abc'), act('accents', 'éà'), ...BOTTOM],
  ],
}

const NUMERIC: Key[][] = [
  chars('123'),
  chars('456'),
  chars('789'),
  [{ id: ',', kind: 'char', label: ',', value: ',' }, ...chars('0'), act('backspace', '⌫')],
  [act('left', '‹'), act('right', '›'), act('done', 'OK')],
]

/** Écrit dans le champ comme une frappe : le setter natif contourne la
 * valeur mémorisée par React, l'événement `input` déclenche `onChange`. */
function writeValue(target: KeyboardTarget, value: string) {
  const prototype = target instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(target, value)
  target.dispatchEvent(new Event('input', { bubbles: true }))
}

function caretOf(target: KeyboardTarget) {
  try {
    return target.selectionEnd ?? target.value.length
  } catch {
    return target.value.length
  }
}

const overlayRoot = () => document.querySelector('.shell') ?? document.body

type Props = {
  target: KeyboardTarget
  /** `submit` : « OK » (Entrée est transmise au champ). */
  onClose: (submit: boolean) => void
  ref?: Ref<KeyboardHandle>
  /** Où afficher le clavier (par défaut : le shell du Hub). Le Quick Menu y passe sa racine. */
  container?: Element | null
}

export function VirtualKeyboard({ target, onClose, ref, container }: Props) {
  const numeric = target instanceof HTMLInputElement && (target.inputMode === 'decimal' || target.inputMode === 'numeric')
  const [text, setText] = useState(() => target.value)
  const [caret, setCaret] = useState(() => caretOf(target))
  const [layer, setLayer] = useState<Layer>('letters')
  // Majuscule pour une lettre ; deux appuis : verrouillage.
  const [shift, setShift] = useState<'off' | 'once' | 'lock'>('off')
  const label = target.getAttribute('aria-label') || target.placeholder || 'Saisie'
  const multiline = target instanceof HTMLTextAreaElement

  const commit = useCallback(
    (next: string, nextCaret: number) => {
      const max = target.maxLength > 0 ? target.maxLength : Infinity
      if (next.length > max) return
      writeValue(target, next)
      setText(next)
      setCaret(nextCaret)
      try {
        target.setSelectionRange(nextCaret, nextCaret)
      } catch {
        // Champ sans sélection : le curseur reste géré ici.
      }
    },
    [target],
  )

  const insert = useCallback(
    (value: string) => {
      const char = shift === 'off' ? value : value.toUpperCase()
      commit(text.slice(0, caret) + char + text.slice(caret), caret + char.length)
      if (shift === 'once') setShift('off')
    },
    [commit, text, caret, shift],
  )

  const backspace = useCallback(() => {
    if (caret > 0) commit(text.slice(0, caret - 1) + text.slice(caret), caret - 1)
  }, [commit, text, caret])

  const moveCaret = useCallback((offset: number) => setCaret((c) => Math.min(Math.max(c + offset, 0), text.length)), [text.length])
  const toggleShift = useCallback(() => setShift((s) => (s === 'off' ? 'once' : s === 'once' ? 'lock' : 'off')), [])

  useImperativeHandle(
    ref,
    () => ({ backspace, space: () => insert(' '), moveCaret, toggleShift, submit: () => onClose(true) }),
    [backspace, insert, moveCaret, toggleShift, onClose],
  )

  // Clavier physique pendant que le clavier virtuel est ouvert : la frappe
  // va dans le champ (et pas dans les raccourcis de l'application).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.altKey || event.metaKey) return
      if (event.key.length === 1) {
        event.preventDefault()
        commit(text.slice(0, caret) + event.key + text.slice(caret), caret + 1)
      } else if (event.key === 'Backspace') {
        event.preventDefault()
        backspace()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [commit, backspace, text, caret])

  const press = (key: Key) => {
    if (key.kind === 'char') return insert(key.value)
    switch (key.action) {
      case 'shift':
        return toggleShift()
      case 'backspace':
        return backspace()
      case 'space':
        return insert(multiline || !numeric ? ' ' : '')
      case 'left':
        return moveCaret(-1)
      case 'right':
        return moveCaret(1)
      case 'clear':
        return commit('', 0)
      case 'done':
        return onClose(true)
      default:
        return setLayer(key.action)
    }
  }

  const rows = numeric ? NUMERIC : LAYOUTS[layer]
  const upper = shift !== 'off'

  return createPortal(
    <div className={`vkeyboard ${numeric ? 'vkeyboard--numeric' : ''}`} role="dialog" aria-label={`Clavier virtuel : ${label}`}>
      <div className="vkeyboard__panel">
        <div className="vkeyboard__field">
          <span className="vkeyboard__label">{label}</span>
          <div className="vkeyboard__text" aria-live="polite">
            {text.slice(0, caret)}
            <span className="vkeyboard__caret" aria-hidden="true" />
            {text.slice(caret)}
            {!text && <span className="vkeyboard__placeholder">{target.placeholder}</span>}
          </div>
        </div>
        <div className="vkeyboard__rows">
          {rows.map((row, index) => (
            <div key={index} className="vkeyboard__row">
              {row.map((key) => {
                const active = (key.kind === 'action' && key.action === 'shift' && upper) || (key.kind === 'action' && key.action === layer)
                return (
                  <button
                    key={key.id}
                    type="button"
                    className={`vkey ${key.kind === 'action' ? 'vkey--action' : ''} ${key.kind === 'action' && key.action === 'done' ? 'vkey--done' : ''} ${active ? 'is-on' : ''} ${shift === 'lock' && key.kind === 'action' && key.action === 'shift' ? 'is-locked' : ''}`}
                    style={{ '--w': key.wide ?? 1 } as React.CSSProperties}
                    data-key={key.id}
                    aria-label={key.kind === 'action' ? ACTION_LABELS[key.action] : undefined}
                    // La souris ne vole pas le focus de la touche active.
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => press(key)}
                  >
                    {key.kind === 'char' && upper ? key.label.toUpperCase() : key.label}
                  </button>
                )
              })}
            </div>
          ))}
        </div>
      </div>
    </div>,
    container ?? overlayRoot(),
  )
}

const ACTION_LABELS: Record<Action, string> = {
  shift: 'Majuscule',
  backspace: 'Effacer',
  space: 'Espace',
  left: 'Curseur à gauche',
  right: 'Curseur à droite',
  letters: 'Lettres',
  accents: 'Accents',
  symbols: 'Symboles',
  done: 'Valider',
  clear: 'Effacer tout',
}
