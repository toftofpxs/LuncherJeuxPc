import { useMemo } from 'react'
import type { Severity } from '../../types/perf'
import { formatClockTime, formatElapsed } from './perfFormat'

/** Nombre maximal de points dessinés : au-delà, les relevés sont regroupés. */
const MAX_POINTS = 480
const WIDTH = 1000
const HEIGHT = 200

export type Series = {
  label: string
  values: (number | null)[]
  /** Couleur de la série (deux séries au plus par graphique). */
  tone?: 'a' | 'b'
  /** Regroupement des relevés d'une longue session. */
  aggregate?: 'mean' | 'max' | 'min'
}

export type Marker = { t: number; severity: Severity; label: string }

type Props = {
  title: string
  unit: string
  /** Secondes depuis le début de la session, une par relevé. */
  t: number[]
  series: Series[]
  /** Borne haute fixe (100 pour un pourcentage) ; sinon ajustée aux données. */
  max?: number
  /** Ligne de référence (capacité totale, fréquence de l'écran…). */
  reference?: { value: number; label: string }
  markers?: Marker[]
  /** Instant survolé ou sélectionné, partagé entre les graphiques. */
  cursor: number | null
  onCursor: (t: number | null) => void
  /** Instant mis en avant (événement choisi dans la liste). */
  focus?: number | null
  /** Heure réelle du début, pour l'axe ; sinon temps écoulé. */
  startedAt?: number
  decimals?: number
}


function bucket(values: (number | null)[], size: number, aggregate: Series['aggregate']): (number | null)[] {
  if (size <= 1) return values
  const result: (number | null)[] = []
  for (let start = 0; start < values.length; start += size) {
    let sum = 0
    let count = 0
    let extreme: number | null = null
    for (let i = start; i < Math.min(start + size, values.length); i++) {
      const v = values[i]
      if (v == null) continue
      sum += v
      count++
      extreme =
        extreme === null ? v : aggregate === 'min' ? Math.min(extreme, v) : aggregate === 'max' ? Math.max(extreme, v) : extreme
    }
    result.push(count === 0 ? null : aggregate === 'mean' || !aggregate ? sum / count : extreme)
  }
  return result
}

const niceMax = (value: number) => {
  if (value <= 0) return 1
  const power = 10 ** Math.floor(Math.log10(value))
  const step = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((s) => s * power >= value) ?? 10
  return step * power
}

/**
 * Courbe d'une mesure sur la durée de la session. Un seul axe par
 * graphique : les mesures d'échelles différentes ont chacune le leur, et
 * partagent le même curseur.
 */
export function TimeChart({
  title,
  unit,
  t,
  series,
  max,
  reference,
  markers = [],
  cursor,
  onCursor,
  focus = null,
  startedAt,
  decimals = 0,
}: Props) {
  const size = Math.max(1, Math.ceil(t.length / MAX_POINTS))
  const data = useMemo(
    () => series.map((s) => ({ ...s, points: bucket(s.values, size, s.aggregate) })),
    [series, size],
  )
  const count = data[0]?.points.length ?? 0
  const duration = Math.max(t[t.length - 1] ?? 0, 1)
  const hasData = data.some((s) => s.points.some((v) => v != null))

  const top = useMemo(() => {
    if (max !== undefined) return max
    let peak = 0
    for (const s of data) for (const v of s.points) if (v != null && v > peak) peak = v
    return niceMax(peak * 1.05)
  }, [data, max])

  const x = (index: number) => (count <= 1 ? 0 : (index / (count - 1)) * WIDTH)
  const y = (value: number) => HEIGHT - (Math.min(value, top) / top) * (HEIGHT - 8) - 4
  const xOfTime = (seconds: number) => `${Math.min(100, Math.max(0, (seconds / duration) * 100))}%`

  /** Tronçons continus : une mesure absente interrompt la courbe. */
  const paths = (points: (number | null)[]) => {
    const segments: string[] = []
    let current: string[] = []
    points.forEach((value, index) => {
      if (value == null) {
        if (current.length > 1) segments.push(current.join(' '))
        current = []
      } else current.push(`${x(index).toFixed(1)},${y(value).toFixed(1)}`)
    })
    if (current.length > 1) segments.push(current.join(' '))
    return segments
  }

  const shownTime = cursor ?? focus
  const shownIndex =
    shownTime === null || count === 0 ? null : Math.min(count - 1, Math.max(0, Math.round((shownTime / duration) * (count - 1))))
  const format = (value: number | null | undefined) =>
    value == null ? '—' : `${value.toLocaleString('fr-FR', { maximumFractionDigits: decimals, minimumFractionDigits: decimals })} ${unit}`
  const timeLabel = (seconds: number) => (startedAt ? formatClockTime(startedAt + seconds) : formatElapsed(seconds))

  return (
    <figure className="chart">
      <figcaption className="chart__head">
        <span className="chart__title">{title}</span>
        <span className="chart__legend">
          {data.map((s) => (
            <span key={s.label} className="chart__key">
              {data.length > 1 && <i className={`chart__swatch chart__swatch--${s.tone ?? 'a'}`} />}
              {data.length > 1 && s.label}
              {shownIndex !== null && <strong>{format(s.points[shownIndex])}</strong>}
            </span>
          ))}
          {shownTime !== null && <time>{timeLabel(shownTime)}</time>}
        </span>
      </figcaption>

      {hasData ? (
        <div
          className="chart__plot"
          onPointerMove={(event) => {
            const box = event.currentTarget.getBoundingClientRect()
            onCursor(Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)) * duration)
          }}
          onPointerLeave={() => onCursor(null)}
        >
          <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" role="img" aria-label={`${title} pendant la session`}>
            {[0.25, 0.5, 0.75].map((share) => (
              <line key={share} className="chart__grid" x1="0" x2={WIDTH} y1={HEIGHT * share} y2={HEIGHT * share} />
            ))}
            {reference && reference.value <= top && (
              <line className="chart__reference" x1="0" x2={WIDTH} y1={y(reference.value)} y2={y(reference.value)} />
            )}
            {data.map((s, index) =>
              paths(s.points).map((points, segment) => (
                <g key={`${s.label}:${segment}`}>
                  {data.length === 1 && (
                    <polygon
                      className="chart__area"
                      points={`${points} ${points.split(' ').pop()?.split(',')[0]},${HEIGHT} ${points.split(',')[0]},${HEIGHT}`}
                    />
                  )}
                  <polyline className={`chart__line chart__line--${s.tone ?? (index === 0 ? 'a' : 'b')}`} points={points} />
                </g>
              )),
            )}
            {focus !== null && (
              <line className="chart__focus" x1={(focus / duration) * WIDTH} x2={(focus / duration) * WIDTH} y1="0" y2={HEIGHT} />
            )}
            {cursor !== null && (
              <line className="chart__cursor" x1={(cursor / duration) * WIDTH} x2={(cursor / duration) * WIDTH} y1="0" y2={HEIGHT} />
            )}
          </svg>
          <span className="chart__scale chart__scale--top">{format(top)}</span>
          <span className="chart__scale chart__scale--mid">{format(top / 2)}</span>
          {reference && reference.value <= top && (
            <span className="chart__scale chart__scale--reference" style={{ top: `${(y(reference.value) / HEIGHT) * 100}%` }}>
              {reference.label}
            </span>
          )}
          {markers.map((marker, index) => (
            <span
              key={index}
              className={`chart__marker chart__marker--${marker.severity}`}
              style={{ left: xOfTime(marker.t) }}
              title={`${timeLabel(marker.t)} · ${marker.label}`}
            />
          ))}
        </div>
      ) : (
        <p className="chart__empty">Mesure indisponible pendant cette session.</p>
      )}
      {hasData && (
        <div className="chart__axis" aria-hidden="true">
          <span>{timeLabel(0)}</span>
          <span>{timeLabel(duration / 2)}</span>
          <span>{timeLabel(duration)}</span>
        </div>
      )}
    </figure>
  )
}

/** Note de fluidité sur 100, en anneau. */
export function ScoreRing({ score, size = 'large' }: { score: number | null; size?: 'large' | 'small' }) {
  const radius = 42
  const length = 2 * Math.PI * radius
  const tone = score === null ? 'none' : score >= 85 ? 'good' : score >= 65 ? 'fair' : 'poor'
  const verdict = { none: 'Non notée', good: 'Fluide', fair: 'Correcte', poor: 'Saccadée' }[tone]
  return (
    <div
      className={`score score--${size} score--${tone}`}
      role="img"
      aria-label={score === null ? 'Fluidité non notée' : `Fluidité : ${score} sur 100, ${verdict.toLowerCase()}`}
    >
      <svg viewBox="0 0 100 100">
        <circle className="score__track" cx="50" cy="50" r={radius} />
        {score !== null && (
          <circle
            className="score__value"
            cx="50"
            cy="50"
            r={radius}
            strokeDasharray={`${(score / 100) * length} ${length}`}
            transform="rotate(-90 50 50)"
          />
        )}
      </svg>
      <span className="score__number">{score ?? '—'}</span>
      {size === 'large' && <span className="score__label">{verdict}</span>}
    </div>
  )
}

/** Barre de remplissage avec son intitulé (mémoire, charge). */
export function Gauge({ label, value, detail, percent }: { label: string; value: string; detail?: string; percent: number | null }) {
  return (
    <div className="gauge">
      <div className="gauge__head">
        <span>{label}</span>
        <strong>{value}</strong>
      </div>
      <span className="meter" aria-hidden="true">
        <span className="meter__fill" style={{ width: `${Math.min(100, Math.max(0, percent ?? 0))}%` }} />
      </span>
      {detail && <small>{detail}</small>}
    </div>
  )
}
