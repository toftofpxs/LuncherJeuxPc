import { useId, type KeyboardEvent, type ReactNode } from 'react'
import { controlDescription, controlLabel } from '../../lib/controller/pad'
import type { Control, Family, PadView } from '../../types/controller'
import xboxPhoto from '../../assets/controller/xbox-controller.png'
import dualsensePhoto from '../../assets/controller/dualsense-controller.png'

/**
 * Manette vue de face : photo de la manette (Xbox ou DualSense) avec des
 * zones interactives posées sur chaque bouton, gâchettes au-dessus. Les
 * boutons s'allument à l'appui, un repère suit la position des sticks, les
 * gâchettes se remplissent selon la pression. En mode sélection, chaque
 * commande est un bouton cliquable (souris, clavier, manette).
 */
type Props = {
  family: Family
  view?: PadView
  selected?: Control | null
  /** Commandes réaffectées (contour pointillé). */
  marked?: ReadonlySet<Control>
  /** Commandes en conflit (contour d'alerte). */
  conflicted?: ReadonlySet<Control>
  onSelect?: (control: Control) => void
  /** Texte d'accessibilité ajouté au nom de la commande (affectation). */
  describe?: (control: Control) => string | undefined
}

type Zone =
  | { kind: 'circle'; cx: number; cy: number; r: number }
  | { kind: 'rect'; x: number; y: number; w: number; h: number; rx: number; rotate?: number }
  | { kind: 'path'; d: string }

type Box = { x: number; y: number; w: number; h: number }
type Label = { x: number; y: number; rotate?: number }
type Stick = { cx: number; cy: number; r: number; travel: number; marker: number }

/** Placement des zones sur une photo, en pixels de l'image. */
type PhotoLayout = {
  image: string
  width: number
  height: number
  /** Cadre visible : x, y, largeur, hauteur. */
  frame: [number, number, number, number]
  triggers: Record<'lt' | 'rt', Box>
  shoulders: Record<'lb' | 'rb', Label>
  sticks: Record<'ls' | 'rs', Stick>
  zones: [Control, Zone][]
}

const circle = (cx: number, cy: number, r: number): Zone => ({ kind: 'circle', cx, cy, r })
const rect = (x: number, y: number, w: number, h: number, rx = 5, rotate?: number): Zone => ({
  kind: 'rect',
  x,
  y,
  w,
  h,
  rx,
  rotate,
})

/**
 * Ramène une disposition à une autre échelle : les textes et contours ont une
 * taille fixe en unités SVG, toutes les photos sont donc affichées à la même
 * échelle (environ 550 unités de large).
 */
function scaled(layout: PhotoLayout, k: number): PhotoLayout {
  const n = (value: number) => Math.round(value * k * 10) / 10
  const zone = (z: Zone): Zone => {
    if (z.kind === 'circle') return circle(n(z.cx), n(z.cy), n(z.r))
    if (z.kind === 'rect') return rect(n(z.x), n(z.y), n(z.w), n(z.h), n(z.rx), z.rotate)
    return { kind: 'path', d: z.d.replace(/-?\d+(?:\.\d+)?/g, (v) => String(n(Number(v)))) }
  }
  const box = (b: Box): Box => ({ x: n(b.x), y: n(b.y), w: n(b.w), h: n(b.h) })
  const label = (l: Label): Label => ({ x: n(l.x), y: n(l.y), rotate: l.rotate })
  const stick = (s: Stick): Stick => ({ cx: n(s.cx), cy: n(s.cy), r: n(s.r), travel: n(s.travel), marker: n(s.marker) })
  return {
    image: layout.image,
    width: n(layout.width),
    height: n(layout.height),
    frame: layout.frame.map(n) as PhotoLayout['frame'],
    triggers: { lt: box(layout.triggers.lt), rt: box(layout.triggers.rt) },
    shoulders: { lb: label(layout.shoulders.lb), rb: label(layout.shoulders.rb) },
    sticks: { ls: stick(layout.sticks.ls), rs: stick(layout.sticks.rs) },
    zones: layout.zones.map(([control, z]) => [control, zone(z)]),
  }
}

/** Photo Xbox Series, 570 × 570. */
const XBOX: PhotoLayout = {
  image: xboxPhoto,
  width: 570,
  height: 570,
  frame: [8, 30, 554, 452],
  triggers: { lt: { x: 100, y: 40, w: 96, h: 26 }, rt: { x: 374, y: 40, w: 96, h: 26 } },
  shoulders: { lb: { x: 156, y: 86, rotate: -9 }, rb: { x: 414, y: 86, rotate: 9 } },
  sticks: {
    ls: { cx: 142, cy: 193, r: 37, travel: 24, marker: 7 },
    rs: { cx: 350, cy: 276, r: 37, travel: 24, marker: 7 },
  },
  zones: [
    ['lb', rect(108, 94, 96, 16, 8, -9)],
    ['rb', rect(366, 94, 96, 16, 8, 9)],
    ['guide', circle(285, 140, 18)],
    ['back', circle(245, 198, 12)],
    ['start', circle(324, 198, 12)],
    ['up', rect(201, 244, 25, 30)],
    ['down', rect(201, 295, 25, 30)],
    ['left', rect(172, 272, 30, 25)],
    ['right', rect(225, 272, 30, 25)],
    ['y', circle(424, 163, 18)],
    ['x', circle(386, 200, 18)],
    ['b', circle(461, 201, 18)],
    ['a', circle(424, 237, 18)],
  ],
}

/** Photo DualSense, 1124 × 843 (fond transparent), affichée à mi-taille. */
const DUALSENSE: PhotoLayout = scaled(
  {
    image: dualsensePhoto,
    width: 1124,
    height: 843,
    frame: [80, 4, 990, 750],
    triggers: { lt: { x: 198, y: 16, w: 152, h: 52 }, rt: { x: 798, y: 16, w: 152, h: 52 } },
    shoulders: { lb: { x: 274, y: 110 }, rb: { x: 875, y: 110 } },
    sticks: {
      ls: { cx: 420, cy: 404, r: 62, travel: 40, marker: 14 },
      rs: { cx: 729, cy: 404, r: 62, travel: 40, marker: 14 },
    },
    zones: [
      ['lb', rect(212, 90, 126, 40, 14)],
      ['rb', rect(812, 90, 126, 40, 14)],
      ['touchpad', { kind: 'path', d: 'M392 106H758Q772 106 768 120L740 286Q737 300 722 300H428Q413 300 410 286L382 120Q378 106 392 106Z' }],
      ['back', rect(338, 144, 22, 46, 11)],
      ['start', rect(788, 144, 22, 46, 11)],
      ['guide', circle(575, 405, 30)],
      ['mute', rect(549, 448, 52, 16, 8)],
      ['up', rect(246, 190, 56, 66, 10)],
      ['down', rect(246, 286, 56, 66, 10)],
      ['left', rect(190, 242, 68, 56, 10)],
      ['right', rect(288, 242, 68, 56, 10)],
      ['y', circle(876, 200, 33)],
      ['x', circle(805, 271, 33)],
      ['b', circle(946, 271, 33)],
      ['a', circle(876, 342, 33)],
    ],
  },
  0.5,
)

function ZoneShape({ zone }: { zone: Zone }) {
  if (zone.kind === 'circle') return <circle className="pad-hot__zone" cx={zone.cx} cy={zone.cy} r={zone.r} />
  if (zone.kind === 'path') return <path className="pad-hot__zone" d={zone.d} />
  const { x, y, w, h, rx, rotate } = zone
  return (
    <rect
      className="pad-hot__zone"
      x={x}
      y={y}
      width={w}
      height={h}
      rx={rx}
      transform={rotate ? `rotate(${rotate} ${x + w / 2} ${y + h / 2})` : undefined}
    />
  )
}

const clamp = (value: number) => Math.max(-1, Math.min(1, value))

export function PadDiagram({ family, view, selected, marked, conflicted, onSelect, describe }: Props) {
  const id = useId().replace(/:/g, '')
  const layout = family === 'playstation' ? DUALSENSE : XBOX
  const pressed = new Set(view?.pressed ?? [])
  const interactive = !!onSelect

  const part = (control: Control, shape: ReactNode, extraClass = '') => {
    const classes = [
      'pad-part',
      extraClass,
      pressed.has(control) ? 'is-pressed' : '',
      selected === control ? 'is-selected' : '',
      marked?.has(control) ? 'is-marked' : '',
      conflicted?.has(control) ? 'is-conflict' : '',
    ]
      .filter(Boolean)
      .join(' ')
    const label = [controlDescription(control, family), describe?.(control)].filter(Boolean).join(' : ')
    if (!interactive) {
      return (
        <g key={control} className={classes} aria-label={label}>
          {shape}
        </g>
      )
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        onSelect?.(control)
      }
    }
    return (
      <g
        key={control}
        className={classes}
        role="button"
        tabIndex={0}
        aria-label={label}
        aria-pressed={selected === control}
        onClick={() => onSelect?.(control)}
        onKeyDown={onKeyDown}
      >
        <title>{label}</title>
        {shape}
      </g>
    )
  }

  const trigger = (control: 'lt' | 'rt', value: number) => {
    const { x, y, w, h } = layout.triggers[control]
    const rx = h / 2 - 1
    return part(
      control,
      <>
        <rect className="pad-part__shape" x={x} y={y} width={w} height={h} rx={rx} />
        <clipPath id={`${id}-${control}`}>
          <rect x={x} y={y} width={w} height={h} rx={rx} />
        </clipPath>
        <rect
          className="pad-part__fill"
          x={x}
          y={y + h * (1 - value)}
          width={w}
          height={h * value}
          clipPath={`url(#${id}-${control})`}
        />
        <text className="pad-part__text" x={x + w / 2} y={y + h / 2 + 4}>
          {controlLabel(control, family)}
        </text>
      </>,
      'pad-part--trigger',
    )
  }

  const stick = (control: 'ls' | 'rs', x: number, y: number) => {
    const { cx, cy, r, travel, marker } = layout.sticks[control]
    const moved = Math.hypot(x, y) > 0.08
    return part(
      control,
      <>
        <circle className="pad-hot__zone" cx={cx} cy={cy} r={r} />
        <circle
          className={`pad-hot__marker ${moved ? 'is-moved' : ''}`}
          cx={cx + clamp(x) * travel}
          cy={cy + clamp(y) * travel}
          r={marker}
        />
      </>,
      'pad-hot pad-hot--stick',
    )
  }

  const shoulder = (control: 'lb' | 'rb') => {
    const { x, y, rotate } = layout.shoulders[control]
    return (
      <text
        className="pad-diagram__shoulder pad-diagram__shoulder--photo"
        x={x}
        y={y + 3}
        transform={rotate ? `rotate(${rotate} ${x} ${y})` : undefined}
      >
        {controlLabel(control, family)}
      </text>
    )
  }

  return (
    <svg
      className={`pad-diagram pad-diagram--photo pad-diagram--${family} ${interactive ? 'is-interactive' : ''}`}
      viewBox={layout.frame.join(' ')}
      role={interactive ? 'group' : 'img'}
      aria-label="Représentation de la manette"
    >
      <image href={layout.image} x={0} y={0} width={layout.width} height={layout.height} />
      {trigger('lt', view?.lt ?? 0)}
      {trigger('rt', view?.rt ?? 0)}
      {layout.zones.map(([control, zone]) => part(control, <ZoneShape zone={zone} />, 'pad-hot'))}
      {shoulder('lb')}
      {shoulder('rb')}
      {stick('ls', view?.lx ?? 0, view?.ly ?? 0)}
      {stick('rs', view?.rx ?? 0, view?.ry ?? 0)}
    </svg>
  )
}
