import { useState } from 'react'
import { usePolling } from '../../hooks/usePolling'
import { errorMessage } from '../../lib/quickMenuFormat'
import { perfAvailable, perfService } from '../../services/perfService'
import { quickMenuService } from '../../services/quickMenuService'
import type { PerfSample } from '../../types/perf'
import { GaugeIcon } from '../Icons'
import { celsius, FPS_STATUS_TEXT, fps as formatFps, gigabytes, milliseconds, percent, watts } from '../perf/perfFormat'
import { ActionButton, Card, Empty, type SectionProps } from './QuickMenuParts'

/** Secondes de courbe affichées (les derniers relevés gardés par le moteur). */
const WINDOW = 60

/** Courbe des FPS des dernières secondes (relevés sans image ignorés). */
function Sparkline({ samples }: { samples: PerfSample[] }) {
  const values = samples.slice(-WINDOW).map((sample) => sample.fps)
  const known = values.filter((value): value is number => value != null)
  if (known.length < 2) return <div className="qm-perf__spark is-empty" aria-hidden="true" />
  const max = Math.max(...known) * 1.1 || 1
  const step = 100 / Math.max(1, values.length - 1)
  const points = values
    .map((value, index) => (value == null ? null : `${(index * step).toFixed(2)},${(40 - (value / max) * 38).toFixed(2)}`))
    .filter(Boolean)
  return (
    <svg className="qm-perf__spark" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true">
      <polyline points={`0,40 ${points.join(' ')} 100,40`} className="qm-perf__spark-area" />
      <polyline points={points.join(' ')} className="qm-perf__spark-line" />
    </svg>
  )
}

/** Jauge circulaire (0–100 %). Une charge élevée est normale en jeu : la
 * couleur suit la température (chaude dès 80 °C, brûlante dès 90 °C). */
function Meter({ label, value, temp, detail }: { label: string; value: number | null; temp: number | null; detail: string[] }) {
  const level = value == null ? 0 : Math.min(100, Math.max(0, value))
  const tone = temp == null ? '' : temp >= 90 ? 'is-hot' : temp >= 80 ? 'is-warm' : ''
  return (
    <div className={`qm-perf__meter ${tone}`}>
      <span className="qm-perf__ring" style={{ '--v': level / 100 } as React.CSSProperties}>
        <strong>{value == null ? '—' : Math.round(level)}</strong>
        <small>{value == null ? '' : '%'}</small>
      </span>
      <div className="qm-perf__meter-text">
        <span className="qm-perf__label">{label}</span>
        {detail.filter(Boolean).map((line) => (
          <span key={line}>{line}</span>
        ))}
      </div>
    </div>
  )
}

/**
 * Performances en direct, sans quitter le jeu : FPS et temps d'image,
 * processeur, carte graphique, mémoire. Mêmes mesures que la page
 * Performances du Hub (analyse en cours) : rien n'est simulé, une valeur
 * inconnue s'affiche « — ».
 */
export function QuickMenuPerf({ active, games, context, notify }: SectionProps) {
  const live = usePolling(() => perfService.status(), 1000, active)
  const [starting, setStarting] = useState(false)
  const session = live.data ?? null
  const running = context?.games.find((game) => game.wasForeground) ?? context?.games[0] ?? null
  const runningTitle = running ? games.find((game) => game.id === running.id)?.title ?? 'ce jeu' : null

  if (!perfAvailable) {
    return (
      <div className="qm-section">
        <Card title="Performances" icon={<GaugeIcon />} className="qm-card--wide">
          <Empty title="Mesures indisponibles">Disponibles dans l’application Gaming Hub.</Empty>
        </Card>
      </div>
    )
  }

  if (!session) {
    return (
      <div className="qm-section">
        <Card title="Performances" icon={<GaugeIcon />} className="qm-card--wide">
          <Empty title="Aucune mesure en cours">
            {running
              ? `Lancez la mesure pour voir les FPS, le processeur et la carte graphique de ${runningTitle} en direct.`
              : 'Les mesures démarrent toutes seules quand un jeu de la bibliothèque est lancé (Analyse automatique).'}
          </Empty>
          <div className="qm-actions qm-actions--compact">
            {running && (
              <ActionButton
                icon={<GaugeIcon />}
                label={starting ? 'Démarrage…' : `Mesurer ${runningTitle}`}
                primary
                disabled={starting}
                onClick={() => {
                  setStarting(true)
                  void perfService
                    .start(running.id)
                    .then(() => live.refresh())
                    .catch((caught) => notify(errorMessage(caught)))
                    .finally(() => setStarting(false))
                }}
              />
            )}
            <ActionButton
              icon={<GaugeIcon />}
              label="Ouvrir Performances"
              primary={!running}
              onClick={() => void quickMenuService.hub('performance')}
            />
          </div>
        </Card>
      </div>
    )
  }

  const sample = session.samples.at(-1) ?? null
  const recent = session.samples.slice(-WINDOW).map((item) => item.fps).filter((value): value is number => value != null)
  const average = recent.length ? recent.reduce((sum, value) => sum + value, 0) / recent.length : null
  const low = recent.length ? Math.min(...recent) : null

  return (
    <div className="qm-section qm-perf">
      <Card
        title={session.title}
        icon={<GaugeIcon />}
        className="qm-card--wide qm-perf__main"
        aside={session.waiting ? 'En attente du jeu…' : `${session.stutters} saccade${session.stutters > 1 ? 's' : ''} · ${session.freezes} gel${session.freezes > 1 ? 's' : ''}`}
      >
        <div className="qm-perf__fps">
          <strong className="qm-perf__fps-value" data-qm-primary tabIndex={0}>
            {formatFps(sample?.fps)}
            <small>FPS</small>
          </strong>
          <div className="qm-perf__fps-stats">
            <span>
              Moyenne <strong>{formatFps(average)}</strong>
            </span>
            <span>
              Minimum <strong>{formatFps(low)}</strong>
            </span>
            <span>
              Temps d’image <strong>{milliseconds(sample?.frametime)}</strong>
            </span>
          </div>
        </div>
        <Sparkline samples={session.samples} />
        {session.fpsStatus !== 'ok' && <p className="qm-note">{session.fpsDetail ?? FPS_STATUS_TEXT[session.fpsStatus]}</p>}
      </Card>

      <Card className="qm-perf__meters">
        <Meter
          label="Processeur"
          value={sample?.cpu ?? null}
          temp={sample?.cpuTemp ?? null}
          detail={[
            sample?.cpuTemp != null ? celsius(sample.cpuTemp) : '',
            sample?.cpuMhz != null ? `${(sample.cpuMhz / 1000).toFixed(2)} GHz` : '',
            sample ? `Cœur le plus chargé ${percent(sample.cpuCoreMax)}` : '',
          ]}
        />
        <Meter
          label="Carte graphique"
          value={sample?.gpu ?? null}
          temp={sample?.gpuTemp ?? null}
          detail={[
            sample?.gpuTemp != null ? `${celsius(sample.gpuTemp)}${sample.gpuHotspot != null ? ` · point chaud ${celsius(sample.gpuHotspot)}` : ''}` : '',
            [sample?.gpuMhz != null ? `${sample.gpuMhz} MHz` : '', sample?.gpuWatts != null ? watts(sample.gpuWatts) : ''].filter(Boolean).join(' · '),
            sample?.vramMb != null ? `Mémoire vidéo ${gigabytes(sample.vramMb)}` : '',
          ]}
        />
        <div className="qm-perf__memory">
          <span className="qm-perf__label">Mémoire</span>
          <span>
            Système <strong>{gigabytes(sample?.ramMb)}</strong>
          </span>
          <span>
            Jeu <strong>{gigabytes(sample?.gameRamMb)}</strong>
            {sample?.gameCpu != null && <> · {percent(sample.gameCpu)} du processeur</>}
          </span>
        </div>
      </Card>
    </div>
  )
}
