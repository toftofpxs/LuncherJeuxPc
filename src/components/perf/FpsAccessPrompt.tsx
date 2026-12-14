import { useEffect, useState } from 'react'
import { perfService } from '../../services/perfService'
import { updatePreferences } from '../../settings/store'
import { Modal } from '../custom/Modal'

/** « Plus tard » ou demande envoyée : plus proposé avant le prochain lancement. */
const LATER_KEY = 'gaming-hub:fps-access-later'
const FIRST_DELAY_MS = 20_000
const RETRY_MS = 15_000

type Phase = 'ask' | 'sent' | 'error'

/**
 * Cartes NVIDIA, Intel… : le Hub mesure lui-même les FPS (PresentMon,
 * installé automatiquement), mais Windows n'ouvre ces mesures qu'aux comptes
 * autorisés. Une fois par lancement, tant que ce n'est pas fait, la fenêtre
 * propose l'autorisation (confirmation d'administrateur, puis fermer et
 * rouvrir la session Windows). Jamais par-dessus une autre fenêtre.
 */
export function FpsAccessPrompt({ enabled }: { enabled: boolean }) {
  const [phase, setPhase] = useState<Phase | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!enabled || sessionStorage.getItem(LATER_KEY)) return
    let cancelled = false
    let timer: number | undefined
    const attempt = async () => {
      if (cancelled) return
      // Une autre fenêtre est ouverte (mise à jour, confirmation…) : plus tard.
      if (document.querySelector('.dialog')) {
        timer = window.setTimeout(() => void attempt(), RETRY_MS)
        return
      }
      try {
        const [hardware, tools] = await Promise.all([perfService.hardware(), perfService.tools()])
        if (!cancelled && hardware.gpuVendor !== 'amd' && tools.presentmon.access === 'denied') setPhase('ask')
      } catch {
        // Informations matérielles indisponibles : rien à proposer.
      }
    }
    timer = window.setTimeout(() => void attempt(), FIRST_DELAY_MS)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [enabled])

  if (!phase) return null

  const close = () => {
    sessionStorage.setItem(LATER_KEY, '1')
    setPhase(null)
  }

  const grant = async () => {
    setBusy(true)
    try {
      await perfService.grantFpsAccess()
      sessionStorage.setItem(LATER_KEY, '1')
      setPhase('sent')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
      setPhase('error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title={phase === 'sent' ? 'Presque terminé' : 'Activer la mesure des FPS'} onClose={close} className="update-prompt">
      {phase === 'sent' ? (
        <p>
          Autorisation demandée. Pour qu’elle s’applique, <strong>fermez puis rouvrez votre session Windows</strong> (ou redémarrez le
          PC). Ensuite, les FPS de chaque partie seront mesurés tout seuls, y compris pour les jeux lancés depuis Steam.
        </p>
      ) : (
        <>
          <p>
            Le Gaming Hub peut mesurer les FPS de vos jeux sur votre carte graphique, pour les afficher dans vos statistiques et sur votre
            profil. Windows doit l’autoriser une seule fois.
          </p>
          <ul className="update-prompt__notes">
            <li>Une fenêtre Windows demande une confirmation d’administrateur.</li>
            <li>Il faut ensuite fermer puis rouvrir votre session Windows.</li>
            <li>Rien n’est injecté dans les jeux : seuls les événements d’affichage de Windows sont lus.</li>
          </ul>
          {phase === 'error' && error && <p className="settings__note is-error">{error}</p>}
        </>
      )}
      <div className="dialog__actions">
        {phase === 'sent' ? (
          <button type="button" className="button button--primary" data-autofocus onClick={close}>
            Compris
          </button>
        ) : (
          <>
            <button
              type="button"
              className="button button--secondary"
              disabled={busy}
              onClick={() => {
                updatePreferences({ fpsAccessPrompt: false })
                close()
              }}
            >
              Ne plus demander
            </button>
            <button type="button" className="button button--secondary" disabled={busy} onClick={close}>
              Plus tard
            </button>
            <button type="button" className="button button--primary" data-autofocus disabled={busy} onClick={() => void grant()}>
              {busy ? 'Demande…' : phase === 'error' ? 'Réessayer' : 'Autoriser'}
            </button>
          </>
        )}
      </div>
    </Modal>
  )
}
