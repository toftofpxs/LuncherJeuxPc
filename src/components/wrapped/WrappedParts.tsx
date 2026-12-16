import { useEffect, useState, type CSSProperties } from 'react'
import { toSrc } from '../../lib/gamePresentation'
import { formatNumber, type RankedGame } from '../../lib/wrapped'
import { getPreferences } from '../../settings/store'

/** Chiffre qui défile de 0 à sa valeur quand l'écran apparaît. */
export function Count({ value, active, duration = 1400, decimals = 0 }: { value: number; active: boolean; duration?: number; decimals?: number }) {
  const [shown, setShown] = useState(0)
  useEffect(() => {
    if (!active) return
    if (getPreferences().motion === 'off') {
      const frame = requestAnimationFrame(() => setShown(value))
      return () => cancelAnimationFrame(frame)
    }
    let frame = 0
    const start = performance.now()
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / duration)
      // Décélération marquée : le chiffre « se pose ».
      const eased = 1 - Math.pow(1 - t, 4)
      setShown(value * eased)
      if (t < 1) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [value, active, duration])
  const text = decimals > 0 ? shown.toLocaleString('fr-FR', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) : formatNumber(shown)
  return <span className="wcount">{text}</span>
}

/** Jaquette d'un jeu, ou ses initiales sur un dégradé. */
export function GameArt({ game, className = '', style }: { game: Pick<RankedGame, 'title' | 'cover'>; className?: string; style?: CSSProperties }) {
  const [failed, setFailed] = useState<string | null>(null)
  const src = game.cover && failed !== game.cover ? toSrc(game.cover) : null
  const initials = game.title
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? '')
    .join('')
  return (
    <span className={`wart ${className}`} style={style}>
      {src ? <img src={src} alt="" decoding="async" onError={() => setFailed(game.cover)} /> : <span className="wart__initials">{initials || '?'}</span>}
    </span>
  )
}

/**
 * Histogramme à une série (une teinte, pas de légende) : une barre par
 * valeur, infobulle au survol et texte équivalent pour les lecteurs d'écran.
 */
export function Bars({
  values,
  labels,
  tooltip,
  highlight,
  className = '',
  caption,
}: {
  values: number[]
  labels: (string | null)[]
  tooltip: (value: number, index: number) => string
  highlight?: number | null
  className?: string
  caption: string
}) {
  const max = Math.max(1, ...values)
  return (
    <figure className={`wbars ${className}`}>
      <div className="wbars__plot" role="img" aria-label={`${caption} : ${values.map((value, index) => tooltip(value, index)).join(', ')}`}>
        {values.map((value, index) => (
          <span key={index} className={`wbars__col ${index === highlight ? 'is-high' : ''}`} title={tooltip(value, index)} style={{ '--h': `${(value / max) * 100}%`, '--i': index } as CSSProperties}>
            <span className="wbars__bar" />
          </span>
        ))}
      </div>
      <div className="wbars__axis" aria-hidden="true">
        {labels.map((label, index) => (
          <span key={index}>{label}</span>
        ))}
      </div>
    </figure>
  )
}
