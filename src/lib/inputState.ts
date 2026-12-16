import { useEffect, useSyncExternalStore } from 'react'

/** Famille de manette, pour afficher les bons symboles de boutons. */
export type PadKind = 'xbox' | 'playstation' | 'generic'
/** Dernier périphérique utilisé : règle l'affichage du focus et des aides. */
export type InputMode = 'pad' | 'keys' | 'mouse'

type State = {
  connected: boolean
  kind: PadKind
  /** Nom brut rapporté par le navigateur (`Gamepad.id`). */
  name: string | null
  input: InputMode
}

let state: State = { connected: false, kind: 'generic', name: null, input: 'mouse' }
const listeners = new Set<() => void>()
const set = (patch: Partial<State>) => {
  const next = { ...state, ...patch }
  if (Object.keys(patch).every((key) => next[key as keyof State] === state[key as keyof State])) return
  state = next
  listeners.forEach((listener) => listener())
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Reconnaît la famille d'une manette à partir de son identifiant
 * (nom du produit et identifiants USB : 054c = Sony, 045e = Microsoft). */
export function detectPadKind(id: string): PadKind {
  const text = id.toLowerCase()
  if (/054c|dualsense|dualshock|playstation|ps[345]\b|wireless controller/.test(text)) return 'playstation'
  if (/xbox|xinput|045e/.test(text)) return 'xbox'
  return 'generic'
}

export function setPad(pad: Gamepad | null) {
  if (!pad) set({ connected: false, name: null })
  else if (pad.id !== state.name || !state.connected) {
    set({ connected: true, name: pad.id, kind: detectPadKind(pad.id) })
  }
}

export function setInputMode(input: InputMode) {
  set({ input })
}

/** Manette « capturée » par la page Manette (test en direct, attente d'une
 * touche à réaffecter) : ses boutons ne pilotent plus l'interface. */
let padCaptured = false
export function setPadCaptured(captured: boolean) {
  padCaptured = captured
}
export const isPadCaptured = () => padCaptured

/** Lecture hors composant (sons de navigation). */
export const getInputMode = (): InputMode => state.input

export function useInputState(): State {
  return useSyncExternalStore(subscribe, () => state)
}

/** Suit le clavier et la souris pour basculer le mode de saisie. */
export function useInputModeTracking() {
  useEffect(() => {
    // Les événements simulés (bouton B de la manette = Échap) ne comptent pas.
    const onKey = (event: KeyboardEvent) => event.isTrusted && setInputMode('keys')
    const onPointer = (event: PointerEvent) => {
      // Les mouvements infimes (souris posée qui vibre) ne comptent pas.
      if (event.type === 'pointerdown' || Math.abs(event.movementX) + Math.abs(event.movementY) > 2) {
        setInputMode('mouse')
      }
    }
    const onDisconnect = () => {
      const pad = navigator.getGamepads?.().find((candidate) => candidate?.connected) ?? null
      setPad(pad)
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('pointermove', onPointer, true)
    window.addEventListener('pointerdown', onPointer, true)
    window.addEventListener('gamepaddisconnected', onDisconnect)
    window.addEventListener('gamepadconnected', onDisconnect)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('pointermove', onPointer, true)
      window.removeEventListener('pointerdown', onPointer, true)
      window.removeEventListener('gamepaddisconnected', onDisconnect)
      window.removeEventListener('gamepadconnected', onDisconnect)
    }
  }, [])
}
