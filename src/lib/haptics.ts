import { getPreferences } from '../settings/store'
import { isDesktop } from '../services/libraryService'

/**
 * Retour haptique de la manette : une courte impulsion par action, distincte
 * selon ce qui se passe. Désactivable et réglable dans Paramètres › Manette.
 *
 * Deux chemins, essayés dans l'ordre :
 * 1. XInput (backend Rust) : manettes Xbox, et toute manette présentée comme
 *    une manette Xbox (DS4Windows, Steam Input) ;
 * 2. l'API Gamepad du moteur web (WebView2 / Chromium), qui pilote aussi
 *    directement certaines manettes Sony (DualSense, DualShock 4).
 */
export type HapticEvent =
  /** Le focus passe à l'élément suivant. */
  | 'move'
  /** Plus rien dans cette direction (bord de l'écran, fin de rangée). */
  | 'edge'
  /** Validation (A), action (Y : favori, wishlist). */
  | 'select'
  /** Retour (B). */
  | 'back'
  /** Changement d'onglet ou de section (LB / RB, Menu, Affichage). */
  | 'tab'

type Pulse = { strong: number; weak: number; ms: number }

// Moteur fort : grave, « cogne » ; moteur faible : aigu, « tic ».
const PULSES: Record<HapticEvent, Pulse> = {
  move: { strong: 0.12, weak: 0.55, ms: 40 },
  edge: { strong: 0.9, weak: 0.35, ms: 100 },
  select: { strong: 0.6, weak: 0.85, ms: 65 },
  back: { strong: 0.45, weak: 0.65, ms: 55 },
  tab: { strong: 0.3, weak: 0.7, ms: 50 },
}

/** Intensité 1–5 → facteur appliqué aux moteurs. */
export const INTENSITY_SCALE = [0, 0.45, 0.65, 0.8, 0.92, 1] as const

/** Sous ce seuil, un moteur de manette démarre à peine : toute impulsion
 * non nulle part de là pour rester perceptible. */
const MOTOR_FLOOR = 0.22
const motor = (level: number) => (level <= 0 ? 0 : Math.min(1, MOTOR_FLOOR + (1 - MOTOR_FLOOR) * level))

/** Écart minimal entre deux impulsions (répétition de la croix, stick). */
const MIN_GAP_MS = 35
let last = 0

/** Par où la vibration est passée (affiché par le bouton « Tester »). */
export type HapticResult =
  /** Par le Hub : manettes XInput (emplacements) et DualSense (nombre). */
  | { via: 'native'; xinput: number[]; dualsense: number }
  | { via: 'gamepad'; pad: string }
  | { via: 'none' }
  | { via: 'skipped' }

type ActuatorPad = Gamepad & {
  vibrationActuator?: { playEffect?: (type: string, params: object) => Promise<string> } | null
}

/** Vibration par l'API Gamepad, sur chaque manette qui la propose. */
async function webRumble(strong: number, weak: number, ms: number): Promise<string | null> {
  const pads = (navigator.getGamepads?.() ?? []).filter((pad): pad is ActuatorPad => !!pad?.connected)
  for (const pad of pads) {
    const actuator = pad.vibrationActuator
    if (!actuator?.playEffect) continue
    try {
      await actuator.playEffect('dual-rumble', { startDelay: 0, duration: ms, strongMagnitude: strong, weakMagnitude: weak })
      return pad.id
    } catch {
      // Manette sans vibration (ou refus) : on essaie la suivante.
    }
  }
  return null
}

export async function rumble(event: HapticEvent, options?: { force?: boolean }): Promise<HapticResult> {
  const preferences = getPreferences()
  if (!preferences.haptics && !options?.force) return { via: 'skipped' }
  const now = performance.now()
  if (now - last < MIN_GAP_MS && !options?.force) return { via: 'skipped' }
  last = now
  const scale = INTENSITY_SCALE[preferences.hapticsIntensity] ?? 0.7
  const pulse = PULSES[event]
  const strong = motor(pulse.strong * scale)
  const weak = motor(pulse.weak * scale)
  if (isDesktop) {
    try {
      const { invoke } = await import('@tauri-apps/api/core')
      const report = await invoke<{ xinput: number[]; dualsense: number }>('pad_rumble', { strong, weak, durationMs: pulse.ms })
      if (report.xinput.length > 0 || report.dualsense > 0) return { via: 'native', ...report }
    } catch {
      // Backend indisponible : on passe à l'API Gamepad.
    }
  }
  const pad = await webRumble(strong, weak, pulse.ms)
  return pad ? { via: 'gamepad', pad } : { via: 'none' }
}
