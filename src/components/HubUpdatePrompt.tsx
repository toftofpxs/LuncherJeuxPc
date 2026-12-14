import { useEffect, useState } from 'react'
import { check, type Update } from '@tauri-apps/plugin-updater'
import { installHubUpdate, splitNote, updateNotes } from '../services/hubUpdateService'
import { Modal } from './custom/Modal'

/** « Plus tard » : plus proposé avant le prochain lancement du Hub. */
const LATER_KEY = 'gaming-hub:update-later'

const messageOf = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason))

/**
 * Au lancement du Hub (après l'intro) : si une nouvelle version est publiée,
 * grande fenêtre « Mise à jour disponible » avec ses nouveautés, et le choix
 * « Installer maintenant » ou « Plus tard ». Échap, B / Rond ou un clic à
 * l'extérieur valent « Plus tard », sauf pendant l'installation.
 */
export function HubUpdatePrompt({ enabled }: { enabled: boolean }) {
  const [update, setUpdate] = useState<Update | null>(null)
  const [progress, setProgress] = useState<number | null | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    // Laisse le Hub finir de s'afficher avant d'interroger GitHub.
    const timer = window.setTimeout(() => {
      check()
        .then((found) => {
          if (cancelled || !found) return
          if (sessionStorage.getItem(LATER_KEY) === found.version) return
          setUpdate(found)
        })
        .catch(() => {
          // Hors ligne ou GitHub injoignable : rien à proposer, Paramètres
          // › Mises à jour du Hub permet de réessayer.
        })
    }, 1500)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [enabled])

  if (!update) return null
  const installing = progress !== undefined
  const notes = updateNotes(update.body).map(splitNote)

  const later = () => {
    if (installing) return
    sessionStorage.setItem(LATER_KEY, update.version)
    setUpdate(null)
  }

  const install = async () => {
    setError(null)
    try {
      await installHubUpdate(update, setProgress)
    } catch (reason) {
      setProgress(undefined)
      setError(`Installation impossible : ${messageOf(reason)}. Réessayez, ou plus tard depuis Paramètres › Mises à jour du Hub.`)
    }
  }

  return (
    <Modal title="Mise à jour disponible" onClose={later} className="update-prompt">
      <p className="update-prompt__version">
        Gaming Hub <strong>{update.version}</strong>
        <span className="is-muted"> · vous avez la version {update.currentVersion}</span>
      </p>

      <ul className="update-prompt__notes">
        {(notes.length > 0 ? notes : [{ label: null, text: 'Améliorations et corrections diverses.' }]).map((note, index) => (
          <li key={index}>
            {note.label && <strong>{note.label} : </strong>}
            {note.text}
          </li>
        ))}
      </ul>

      {installing ? (
        <div className="update-prompt__progress">
          <p>{progress === null ? 'Préparation…' : `Téléchargement… ${progress} %`} Le Hub redémarrera tout seul.</p>
          <div className="meter" role="progressbar" aria-valuenow={progress ?? 0} aria-valuemin={0} aria-valuemax={100}>
            <span className="meter__fill" style={{ width: `${progress ?? 0}%` }} />
          </div>
        </div>
      ) : (
        <p className="is-muted update-prompt__hint">Quelques secondes : le Hub s’installe puis redémarre. Jeux, réglages et clips sont conservés.</p>
      )}

      {error && <p className="settings__note is-error">{error}</p>}

      <div className="dialog__actions">
        <button type="button" className="button button--secondary" onClick={later} disabled={installing}>
          Plus tard
        </button>
        <button type="button" className="button button--primary" data-autofocus onClick={() => void install()} disabled={installing}>
          {installing ? 'Installation…' : 'Installer maintenant'}
        </button>
      </div>
    </Modal>
  )
}
