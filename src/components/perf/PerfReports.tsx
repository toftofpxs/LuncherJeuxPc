import { useEffect, useMemo, useRef, useState } from 'react'
import { fallbackGradient, formatDateTime, formatDuration, initials, tileImage } from '../../lib/gamePresentation'
import { perfService } from '../../services/perfService'
import type { Game } from '../../types/game'
import {
  EVENT_LABELS,
  LIMITER_LABELS,
  SEVERITY_LABELS,

  type PerfEvent,
  type PerfSession,
  type SessionDetail,
  type Severity,
} from '../../types/perf'
import { ConfirmDialog, type Confirmation } from '../ConfirmDialog'
import { Button } from '../Controls'
import { BackIcon } from '../Icons'
import { AdvicePanel } from './PerfAdvice'
import { ScoreRing, TimeChart, type Marker } from './PerfCharts'
import { celsius, errorMessage, formatClockTime, FPS_STATUS_TEXT, fps, gigabytes, milliseconds, percent, plural, share, toGb, watts } from './perfFormat'


export function GameCover({ game, title }: { game: Game | undefined; title: string }) {
  const image = game ? tileImage(game) : null
  return (
    <span className="cover-art perf-cover" style={{ backgroundImage: game ? fallbackGradient(game) : undefined }}>
      <span className="cover-art__initials">{initials(title)}</span>
      {image && <span className="cover-art__image" style={{ backgroundImage: image }} />}
    </span>
  )
}

/** Liste des rapports, du plus récent au plus ancien. */
export function ReportList({
  sessions,
  games,
  onOpen,
}: {
  sessions: PerfSession[]
  games: Game[]
  onOpen: (id: number) => void
}) {
  if (sessions.length === 0) {
    return (
      <div className="empty perf__empty">
        <p>Aucun rapport pour l’instant.</p>
        <p className="is-muted">
          Lancez un jeu depuis Gaming Hub : son rapport apparaît ici dès que vous le quittez.
        </p>
      </div>
    )
  }
  return (
    <ul className="perf-list">
      {sessions.map((session) => (
        <li key={session.id}>
          <button type="button" className="perf-row" onClick={() => onOpen(session.id)}>
            <GameCover game={games.find((game) => game.id === session.gameId)} title={session.title} />
            <span className="perf-row__text">
              <strong>{session.title}</strong>
              <small>
                {formatDateTime(session.startedAt)} · {formatDuration(session.durationSeconds)}
                {session.mode === 'manual' && ' · analyse manuelle'}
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
            <ScoreRing score={session.score} size="small" />
          </button>
        </li>
      ))}
    </ul>
  )
}

function Tile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="perf-tile">
      <span className="perf-tile__value">{value}</span>
      <span className="perf-tile__label">{label}</span>
      {hint && <span className="perf-tile__hint">{hint}</span>}
    </div>
  )
}

const SEVERITY_ORDER: Severity[] = ['high', 'medium', 'low']

function EventRow({ event, selected, onSelect }: { event: PerfEvent; selected: boolean; onSelect: () => void }) {
  const m = event.metrics
  const metrics = [
    m.fps != null && `${fps(m.fps)} FPS`,
    m.frametimeMs != null && `image de ${milliseconds(m.frametimeMs)}`,
    m.cpu != null && `CPU ${percent(m.cpu)}`,
    m.gpu != null && `GPU ${percent(m.gpu)}`,
    m.vramPercent != null && `VRAM ${percent(m.vramPercent)}`,
    m.ramPercent != null && `RAM ${percent(m.ramPercent)}`,
    m.gpuTemp != null && celsius(m.gpuTemp),
  ].filter(Boolean)
  return (
    <li>
      <button type="button" className={`event ${selected ? 'is-selected' : ''}`} aria-pressed={selected} onClick={onSelect}>
        <time className="event__time">{formatClockTime(event.at)}</time>
        <span className="event__main">
          <span className="event__title">
            <strong>{EVENT_LABELS[event.kind] ?? event.kind}</strong>
            <span className={`chip chip--${event.severity}`}>{SEVERITY_LABELS[event.severity]}</span>
            <small>
              {event.durationMs >= 1000 ? `${(event.durationMs / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} s` : `${event.durationMs} ms`}
            </small>
          </span>
          <span>{event.detected}</span>
          <span className="event__hypothesis">
            {event.hypothesis ? (
              <>
                <em>Hypothèse</em> {event.hypothesis}
              </>
            ) : (
              'Cause non déterminée : les mesures matérielles ne montrent rien d’anormal à cet instant.'
            )}
          </span>
          {metrics.length > 0 && <span className="event__metrics">À cet instant : {metrics.join(' · ')}</span>}
        </span>
      </button>
    </li>
  )
}

/** Rapport complet d'une session terminée. */
export function ReportView({
  sessionId,
  games,
  onBack,
  onDeleted,
  onNotice,
  onCompare,
}: {
  sessionId: number
  games: Game[]
  onBack: () => void
  onDeleted: () => void
  onNotice: (message: string) => void
  onCompare?: (session: PerfSession) => void
}) {
  const [detail, setDetail] = useState<SessionDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [cursor, setCursor] = useState<number | null>(null)
  const [focus, setFocus] = useState<number | null>(null)
  const [showAll, setShowAll] = useState(false)
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)
  const chartsRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let active = true
    perfService
      .report(sessionId)
      .then((next) => active && setDetail(next))
      .catch((e) => active && setError(errorMessage(e)))
    return () => {
      active = false
    }
  }, [sessionId])

  const markers = useMemo<Marker[]>(
    () =>
      (detail?.report.events ?? [])
        .filter((event) => event.severity !== 'low')
        .map((event) => ({ t: event.t, severity: event.severity, label: EVENT_LABELS[event.kind] ?? event.kind })),
    [detail],
  )
  const events = useMemo(() => {
    const list = detail?.report.events ?? []
    return [...list].sort(
      (a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity) || a.t - b.t,
    )
  }, [detail])

  if (error) {
    return (
      <div className="empty perf__empty">
        <p>{error}</p>
        <Button onClick={onBack}>Retour aux rapports</Button>
      </div>
    )
  }
  if (!detail) return <p className="is-muted perf__empty">Chargement du rapport…</p>

  const { session, report, timeline } = detail
  const s = report.summary
  const frozen = s.freezes + s.microFreezes
  const facts = report.findings.filter((finding) => finding.kind === 'fact')
  const hypotheses = report.findings.filter((finding) => finding.kind === 'hypothesis')
  const visible = showAll ? events : events.slice(0, 8)
  const chart = { t: timeline?.t ?? [], cursor, onCursor: setCursor, focus, startedAt: session.startedAt }
  const context = [
    report.resolution && `${report.resolution[0]} × ${report.resolution[1]}`,
    report.gpuName,
    report.cpuName,
    report.driverVersion && `pilote ${report.driverVersion}`,
  ].filter(Boolean)

  return (
    <article className="report">
      <header className="report__head">
        <button type="button" className="link-button" onClick={onBack}>
          <BackIcon /> Tous les rapports
        </button>
        <div className="report__title">
          <GameCover game={games.find((game) => game.id === session.gameId)} title={session.title} />
          <div>
            <h2 className="center__title">{session.title}</h2>
            <p className="is-muted">
              {formatDateTime(session.startedAt)} · {formatDuration(s.durationSeconds)}
              {context.length > 0 && ` · ${context.join(' · ')}`}
            </p>
          </div>
        </div>
      </header>

      <section className="report__summary" aria-label="Résumé de la session">
        <ScoreRing score={s.score} />
        <div className="perf-tiles">
          <Tile label="FPS moyens" value={fps(s.fpsAvg)} hint={s.fpsMin != null ? `de ${fps(s.fpsMin)} à ${fps(s.fpsMax)}` : undefined} />
          <Tile label="1 % low" value={fps(s.low1)} hint={s.low01 != null ? `0,1 % low : ${fps(s.low01)}` : undefined} />
          <Tile label={frozen > 1 ? 'Freezes' : 'Freeze'} value={String(frozen)} hint={`${plural(s.stutters, 'saccade')}`} />
          <Tile label="Chutes de FPS" value={String(s.fpsDrops)} />
          <Tile label="Temps d’image" value={milliseconds(s.frametimeAvg)} hint={s.frametimeMax != null ? `pic à ${milliseconds(s.frametimeMax)}` : undefined} />
          <Tile label="Facteur limitant" value={LIMITER_LABELS[report.limiter]} />
        </div>
      </section>
      {report.sources.fpsStatus !== 'ok' && (
        <p className="settings__note perf__notice">
          {FPS_STATUS_TEXT[report.sources.fpsStatus]}
          {report.sources.fpsDetail && ` (${report.sources.fpsDetail})`} La note de fluidité n’est calculée qu’avec
          des images mesurées.
        </p>
      )}

      <section className="perf-card">
        <h3 className="center__subtitle">Diagnostic</h3>
        <p className="report__diagnosis">{report.diagnosis}</p>
        <div className="report__findings">
          <div>
            <h4>Ce qui a été mesuré</h4>
            <ul>
              {facts.map((finding) => (
                <li key={finding.title}>
                  <strong>{finding.title}.</strong> {finding.text}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h4>Hypothèses</h4>
            {hypotheses.length ? (
              <ul>
                {hypotheses.map((finding) => (
                  <li key={finding.title}>
                    <strong>{finding.title}.</strong> {finding.text}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="is-muted">Aucune : les mesures ne suggèrent pas de cause particulière.</p>
            )}
            <p className="is-muted report__caveat">
              Une hypothèse est une explication probable, pas une certitude : elle repose uniquement sur ce que
              Gaming Hub peut mesurer.
            </p>
          </div>
        </div>
      </section>

      {timeline && timeline.t.length > 1 && (
        <section ref={chartsRef} className="report__charts" aria-label="Graphiques de la session">
          <TimeChart
            {...chart}
            title="Images par seconde"
            unit="FPS"
            series={[{ label: 'FPS', values: timeline.fps }]}
            markers={markers}
            reference={report.refreshHz ? { value: report.refreshHz, label: `Écran ${report.refreshHz} Hz` } : undefined}
          />
          <TimeChart
            {...chart}
            title="Temps d’image le plus long"
            unit="ms"
            decimals={1}
            series={[{ label: 'Temps d’image', values: timeline.frametimeMax, aggregate: 'max' }]}
            markers={markers}
          />
          <TimeChart
            {...chart}
            title="Charge"
            unit="%"
            max={100}
            series={[
              { label: 'Processeur', values: timeline.cpu, tone: 'a' },
              { label: 'Carte graphique', values: timeline.gpu, tone: 'b' },
            ]}
          />
          <TimeChart
            {...chart}
            title="Mémoire utilisée"
            unit="Go"
            decimals={1}
            series={[
              { label: 'Mémoire vive', values: timeline.ramMb.map(toGb), tone: 'a' },
              { label: 'Mémoire vidéo', values: timeline.vramMb.map(toGb), tone: 'b' },
            ]}
          />
          <TimeChart
            {...chart}
            title="Température de la carte graphique"
            unit="°C"
            max={110}
            series={[{ label: 'Température', values: timeline.gpuTemp, aggregate: 'max' }]}
          />
          <TimeChart
            {...chart}
            title="Puissance de la carte graphique"
            unit="W"
            series={[{ label: 'Puissance', values: timeline.gpuWatts }]}
          />
        </section>
      )}

      <section className="perf-card">
        <h3 className="center__subtitle">Événements détectés · {events.length}</h3>
        {events.length === 0 ? (
          <p className="is-muted">Aucun problème détecté pendant cette session.</p>
        ) : (
          <>
            <p className="is-muted">Choisissez un événement pour le situer sur les graphiques.</p>
            <ul className="events">
              {visible.map((event, index) => (
                <EventRow
                  key={`${event.kind}:${event.t}:${index}`}
                  event={event}
                  selected={focus === event.t}
                  onSelect={() => {
                    setFocus(focus === event.t ? null : event.t)
                    chartsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                  }}
                />
              ))}
            </ul>
            {events.length > 8 && (
              <Button onClick={() => setShowAll(!showAll)}>
                {showAll ? 'Réduire la liste' : `Afficher les ${events.length} événements`}
              </Button>
            )}
          </>
        )}
      </section>

      <section className="perf-card">
        <h3 className="center__subtitle">Optimisations recommandées</h3>
        <AdvicePanel sessionId={session.id} onNotice={onNotice} />
      </section>

      <section className="perf-card">
        <h3 className="center__subtitle">Matériel pendant la session</h3>
        <dl className="facts facts--inline report__facts">
          {(
            [
              ['Processeur', `${percent(s.cpuAvg)} en moyenne, ${percent(s.cpuMax)} au maximum`],
              ['Cœur le plus chargé', `${percent(s.cpuCoreMaxAvg)} en moyenne`],
              ['Fréquence du processeur', s.cpuMhzAvg ? `${(s.cpuMhzAvg / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} GHz` : null],
              ['Température du processeur', s.cpuTempMax != null ? celsius(s.cpuTempMax) : null],
              ['Carte graphique', s.gpuAvg != null ? `${percent(s.gpuAvg)} en moyenne, ${percent(s.gpuMax)} au maximum` : null],
              ['Température GPU', s.gpuTempMax != null ? `${celsius(s.gpuTempAvg)} en moyenne, ${celsius(s.gpuTempMax)} au maximum` : null],
              ['Point chaud GPU', s.gpuHotspotMax != null ? celsius(s.gpuHotspotMax) : null],
              ['Puissance GPU', s.gpuWattsAvg != null ? `${watts(s.gpuWattsAvg)} en moyenne, ${watts(s.gpuWattsMax)} au maximum` : null],
              ['Fréquence GPU', s.gpuMhzAvg ? `${s.gpuMhzAvg} MHz en moyenne` : null],
              ['Mémoire vidéo', s.vramMaxMb != null ? `${gigabytes(s.vramMaxMb)} au maximum${s.vramTotalMb ? ` sur ${gigabytes(s.vramTotalMb)} (${percent(share(s.vramMaxMb, s.vramTotalMb))})` : ''}` : null],
              ['Mémoire vive', `${gigabytes(s.ramMaxMb)} au maximum sur ${gigabytes(s.ramTotalMb)} (${percent(share(s.ramMaxMb, s.ramTotalMb))})`],
              ['Mémoire du jeu', s.gameRamMaxMb != null ? `${gigabytes(s.gameRamMaxMb)} au maximum` : null],
              ['Images non affichées', s.droppedFrames != null ? s.droppedFrames.toLocaleString('fr-FR') : null],
            ] as [string, string | null][]
          ).map(([label, value]) => (
            <div key={label} className="facts__row">
              <dt>{label}</dt>
              <dd className={value ? '' : 'is-muted'}>{value ?? 'Non mesuré sur ce PC'}</dd>
            </div>
          ))}
        </dl>
        {report.background.length > 0 && (
          <>
            <h4 className="report__subhead">Applications actives en arrière-plan</h4>
            <ul className="sizes">
              {report.background.map((process) => (
                <li key={process.name} className="sizes__row">
                  <span className="sizes__title">{process.name}</span>
                  <span className="sizes__value">
                    Processeur {percent(process.cpu)} · Mémoire {gigabytes(process.memoryMb)}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
        <p className="settings__note">
          Sources : images par PresentMon ({report.sources.fpsStatus === 'ok' ? 'mesurées' : 'indisponibles'}), carte
          graphique par {report.sources.gpu === 'adlx' ? 'AMD ADLX' : 'les compteurs de performance de Windows'},
          processeur et mémoire par Windows. La température du processeur n’est pas accessible sans pilote tiers :
          elle n’est ni mesurée ni estimée.
        </p>
      </section>

      <footer className="report__footer">
        {onCompare && <Button onClick={() => onCompare(session)}>Comparer avec une autre session</Button>}
        <Button
          variant="danger"
          onClick={() =>
            setConfirmation({
              title: 'Supprimer ce rapport ?',
              message: 'Le rapport et ses courbes seront supprimés définitivement.',
              confirmLabel: 'Supprimer',
              action: async () => {
                await perfService.deleteSession(session.id).catch((e) => onNotice(errorMessage(e)))
                onDeleted()
              },
            })
          }
        >
          Supprimer le rapport
        </Button>
      </footer>
      {confirmation && <ConfirmDialog confirmation={confirmation} onClose={() => setConfirmation(null)} />}
    </article>
  )
}
