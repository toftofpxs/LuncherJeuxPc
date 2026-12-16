import { stickResponse, triggerResponse } from '../../lib/controller/pad'
import type { StickSettings, TriggerSettings } from '../../types/controller'

const R = 64

/**
 * Stick vu de dessus : zone morte intérieure (disque), zone morte
 * extérieure (anneau), position brute (cercle) et position transmise au
 * jeu (point plein).
 */
export function StickView({
  label,
  x,
  y,
  outX,
  outY,
  settings,
}: {
  label: string
  x: number
  y: number
  outX?: number
  outY?: number
  settings?: StickSettings
}) {
  const inner = settings?.innerDeadzone ?? 0
  const outer = settings?.outerDeadzone ?? 0
  const magnitude = Math.hypot(x, y)
  return (
    <figure className="stick-view">
      <svg viewBox="-80 -80 160 160" role="img" aria-label={`${label} : X ${x.toFixed(2)}, Y ${y.toFixed(2)}`}>
        <circle className="stick-view__gate" r={R} />
        {outer > 0 && <circle className="stick-view__outer" r={R * (1 - outer / 2)} strokeWidth={R * outer} />}
        <line className="stick-view__axis" x1={-R} x2={R} y1={0} y2={0} />
        <line className="stick-view__axis" x1={0} x2={0} y1={-R} y2={R} />
        {inner > 0 && <circle className="stick-view__inner" r={R * inner} />}
        <line className="stick-view__trail" x1={0} y1={0} x2={x * R} y2={y * R} />
        <circle className="stick-view__raw" cx={x * R} cy={y * R} r={6} />
        {outX !== undefined && outY !== undefined && <circle className="stick-view__out" cx={outX * R} cy={outY * R} r={4.5} />}
      </svg>
      <figcaption>
        <span>{label}</span>
        <span className="stick-view__values">
          {x.toFixed(2)} · {y.toFixed(2)} <small>({Math.round(Math.min(magnitude, 1.41) * 100)} %)</small>
        </span>
      </figcaption>
    </figure>
  )
}

/** Courbe de réponse : course du stick (abscisse) → sortie (ordonnée). */
export function CurveGraph({ settings, position }: { settings: StickSettings; position?: number }) {
  const size = 100
  const points = Array.from({ length: 51 }, (_, index) => {
    const n = index / 50
    return `${n * size},${size - stickResponse(settings, n) * size}`
  }).join(' ')
  const current = position === undefined ? null : Math.min(position, 1)
  return (
    <svg className="curve-graph" viewBox="-4 -4 108 108" role="img" aria-label="Courbe de réponse">
      <rect className="curve-graph__frame" x={0} y={0} width={size} height={size} />
      <line className="curve-graph__linear" x1={0} y1={size} x2={size} y2={0} />
      <polyline className="curve-graph__line" points={points} />
      {current !== null && current > 0.01 && (
        <circle
          className="curve-graph__dot"
          cx={current * size}
          cy={size - stickResponse(settings, current) * size}
          r={3}
        />
      )}
    </svg>
  )
}

/** Gâchette : pression brute, pression transmise, zone morte, saturation
 * et seuil d'activation. */
export function TriggerGauge({ label, value, settings }: { label: string; value: number; settings: TriggerSettings }) {
  const output = triggerResponse(settings, value)
  const pct = (v: number) => `${Math.round(v * 100)}%`
  return (
    <div className="trigger-gauge">
      <div className="trigger-gauge__head">
        <span>{label}</span>
        <span className="trigger-gauge__values">
          {Math.round(value * 100)} % → <strong>{Math.round(output * 100)} %</strong>
        </span>
      </div>
      <div className="trigger-gauge__track" role="meter" aria-label={`${label} : pression`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)}>
        {settings.deadzone > 0 && <span className="trigger-gauge__dead" style={{ width: pct(settings.deadzone) }} />}
        {settings.saturation < 1 && (
          <span className="trigger-gauge__saturated" style={{ left: pct(settings.saturation), width: pct(1 - settings.saturation) }} />
        )}
        <span className="trigger-gauge__raw" style={{ width: pct(value) }} />
        <span className="trigger-gauge__out" style={{ width: pct(output) }} />
        <span className="trigger-gauge__threshold" style={{ left: pct(settings.threshold) }} title="Seuil d’activation" />
      </div>
    </div>
  )
}
