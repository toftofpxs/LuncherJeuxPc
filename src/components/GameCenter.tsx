import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  decodeEntities,
  fallbackGradient,
  formatBytes,
  formatDate,
  formatDateTime,
  formatDuration,
  formatLastPlayed,
  formatPlaytime,
  formatReleaseDate,
  initials,
  tileImage,
} from '../lib/gamePresentation'
import { libraryService } from '../services/libraryService'
import { PLATFORM_LABELS, type Game, type GameNews, type NewsItem, type Session } from '../types/game'
import { CENTER_TABS, type CenterTab } from '../lib/centerTabs'
import { ChevronDownIcon, ExternalIcon, FolderIcon } from './Icons'
import { PerformancePanel } from './perf/PerfQuickAccess'
import { ModsQuickAccess } from './mods/ModsQuickAccess'
import type { ModToolId } from '../services/modsService'
import type { PerfTarget } from '../types/perf'

type Props = {
  game: Game
  games: Game[]
  tab: CenterTab
  onTabChange: (tab: CenterTab) => void
  onSelectGame: (id: string) => void
  onError: (message: string) => void
  /** Le jeu est en cours d'exécution. */
  running: boolean
  /** Ouvre la page Performances au bon endroit. */
  onOpenPerformance: (target: PerfTarget) => void
  /** Corrige le temps de jeu (minutes) ; `null` : calcul automatique. */
  onSetPlaytime: (id: string, minutes: number | null) => Promise<void>
  /** Ouvre la page Mods et outils sur l'outil du jeu. */
  onOpenMods: (tool: ModToolId) => void
}

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * Fiche détaillée du jeu sélectionné, affichée sous l'écran d'accueil.
 * Toutes les données viennent de la bibliothèque locale ou des annonces
 * officielles publiées sur Steam ; une section sans source le dit clairement.
 */
export function GameCenter({ game, games, tab, onTabChange, onSelectGame, onError, running, onOpenPerformance, onSetPlaytime, onOpenMods }: Props) {
  const news = useGameNews(game.id, tab === 'news' || tab === 'updates')

  return (
    <section className="center" aria-label={`Informations sur ${game.title}`}>
      <nav className="center__tabs" role="tablist" aria-label="Sections" data-hscroll="">
        {CENTER_TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            className={`tab ${tab === item.id ? 'is-active' : ''}`}
            onClick={() => onTabChange(item.id)}
            onFocus={() => onTabChange(item.id)}
          >
            {item.label}
          </button>
        ))}
      </nav>

      <div className="center__body" key={`${game.id}:${tab}`} role="tabpanel">
        {tab === 'overview' && <Overview game={game} onError={onError} onOpenMods={onOpenMods} />}
        {tab === 'news' && <NewsPanel game={game} state={news} onError={onError} />}
        {tab === 'updates' && <UpdatesPanel game={game} state={news} onError={onError} />}
        {tab === 'performance' && (
          <PerformancePanel game={game} running={running} onOpen={onOpenPerformance} onNotice={onError} />
        )}
        {tab === 'activity' && (
          <ActivityPanel game={game} games={games} onSelectGame={onSelectGame} onSetPlaytime={onSetPlaytime} />
        )}
      </div>
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* Vue d'ensemble                                                      */
/* ------------------------------------------------------------------ */

function Overview({ game, onError, onOpenMods }: { game: Game; onError: (message: string) => void; onOpenMods: (tool: ModToolId) => void }) {
  const image = tileImage(game)
  const facts: [string, string | null][] = [
    ['Développeur', game.developer],
    ['Éditeur', game.publisher],
    ['Genres', game.genres.length ? game.genres.join(', ') : null],
    ['Date de sortie', game.releaseDate ? formatReleaseDate(game.releaseDate) : game.releaseYear ? String(game.releaseYear) : null],
    ['Plateforme', PLATFORM_LABELS[game.platform]],
    ['Taille sur le disque', game.sizeBytes ? formatBytes(game.sizeBytes) : game.installPath ? 'Calcul en cours…' : null],
    ['Dernier lancement', game.lastPlayed ? formatDateTime(game.lastPlayed) : 'Jamais lancé'],
    ['Temps de jeu', formatPlaytime(game.playtimeMinutes) ?? 'Aucun temps enregistré'],
  ]

  return (
    <div className="overview">
      <div className="overview__cover" style={{ backgroundImage: fallbackGradient(game) }}>
        <span className="overview__initials">{initials(game.title)}</span>
        {image && <span className="overview__image" style={{ backgroundImage: image }} />}
      </div>

      <div className="overview__main">
        <h2 className="center__title">{game.title}</h2>
        <p className={`overview__description ${game.description ? '' : 'is-muted'}`}>
          {game.description
            ? decodeEntities(game.description)
            : 'Aucune description disponible : ce jeu n’a pas de fiche sur Steam, la source utilisée pour les métadonnées.'}
        </p>

        <dl className="facts">
          {facts.map(([label, value]) => (
            <div key={label} className="facts__row">
              <dt>{label}</dt>
              <dd className={value ? '' : 'is-muted'}>{value ?? 'Non communiqué'}</dd>
            </div>
          ))}
        </dl>

        {game.installPath && (
          <div className="overview__location">
            <span className="overview__path" title={game.installPath}>
              {game.installPath}
            </span>
            <button
              type="button"
              className="link-button"
              onClick={() =>
                libraryService.openInstallFolder(game.id).catch((e) => onError(errorMessage(e)))
              }
            >
              <FolderIcon /> Ouvrir le dossier
            </button>
          </div>
        )}
        <ModsQuickAccess game={game} onOpenMods={onOpenMods} onNotice={onError} />
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Actualités et notes de patch                                        */
/* ------------------------------------------------------------------ */

type NewsState =
  | { status: 'idle' | 'loading' }
  | { status: 'ready'; data: GameNews }
  | { status: 'error'; message: string }

// Gardé entre deux sélections : revenir sur un jeu n'attend pas le réseau.
const newsMemory = new Map<string, GameNews>()

type NewsHandle = { state: NewsState; reload: () => void }

function useGameNews(gameId: string, enabled: boolean): NewsHandle {
  const [state, setState] = useState<NewsState>({ status: 'idle' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!enabled) return
    let active = true
    const remembered = newsMemory.get(gameId)
    // Mise à jour asynchrone (après le rendu), comme pour une réponse réseau.
    void Promise.resolve().then(() => {
      if (active) setState(remembered ? { status: 'ready', data: remembered } : { status: 'loading' })
    })
    libraryService
      .getNews(gameId)
      .then((data) => {
        newsMemory.set(gameId, data)
        if (active) setState({ status: 'ready', data })
      })
      .catch((error) => {
        if (active && !remembered) setState({ status: 'error', message: errorMessage(error) })
      })
    return () => {
      active = false
    }
  }, [gameId, enabled, attempt])

  const reload = useCallback(() => setAttempt((n) => n + 1), [])
  return { state, reload }
}

function NewsStatus({ game, handle, children }: {
  game: Game
  handle: NewsHandle
  children: (data: GameNews) => React.ReactNode
}) {
  const { state, reload } = handle
  if (state.status === 'error') {
    return (
      <div className="empty">
        <p>{state.message}</p>
        <button type="button" className="link-button" onClick={reload}>
          Réessayer
        </button>
      </div>
    )
  }
  if (state.status !== 'ready') return <SkeletonList />
  if (!state.data.source) {
    return (
      <div className="empty">
        <p>Pas de source d’actualités pour {game.title}.</p>
        <p className="is-muted">
          Les annonces officielles proviennent de Steam, et ce jeu n’y a pas de fiche reconnue.
        </p>
      </div>
    )
  }
  return (
    <>
      <p className="center__source">
        Annonces officielles publiées sur {state.data.source}
        {state.data.stale && state.data.fetchedAt && (
          <span> · hors ligne, contenu enregistré le {formatDateTime(state.data.fetchedAt)}</span>
        )}
      </p>
      {children(state.data)}
    </>
  )
}

function NewsPanel({ game, state, onError }: { game: Game; state: NewsHandle; onError: (m: string) => void }) {
  return (
    <NewsStatus game={game} handle={state}>
      {(data) =>
        data.items.length === 0 ? (
          <div className="empty">
            <p>Aucune annonce officielle récente pour ce jeu.</p>
          </div>
        ) : (
          <ul className="news-list">
            {data.items.map((item) => (
              <li key={item.url} className="news">
                <time className="news__date">{formatDate(item.date)}</time>
                <div className="news__content">
                  <h3>
                    {item.title}
                    {item.isPatch && <span className="badge">Patch</span>}
                  </h3>
                  {item.summary && <p>{item.summary}</p>}
                  <ReadMore item={item} onError={onError} />
                </div>
              </li>
            ))}
          </ul>
        )
      }
    </NewsStatus>
  )
}

function ReadMore({ item, onError }: { item: NewsItem; onError: (m: string) => void }) {
  return (
    <button
      type="button"
      className="link-button"
      onClick={() => libraryService.openExternal(item.url).catch((e) => onError(errorMessage(e)))}
    >
      Lire l’annonce <ExternalIcon />
    </button>
  )
}

function UpdatesPanel({ game, state, onError }: { game: Game; state: NewsHandle; onError: (m: string) => void }) {
  const [openUrl, setOpenUrl] = useState<string | null | undefined>(undefined)

  return (
    <>
      <dl className="facts facts--inline">
        <div className="facts__row">
          <dt>Version installée</dt>
          <dd className={game.installedVersion ? '' : 'is-muted'}>
            {game.installedVersion ?? 'Non communiquée par la plateforme'}
          </dd>
        </div>
        <div className="facts__row">
          <dt>Dernière mise à jour installée</dt>
          <dd className={game.lastUpdated ? '' : 'is-muted'}>
            {game.lastUpdated ? formatDateTime(game.lastUpdated) : 'Non communiquée par la plateforme'}
          </dd>
        </div>
      </dl>

      <NewsStatus game={game} handle={state}>
        {(data) => {
          const patches = data.items.filter((item) => item.isPatch)
          if (patches.length === 0) {
            return (
              <div className="empty">
                <p>Aucune note de patch dans les annonces récentes.</p>
                <p className="is-muted">
                  Certains studios publient leurs notes de mise à jour ailleurs que sur Steam.
                </p>
              </div>
            )
          }
          // La plus récente est dépliée tant que l'utilisateur n'a rien choisi.
          const expanded = openUrl === undefined ? patches[0].url : openUrl
          return (
            <ul className="patch-list">
              {patches.map((item) => {
                const open = expanded === item.url
                return (
                  <li key={item.url} className={`patch ${open ? 'is-open' : ''}`}>
                    <button
                      type="button"
                      className="patch__header"
                      aria-expanded={open}
                      onClick={() => setOpenUrl(open ? null : item.url)}
                    >
                      <span>
                        <strong>{item.title}</strong>
                        <time>{formatDate(item.date)}</time>
                      </span>
                      <ChevronDownIcon />
                    </button>
                    {open && (
                      <div className="patch__body">
                        <p>{item.body || item.summary}</p>
                        <ReadMore item={item} onError={onError} />
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          )
        }}
      </NewsStatus>
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Activité                                                            */
/* ------------------------------------------------------------------ */

function useSessions(gameId: string, playCount: number) {
  const [sessions, setSessions] = useState<Session[] | null>(null)
  useEffect(() => {
    let active = true
    libraryService
      .getSessions(gameId)
      .then((list) => active && setSessions(list))
      .catch(() => active && setSessions([]))
    return () => {
      active = false
    }
    // playCount : un nouveau lancement ajoute une session.
  }, [gameId, playCount])
  return sessions
}

function ActivityPanel({ game, games, onSelectGame, onSetPlaytime }: {
  game: Game
  games: Game[]
  onSelectGame: (id: string) => void
  onSetPlaytime: (id: string, minutes: number | null) => Promise<void>
}) {
  const sessions = useSessions(game.id, game.playCount)
  const recent = useMemo(
    () =>
      games
        .filter((other) => other.lastPlayed && other.id !== game.id)
        .sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0))
        .slice(0, 6),
    [games, game.id],
  )

  const stats: [string, string, string | null][] = [
    [
      'Temps de jeu',
      exactPlaytime(game.playtimeMinutes),
      game.playtimeAdjusted ? 'corrigé à la main, puis mesuré' : 'Steam, AMD Software ou Gaming Hub',
    ],
    ['Dernière session', game.lastPlayed ? formatLastPlayed(game.lastPlayed).replace(/^Joué /, '') : '—', null],
    ['Lancements', String(game.playCount), 'depuis le Gaming Hub'],
    ['FPS moyen', game.averageFps ? String(Math.round(game.averageFps)) : '—', game.averageFps ? 'mesuré par le Hub ou AMD Software' : 'non mesuré'],
  ]

  return (
    <div className="activity">
      <div className="stats">
        {stats.map(([label, value, hint]) => (
          <div key={label} className="stat">
            <span className="stat__value">{value}</span>
            <span className="stat__label">{label}</span>
            {hint && <span className="stat__hint">{hint}</span>}
          </div>
        ))}
      </div>

      <PlaytimeEditor game={game} onSave={(minutes) => onSetPlaytime(game.id, minutes)} />

      <div className="activity__columns">
        <section>
          <h3 className="center__subtitle">Sessions lancées depuis le Gaming Hub</h3>
          {sessions === null ? (
            <SkeletonList rows={3} />
          ) : sessions.length === 0 ? (
            <p className="is-muted">
              Aucune session pour l’instant. Les parties lancées ailleurs (Steam, launcher de
              l’éditeur) comptent dans le temps de jeu, mais n’apparaissent pas ici.
            </p>
          ) : (
            <ul className="sessions">
              {sessions.map((session) => (
                <li key={session.startedAt}>
                  <span>{formatDateTime(session.startedAt)}</span>
                  <span className={session.durationSeconds === null ? 'is-muted' : ''}>
                    {session.durationSeconds === null
                      ? 'durée non mesurée'
                      : formatDuration(session.durationSeconds)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section>
          <h3 className="center__subtitle">Récemment joués</h3>
          {recent.length === 0 ? (
            <p className="is-muted">Aucun autre jeu lancé récemment.</p>
          ) : (
            <ul className="recent">
              {recent.map((other) => {
                const image = tileImage(other)
                return (
                  <li key={other.id}>
                    <button type="button" className="recent__item" onClick={() => onSelectGame(other.id)}>
                      <span className="recent__art" style={{ backgroundImage: fallbackGradient(other) }}>
                        <span className="recent__initials">{initials(other.title)}</span>
                        {image && <span className="recent__image" style={{ backgroundImage: image }} />}
                      </span>
                      <span className="recent__text">
                        <strong>{other.title}</strong>
                        <small>{formatLastPlayed(other.lastPlayed)}</small>
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  )
}

function SkeletonList({ rows = 4 }: { rows?: number }) {
  return (
    <ul className="skeleton-list" aria-label="Chargement">
      {Array.from({ length: rows }, (_, index) => (
        <li key={index}>
          <span className="skeleton skeleton--short" />
          <span className="skeleton" />
          <span className="skeleton skeleton--long" />
        </li>
      ))}
    </ul>
  )
}

/** « 83 h 49 », « 25 min » : la précision qu'affichent les launchers. */
function exactPlaytime(minutes: number): string {
  if (minutes <= 0) return '—'
  if (minutes < 60) return `${minutes} min`
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`
}

/**
 * Correction du temps de jeu. Certaines plateformes (Epic Games) ne le
 * stockent pas sur le PC : le Hub n'en voit qu'une partie (AMD Software et
 * ses propres mesures). La valeur saisie sert ensuite de point de départ.
 */
function PlaytimeEditor({ game, onSave }: { game: Game; onSave: (minutes: number | null) => Promise<void> }) {
  const [editing, setEditing] = useState(false)
  const [hours, setHours] = useState('')
  const [minutes, setMinutes] = useState('')
  const [busy, setBusy] = useState(false)

  const open = () => {
    setHours(String(Math.floor(game.playtimeMinutes / 60)))
    setMinutes(String(game.playtimeMinutes % 60))
    setEditing(true)
  }
  const h = Number.parseInt(hours || '0', 10)
  const m = Number.parseInt(minutes || '0', 10)
  const valid = Number.isInteger(h) && Number.isInteger(m) && h >= 0 && h <= 100_000 && m >= 0 && m < 60
  const save = async (value: number | null) => {
    setBusy(true)
    await onSave(value)
    setBusy(false)
    setEditing(false)
  }
  const source =
    game.platform === 'epic'
      ? 'Epic Games ne conserve pas le temps de jeu sur ce PC (il ne l’affiche que depuis ses serveurs) : le Hub n’en voit que ce qu’ont mesuré AMD Software et lui-même.'
      : game.platform === 'steam'
        ? 'Le temps de jeu vient de Steam.'
        : 'Cette plateforme ne donne pas le temps de jeu au Hub : il vient d’AMD Software et des mesures du Hub.'

  if (!editing) {
    return (
      <p className="playtime-note is-muted">
        {game.playtimeAdjusted ? 'Temps de jeu corrigé à la main ; le temps joué depuis s’y ajoute.' : source}{' '}
        <button type="button" className="link-button" onClick={open}>
          Corriger le temps de jeu
        </button>
      </p>
    )
  }
  return (
    <form
      className="playtime-editor"
      onSubmit={(event) => {
        event.preventDefault()
        if (valid) void save(h * 60 + m)
      }}
    >
      <p className="is-muted">
        Saisissez le temps total affiché par la plateforme. Le temps que vous jouerez ensuite s’y ajoutera
        automatiquement.
      </p>
      <div className="playtime-editor__fields">
        <label>
          <input type="text" inputMode="numeric" aria-label="Heures" value={hours} onChange={(e) => setHours(e.target.value.replace(/[^0-9]/g, "").slice(0, 6))} />
          heures
        </label>
        <label>
          <input type="text" inputMode="numeric" aria-label="Minutes" value={minutes} onChange={(e) => setMinutes(e.target.value.replace(/[^0-9]/g, "").slice(0, 2))} />
          minutes
        </label>
        <button type="submit" className="button button--primary" disabled={!valid || busy}>
          Enregistrer
        </button>
        <button type="button" className="button button--secondary" onClick={() => setEditing(false)}>
          Annuler
        </button>
        {game.playtimeAdjusted && (
          <button type="button" className="button button--secondary" disabled={busy} onClick={() => void save(null)}>
            Revenir au calcul automatique
          </button>
        )}
      </div>
    </form>
  )
}
