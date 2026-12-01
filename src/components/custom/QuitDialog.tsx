import { useState } from 'react'
import { setMusic } from '../../audio/music'
import { playSfx } from '../../audio/sfx'
import { customizationService } from '../../services/customizationService'
import { Modal } from './Modal'

/** Confirmation « Quitter Gaming Hub » : Annuler, Réduire (desktop) ou Quitter. */
export function QuitDialog({ onClose, onError }: { onClose: () => void; onError: (message: string) => void }) {
  const [leaving, setLeaving] = useState(false)

  const quit = async () => {
    setLeaving(true)
    playSfx('quit')
    setMusic(null, 0, 0.6)
    // Le son de fermeture a le temps de se jouer.
    await new Promise((resolve) => window.setTimeout(resolve, 750))
    try {
      await customizationService.quit()
    } catch (error) {
      setLeaving(false)
      onError(error instanceof Error ? error.message : String(error))
    }
  }

  return (
    <Modal title="Quitter Gaming Hub ?" onClose={onClose} className={`quit-dialog ${leaving ? 'is-leaving' : ''}`}>
      <p className="dialog__text">
        Le Hub se ferme complètement, avec l’Instant Replay et le suivi du temps de jeu. Les jeux déjà lancés
        continuent de tourner.
      </p>
      <div className="dialog__actions">
        <button type="button" className="button button--secondary" data-sound="back" onClick={onClose} data-autofocus="">
          Annuler
        </button>
        {customizationService.canMinimize && (
          <button
            type="button"
            className="button button--secondary"
            onClick={() => {
              onClose()
              void customizationService.minimize().catch((error) => onError(String(error)))
            }}
          >
            Réduire
          </button>
        )}
        <button type="button" className="button button--danger" data-sound="none" disabled={leaving} onClick={() => void quit()}>
          Quitter
        </button>
      </div>
    </Modal>
  )
}
