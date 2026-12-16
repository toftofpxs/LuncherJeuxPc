import { useEffect, useState } from 'react'
import { check, type Update } from '@tauri-apps/plugin-updater'
import { groupNotes, installHubUpdate, updateNotes, type NoteGroup } from '../services/hubUpdateService'
import { Modal } from './custom/Modal'
import hubIcon from '../assets/brand/gaming-hub-icon.svg'

/** « Plus tard » : plus proposé avant le prochain lancement du Hub. */
const LATER_KEY = 'gaming-hub:update-later'

/** Sans notes publiées : une ligne générique. */
const FALLBACK: NoteGroup[] = [{ label: 'Améliorations et corrections diverses', tone: 'other', details: [] }]

const messageOf = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason))

/**
 * Au lancement du Hub (après l'intro) : si une nouvelle version est publiée,
 * carte « Mise à jour disponible » (icône du Hub, version, nouveautés par
 * catégorie) avec le choix « Mettre à jour maintenant » ou « Plus tard ».
 * Échap, B / Rond ou un clic à l'extérieur valent « Plus tard », sauf pendant
 * l'installation.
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

  const later = () => {
    if (progress !== undefined) return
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
    <HubUpdateCard
      version={update.version}
      currentVersion={update.currentVersion}
      notes={update.body}
      progress={progress}
      error={error}
      onLater={later}
      onInstall={() => void install()}
    />
  )
}

type CardProps = {
  version: string
  currentVersion: string
  /** Notes publiées avec la version (RELEASE_NOTES.md). */
  notes: string | null | undefined
  /** Absent : pas d'installation en cours ; `null` : taille encore inconnue. */
  progress: number | null | undefined
  error: string | null
  onLater: () => void
  onInstall: () => void
}

/** La carte elle-même, sans la recherche de mise à jour. */
export function HubUpdateCard({ version, currentVersion, notes, progress, error, onLater, onInstall }: CardProps) {
  const installing = progress !== undefined
  const groups = groupNotes(updateNotes(notes))

  return (
    <Modal
      title="Mise à jour disponible"
      onClose={onLater}
      className="hub-update"
      lead={<img className="hub-update__icon" src={hubIcon} alt="" draggable={false} />}
    >
      <p className="hub-update__version" title={`Version installée : ${currentVersion}`}>
        Gaming Hub v{version.replace(/^v/i, '')}
      </p>

      <ul className="hub-update__notes">
        {(groups.length > 0 ? groups : FALLBACK).map((group, index) => (
          <li key={`${group.tone}-${index}`} className={`hub-update__note hub-update__note--${group.tone}`}>
            <span className="hub-update__label">{group.label}</span>
            {group.details.length > 0 && (
              <ul className="hub-update__details">
                {group.details.map((detail, index) => (
                  <li key={index}>{detail}</li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>

      {installing && (
        <div className="hub-update__progress">
          <p>
            {progress === null ? 'Préparation…' : `Téléchargement… ${progress} %`} Le Hub redémarrera tout seul ; jeux,
            réglages et clips sont conservés.
          </p>
          <div className="meter" role="progressbar" aria-valuenow={progress ?? 0} aria-valuemin={0} aria-valuemax={100}>
            <span className="meter__fill" style={{ width: `${progress ?? 0}%` }} />
          </div>
        </div>
      )}

      {error && <p className="settings__note is-error">{error}</p>}

      <div className="hub-update__actions">
        <button type="button" className="button hub-update__later" onClick={onLater} disabled={installing}>
          Plus tard
        </button>
        <button
          type="button"
          className="button button--primary hub-update__now"
          data-autofocus
          onClick={onInstall}
          disabled={installing}
        >
          {installing ? 'Installation…' : 'Mettre à jour maintenant'}
        </button>
      </div>
    </Modal>
  )
}
