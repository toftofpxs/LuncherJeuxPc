import { useEffect, useRef } from 'react'
import { isPadCaptured, setInputMode, setPad } from '../lib/inputState'
import type { Direction } from '../lib/spatialNav'

/** Boutons, nommés par position (disposition « standard » du navigateur). */
export type PadButton =
  | 'south' // A / Croix
  | 'east' // B / Rond
  | 'west' // X / Carré
  | 'north' // Y / Triangle
  | 'lb' // LB / L1
  | 'rb' // RB / R1
  | 'lt' // LT / L2
  | 'rt' // RT / R2
  | 'select' // Affichage / Créer
  | 'start' // Menu / Options
  | 'ls'
  | 'rs'

const BUTTONS: PadButton[] = [
  'south',
  'east',
  'west',
  'north',
  'lb',
  'rb',
  'lt',
  'rt',
  'select',
  'start',
  'ls',
  'rs',
]

export type GamepadActions = {
  /** Croix directionnelle ou stick gauche, avec répétition si maintenu. */
  onDirection: (direction: Direction) => void
  onButton: (button: PadButton) => void
  /** Stick droit vertical : pixels à faire défiler pour cette image. */
  onScroll?: (pixels: number) => void
}

const STICK_THRESHOLD = 0.5
const SCROLL_DEADZONE = 0.2
const SCROLL_SPEED = 22
const REPEAT_DELAY = 380
const REPEAT_INTERVAL = 120

/** Lit la manette à chaque image et traduit ses entrées en actions. */
export function useGamepad(actions: GamepadActions) {
  const latest = useRef(actions)
  useEffect(() => {
    latest.current = actions
  })

  useEffect(() => {
    let frame = 0
    let held: Direction | null = null
    let nextRepeat = 0
    const pressed = new Set<PadButton>()

    const poll = (now: number) => {
      frame = requestAnimationFrame(poll)
      const pad = navigator.getGamepads?.().find((candidate) => candidate?.connected) ?? null
      setPad(pad)
      // Fenêtre en arrière-plan (un jeu tourne) : la manette ne nous concerne plus.
      if (!pad || !document.hasFocus()) {
        held = null
        pressed.clear()
        return
      }
      const down = (index: number) => pad.buttons[index]?.pressed ?? false
      const [x = 0, y = 0, , ry = 0] = pad.axes

      const direction: Direction | null =
        down(12) || y < -STICK_THRESHOLD
          ? 'up'
          : down(13) || y > STICK_THRESHOLD
            ? 'down'
            : down(14) || x < -STICK_THRESHOLD
              ? 'left'
              : down(15) || x > STICK_THRESHOLD
                ? 'right'
                : null
      // Page Manette en test : la manette ne pilote plus l'interface. Ce qui
      // est tenu est noté comme déjà vu : rien ne se déclenche à la sortie.
      if (isPadCaptured()) {
        held = direction
        BUTTONS.forEach((button, index) => (down(index) ? pressed.add(button) : pressed.delete(button)))
        return
      }
      if (direction !== held) {
        held = direction
        nextRepeat = now + REPEAT_DELAY
        if (direction) {
          setInputMode('pad')
          latest.current.onDirection(direction)
        }
      } else if (direction && now >= nextRepeat) {
        nextRepeat = now + REPEAT_INTERVAL
        latest.current.onDirection(direction)
      }

      BUTTONS.forEach((button, index) => {
        const isDown = down(index)
        if (isDown && !pressed.has(button)) {
          pressed.add(button)
          setInputMode('pad')
          latest.current.onButton(button)
        } else if (!isDown) {
          pressed.delete(button)
        }
      })

      if (Math.abs(ry) > SCROLL_DEADZONE) {
        setInputMode('pad')
        // Courbe progressive : précis au début, rapide à fond.
        latest.current.onScroll?.(Math.sign(ry) * ry * ry * SCROLL_SPEED)
      }
    }

    frame = requestAnimationFrame(poll)
    return () => cancelAnimationFrame(frame)
  }, [])
}
