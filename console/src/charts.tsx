// Graphiques de la console, en SVG, sans bibliothèque. Une série par
// graphique (pas de légende nécessaire, pas de double axe), traits fins,
// grille discrète, réticule + infobulle au survol, vue tableau.
import { useMemo, useRef, useState, type ReactNode } from 'react'
import { num } from './format'

const SERIES = '#338ced'

function niceMax(v: number) {
  if (v <= 0) return 4
  const pow = 10 ** Math.floor(Math.log10(v))
  const n = v / pow
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10
  return step * pow
}

const dayFmt = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit' })
const hourFmt = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' })
const fullFmt = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
const fullDayFmt = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })

export function ChartFrame({ children, table, caption }: { children: ReactNode; table: ReactNode; caption?: string }) {
  const [asTable, setAsTable] = useState(false)
  return (
    <div className="chart">
      <div className="chart__bar">
        {caption && <span className="muted">{caption}</span>}
        <button type="button" className="link-btn" onClick={() => setAsTable((v) => !v)}>{asTable ? 'Graphique' : 'Tableau'}</button>
      </div>
      {asTable ? <div className="chart__table">{table}</div> : children}
    </div>
  )
}

/** Série temporelle (ligne + aire légère). `points` : [date ISO, valeur]. */
export function TimeChart({ points, step, unit = '', height = 180 }: { points: [string, number][]; step: 'hour' | 'day'; unit?: string; height?: number }) {
  const ref = useRef<SVGSVGElement>(null)
  const [hover, setHover] = useState<number | null>(null)
  const W = 640
  const H = height
  const pad = { l: 40, r: 12, t: 10, b: 22 }
  const values = points.map((p) => Number(p[1]) || 0)
  const max = niceMax(Math.max(...values, 0))
  const x = (i: number) => pad.l + (points.length <= 1 ? 0 : (i / (points.length - 1)) * (W - pad.l - pad.r))
  const y = (v: number) => pad.t + (1 - v / max) * (H - pad.t - pad.b)
  const line = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('')
  const area = values.length ? `${line}L${x(values.length - 1)},${y(0)}L${x(0)},${y(0)}Z` : ''
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max)
  const labelEvery = Math.max(1, Math.ceil(points.length / 8))
  const fmt = step === 'hour' ? hourFmt : dayFmt
  const total = values.reduce((a, b) => a + b, 0)

  const onMove = (e: React.MouseEvent) => {
    const r = ref.current!.getBoundingClientRect()
    const px = ((e.clientX - r.left) / r.width) * W
    const i = Math.round(((px - pad.l) / (W - pad.l - pad.r)) * (points.length - 1))
    setHover(Math.max(0, Math.min(points.length - 1, i)))
  }

  const table = (
    <table className="table table--compact">
      <thead><tr><th>{step === 'hour' ? 'Heure' : 'Jour'}</th><th className="num">Valeur</th></tr></thead>
      <tbody>{points.map(([d, v]) => <tr key={d}><td>{(step === 'hour' ? fullFmt : fullDayFmt).format(new Date(d))}</td><td className="num">{num(v)}</td></tr>)}</tbody>
    </table>
  )

  return (
    <ChartFrame table={table} caption={`Total : ${num(total)}${unit}`}>
      <div className="chart__plot">
        <svg ref={ref} viewBox={`0 0 ${W} ${H}`} className="chart__svg" onMouseMove={onMove} onMouseLeave={() => setHover(null)} role="img"
          aria-label={`Série de ${points.length} points, total ${total}`}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} className={t === 0 ? 'axis' : 'grid'} />
              <text x={pad.l - 6} y={y(t) + 3} className="tick" textAnchor="end">{num(Math.round(t))}</text>
            </g>
          ))}
          {points.map(([d], i) => (i % labelEvery === 0 ? (
            <text key={d} x={x(i)} y={H - 6} className="tick" textAnchor="middle">{fmt.format(new Date(d))}</text>
          ) : null))}
          <path d={area} fill={SERIES} opacity={0.12} />
          <path d={line} fill="none" stroke={SERIES} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {hover !== null && points[hover] && (
            <g>
              <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={H - pad.b} className="crosshair" />
              <circle cx={x(hover)} cy={y(values[hover])} r={4} fill={SERIES} stroke="#191919" strokeWidth={2} />
            </g>
          )}
        </svg>
        {hover !== null && points[hover] && (
          <div className="tooltip" style={{ left: `${(x(hover) / W) * 100}%` }}>
            <div className="muted">{(step === 'hour' ? fullFmt : fullDayFmt).format(new Date(points[hover][0]))}</div>
            <strong>{num(values[hover])}{unit}</strong>
          </div>
        )}
      </div>
    </ChartFrame>
  )
}

/** Barres horizontales triées (répartitions). */
export function HBars({ rows, valueLabel = 'Valeur', format = num }: { rows: { label: string; value: number; extra?: string }[]; valueLabel?: string; format?: (n: number) => string }) {
  const max = Math.max(...rows.map((r) => r.value), 1)
  const total = rows.reduce((a, r) => a + r.value, 0)
  const table = (
    <table className="table table--compact">
      <thead><tr><th>Libellé</th><th className="num">{valueLabel}</th><th className="num">Part</th></tr></thead>
      <tbody>{rows.map((r) => <tr key={r.label}><td>{r.label}</td><td className="num">{format(r.value)}</td><td className="num">{total ? Math.round((100 * r.value) / total) : 0} %</td></tr>)}</tbody>
    </table>
  )
  if (!rows.length) return <div className="empty">Aucune donnée pour l’instant.</div>
  return (
    <ChartFrame table={table}>
      <ul className="hbars">
        {rows.map((r) => (
          <li key={r.label} title={`${r.label} : ${format(r.value)}${r.extra ? ` · ${r.extra}` : ''}`}>
            <span className="hbars__label">{r.label}</span>
            <span className="hbars__track"><span className="hbars__fill" style={{ width: `${(100 * r.value) / max}%` }} /></span>
            <span className="hbars__value num">{format(r.value)}{r.extra ? <span className="muted"> · {r.extra}</span> : null}</span>
          </li>
        ))}
      </ul>
    </ChartFrame>
  )
}

const DAYS = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim']

/** Activité par jour de semaine × heure (UTC) : une teinte, clair → foncé. */
export function Heatmap({ cells }: { cells: [number, number, number][] }) {
  const [hover, setHover] = useState<[number, number, number] | null>(null)
  const grid = useMemo(() => {
    const g: number[][] = Array.from({ length: 7 }, () => Array(24).fill(0))
    for (const [d, h, n] of cells) g[d - 1][h] = Number(n)
    return g
  }, [cells])
  const max = Math.max(1, ...grid.flat())
  const table = (
    <table className="table table--compact">
      <thead><tr><th>Jour</th>{Array.from({ length: 24 }, (_, h) => <th key={h} className="num">{h}h</th>)}</tr></thead>
      <tbody>{grid.map((row, d) => <tr key={d}><td>{DAYS[d]}</td>{row.map((n, h) => <td key={h} className="num">{n || ''}</td>)}</tr>)}</tbody>
    </table>
  )
  return (
    <ChartFrame table={table} caption="Utilisateurs actifs par heure (UTC), 4 dernières semaines">
      <div className="heatmap" onMouseLeave={() => setHover(null)}>
        <div className="heatmap__hours"><span />{Array.from({ length: 24 }, (_, h) => <span key={h}>{h % 3 === 0 ? h : ''}</span>)}</div>
        {grid.map((row, d) => (
          <div className="heatmap__row" key={d}>
            <span className="heatmap__day">{DAYS[d]}</span>
            {row.map((n, h) => (
              <span key={h} className="heatmap__cell" onMouseEnter={() => setHover([d, h, n])}
                style={{ background: n ? `color-mix(in oklab, ${SERIES} ${Math.round(15 + 85 * (n / max))}%, #191919)` : '#202020' }} />
            ))}
          </div>
        ))}
        <div className="heatmap__foot muted">
          {hover ? `${DAYS[hover[0]]} ${hover[1]} h–${hover[1] + 1} h : ${num(hover[2])} utilisateur(s)` : 'Survolez une case pour le détail.'}
        </div>
      </div>
    </ChartFrame>
  )
}
