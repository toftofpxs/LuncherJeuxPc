import { useLayoutEffect, useRef, useState } from 'react'
import { formatMoney } from '../../lib/storePresentation'
import type { PricePoint } from '../../types/store'

const H = 180
const PAD = { top: 16, right: 16, bottom: 26, left: 52 }

const shortDate = (iso: string) =>
  new Intl.DateTimeFormat('fr-FR', { month: 'short', year: '2-digit' }).format(new Date(`${iso}T12:00:00`))
const longDate = (iso: string) =>
  new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(`${iso}T12:00:00`))
const eur = (amount: number) => formatMoney({ amount, currency: 'EUR' })

/**
 * Historique des prix : une seule série, tracée en escalier (un prix reste
 * valable jusqu'au changement suivant). Survol : réticule et infobulle.
 * Une vue en tableau est proposée pour la lecture sans graphique.
 */
export function PriceHistory({ points }: { points: PricePoint[] }) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(640)
  const [hover, setHover] = useState<number | null>(null)
  const [table, setTable] = useState(false)

  useLayoutEffect(() => {
    const element = box.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(280, entry.contentRect.width)))
    observer.observe(element)
    return () => observer.disconnect()
  }, [table])

  if (points.length < 2) return <p className="is-muted">Historique des prix indisponible pour ce jeu.</p>

  const prices = points.map((p) => p.price)
  const max = Math.max(...prices)
  const low = Math.min(...prices)
  const yMax = Math.ceil((max * 1.1) / 10) * 10
  const t0 = new Date(points[0].date).getTime()
  const t1 = new Date(points[points.length - 1].date).getTime()
  const innerW = width - PAD.left - PAD.right
  const innerH = H - PAD.top - PAD.bottom
  const x = (iso: string) => PAD.left + ((new Date(iso).getTime() - t0) / Math.max(t1 - t0, 1)) * innerW
  const y = (price: number) => PAD.top + innerH - (price / yMax) * innerH

  let path = `M${x(points[0].date)},${y(points[0].price)}`
  for (let i = 1; i < points.length; i++) path += `H${x(points[i].date)}V${y(points[i].price)}`
  const area = `${path}V${PAD.top + innerH}H${x(points[0].date)}Z`
  const lowIndex = prices.lastIndexOf(low)
  const ticks = [0, yMax / 2, yMax]
  const months = points.filter((_, i) => i % Math.ceil(points.length / 6) === 0)

  const onMove = (event: React.PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const px = ((event.clientX - rect.left) / rect.width) * width
    // Point en vigueur à cette date (tracé en escalier).
    let index = 0
    for (let i = 0; i < points.length; i++) if (x(points[i].date) <= px) index = i
    setHover(index)
  }

  const hovered = hover !== null ? points[hover] : null

  return (
    <div className="phistory">
      <div className="phistory__head">
        <p className="phistory__summary">
          Plus bas sur la période : <strong>{eur(low)}</strong> le {longDate(points[lowIndex].date)}
        </p>
        <button type="button" className="slink" onClick={() => setTable(!table)} aria-pressed={table}>
          {table ? 'Voir le graphique' : 'Voir le tableau'}
        </button>
      </div>
      {table ? (
        <div className="phistory__table">
          <table>
            <thead>
              <tr>
                <th scope="col">Date</th>
                <th scope="col">Prix</th>
              </tr>
            </thead>
            <tbody>
              {points
                .filter((p, i) => i === 0 || p.price !== points[i - 1].price)
                .map((p) => (
                  <tr key={p.date}>
                    <td>{longDate(p.date)}</td>
                    <td>{eur(p.price)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="phistory__chart" ref={box}>
          <svg
            width={width}
            height={H}
            viewBox={`0 0 ${width} ${H}`}
            role="img"
            aria-label={`Historique du prix sur 12 mois, de ${eur(points[0].price)} à ${eur(points[points.length - 1].price)}, plus bas ${eur(low)}`}
            onPointerMove={onMove}
            onPointerLeave={() => setHover(null)}
          >
            {ticks.map((tick) => (
              <g key={tick}>
                <line className="phistory__grid" x1={PAD.left} x2={width - PAD.right} y1={y(tick)} y2={y(tick)} />
                <text className="phistory__axis" x={PAD.left - 8} y={y(tick) + 4} textAnchor="end">
                  {Math.round(tick)} €
                </text>
              </g>
            ))}
            {months.map((p) => (
              <text key={p.date} className="phistory__axis" x={x(p.date)} y={H - 6} textAnchor="middle">
                {shortDate(p.date)}
              </text>
            ))}
            <path className="phistory__area" d={area} />
            <path className="phistory__line" d={path} />
            <circle className="phistory__low" cx={x(points[lowIndex].date)} cy={y(low)} r={5} />
            {hovered && (
              <g>
                <line className="phistory__cross" x1={x(hovered.date)} x2={x(hovered.date)} y1={PAD.top} y2={PAD.top + innerH} />
                <circle className="phistory__dot" cx={x(hovered.date)} cy={y(hovered.price)} r={5} />
              </g>
            )}
          </svg>
          {hovered && (
            <div
              className="phistory__tip"
              style={{
                left: `${(x(hovered.date) / width) * 100}%`,
                top: y(hovered.price),
                transform: `translate(${x(hovered.date) > width * 0.7 ? 'calc(-100% - 12px)' : '12px'}, -50%)`,
              }}
            >
              <strong>{eur(hovered.price)}</strong>
              <span>{longDate(hovered.date)}</span>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
