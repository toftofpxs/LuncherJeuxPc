import { useEffect, useMemo, useState } from 'react'
import { formatDate, formatDateTime, formatDuration } from '../../lib/gamePresentation'
import { perfService } from '../../services/perfService'
import type { Game } from '../../types/game'
import { LIMITER_LABELS, type Optimization, type PerfSession, type SessionDetail } from '../../types/perf'
import type { Confirmation } from '../ConfirmDialog'
import { Button } from '../Controls'
import { ScoreRing } from './PerfCharts'
import { celsius, errorMessage, fps, gamesWithSessions, gigabytes, percent, share, watts } from './perfFormat'


export function GameFilter({
  sessions,
  value,
  onChange,
  allLabel,
}: {
  sessions: PerfSession[]
  value: string | null
  onChange: (gameId: string | null) => void
  /** Intitulé du choix « tous les jeux » ; absent : un jeu est toujours choisi. */
  allLabel?: string
}) {
  const games = gamesWithSessions(sessions)
  return (
    <div className="perf-filter" role="radiogroup" aria-label="Jeu" data-hscroll="">
      {allLabel && (
        <button type="button" role="radio" aria-checked={value === null} className={`pill ${value === null ? 'is-selected' : ''}`} onClick={() => onChange(null)}>
          {allLabel}
        </button>
      )}
      {games.map((game) => (
        <button
          key={game.id}
          type="button"
          role="radio"
          aria-checked={value === game.id}
          className={`pill ${value === game.id ? 'is-selected' : ''}`}
          onClick={() => onChange(game.id)}
        >
          {game.title}
          <small>{game.count}</small>
        </button>
      ))}
    </div>
  )
}

/** Évolution des FPS moyens et du 1 % low, session après session. */
function Trend({ sessions }: { sessions: PerfSession[] }) {
  const ordered = [...sessions].filter((s) => s.fpsAvg != null).reverse()
  const [hover, setHover] = useState<number | null>(null)
  if (ordered.length < 2) return null
  const width = 1000
  const height = 180
  const top = Math.max(...ordered.map((s) => s.fpsAvg ?? 0)) * 1.1 || 1
  const x = (index: number) => (index / (ordered.length - 1)) * width
  const y = (value: number) => height - (value / top) * (height - 10) - 5
  const line = (pick: (s: PerfSession) => number | null) =>
    ordered.map((s, index) => `${x(index).toFixed(1)},${y(pick(s) ?? 0).toFixed(1)}`).join(' ')
  const shown = hover !== null ? ordered[hover] : null
  return (
    <figure className="chart">
      <figcaption className="chart__head">
        <span className="chart__title">Évolution sur {ordered.length} sessions</span>
        <span className="chart__legend">
          <span className="chart__key">
            <i className="chart__swatch chart__swatch--a" />
            FPS moyens {shown && <strong>{fps(shown.fpsAvg)}</strong>}
          </span>
          <span className="chart__key">
            <i className="chart__swatch chart__swatch--b" />1 % low {shown && <strong>{fps(shown.low1)}</strong>}
          </span>
          {shown && <time>{formatDateTime(shown.startedAt)}</time>}
        </span>
      </figcaption>
      <div
        className="chart__plot"
        onPointerMove={(event) => {
          const box = event.currentTarget.getBoundingClientRect()
          setHover(Math.round(Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)) * (ordered.length - 1)))
        }}
        onPointerLeave={() => setHover(null)}
      >
        <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label="Évolution des FPS moyens et du 1 % low">
          {[0.25, 0.5, 0.75].map((part) => (
            <line key={part} className="chart__grid" x1="0" x2={width} y1={height * part} y2={height * part} />
          ))}
          <polyline className="chart__line chart__line--a" points={line((s) => s.fpsAvg)} />
          <polyline className="chart__line chart__line--b" points={line((s) => s.low1)} />
          {hover !== null && <line className="chart__cursor" x1={x(hover)} x2={x(hover)} y1="0" y2={height} />}
        </svg>
        <span className="chart__scale chart__scale--top">{fps(top)} FPS</span>
        {ordered.map(
          (s, index) =>
            s.optimizationId !== null &&
            ordered[index - 1]?.optimizationId !== s.optimizationId && (
              <span
                key={s.id}
                className="chart__marker chart__marker--note"
                style={{ left: `${(index / (ordered.length - 1)) * 100}%` }}
                title="Première session après une optimisation"
              />
            ),
        )}
      </div>
      <div className="chart__axis" aria-hidden="true">
        <span>{formatDate(ordered[0].startedAt)}</span>
        <span>{formatDate(ordered[ordered.length - 1].startedAt)}</span>
      </div>
    </figure>
  )
}

type Row = { label: string; a: string; b: string; delta: number | null; higherIsBetter: boolean; unit: string; digits?: number }

function compareRows(a: SessionDetail, b: SessionDetail): Row[] {
  const [x, y] = [a.report.summary, b.report.summary]
  const delta = (before: number | null, after: number | null) => (before == null || after == null ? null : after - before)
  const frozen = (s: typeof x) => s.freezes + s.microFreezes
  return [
    { label: 'Note de fluidité', a: x.score?.toString() ?? '—', b: y.score?.toString() ?? '—', delta: delta(x.score, y.score), higherIsBetter: true, unit: '' },
    { label: 'FPS moyens', a: fps(x.fpsAvg), b: fps(y.fpsAvg), delta: delta(x.fpsAvg, y.fpsAvg), higherIsBetter: true, unit: '' },
    { label: '1 % low', a: fps(x.low1), b: fps(y.low1), delta: delta(x.low1, y.low1), higherIsBetter: true, unit: '' },
    { label: 'Freezes', a: String(frozen(x)), b: String(frozen(y)), delta: frozen(y) - frozen(x), higherIsBetter: false, unit: '' },
    { label: 'Chutes de FPS', a: String(x.fpsDrops), b: String(y.fpsDrops), delta: y.fpsDrops - x.fpsDrops, higherIsBetter: false, unit: '' },
    { label: 'Charge GPU moyenne', a: percent(x.gpuAvg), b: percent(y.gpuAvg), delta: null, higherIsBetter: false, unit: '' },
    { label: 'Charge CPU moyenne', a: percent(x.cpuAvg), b: percent(y.cpuAvg), delta: null, higherIsBetter: false, unit: '' },
    { label: 'Température GPU max.', a: celsius(x.gpuTempMax), b: celsius(y.gpuTempMax), delta: delta(x.gpuTempMax, y.gpuTempMax), higherIsBetter: false, unit: ' °C' },
    { label: 'Puissance GPU moyenne', a: watts(x.gpuWattsAvg), b: watts(y.gpuWattsAvg), delta: delta(x.gpuWattsAvg, y.gpuWattsAvg), higherIsBetter: false, unit: ' W' },
    {
      label: 'Mémoire vidéo max.',
      a: `${gigabytes(x.vramMaxMb)} (${percent(share(x.vramMaxMb, x.vramTotalMb))})`,
      b: `${gigabytes(y.vramMaxMb)} (${percent(share(y.vramMaxMb, y.vramTotalMb))})`,
      delta: null,
      higherIsBetter: false,
      unit: '',
    },
  ]
}

/** Comparaison de deux sessions du même jeu (A : la plus ancienne). */
export function Comparison({ first, second, optimization }: { first: number; second: number; optimization?: Optimization }) {
  const [pair, setPair] = useState<[SessionDetail, SessionDetail] | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let active = true
    Promise.all([perfService.report(first), perfService.report(second)])
      .then(([a, b]) => active && setPair(a.session.startedAt <= b.session.startedAt ? [a, b] : [b, a]))
      .catch((e) => active && setError(errorMessage(e)))
    return () => {
      active = false
    }
  }, [first, second])

  if (error) return <p className="settings__note is-error">{error}</p>
  if (!pair) return <p className="is-muted">Chargement de la comparaison…</p>
  const [a, b] = pair
  const rows = compareRows(a, b)
  const score = rows[0].delta
  const low = rows[2].delta
  const verdict =
    score === null && low === null
      ? 'Les images n’ont pas été mesurées dans les deux sessions : la fluidité ne peut pas être comparée.'
      : (score ?? 0) >= 3 || (low ?? 0) >= 3
        ? 'La fluidité s’est améliorée entre ces deux sessions.'
        : (score ?? 0) <= -3 || (low ?? 0) <= -3
          ? 'La fluidité s’est dégradée entre ces deux sessions.'
          : 'Pas de différence nette entre ces deux sessions.'

  return (
    <div className="compare">
      <p className="compare__verdict">
        {optimization && `Optimisation du ${formatDate(optimization.appliedAt)} : `}
        {verdict}
        <span className="is-muted">
          {' '}
          Deux sessions ne sont jamais identiques (zone du jeu, durée) : un écart faible n’est pas significatif.
        </span>
      </p>
      <table className="compare__table">
        <thead>
          <tr>
            <th scope="col">Mesure</th>
            <th scope="col">
              {formatDateTime(a.session.startedAt)}
              <small>{formatDuration(a.session.durationSeconds)} · limite : {LIMITER_LABELS[a.report.limiter]}</small>
            </th>
            <th scope="col">
              {formatDateTime(b.session.startedAt)}
              <small>{formatDuration(b.session.durationSeconds)} · limite : {LIMITER_LABELS[b.report.limiter]}</small>
            </th>
            <th scope="col">Écart</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const better = row.delta === null || row.delta === 0 ? null : row.delta > 0 === row.higherIsBetter
            return (
              <tr key={row.label}>
                <th scope="row">{row.label}</th>
                <td>{row.a}</td>
                <td>{row.b}</td>
                <td className={better === null ? 'is-muted' : better ? 'is-better' : 'is-worse'}>
                  {row.delta === null
                    ? '—'
                    : row.delta === 0
                      ? '='
                      : `${row.delta > 0 ? '+' : '−'}${Math.abs(row.delta).toLocaleString('fr-FR', { maximumFractionDigits: 1 })}${row.unit} ${better ? '(mieux)' : '(moins bien)'}`}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

/** Jeux dont les sessions sont régulièrement peu fluides. */
function troubled(sessions: PerfSession[]) {
  return gamesWithSessions(sessions)
    .map((game) => {
      const own = sessions.filter((s) => s.gameId === game.id && s.score !== null)
      const poor = own.filter((s) => (s.score ?? 100) < 70 || s.freezes >= 5)
      return { ...game, rated: own.length, poor: poor.length, average: own.reduce((sum, s) => sum + (s.score ?? 0), 0) / Math.max(own.length, 1) }
    })
    .filter((game) => game.rated >= 2 && game.poor / game.rated >= 0.5)
    .sort((a, b) => a.average - b.average)
}

export function History({
  sessions,
  games,
  gameId,
  onGameChange,
  onOpen,
  onOpenOptimizations,
  onNotice,
  onCleared,
  confirm,
}: {
  sessions: PerfSession[]
  games: Game[]
  gameId: string | null
  onGameChange: (gameId: string | null) => void
  onOpen: (id: number) => void
  onOpenOptimizations: (gameId: string) => void
  onNotice: (message: string) => void
  onCleared: () => void
  confirm: (confirmation: Confirmation) => void
}) {
  const [picked, setPicked] = useState<number[]>([])
  const [optimizations, setOptimizations] = useState<Optimization[]>([])
  const shown = useMemo(() => (gameId ? sessions.filter((s) => s.gameId === gameId) : sessions), [sessions, gameId])
  const problems = useMemo(() => troubled(sessions), [sessions])

  useEffect(() => {
    perfService.optimizations().then(setOptimizations).catch(() => setOptimizations([]))
  }, [sessions])

  // Dernière optimisation du jeu choisi : session d'avant et session d'après.
  const effect = useMemo(
    () =>
      optimizations
        .filter((optimization) => optimization.gameId === gameId)
        .map((optimization) => ({
          optimization,
          after: shown.find((s) => s.optimizationId === optimization.id)?.id,
          before: shown.find((s) => s.startedAt < optimization.appliedAt)?.id,
        }))
        .find((item): item is { optimization: Optimization; after: number; before: number } =>
          item.after !== undefined && item.before !== undefined,
        ) ?? null,
    [gameId, optimizations, shown],
  )

  const toggle = (session: PerfSession) =>
    setPicked((current) => {
      if (current.includes(session.id)) return current.filter((id) => id !== session.id)
      const first = sessions.find((s) => s.id === current[0])
      // On ne compare que deux sessions du même jeu.
      if (first && first.gameId !== session.gameId) {
        onNotice('La comparaison porte sur deux sessions du même jeu.')
        return [session.id]
      }
      return [...current.slice(-1), session.id]
    })

  if (sessions.length === 0) {
    return (
      <div className="empty perf__empty">
        <p>L’historique est vide.</p>
        <p className="is-muted">Chaque session analysée y est conservée, sur ce PC uniquement.</p>
      </div>
    )
  }

  return (
    <>
      {problems.length > 0 && (
        <section className="perf-card">
          <h3 className="center__subtitle">Jeux qui rencontrent régulièrement des problèmes</h3>
          <ul className="sizes">
            {problems.map((game) => (
              <li key={game.id} className="sizes__row">
                <span className="sizes__title">
                  {games.find((g) => g.id === game.id)?.title ?? game.title}
                  <small>
                    {game.poor} session{game.poor > 1 ? 's' : ''} peu fluide{game.poor > 1 ? 's' : ''} sur {game.rated} · note
                    moyenne {Math.round(game.average)}/100
                  </small>
                </span>
                <Button onClick={() => onOpenOptimizations(game.id)}>Voir les optimisations</Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <GameFilter sessions={sessions} value={gameId} onChange={(id) => (setPicked([]), onGameChange(id))} allLabel="Tous les jeux" />

      {gameId && <Trend sessions={shown} />}
      {effect && picked.length < 2 && (
        <section className="perf-card">
          <h3 className="center__subtitle">Effet de la dernière optimisation</h3>
          <Comparison first={effect.before} second={effect.after} optimization={effect.optimization} />
        </section>
      )}
      {picked.length === 2 && (
        <section className="perf-card">
          <h3 className="center__subtitle">Comparaison</h3>
          <Comparison first={picked[0]} second={picked[1]} />
        </section>
      )}

      <p className="is-muted perf__hint">
        {picked.length === 2
          ? 'Deux sessions comparées. Décochez-en une pour en choisir une autre.'
          : 'Cochez deux sessions d’un même jeu pour les comparer.'}
      </p>
      <ul className="perf-list">
        {shown.map((session) => (
          <li key={session.id} className="history-row">
            <button
              type="button"
              role="checkbox"
              aria-checked={picked.includes(session.id)}
              aria-label={`Comparer la session du ${formatDateTime(session.startedAt)}`}
              className={`check ${picked.includes(session.id) ? 'is-checked' : ''}`}
              onClick={() => toggle(session)}
            />
            <button type="button" className="perf-row" onClick={() => onOpen(session.id)}>
              <span className="perf-row__text">
                <strong>{session.title}</strong>
                <small>
                  {formatDateTime(session.startedAt)} · {formatDuration(session.durationSeconds)}
                  {session.optimizationId !== null && ' · après optimisation'}
                </small>
              </span>
              <span className="perf-row__stat">
                <strong>{fps(session.fpsAvg)}</strong>
                <small>FPS moyens</small>
              </span>
              <span className="perf-row__stat">
                <strong>{fps(session.low1)}</strong>
                <small>1 % low</small>
              </span>
              <span className="perf-row__stat">
                <strong>{session.freezes}</strong>
                <small>freeze{session.freezes > 1 ? 's' : ''}</small>
              </span>
              <span className="perf-row__stat">
                <strong>{celsius(session.gpuTempMax)}</strong>
                <small>GPU max.</small>
              </span>
              <span className="perf-row__stat">
                <strong>{watts(session.gpuWattsAvg)}</strong>
                <small>GPU moyen</small>
              </span>
              <ScoreRing score={session.score} size="small" />
            </button>
          </li>
        ))}
      </ul>
      <div className="report__footer">
        <Button
          variant="danger"
          onClick={() =>
            confirm({
              title: 'Effacer tout l’historique ?',
              message: 'Tous les rapports et leurs courbes seront supprimés définitivement. Les réglages des jeux ne sont pas modifiés.',
              confirmLabel: 'Effacer',
              action: () =>
                perfService
                  .clearHistory()
                  .then(onCleared)
                  .catch((e) => onNotice(errorMessage(e))),
            })
          }
        >
          Effacer tout l’historique
        </Button>
      </div>
    </>
  )
}
