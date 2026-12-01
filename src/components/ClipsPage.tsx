import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { toSrc } from '../lib/gamePresentation'
import { galleryService, replayService } from '../services/libraryService'
import type { ClipFile, ClipLibrary } from '../types/replay'
import { ConfirmDialog, type Confirmation } from './ConfirmDialog'
import { Button } from './Controls'
import { FilmIcon, FolderIcon } from './Icons'

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error))

const formatBytes = (bytes: number) =>
  bytes >= 1024 ** 3
    ? `${(bytes / 1024 ** 3).toFixed(1).replace('.', ',')} Go`
    : `${Math.max(1, Math.round(bytes / 1024 ** 2))} Mo`

const formatDuration = (seconds: number) => {
  const total = Math.round(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = String(total % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}

const formatTotal = (seconds: number) => {
  const minutes = Math.round(seconds / 60)
  return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}` : `${minutes} min`
}

const formatDate = (seconds: number) =>
  new Date(seconds * 1000).toLocaleString('fr-FR', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })

/** Conteneur des couches plein écran (thème de l'application compris). */
const overlayRoot = () => document.querySelector('.shell') ?? document.body

type Props = {
  /** Vidéo en lecture (chemin), gérée par l'application pour que Retour la ferme d'abord. */
  playing: string | null
  onPlay: (path: string | null) => void
  onNotice: (message: string) => void
  onOpenSettings: () => void
}

/** Galerie des vidéos du dossier des clips, avec lecteur intégré. */
export function ClipsPage({ playing, onPlay, onNotice, onOpenSettings }: Props) {
  const [library, setLibrary] = useState<ClipLibrary | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<string>('all')
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)

  const load = useCallback(
    () =>
      galleryService
        .list()
        .then((next) => {
          setLibrary(next)
          setError(null)
        })
        .catch((e) => setError(errorMessage(e))),
    [],
  )

  useEffect(() => {
    void load()
    // Miniatures calculées une à une : on regroupe les rafraîchissements.
    let timer = 0
    const unlisten = galleryService.onUpdated(() => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => void load(), 400)
    })
    return () => {
      window.clearTimeout(timer)
      void unlisten.then((stop) => stop())
    }
  }, [load])

  const items = useMemo(() => library?.items ?? [], [library])
  const games = useMemo(() => {
    const counts = new Map<string, number>()
    for (const item of items) counts.set(item.game, (counts.get(item.game) ?? 0) + 1)
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  }, [items])
  // Filtre devenu vide (dernier clip d'un jeu supprimé) : retour à « Tous ».
  const activeFilter = filter !== 'all' && items.some((item) => item.game === filter) ? filter : 'all'
  const visible = useMemo(
    () => (activeFilter === 'all' ? items : items.filter((item) => item.game === activeFilter)),
    [items, activeFilter],
  )
  const totalBytes = items.reduce((sum, item) => sum + item.sizeBytes, 0)
  const totalSeconds = items.reduce((sum, item) => sum + (item.duration ?? 0), 0)
  const pending = items.filter((item) => item.pending).length

  const current = playing ? (visible.find((item) => item.path === playing) ?? items.find((item) => item.path === playing)) : undefined
  const index = current ? visible.indexOf(current) : -1

  const askDelete = (clip: ClipFile) =>
    setConfirmation({
      title: 'Supprimer cette vidéo ?',
      message: `« ${clip.fileName} » (${formatBytes(clip.sizeBytes)}) sera envoyée à la corbeille de Windows, d’où vous pourrez la restaurer.`,
      confirmLabel: 'Envoyer à la corbeille',
      action: async () => {
        try {
          await galleryService.remove(clip.path)
          if (playing === clip.path) {
            const next = visible[index + 1] ?? visible[index - 1]
            onPlay(next && next.path !== clip.path ? next.path : null)
          }
          await load()
        } catch (e) {
          onNotice(errorMessage(e))
        }
      },
    })

  return (
    <div className="page clips">
      <header className="clips__head">
        <div>
          <h1 className="page__title">Clips</h1>
          <p className="clips__summary">
            {library
              ? items.length === 0
                ? 'Aucune vidéo dans le dossier des clips pour l’instant.'
                : `${items.length} vidéo${items.length > 1 ? 's' : ''} · ${formatBytes(totalBytes)}${totalSeconds ? ` · ${formatTotal(totalSeconds)}` : ''}${pending ? ` · miniatures en préparation (${pending})` : ''}`
              : 'Lecture du dossier…'}
          </p>
          {library && <p className="clips__folder">{library.folder}</p>}
        </div>
        <div className="replay-actions">
          <Button onClick={() => void replayService.open().catch((e) => onNotice(errorMessage(e)))}>
            <FolderIcon /> Ouvrir le dossier
          </Button>
          <Button onClick={onOpenSettings}>Instant Replay</Button>
        </div>
      </header>

      {error && <p className="settings__note is-error">{error}</p>}
      {library && !library.ffmpeg && items.length > 0 && (
        <p className="settings__note">Installez FFmpeg (Paramètres › Instant Replay) pour afficher les miniatures et les durées.</p>
      )}

      {games.length > 1 && (
        <nav className="updates__filters" aria-label="Jeux" data-hscroll="">
          {[['all', items.length] as const, ...games].map(([game, count]) => (
            <button
              key={game}
              type="button"
              className={`tab ${game === activeFilter ? 'is-active' : ''}`}
              aria-current={game === activeFilter ? 'true' : undefined}
              onClick={() => setFilter(game)}
            >
              {game === 'all' ? 'Tous' : game} <small className="clips__count">{count}</small>
            </button>
          ))}
        </nav>
      )}

      <ul className="clips__grid">
        {visible.map((clip) => (
          <li key={clip.path}>
            <button type="button" className="clip-card" onClick={() => onPlay(clip.path)} aria-label={`Lire ${clip.fileName}`}>
              <span className="clip-card__thumb">
                {clip.thumb ? (
                  <img src={toSrc(clip.thumb) ?? undefined} alt="" loading="lazy" decoding="async" />
                ) : (
                  <span className={`clip-card__placeholder ${clip.pending ? 'is-pending' : ''}`}>
                    <FilmIcon />
                  </span>
                )}
                {clip.duration != null && <span className="clip-card__duration">{formatDuration(clip.duration)}</span>}
                {clip.codec === 'hevc' && <span className="clip-card__badge">HEVC</span>}
              </span>
              <span className="clip-card__text">
                <strong>{clip.game}</strong>
                <small>
                  {formatDate(clip.modified)} · {formatBytes(clip.sizeBytes)}
                </small>
              </span>
            </button>
          </li>
        ))}
      </ul>

      {/* Hors de la page : son animation d'entrée (`transform`) rattacherait
          le lecteur à la page qui défile au lieu de la fenêtre. Rendu dans
          `.shell` pour garder le thème. */}
      {current &&
        createPortal(
          <Player
            key={current.path}
            clip={current}
            hasPrevious={index > 0}
            hasNext={index >= 0 && index < visible.length - 1}
            onPrevious={() => index > 0 && onPlay(visible[index - 1].path)}
            onNext={() => index < visible.length - 1 && onPlay(visible[index + 1].path)}
            onClose={() => onPlay(null)}
            onDelete={() => askDelete(current)}
            onNotice={onNotice}
          />,
          overlayRoot(),
        )}

      {confirmation &&
        createPortal(
          <ConfirmDialog confirmation={confirmation} onClose={() => setConfirmation(null)} />,
          overlayRoot(),
        )}
    </div>
  )
}

function Player({
  clip,
  hasPrevious,
  hasNext,
  onPrevious,
  onNext,
  onClose,
  onDelete,
  onNotice,
}: {
  clip: ClipFile
  hasPrevious: boolean
  hasNext: boolean
  onPrevious: () => void
  onNext: () => void
  onClose: () => void
  onDelete: () => void
  onNotice: (message: string) => void
}) {
  const video = useRef<HTMLVideoElement>(null)
  // Remis à zéro à chaque vidéo : le lecteur est recréé (`key`).
  const [failed, setFailed] = useState(false)

  // Le focus quitte la grille (derrière) : clavier et manette agissent sur
  // la vidéo.
  useEffect(() => video.current?.focus(), [])

  // Touches du lecteur, avant la navigation de l'application.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (document.querySelector('.dialog')) return
      const element = video.current
      const handled = () => {
        event.preventDefault()
        event.stopImmediatePropagation()
      }
      if (event.key === 'ArrowLeft' && event.shiftKey) {
        handled()
        onPrevious()
      } else if (event.key === 'ArrowRight' && event.shiftKey) {
        handled()
        onNext()
      } else if (event.key === 'ArrowLeft' && element) {
        handled()
        element.currentTime = Math.max(0, element.currentTime - 5)
      } else if (event.key === 'ArrowRight' && element) {
        handled()
        element.currentTime = Math.min(element.duration || Infinity, element.currentTime + 5)
      } else if (event.key === ' ' && element && event.target === document.body) {
        handled()
        if (element.paused) void element.play()
        else element.pause()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [onPrevious, onNext])

  const run = (action: () => Promise<void>) => void action().catch((e) => onNotice(errorMessage(e)))

  return (
    <div className="player" role="dialog" aria-modal="true" aria-label={clip.fileName} onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="player__frame">
        {failed ? (
          <div className="player__error">
            <p>
              Cette vidéo ne peut pas être lue dans le Hub
              {clip.codec === 'hevc' ? ' (HEVC : extension « Vidéo HEVC » de Windows requise)' : ''}.
            </p>
            <Button variant="primary" onClick={() => run(() => galleryService.openExternal(clip.path))}>
              Ouvrir dans le lecteur de Windows
            </Button>
          </div>
        ) : (
          <video
            key={clip.path}
            ref={video}
            className="player__video"
            src={toSrc(clip.path) ?? undefined}
            poster={clip.thumb ? (toSrc(clip.thumb) ?? undefined) : undefined}
            controls
            autoPlay
            preload="metadata"
            onError={() => setFailed(true)}
          />
        )}
      </div>
      <div className="player__bar">
        <div className="player__info">
          <strong>{clip.game}</strong>
          <small>
            {[
              formatDate(clip.modified),
              clip.duration != null && formatDuration(clip.duration),
              clip.height && `${clip.width}×${clip.height}`,
              clip.codec?.toUpperCase(),
              formatBytes(clip.sizeBytes),
            ]
              .filter(Boolean)
              .join(' · ')}
          </small>
          <small className="player__name">{clip.fileName}</small>
        </div>
        <div className="replay-actions">
          <Button onClick={onPrevious} disabled={!hasPrevious}>
            ‹ Précédente
          </Button>
          <Button onClick={onNext} disabled={!hasNext}>
            Suivante ›
          </Button>
          <Button onClick={() => run(() => galleryService.openExternal(clip.path))}>Lecteur Windows</Button>
          <Button onClick={() => run(() => galleryService.reveal(clip.path))}>
            <FolderIcon /> Explorateur
          </Button>
          <Button variant="danger" onClick={onDelete}>
            Supprimer
          </Button>
          <Button variant="primary" onClick={onClose}>
            Fermer
          </Button>
        </div>
      </div>
    </div>
  )
}
