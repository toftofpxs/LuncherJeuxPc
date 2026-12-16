import { useEffect, useRef, type ReactNode } from 'react'
import { playSfx } from '../../audio/sfx'

/**
 * Fenêtre modale (même zone de navigation que les confirmations : `.dialog`).
 * Échap, B / Rond ou un clic à l'extérieur la ferment ; le premier élément
 * focalisable reçoit le focus.
 */
export function Modal({
  title,
  onClose,
  children,
  wide = false,
  className = '',
  lead,
}: {
  title: string
  onClose: () => void
  children: ReactNode
  wide?: boolean
  className?: string
  /** Affiché au-dessus du titre (icône, illustration). */
  lead?: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const closeRef = useRef(onClose)
  useEffect(() => {
    closeRef.current = onClose
  })

  useEffect(() => {
    playSfx('open')
    // `data-autofocus` d'abord, où qu'il soit ; sinon le premier élément focalisable.
    const first =
      ref.current?.querySelector<HTMLElement>('[data-autofocus]') ??
      ref.current?.querySelector<HTMLElement>('button:not([disabled]), input, [tabindex="0"]')
    first?.focus({ preventScroll: true })
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      // Une confirmation ouverte par-dessus se ferme d'abord.
      if (document.querySelectorAll('.dialog').length > 1 && !ref.current?.contains(document.activeElement)) return
      event.preventDefault()
      event.stopImmediatePropagation()
      playSfx('close')
      closeRef.current()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])

  return (
    <div
      className="dialog-backdrop"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) {
          playSfx('close')
          onClose()
        }
      }}
    >
      <div
        ref={ref}
        className={`dialog ${wide ? 'dialog--wide' : ''} ${className}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        {lead}
        <h2 className="dialog__title">{title}</h2>
        {children}
      </div>
    </div>
  )
}
