import { useEffect, useRef } from 'react'

export type Confirmation = {
  title: string
  message: string
  confirmLabel: string
  action: () => unknown
}

/** Confirmation avant une action destructive. Échap ou clic hors de la
 * boîte annule ; le bouton d'annulation a le focus par défaut. */
export function ConfirmDialog({
  confirmation,
  onClose,
}: {
  confirmation: Confirmation
  onClose: () => void
}) {
  const cancelRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    cancelRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        // L'Échap ferme la boîte, pas la page en dessous.
        event.preventDefault()
        event.stopImmediatePropagation()
        onClose()
      }
    }
    // Capture : passe avant les raccourcis globaux de l'application.
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [onClose])

  return (
    <div className="dialog-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="dialog-title">
        <h2 id="dialog-title">{confirmation.title}</h2>
        <p>{confirmation.message}</p>
        <div className="dialog__actions">
          <button ref={cancelRef} type="button" className="button button--secondary" onClick={onClose}>
            Annuler
          </button>
          <button
            type="button"
            className="button button--danger"
            onClick={() => {
              onClose()
              void confirmation.action()
            }}
          >
            {confirmation.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
