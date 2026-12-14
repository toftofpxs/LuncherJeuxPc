import { useCallback, useEffect, useMemo, useState } from 'react'
import { useLiveSession, usePerfSessions } from '../../hooks/usePerf'
import { formatBytes, formatDateTime } from '../../lib/gamePresentation'
import { perfAvailable, perfService } from '../../services/perfService'
import { updatePreferences, usePreferences } from '../../settings/store'
import type { Game } from '../../types/game'
import {
  GPU_SOURCE_LABELS,
  PERF_SECTIONS,
  type HardwareProfile,
  type LiveSession,
  type Optimization,
  type PerfSection,
  type PerfSession,
  type PerfTools,
} from '../../types/perf'
import { ConfirmDialog, type Confirmation } from '../ConfirmDialog'
import { Button, Group, SettingRow, Toggle } from '../Controls'
import { AdvicePanel } from './PerfAdvice'
import { Gauge, TimeChart } from './PerfCharts'
import { GameFilter, History } from './PerfHistory'
import { GameCover, ReportList, ReportView } from './PerfReports'
import './perf.css'
import { celsius, errorMessage, formatElapsed, FPS_STATUS_TEXT, fps, gamesWithSessions, gigabytes, milliseconds, percent, share, toGb, watts } from './perfFormat'

type Props = {
  games: Game[]
  /** Jeux en cours d'exécution. */
  running: ReadonlySet<string>
  section: PerfSection
  onSectionChange: (section: PerfSection) => void
  /** Rapport ouvert (Retour le ferme avant la page). */
  sessionId: number | null
  onOpenSession: (id: number | null) => void
  /** Jeu affiché dans Optimisations et Historique. */
  gameId: string | null
  onGameChange: (gameId: string | null) => void
  onNotice: (message: string) => void
}

/* ------------------------------------------------------------------ */
/* Performance Live                                                    */
/* ------------------------------------------------------------------ */

function LiveTile({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="perf-tile perf-tile--live">
      <span className="perf-tile__label">{label}</span>
      <span className="perf-tile__value">{value}</span>
      {detail && <span className="perf-tile__hint">{detail}</span>}
    </div>
  )
}

function LiveDashboard({ live, onNotice, onOpenHardware }: { live: LiveSession; onNotice: (m: string) => void; onOpenHardware: () => void }) {
  const [cursor, setCursor] = useState<number | null>(null)
  const samples = live.samples
  const last = samples[samples.length - 1]
  const origin = samples[0]?.t ?? 0
  const t = useMemo(() => samples.map((s) => s.t - origin), [samples, origin])
  const column = <T,>(pick: (s: LiveSession['samples'][number]) => T) => samples.map(pick)
  const chart = { t, cursor, onCursor: setCursor }
  const elapsed = last ? last.t + 1 : 0
  const [vramTotal, setVramTotal] = useState<number | null>(null)
  const [ramTotal, setRamTotal] = useState<number | null>(null)
  useEffect(() => {
    perfService
      .hardware()
      .then((profile) => {
        setVramTotal(profile.gpuVramBytes ? profile.gpuVramBytes / 1024 ** 2 : null)
        setRamTotal(profile.ramBytes / 1024 ** 2)
      })
      .catch(() => {})
  }, [])

  return (
    <>
      <header className="live__head">
        <div>
          <p className="live__status">
            <span className="play-button__dot" aria-hidden="true" />
            {live.waiting ? 'En attente du démarrage du jeu' : `Analyse en cours · ${formatElapsed(elapsed)}`}
            {live.mode === 'manual' && ' · manuelle'}
          </p>
          <h2 className="center__title">{live.title}</h2>
        </div>
        <Button onClick={() => void perfService.stop().catch((e) => onNotice(errorMessage(e)))}>
          {live.waiting ? 'Annuler' : 'Arrêter l’analyse'}
        </Button>
      </header>

      {live.waiting ? (
        <p className="is-muted perf__empty">
          La collecte démarre dès que le jeu est détecté parmi les processus de Windows.
        </p>
      ) : (
        <>
          {live.fpsStatus !== 'ok' && live.fpsStatus !== 'starting' && (
            <p className="settings__note perf__notice">
              {FPS_STATUS_TEXT[live.fpsStatus]} {live.fpsDetail && `(${live.fpsDetail}) `}
              <button type="button" className="link-button" onClick={onOpenHardware}>
                Ouvrir Configuration PC
              </button>
            </p>
          )}
          <div className="perf-tiles perf-tiles--live" aria-live="off">
            <LiveTile label="Images par seconde" value={fps(last?.fps)} detail={last?.focused === false ? 'jeu en arrière-plan' : undefined} />
            <LiveTile label="Temps d’image" value={milliseconds(last?.frametime)} detail={last?.frametimeMax != null ? `pic ${milliseconds(last.frametimeMax)}` : undefined} />
            <LiveTile label="Freezes" value={String(live.freezes)} detail={`${live.stutters} saccade${live.stutters > 1 ? 's' : ''}`} />
            <LiveTile label="Processeur" value={percent(last?.cpu)} detail={last ? `cœur le plus chargé ${percent(last.cpuCoreMax)}` : undefined} />
            <LiveTile
              label="Carte graphique"
              value={percent(last?.gpu)}
              detail={[last?.gpuTemp != null && celsius(last.gpuTemp), last?.gpuWatts != null && watts(last.gpuWatts), last?.gpuMhz != null && `${last.gpuMhz} MHz`].filter(Boolean).join(' · ') || undefined}
            />
          </div>
          <div className="live__gauges">
            <Gauge
              label="Mémoire vidéo"
              value={gigabytes(last?.vramMb)}
              detail={vramTotal ? `sur ${gigabytes(vramTotal)}` : undefined}
              percent={share(last?.vramMb, vramTotal)}
            />
            <Gauge
              label="Mémoire vive"
              value={gigabytes(last?.ramMb)}
              detail={[ramTotal && `sur ${gigabytes(ramTotal)}`, last?.gameRamMb != null && `dont ${gigabytes(last.gameRamMb)} pour le jeu`].filter(Boolean).join(' · ')}
              percent={share(last?.ramMb, ramTotal)}
            />
          </div>
          {samples.length > 1 && (
            <section className="report__charts" aria-label="Cinq dernières minutes">
              <TimeChart {...chart} title="Images par seconde" unit="FPS" series={[{ label: 'FPS', values: column((s) => s.fps) }]} />
              <TimeChart {...chart} title="Temps d’image le plus long" unit="ms" decimals={1} series={[{ label: 'Temps d’image', values: column((s) => s.frametimeMax), aggregate: 'max' }]} />
              <TimeChart
                {...chart}
                title="Charge"
                unit="%"
                max={100}
                series={[
                  { label: 'Processeur', values: column((s) => s.cpu), tone: 'a' },
                  { label: 'Carte graphique', values: column((s) => s.gpu), tone: 'b' },
                ]}
              />
              <TimeChart
                {...chart}
                title="Mémoire utilisée"
                unit="Go"
                decimals={1}
                series={[
                  { label: 'Mémoire vive', values: column((s) => toGb(s.ramMb)), tone: 'a' },
                  { label: 'Mémoire vidéo', values: column((s) => toGb(s.vramMb)), tone: 'b' },
                ]}
              />
            </section>
          )}
          <p className="settings__note">
            Un relevé par seconde, sans rien injecter dans le jeu. Capteurs de la carte graphique :{' '}
            {GPU_SOURCE_LABELS[live.gpuSource]}. Le rapport complet est
            généré à la fermeture du jeu.
          </p>
        </>
      )}
    </>
  )
}

function LiveIdle({
  games,
  running,
  lastSession,
  onNotice,
  onOpenSession,
}: {
  games: Game[]
  running: ReadonlySet<string>
  lastSession: PerfSession | undefined
  onNotice: (m: string) => void
  onOpenSession: (id: number) => void
}) {
  const preferences = usePreferences()
  const active = games.filter((game) => running.has(game.id))
  return (
    <>
      <div className="empty perf__empty">
        <p>Aucune analyse en cours.</p>
        <p className="is-muted">
          {preferences.perfAuto
            ? 'Lancez un jeu, depuis Gaming Hub ou ailleurs (Steam…) : la collecte démarre toute seule et s’arrête à la fermeture du jeu.'
            : 'L’analyse automatique est désactivée (Configuration PC). Vous pouvez analyser à la main un jeu en cours.'}
        </p>
      </div>
      {active.length > 0 && (
        <section className="perf-card">
          <h3 className="center__subtitle">Jeux en cours d’exécution</h3>
          <ul className="sizes">
            {active.map((game) => (
              <li key={game.id} className="sizes__row">
                <span className="sizes__title">{game.title}</span>
                <Button variant="primary" onClick={() => void perfService.start(game.id).catch((e) => onNotice(errorMessage(e)))}>
                  Analyser maintenant
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {lastSession && (
        <section className="perf-card">
          <h3 className="center__subtitle">Dernière session analysée</h3>
          <ReportList sessions={[lastSession]} games={games} onOpen={onOpenSession} />
        </section>
      )}
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Optimisations                                                       */
/* ------------------------------------------------------------------ */

function Optimizations({
  sessions,
  games,
  gameId,
  onGameChange,
  onOpenSession,
  onNotice,
}: {
  sessions: PerfSession[]
  games: Game[]
  gameId: string | null
  onGameChange: (gameId: string | null) => void
  onOpenSession: (id: number) => void
  onNotice: (m: string) => void
}) {
  const chosen = gameId ?? gamesWithSessions(sessions)[0]?.id ?? null
  const latest = sessions.find((session) => session.gameId === chosen)
  const [applied, setApplied] = useState<Optimization[]>([])
  const reload = useCallback(() => {
    if (chosen) perfService.optimizations(chosen).then(setApplied).catch(() => setApplied([]))
  }, [chosen])
  useEffect(() => {
    void Promise.resolve().then(reload)
  }, [reload])

  if (!latest || !chosen) {
    return (
      <div className="empty perf__empty">
        <p>Aucune recommandation pour l’instant.</p>
        <p className="is-muted">
          Les recommandations sont calculées à partir d’une session réelle : jouez quelques minutes à un jeu lancé
          depuis Gaming Hub.
        </p>
      </div>
    )
  }
  return (
    <>
      <GameFilter sessions={sessions} value={chosen} onChange={onGameChange} />
      <section className="perf-card">
        <div className="optim__head">
          <GameCover game={games.find((game) => game.id === chosen)} title={latest.title} />
          <div>
            <h2 className="center__title">{latest.title}</h2>
            <p className="is-muted">
              D’après la session du {formatDateTime(latest.startedAt)} ·{' '}
              <button type="button" className="link-button" onClick={() => onOpenSession(latest.id)}>
                Voir le rapport
              </button>
            </p>
          </div>
        </div>
        <AdvicePanel key={latest.id} sessionId={latest.id} onNotice={onNotice} onChanged={reload} />
      </section>
      {applied.length > 0 && (
        <section className="perf-card">
          <h3 className="center__subtitle">Optimisations appliquées</h3>
          <ul className="sizes">
            {applied.map((item) => (
              <li key={item.id} className="sizes__row">
                <span className="sizes__title">
                  {formatDateTime(item.appliedAt)}
                  <small>
                    {item.changes.map((change) => `${change.label} ${change.from} → ${change.to}`).join(' · ')}
                    {item.restoredAt !== null && ` · annulée le ${formatDateTime(item.restoredAt)}`}
                  </small>
                </span>
                <span className="sizes__value">{item.restoredAt === null ? 'En place' : 'Restaurée'}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Configuration PC                                                    */
/* ------------------------------------------------------------------ */

function Hardware({ onNotice }: { onNotice: (m: string) => void }) {
  const preferences = usePreferences()
  const [profile, setProfile] = useState<HardwareProfile | null>(null)
  const [tools, setTools] = useState<PerfTools | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback((refresh: boolean) => {
    setBusy(refresh ? 'profile' : null)
    return Promise.all([perfService.hardware(refresh), perfService.tools()])
      .then(([nextProfile, nextTools]) => {
        setProfile(nextProfile)
        setTools(nextTools)
        setError(null)
      })
      .catch((e) => setError(errorMessage(e)))
      .finally(() => setBusy(null))
  }, [])
  useEffect(() => {
    void Promise.resolve().then(() => load(false))
  }, [load])

  if (!perfAvailable) {
    return (
      <p className="settings__note">
        Le matériel et ses capteurs ne sont accessibles que dans l’application de bureau : un navigateur ne peut
        lire ni les images d’un jeu, ni les températures, ni la mémoire vidéo.
      </p>
    )
  }
  if (error) return <p className="settings__note is-error">Détection impossible : {error}</p>
  if (!profile || !tools) return <p className="is-muted">Détection du matériel…</p>

  const pm = tools.presentmon
  const cards: [string, string, (string | number | null | false | undefined)[]][] = [
    [
      'Processeur',
      profile.cpuName || 'Inconnu',
      [profile.cpuCores && `${profile.cpuCores} cœurs`, `${profile.cpuThreads} threads`, profile.cpuMhz > 0 && `${(profile.cpuMhz / 1000).toFixed(2)} GHz`],
    ],
    [
      'Carte graphique',
      profile.gpuName ?? 'Inconnue',
      [
        profile.gpuVramBytes && `${formatBytes(profile.gpuVramBytes)} de mémoire vidéo`,
        profile.radeonSoftware ? `AMD Software ${profile.radeonSoftware}` : profile.driverVersion && `pilote ${profile.driverVersion}`,
        profile.driverDate && `du ${profile.driverDate}`,
      ],
    ],
    [
      'Mémoire vive',
      formatBytes(profile.ramBytes),
      [profile.ramType, profile.ramSpeedMhz && `${profile.ramSpeedMhz} MHz`, profile.ramModules && `${profile.ramModules} barrette${profile.ramModules > 1 ? 's' : ''}`],
    ],
    [
      'Écran principal',
      profile.displayWidth && profile.displayHeight ? `${profile.displayWidth} × ${profile.displayHeight}` : 'Inconnu',
      [profile.displayHz && `${profile.displayHz} Hz`],
    ],
    ['Système', profile.os ?? 'Windows', []],
  ]

  const run = async (name: string, action: () => Promise<unknown>, done: string) => {
    setBusy(name)
    try {
      await action()
      onNotice(done)
      await load(false)
    } catch (e) {
      onNotice(errorMessage(e))
      setBusy(null)
    }
  }

  return (
    <>
      <Group title="Matériel détecté">
        <div className="hardware">
          {cards.map(([label, value, details]) => (
            <div key={label} className="perf-tile">
              <span className="perf-tile__label">{label}</span>
              <span className="perf-tile__value perf-tile__value--text">{value}</span>
              <span className="perf-tile__hint">{details.filter(Boolean).join(' · ')}</span>
            </div>
          ))}
        </div>
        <SettingRow
          label="Actualiser le profil"
          description={`Détecté le ${formatDateTime(profile.detectedAt)}. À refaire après un changement de composant, d’écran ou de pilote : les recommandations s’appuient sur ce profil.`}
        >
          <Button onClick={() => void load(true)} disabled={busy !== null}>
            {busy === 'profile' ? 'Détection…' : 'Actualiser'}
          </Button>
        </SettingRow>
      </Group>

      <Group title="Analyse">
        <SettingRow
          label="Analyse automatique"
          description="Analyse chaque jeu de la bibliothèque, lancé depuis Gaming Hub ou ailleurs (Steam…), de son démarrage à sa fermeture. Sur les cartes autres qu’AMD, PresentMon est installé tout seul pour mesurer les FPS. Rien n’est mesuré quand aucun jeu ne tourne, ni quand Gaming Hub est fermé."
        >
          <Toggle label="Analyse automatique" checked={preferences.perfAuto} onChange={(perfAuto) => updatePreferences({ perfAuto })} />
        </SettingRow>
      </Group>

      <Group title="État des mesures">
        <SettingRow
          label="Images par seconde et temps d’image"
          description={
            !pm.installed
              ? 'Mesurés par PresentMon, l’outil libre d’Intel (licence MIT) : il lit les événements d’affichage de Windows, sans rien injecter dans le jeu. Il n’est pas encore installé (≈ 1 Mo, téléchargé depuis GitHub ; automatique au démarrage sur les cartes autres qu’AMD quand l’analyse automatique est activée).'
              : pm.access === 'denied'
                ? 'PresentMon est installé, mais Windows réserve ces événements aux membres du groupe « Utilisateurs du journal de performances ». L’autorisation demande une confirmation d’administrateur, puis de fermer et rouvrir votre session Windows.'
                : `PresentMon ${pm.version ?? ''} installé${pm.access === 'ok' ? ' et autorisé' : ''}.`
          }
        >
          {!pm.installed ? (
            <Button variant="primary" disabled={busy !== null} onClick={() => void run('install', perfService.installPresentmon, 'PresentMon est installé.')}>
              {busy === 'install' ? 'Téléchargement…' : 'Installer PresentMon'}
            </Button>
          ) : pm.access === 'denied' ? (
            <Button
              variant="primary"
              disabled={busy !== null}
              onClick={() => void run('access', perfService.grantFpsAccess, 'Demande envoyée. Fermez puis rouvrez votre session Windows pour l’appliquer.')}
            >
              Autoriser la mesure
            </Button>
          ) : (
            <span className="setting__value">Disponible</span>
          )}
        </SettingRow>
        <SettingRow
          label="Capteurs de la carte graphique"
          description={
            tools.adlx
              ? 'AMD ADLX (fourni avec le pilote Radeon) : charge, température, point chaud, fréquence, puissance et mémoire vidéo.'
              : tools.nvml
                ? 'NVIDIA NVML (fourni avec le pilote GeForce) : charge, température, fréquence, puissance et mémoire vidéo.'
                : 'Ni AMD ADLX ni NVIDIA NVML (carte Intel ou pilote ancien) : charge et mémoire vidéo par les compteurs de Windows ; température, fréquence et puissance ne sont pas mesurées.'
          }
        >
          <span className="setting__value">{tools.adlx ? 'AMD ADLX' : tools.nvml ? 'NVIDIA NVML' : 'Compteurs Windows'}</span>
        </SettingRow>
        <SettingRow
          label="Processeur et mémoire"
          description="Charge globale et par cœur, fréquence, mémoire vive : fournies par Windows. La température du processeur n’est pas accessible sans pilote tiers ; elle n’est jamais estimée."
        >
          <span className="setting__value">Disponible</span>
        </SettingRow>
      </Group>
      <p className="settings__note">
        Toutes les mesures et tous les rapports restent sur ce PC, dans la base locale de Gaming Hub. Rien n’est
        envoyé à un serveur.
      </p>
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export function PerformancePage({
  games,
  running,
  section,
  onSectionChange,
  sessionId,
  onOpenSession,
  gameId,
  onGameChange,
  onNotice,
}: Props) {
  const live = useLiveSession(section === 'live')
  const { sessions, reload } = usePerfSessions()
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)
  const list = sessions ?? []

  const openSession = (id: number) => {
    onSectionChange('reports')
    onOpenSession(id)
  }

  return (
    <div className="page perf">
      <header className="perf__head">
        <h1 className="page__title">Performances</h1>
        {live && section !== 'live' && (
          <button type="button" className="perf__live-chip" onClick={() => onSectionChange('live')}>
            <span className="play-button__dot" aria-hidden="true" />
            {live.waiting ? `En attente de ${live.title}` : `Analyse en cours : ${live.title}`}
          </button>
        )}
      </header>
      <nav className="perf__nav updates__filters" aria-label="Sections" data-hscroll="">
        {PERF_SECTIONS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`tab ${item.id === section ? 'is-active' : ''}`}
            aria-current={item.id === section ? 'true' : undefined}
            onClick={() => {
              onOpenSession(null)
              onSectionChange(item.id)
            }}
          >
            {item.label}
          </button>
        ))}
      </nav>

      <div className="perf__body" key={`${section}:${section === 'reports' ? sessionId : ''}`}>
        {!perfAvailable && section !== 'hardware' && (
          <p className="settings__note perf__notice">
            Mode démo : l’analyse des performances demande l’application de bureau. Aucune donnée n’est simulée ici.
          </p>
        )}
        {section === 'live' &&
          (live ? (
            <LiveDashboard live={live} onNotice={onNotice} onOpenHardware={() => onSectionChange('hardware')} />
          ) : (
            <LiveIdle games={games} running={running} lastSession={list[0]} onNotice={onNotice} onOpenSession={openSession} />
          ))}
        {section === 'reports' &&
          (sessionId !== null ? (
            <ReportView
              sessionId={sessionId}
              games={games}
              onBack={() => onOpenSession(null)}
              onDeleted={() => {
                onOpenSession(null)
                reload()
              }}
              onNotice={onNotice}
              onCompare={(session) => {
                onGameChange(session.gameId)
                onOpenSession(null)
                onSectionChange('history')
              }}
            />
          ) : sessions === null ? (
            <p className="is-muted perf__empty">Chargement des rapports…</p>
          ) : (
            <ReportList sessions={list} games={games} onOpen={onOpenSession} />
          ))}
        {section === 'optimizations' && (
          <Optimizations sessions={list} games={games} gameId={gameId} onGameChange={onGameChange} onOpenSession={openSession} onNotice={onNotice} />
        )}
        {section === 'history' && (
          <History
            sessions={list}
            games={games}
            gameId={gameId}
            onGameChange={onGameChange}
            onOpen={openSession}
            onOpenOptimizations={(id) => {
              onGameChange(id)
              onSectionChange('optimizations')
            }}
            onNotice={onNotice}
            onCleared={reload}
            confirm={setConfirmation}
          />
        )}
        {section === 'hardware' && <Hardware onNotice={onNotice} />}
      </div>
      {confirmation && <ConfirmDialog confirmation={confirmation} onClose={() => setConfirmation(null)} />}
    </div>
  )
}
