import { usePerfSessions } from '../../hooks/usePerf'
import { formatDateTime, formatDuration } from '../../lib/gamePresentation'
import { perfAvailable, perfService } from '../../services/perfService'
import type { Game } from '../../types/game'
import { LIMITER_LABELS, type PerfTarget } from '../../types/perf'
import { Button } from '../Controls'
import { ScoreRing } from './PerfCharts'
import './perf.css'
import { errorMessage, fps, plural } from './perfFormat'

/** Accès rapide au Game Performance Analyzer depuis la fiche d'un jeu. */
export function PerformancePanel({
  game,
  running,
  onOpen,
  onNotice,
}: {
  game: Game
  running: boolean
  onOpen: (target: PerfTarget) => void
  onNotice: (message: string) => void
}) {
  const { sessions } = usePerfSessions(game.id)
  const last = sessions?.[0]

  if (!perfAvailable) {
    return (
      <div className="empty">
        <p>L’analyse des performances demande l’application de bureau.</p>
      </div>
    )
  }
  if (sessions === null) return <p className="is-muted">Chargement…</p>

  const analyse = () =>
    perfService
      .start(game.id)
      .then(() => onOpen({ section: 'live' }))
      .catch((e) => onNotice(errorMessage(e)))

  return (
    <div>
      {last ? (
        <div className="center-perf">
          <ScoreRing score={last.score} />
          <div>
            <h3 className="center__subtitle">Dernière session analysée</h3>
            <p>
              {formatDateTime(last.startedAt)} · {formatDuration(last.durationSeconds)}
            </p>
            <p className="is-muted">
              {[
                last.fpsAvg != null && `${fps(last.fpsAvg)} FPS en moyenne`,
                last.low1 != null && `1 % low à ${fps(last.low1)}`,
                plural(last.freezes, 'freeze'),
                `facteur limitant : ${LIMITER_LABELS[last.limiter].toLowerCase()}`,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
            <p className="is-muted">{plural(sessions.length, 'session')} dans l’historique de ce jeu.</p>
          </div>
        </div>
      ) : (
        <div className="empty">
          <p>Aucune session analysée pour {game.title}.</p>
          <p className="is-muted">
            Lancez le jeu depuis Gaming Hub : ses performances sont mesurées pendant la partie et le rapport est
            prêt à la fermeture.
          </p>
        </div>
      )}
      <div className="center-perf__actions">
        {last && (
          <>
            <Button variant="primary" onClick={() => onOpen({ section: 'reports', sessionId: last.id })}>
              Ouvrir le rapport
            </Button>
            <Button onClick={() => onOpen({ section: 'optimizations', gameId: game.id })}>Optimisations</Button>
            <Button onClick={() => onOpen({ section: 'history', gameId: game.id })}>Historique</Button>
          </>
        )}
        {running && <Button onClick={() => void analyse()}>Analyser maintenant</Button>}
      </div>
    </div>
  )
}
