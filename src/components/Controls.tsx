import type { ReactNode } from 'react'
import type React from 'react'

/** Ligne de réglage : intitulé et explication à gauche, contrôle à droite. */
export function SettingRow({
  label,
  description,
  children,
  stacked = false,
}: {
  label: string
  description?: ReactNode
  children: ReactNode
  /** Contrôle sous l'intitulé (champs larges, listes). */
  stacked?: boolean
}) {
  return (
    <div className={`setting ${stacked ? 'setting--stacked' : ''}`}>
      <div className="setting__text">
        <span className="setting__label">{label}</span>
        {description && <span className="setting__description">{description}</span>}
      </div>
      <div className="setting__control">{children}</div>
    </div>
  )
}

export function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  label: string
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className={`toggle ${checked ? 'is-on' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <span className="toggle__thumb" />
    </button>
  )
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T
  options: readonly { value: T; label: ReactNode }[]
  onChange: (value: T) => void
  label: string
}) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          className={`segmented__option ${value === option.value ? 'is-selected' : ''}`}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

export function Button({
  children,
  onClick,
  variant = 'secondary',
  disabled = false,
}: {
  children: ReactNode
  onClick: () => void
  variant?: 'primary' | 'secondary' | 'danger'
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      className={`button button--${variant}`}
      onClick={onClick}
      disabled={disabled}
    >
      {children}
    </button>
  )
}

/** Groupe de réglages, avec un intertitre facultatif. */
export function Group({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="settings__group">
      {title && <h3 className="center__subtitle">{title}</h3>}
      {children}
    </section>
  )
}

/** Curseur 0–100 (ou autre plage) avec sa valeur affichée. Au clavier et à
 * la manette, ←/→ le règlent (voir `nudgeRange`). */
export function Slider({
  value,
  onChange,
  label,
  min = 0,
  max = 100,
  step = 1,
  format,
}: {
  value: number
  onChange: (value: number) => void
  label: string
  min?: number
  max?: number
  step?: number
  format?: (value: number) => string
}) {
  const fill = ((value - min) / (max - min)) * 100
  return (
    <span className="slider">
      <input
        type="range"
        className="slider__input"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ '--fill': `${fill}%` } as React.CSSProperties}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      <output className="slider__value">{format ? format(value) : `${Math.round(value)} %`}</output>
    </span>
  )
}

/** Choix d'une couleur : pastilles proposées, couleur libre, et « Auto »
 * facultatif (valeur vide). */
export function ColorField({
  value,
  onChange,
  label,
  swatches,
  emptyLabel,
}: {
  value: string
  onChange: (value: string) => void
  label: string
  swatches: readonly { value: string; label: string }[]
  /** Libellé de l'option « automatique » (valeur vide) ; absente si non fourni. */
  emptyLabel?: string
}) {
  const known = swatches.some((swatch) => swatch.value.toLowerCase() === value.toLowerCase())
  return (
    <div className="swatches" role="radiogroup" aria-label={label}>
      {emptyLabel && (
        <button
          type="button"
          role="radio"
          aria-checked={!value}
          className={`swatch swatch--auto ${!value ? 'is-selected' : ''}`}
          title={emptyLabel}
          onClick={() => onChange('')}
        >
          {emptyLabel}
        </button>
      )}
      {swatches.map((swatch) => (
        <button
          key={swatch.value}
          type="button"
          role="radio"
          aria-checked={value.toLowerCase() === swatch.value.toLowerCase()}
          aria-label={swatch.label}
          title={swatch.label}
          className={`swatch ${value.toLowerCase() === swatch.value.toLowerCase() ? 'is-selected' : ''}`}
          style={{ background: swatch.value }}
          onClick={() => onChange(swatch.value)}
        />
      ))}
      <label
        className={`swatch swatch--picker ${value && !known ? 'is-selected' : ''}`}
        title="Couleur personnalisée"
        style={value && !known ? { background: value } : undefined}
      >
        <input
          type="color"
          aria-label={`${label} : couleur personnalisée`}
          value={/^#[0-9a-f]{6}$/i.test(value) ? value : '#808080'}
          onChange={(event) => onChange(event.target.value)}
        />
      </label>
    </div>
  )
}
