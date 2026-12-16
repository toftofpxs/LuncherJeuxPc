/**
 * Logique pure de la page Manette : réglages par défaut, libellés selon la
 * famille de manette, réaffectation et conflits, courbe de réponse (dessin
 * du graphe), lecture de l'API Gamepad pour les manettes génériques.
 *
 * Aucune dépendance d'exécution (types seulement) : testé directement par
 * Node (`npm run test:controller`).
 */
import type {
  Control,
  ControllerProfile,
  Family,
  PadSettings,
  PadView,
  StickSettings,
  TriggerSettings,
} from '../../types/controller'

export const GLOBAL_PROFILE_ID = 'global'

/** Boutons physiques, dans l'ordre d'affichage. */
export const SOURCES: Control[] = [
  'a',
  'b',
  'x',
  'y',
  'lb',
  'rb',
  'lt',
  'rt',
  'up',
  'down',
  'left',
  'right',
  'ls',
  'rs',
  'back',
  'start',
  'guide',
  'touchpad',
  'mute',
]

/** Actions que la manette virtuelle (Xbox 360) peut produire. */
export const TARGETS: Control[] = SOURCES.filter((control) => isOutput(control))

export function isOutput(control: Control): boolean {
  return control !== 'touchpad' && control !== 'mute'
}

export function defaultTarget(source: Control): Control {
  return isOutput(source) ? source : 'none'
}

export const defaultStick = (): StickSettings => ({
  innerDeadzone: 0,
  outerDeadzone: 0,
  sensitivity: 1,
  curve: 'linear',
  curveExponent: 2,
  curvePoints: [0.25, 0.5, 0.75],
  invertX: false,
  invertY: false,
  scaleX: 1,
  scaleY: 1,
})

export const defaultTrigger = (): TriggerSettings => ({ deadzone: 0, saturation: 1, sensitivity: 1, threshold: 0.12 })

export const defaultSettings = (): PadSettings => ({
  buttons: {},
  leftStick: defaultStick(),
  rightStick: defaultStick(),
  swapSticks: false,
  leftTrigger: defaultTrigger(),
  rightTrigger: defaultTrigger(),
})

/* ------------------------------------------------------------------ */
/* Libellés                                                            */
/* ------------------------------------------------------------------ */

const COMMON: Record<Control, string> = {
  a: 'A',
  b: 'B',
  x: 'X',
  y: 'Y',
  lb: 'LB',
  rb: 'RB',
  lt: 'LT',
  rt: 'RT',
  back: 'Affichage',
  start: 'Menu',
  ls: 'LS',
  rs: 'RS',
  up: 'Haut',
  down: 'Bas',
  left: 'Gauche',
  right: 'Droite',
  guide: 'Xbox',
  touchpad: 'Pavé tactile',
  mute: 'Micro',
  none: 'Désactivé',
}

const PLAYSTATION: Partial<Record<Control, string>> = {
  a: 'Croix',
  b: 'Rond',
  x: 'Carré',
  y: 'Triangle',
  lb: 'L1',
  rb: 'R1',
  lt: 'L2',
  rt: 'R2',
  back: 'Créer',
  start: 'Options',
  ls: 'L3',
  rs: 'R3',
  guide: 'PS',
}

/** Nom du bouton tel qu'il est imprimé sur la manette. */
export function controlLabel(control: Control, family: Family): string {
  if (family === 'playstation') return PLAYSTATION[control] ?? COMMON[control]
  if (family === 'any' && control === 'guide') return 'Xbox / PS'
  return COMMON[control]
}

/** Nom long, pour les listes et les lecteurs d'écran. */
export function controlDescription(control: Control, family: Family): string {
  const label = controlLabel(control, family)
  switch (control) {
    case 'up':
    case 'down':
    case 'left':
    case 'right':
      return `Croix directionnelle : ${label.toLowerCase()}`
    case 'ls':
      return `${label} (clic du stick gauche)`
    case 'rs':
      return `${label} (clic du stick droit)`
    case 'lt':
    case 'rt':
      return `${label} (gâchette)`
    case 'lb':
    case 'rb':
      return `${label} (bouton de tranche)`
    default:
      return label
  }
}

/* ------------------------------------------------------------------ */
/* Réaffectation                                                       */
/* ------------------------------------------------------------------ */

export function targetOf(settings: PadSettings, source: Control): Control {
  return settings.buttons[source] ?? defaultTarget(source)
}

/** Nouvelle affectation ; une affectation sans effet est retirée. */
export function withTarget(settings: PadSettings, source: Control, target: Control): PadSettings {
  const buttons = { ...settings.buttons }
  if (target === defaultTarget(source)) delete buttons[source]
  else buttons[source] = target
  return { ...settings, buttons }
}

/** Échange les affectations de deux boutons (A ↔ B, LT ↔ RT…). */
export function swapTargets(settings: PadSettings, first: Control, second: Control): PadSettings {
  const a = targetOf(settings, first)
  const b = targetOf(settings, second)
  return withTarget(withTarget(settings, first, b), second, a)
}

export type Conflict = { target: Control; sources: Control[] }

/** Plusieurs boutons qui produisent la même action. */
export function conflicts(settings: PadSettings): Conflict[] {
  const byTarget = new Map<Control, Control[]>()
  for (const source of SOURCES) {
    const target = targetOf(settings, source)
    if (target === 'none') continue
    byTarget.set(target, [...(byTarget.get(target) ?? []), source])
  }
  return [...byTarget.entries()]
    .filter(([, sources]) => sources.length > 1)
    .map(([target, sources]) => ({ target, sources }))
}

/** Actions qu'aucun bouton ne produit plus (hors touche Xbox). */
export function unreachable(settings: PadSettings): Control[] {
  const produced = new Set(SOURCES.map((source) => targetOf(settings, source)))
  return TARGETS.filter((target) => target !== 'guide' && !produced.has(target))
}

/* ------------------------------------------------------------------ */
/* Neutralité                                                          */
/* ------------------------------------------------------------------ */

const same = (a: number, b: number) => Math.abs(a - b) < 1e-6

export function stickIsNeutral(stick: StickSettings): boolean {
  const curveNeutral =
    stick.curve === 'linear' ||
    (stick.curve === 'exponential' && same(stick.curveExponent, 1)) ||
    (stick.curve === 'custom' && stick.curvePoints.every((point, index) => same(point, (index + 1) / 4)))
  return (
    same(stick.innerDeadzone, 0) &&
    same(stick.outerDeadzone, 0) &&
    same(stick.sensitivity, 1) &&
    curveNeutral &&
    !stick.invertX &&
    !stick.invertY &&
    same(stick.scaleX, 1) &&
    same(stick.scaleY, 1)
  )
}

export function triggerIsNeutral(trigger: TriggerSettings): boolean {
  return same(trigger.deadzone, 0) && same(trigger.saturation, 1) && same(trigger.sensitivity, 1)
}

/** Le profil ne change rien au comportement de la manette. */
export function isNeutral(settings: PadSettings): boolean {
  return (
    SOURCES.every((source) => targetOf(settings, source) === defaultTarget(source)) &&
    stickIsNeutral(settings.leftStick) &&
    stickIsNeutral(settings.rightStick) &&
    !settings.swapSticks &&
    triggerIsNeutral(settings.leftTrigger) &&
    triggerIsNeutral(settings.rightTrigger)
  )
}

/** Nombre de réglages modifiés, pour le résumé d'un profil. */
export function changeCount(settings: PadSettings): number {
  return (
    Object.keys(settings.buttons).length +
    (stickIsNeutral(settings.leftStick) ? 0 : 1) +
    (stickIsNeutral(settings.rightStick) ? 0 : 1) +
    (settings.swapSticks ? 1 : 0) +
    (triggerIsNeutral(settings.leftTrigger) ? 0 : 1) +
    (triggerIsNeutral(settings.rightTrigger) ? 0 : 1)
  )
}

/* ------------------------------------------------------------------ */
/* Courbes (même calcul que le moteur, pour les graphes)               */
/* ------------------------------------------------------------------ */

export function curveValue(stick: StickSettings, n: number): number {
  const x = Math.min(Math.max(n, 0), 1)
  if (stick.curve === 'exponential') return x ** stick.curveExponent
  if (stick.curve === 'custom') {
    const [a, b, c] = stick.curvePoints
    const points: [number, number][] = [
      [0, 0],
      [0.25, a],
      [0.5, b],
      [0.75, c],
      [1, 1],
    ]
    const segment = Math.min(Math.floor(x / 0.25), 3)
    const [x0, y0] = points[segment]
    const [x1, y1] = points[segment + 1]
    return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0)
  }
  return x
}

/** Sortie d'un stick pour une course 0…1 (zones mortes, courbe, sensibilité). */
export function stickResponse(stick: StickSettings, magnitude: number): number {
  if (stickIsNeutral(stick)) return Math.min(magnitude, 1)
  if (magnitude <= stick.innerDeadzone) return 0
  const span = Math.max(1 - stick.innerDeadzone - stick.outerDeadzone, 0.05)
  const travel = Math.min((magnitude - stick.innerDeadzone) / span, 1)
  return Math.min(curveValue(stick, travel) * stick.sensitivity, 1)
}

export function triggerResponse(trigger: TriggerSettings, value: number): number {
  const v = Math.min(Math.max(value, 0), 1)
  if (triggerIsNeutral(trigger)) return v
  const travel = Math.min(Math.max((v - trigger.deadzone) / Math.max(trigger.saturation - trigger.deadzone, 0.01), 0), 1)
  return Math.min(travel * trigger.sensitivity, 1)
}

/* ------------------------------------------------------------------ */
/* Profils                                                             */
/* ------------------------------------------------------------------ */

/** Ordre de la bibliothèque : global, favoris, puis par nom. */
export function sortProfiles(profiles: ControllerProfile[]): ControllerProfile[] {
  return [...profiles].sort((a, b) => {
    if (a.id === GLOBAL_PROFILE_ID) return -1
    if (b.id === GLOBAL_PROFILE_ID) return 1
    if (a.favorite !== b.favorite) return a.favorite ? -1 : 1
    return a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' })
  })
}

export type LibraryFilter = 'all' | 'personal' | 'games' | 'xbox' | 'playstation' | 'favorites'

export function filterProfiles(profiles: ControllerProfile[], filter: LibraryFilter): ControllerProfile[] {
  switch (filter) {
    case 'personal':
      return profiles.filter((profile) => !profile.gameId)
    case 'games':
      return profiles.filter((profile) => !!profile.gameId)
    case 'xbox':
    case 'playstation':
      return profiles.filter((profile) => profile.family === filter || profile.family === 'any')
    case 'favorites':
      return profiles.filter((profile) => profile.favorite)
    default:
      return profiles
  }
}

/* ------------------------------------------------------------------ */
/* API Gamepad (manettes génériques, mode démo)                        */
/* ------------------------------------------------------------------ */

/** Disposition « standard » du navigateur → commandes. */
const STANDARD: Control[] = [
  'a',
  'b',
  'x',
  'y',
  'lb',
  'rb',
  'lt',
  'rt',
  'back',
  'start',
  'ls',
  'rs',
  'up',
  'down',
  'left',
  'right',
  'guide',
  'touchpad',
]

type GamepadLike = {
  mapping: string
  axes: readonly number[]
  buttons: readonly { pressed: boolean; value: number }[]
}

/** État d'une manette lue par le navigateur. Sans disposition standard,
 * seuls les axes sont fiables : les boutons sont numérotés par le pilote. */
export function viewFromGamepad(pad: GamepadLike): PadView {
  const standard = pad.mapping === 'standard'
  const pressed = standard ? STANDARD.filter((_, index) => pad.buttons[index]?.pressed) : []
  return {
    pressed,
    lx: pad.axes[0] ?? 0,
    ly: pad.axes[1] ?? 0,
    rx: pad.axes[2] ?? 0,
    ry: pad.axes[3] ?? 0,
    lt: standard ? (pad.buttons[6]?.value ?? 0) : 0,
    rt: standard ? (pad.buttons[7]?.value ?? 0) : 0,
  }
}

/* ------------------------------------------------------------------ */
/* Diagnostic : dérive des sticks, boutons bloqués                     */
/* ------------------------------------------------------------------ */

/** Écart au repos au-delà duquel on parle de dérive. */
export const DRIFT_MIN = 0.05
/** Variation maximale d'un axe pour considérer le stick « lâché ». */
const DRIFT_STABLE = 0.03

/**
 * Dérive d'un stick lâché : sur une série de positions récentes (≥ 1 s),
 * le stick ne bouge pas (variation < 3 %) mais n'est pas centré. Renvoie
 * l'écart moyen au centre, ou `null` (stick centré, ou tenu en main).
 */
export function detectDrift(samples: readonly (readonly [number, number])[]): number | null {
  if (samples.length < 30) return null
  const xs = samples.map(([x]) => x)
  const ys = samples.map(([, y]) => y)
  const spread = (values: number[]) => Math.max(...values) - Math.min(...values)
  if (spread(xs) > DRIFT_STABLE || spread(ys) > DRIFT_STABLE) return null
  const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length
  const offset = Math.hypot(mean(xs), mean(ys))
  return offset >= DRIFT_MIN && offset < 0.5 ? offset : null
}

/** Zone morte conseillée pour masquer une dérive (marge de 3 %, arrondie). */
export function suggestedDeadzone(drift: number): number {
  return Math.min(Math.ceil((drift + 0.03) * 100) / 100, 0.5)
}

/** Durée d'appui continu au-delà de laquelle un bouton semble bloqué. */
export const STUCK_AFTER_MS = 8000

/** Boutons enfoncés sans interruption depuis plus de `STUCK_AFTER_MS`. */
export function stuckControls(pressedSince: ReadonlyMap<Control, number>, now: number): Control[] {
  return [...pressedSince.entries()].filter(([, since]) => now - since >= STUCK_AFTER_MS).map(([control]) => control)
}
