import { useMemo } from 'react'
import { checkUpdates, requestUpdate, summarize, useUpdates } from '../hooks/useUpdates'
import { fallbackGradient, initials, tileImage } from '../lib/gamePresentation'
import { PLATFORM_LABELS, type Game } from '../types/game'
import {
  ACTIVE_STATUSES,
  LAUNCHER_NAMES,
  UPDATE_FILTERS,
  UPDATE_STATUS_LABELS,
  type UpdateFilter,
  type UpdateInfo,
  type UpdateStatus,
} from '../types/updates'
import { Button } from './Controls'

/** Rubriques de la liste, dans l'ordre d'affichage. */
const SECTIONS: { id: string; title: string; statuses: (UpdateStatus | 'unchecked')[]; filter: UpdateFilter }[] = [
  { id: 'available', title: 'Mises à jour disponibles', statuses: ['available', 'action_required'], filter: 'available' },
  { id: 'active', title: 'Téléchargements en cours', statuses: ACTIVE_STATUSES, filter: 'active' },
  { id: 'errors', title: 'Erreurs', statuses: ['failed'], filter: 'errors' },
  { id: 'up_to_date', title: 'Jeux à jour', statuses: ['done', 'up_to_date'], filter: 'up_to_date' },
  { id: 'unavailable', title: 'Vérification indisponible', statuses: ['unavailable'], filter: 'all' },
  { id: 'unchecked', title: 'Non vérifiés', statuses: ['unchecked'], filter: 'all' },
]

type Props = {
  games: Game[]
  filter: UpdateFilter
  onFilterChange: (filter: UpdateFilter) => void
  onSelectGame: (id: string) => void
  onNotice: (message: string) => void
}

function Cover({ game }: { game: Game }) {
  const image = tileImage(game)
  return (
    <span className="cover-art update__art" style={{ backgroundImage: fallbackGradient(game) }}>
      <span className="cover-art__initials">{initials(game.title)}</span>
      {image && <span className="cover-art__image" style={{ backgroundImage: image }} />}
    </span>
  )
}

function actionLabel(game: Game, info: UpdateInfo | undefined): string | null {
  const launcher = LAUNCHER_NAMES[game.platform]
  if (!launcher || info?.action === 'none') return null
  if (info?.action === 'request' && (info.status === 'available' || info.status === 'action_required')) {
    return 'Mettre à jour'
  }
  return `Ouvrir ${launcher}`
}

export function UpdatesPage({ games, filter, onFilterChange, onSelectGame, onNotice }: Props) {
  const { items, run, busy, errors } = useUpdates()
  const summary = useMemo(() => summarize(items, games), [items, games])

  const sections = useMemo(
    () =>
      SECTIONS.filter((section) => filter === 'all' || section.filter === filter)
        .map((section) => ({
          ...section,
          games: games.filter((game) => {
            const status = items[game.id]?.status ?? 'unchecked'
            // Une demande refusée par le launcher compte parmi les erreurs.
            if (section.id === 'errors' && errors[game.id] && status !== 'failed') return true
            return section.statuses.includes(status)
          }),
        }))
        .filter((section) => section.games.length > 0),
    [filter, games, items, errors],
  )

  const runRequest = async (game: Game) => {
    const error = await requestUpdate(game)
    if (error) onNotice(error)
  }

  return (
    <div className="page updates">
      <header className="updates__head">
        <div>
          <h1 className="page__title">Mises à jour</h1>
          <p className="updates__summary" aria-live="polite">
            {run.running
              ? `Recherche en cours… ${run.checked} / ${run.total} jeux vérifiés`
              : run.finishedAt
                ? `${run.total} jeux vérifiés`
                : 'Les mises à jour sont lues dans les fichiers des launchers officiels, qui les installent eux-mêmes.'}
          </p>
          <ul className="updates__counts">
            <li>
              <strong>{summary.available}</strong> disponible{summary.available > 1 ? 's' : ''}
            </li>
            <li>
              <strong>{summary.active}</strong> en cours
            </li>
            <li>
              <strong>{summary.upToDate}</strong> à jour
            </li>
            <li>
              <strong>{summary.unavailable}</strong> vérification{summary.unavailable > 1 ? 's' : ''} impossible
              {summary.unavailable > 1 ? 's' : ''}
            </li>
            {summary.failed > 0 && (
              <li className="is-error">
                <strong>{summary.failed}</strong> échec{summary.failed > 1 ? 's' : ''}
              </li>
            )}
          </ul>
        </div>
        <Button variant="primary" onClick={() => void checkUpdates(games)} disabled={run.running}>
          {run.running ? 'Recherche…' : 'Rechercher les mises à jour'}
        </Button>
      </header>
      {run.running && (
        <span className="meter updates__meter" aria-hidden="true">
          <span className="meter__fill" style={{ width: `${(run.checked / Math.max(run.total, 1)) * 100}%` }} />
        </span>
      )}

      <nav className="updates__filters" aria-label="Filtres" data-hscroll="">
        {UPDATE_FILTERS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`tab ${item.id === filter ? 'is-active' : ''}`}
            aria-current={item.id === filter ? 'true' : undefined}
            onClick={() => onFilterChange(item.id)}
          >
            {item.label}
          </button>
        ))}
      </nav>

      {sections.length === 0 && (
        <p className="is-muted updates__empty">
          {games.length === 0 ? 'Aucun jeu dans la bibliothèque.' : 'Aucun jeu dans cette catégorie.'}
        </p>
      )}

      {sections.map((section) => (
        <section key={section.id} className="updates__section">
          <h2 className="center__subtitle">
            {section.title} · {section.games.length}
          </h2>
          <ul className="updates__list">
            {section.games.map((game) => {
              const info = items[game.id]
              const label = actionLabel(game, info)
              const active = !!info && ACTIVE_STATUSES.includes(info.status)
              const error = errors[game.id]
              return (
                <li key={game.id} className="update">
                  <button
                    type="button"
                    className="update__game"
                    onClick={() => onSelectGame(game.id)}
                    aria-label={`${game.title}, afficher dans la bibliothèque`}
                  >
                    <Cover game={game} />
                    <span className="update__text">
                      <strong>{game.title}</strong>
                      <small>
                        {[
                          PLATFORM_LABELS[game.platform],
                          (info?.installedVersion ?? game.installedVersion) &&
                            `Installée : ${info?.installedVersion ?? game.installedVersion}`,
                          info?.availableVersion && `Disponible : ${info.availableVersion}`,
                        ]
                          .filter(Boolean)
                          .join('  ·  ')}
                      </small>
                      {(error || info?.detail) && (
                        <small className={error ? 'is-error' : undefined}>{error ?? info?.detail}</small>
                      )}
                    </span>
                  </button>
                  <span className={`update__status update__status--${info?.status ?? 'unchecked'}`}>
                    {info ? UPDATE_STATUS_LABELS[info.status] : 'Non vérifié'}
                    {active && info.progress !== null && ` · ${Math.round(info.progress * 100)} %`}
                    {active && (
                      <span className="meter" aria-hidden="true">
                        <span
                          className={`meter__fill ${info.progress === null ? 'is-indeterminate' : ''}`}
                          style={{ width: `${(info.progress ?? 0.35) * 100}%` }}
                        />
                      </span>
                    )}
                  </span>
                  <span className="update__action">
                    {label && (
                      <Button
                        variant={label === 'Mettre à jour' ? 'primary' : 'secondary'}
                        onClick={() => void runRequest(game)}
                        disabled={!!busy[game.id] || active}
                      >
                        {busy[game.id] ? 'Envoi…' : active ? 'En cours…' : label}
                      </Button>
                    )}
                  </span>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    </div>
  )
}
