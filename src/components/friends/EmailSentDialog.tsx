import { Modal } from '../custom/Modal'

/**
 * Pop-up affichée après chaque envoi d'un e-mail de compte (vérification,
 * mot de passe oublié, changement d'adresse) : l'e-mail part d'une adresse
 * Gmail, que certaines messageries classent encore en courrier indésirable.
 */
export function EmailSentDialog({ email, onClose }: { email: string; onClose: () => void }) {
  return (
    <Modal
      title="E-mail envoyé"
      onClose={onClose}
      className="email-sent"
      lead={
        <div className="email-sent__icon" aria-hidden="true">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="5" width="18" height="14" rx="2" />
            <path d="m3 7 9 6 9-6" />
          </svg>
        </div>
      }
    >
      <p>
        Un e-mail vient d’être envoyé à <strong>{email}</strong>.
      </p>
      <p className="email-sent__warning">
        Il peut arriver dans les <strong>courriers indésirables (spam)</strong> : si vous ne le voyez pas d’ici quelques
        minutes, regardez-y. Marquez-le alors comme « Non spam » pour recevoir les prochains dans votre boîte de réception.
      </p>
      <div className="dialog__actions">
        <button type="button" className="button button--primary" data-autofocus onClick={onClose}>
          Compris
        </button>
      </div>
    </Modal>
  )
}
