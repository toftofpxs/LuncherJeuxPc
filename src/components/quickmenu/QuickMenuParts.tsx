import type { ReactNode } from 'react'
import type { Game } from '../../types/game'
import type { QuickMenuContext } from '../../types/quickMenu'
import type { Confirmation } from '../ConfirmDialog'

/** Ce que chaque section reçoit du Quick Menu. */
export type SectionProps = {
  /** Menu ouvert sur cette section : les relevés ne tournent qu'alors. */
  active: boolean
  games: Game[]
  context: QuickMenuContext | undefined
  refreshContext: () => void
  confirm: (confirmation: Confirmation) => void
  notify: (message: string) => void
}

/** Bouton d'action rond + libellé, comme les commandes de la console. */
export function ActionButton({
  icon,
  label,
  onClick,
  variant = 'default',
  disabled = false,
  primary = false,
  pressed,
}: {
  icon: ReactNode
  label: string
  onClick: () => void
  variant?: 'default' | 'accent' | 'danger'
  disabled?: boolean
  /** Reçoit le focus à l'ouverture de la section. */
  primary?: boolean
  pressed?: boolean
}) {
  return (
    <button
      type="button"
      className={`qm-action qm-action--${variant}`}
      onClick={onClick}
      disabled={disabled}
      aria-pressed={pressed}
      data-qm-primary={primary || undefined}
    >
      <span className="qm-action__icon">{icon}</span>
      <span className="qm-action__label">{label}</span>
    </button>
  )
}

export function Card({
  title,
  icon,
  children,
  className = '',
  aside,
}: {
  title?: string
  icon?: ReactNode
  children: ReactNode
  className?: string
  aside?: ReactNode
}) {
  return (
    <section className={`qm-card ${className}`}>
      {(title || icon) && (
        <header className="qm-card__header">
          {icon && <span className="qm-card__icon">{icon}</span>}
          {title && <h3>{title}</h3>}
          {aside && <span className="qm-card__aside">{aside}</span>}
        </header>
      )}
      {children}
    </section>
  )
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="qm-empty">
      <strong>{title}</strong>
      {children && <span>{children}</span>}
    </div>
  )
}

/** Curseur de volume (0–100), réglable aux flèches et à la manette. */
export function VolumeSlider({
  label,
  value,
  onChange,
  disabled = false,
}: {
  label: string
  value: number
  onChange: (value: number) => void
  disabled?: boolean
}) {
  return (
    <input
      className="qm-range"
      type="range"
      min={0}
      max={100}
      step={1}
      value={Math.round(value)}
      aria-label={label}
      disabled={disabled}
      style={{ '--fill': `${Math.round(value)}%` } as React.CSSProperties}
      onChange={(event) => onChange(Number(event.target.value))}
    />
  )
}
