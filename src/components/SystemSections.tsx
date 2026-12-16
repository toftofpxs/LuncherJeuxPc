import { useEffect, useMemo, useState } from 'react'
import type { PadButton } from '../hooks/useGamepad'
import { formatBytes, formatDuration } from '../lib/gamePresentation'
import { rumble, type HapticResult } from '../lib/haptics'
import { useInputState, type PadKind } from '../lib/inputState'
import { libraryService, systemService } from '../services/libraryService'
import { updatePreferences, usePreferences } from '../settings/store'
import type { Preferences } from '../settings/types'
import { PLATFORM_LABELS, type Game } from '../types/game'
import type { DiskInfo, SystemSnapshot } from '../types/system'
import type { Confirmation } from './ConfirmDialog'
import { Button, Group, Segmented, SettingRow, Toggle } from './Controls'
import { FolderIcon } from './Icons'
import { PadGlyph } from './PadGlyph'

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error))
const percent = (value: number) => `${Math.round(value)} %`

/* ------------------------------------------------------------------ */
/* Stockage                                                            */
/* ------------------------------------------------------------------ */

/** Disque qui contient le dossier (le point de montage le plus long). */
function diskOf(path: string, disks: DiskInfo[]): DiskInfo | null {
  const lower = path.toLowerCase().replace(/\//g, '\\')
  let best: DiskInfo | null = null
  for (const disk of disks) {
    const mount = disk.mountPoint.toLowerCase().replace(/\//g, '\\')
    const prefix = mount.endsWith('\\') ? mount : `${mount}\\`
    if ((lower.startsWith(prefix) || lower === mount) && (!best || mount.length > best.mountPoint.length)) {
      best = disk
    }
  }
  return best
}

const diskTitle = (disk: DiskInfo) => {
  const letter = disk.mountPoint.replace(/\\$/, '')
  return disk.name ? `${disk.name} (${letter})` : `Disque local (${letter})`
}

const KIND_LABELS: Record<DiskInfo['kind'], string | null> = { ssd: 'SSD', hdd: 'Disque dur', unknown: null }

export function StorageSettings({ games, onNotice }: { games: Game[]; onNotice: (message: string) => void }) {
  const [disks, setDisks] = useState<DiskInfo[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = () =>
    systemService
      .disks()
      .then((list) => {
        setDisks(list)
        setError(null)
      })
      .catch((e) => setError(errorMessage(e)))
  useEffect(() => {
    void load()
  }, [])

  const groups = useMemo(() => {
    const byDisk = new Map<string, Game[]>()
    const unknown: Game[] = []
    for (const game of games) {
      const disk = game.installPath && disks ? diskOf(game.installPath, disks) : null
      if (!disk) unknown.push(game)
      else byDisk.set(disk.mountPoint, [...(byDisk.get(disk.mountPoint) ?? []), game])
    }
    const bySize = (a: Game, b: Game) => (b.sizeBytes ?? -1) - (a.sizeBytes ?? -1)
    byDisk.forEach((list) => list.sort(bySize))
    return { byDisk, unknown: unknown.sort(bySize) }
  }, [games, disks])

  const librarySize = games.reduce((sum, game) => sum + (game.sizeBytes ?? 0), 0)
  const unmeasured = games.filter((game) => !game.sizeBytes).length

  return (
    <>
      <Group>
        <div className="storage-summary">
          <div>
            <span className="stat__value">{librarySize ? formatBytes(librarySize) : 'Taille inconnue'}</span>
            <span className="stat__label">occupés par les {games.length} jeux de la bibliothèque</span>
          </div>
          <Button onClick={load}>Actualiser</Button>
        </div>
        {unmeasured > 0 && (
          <p className="settings__note">
            Taille inconnue pour {unmeasured} jeu{unmeasured > 1 ? 'x' : ''} : la plateforme ne la
            fournit pas et le dossier n’a pas encore été mesuré (ou n’est pas accessible).
          </p>
        )}
      </Group>

      {error && <p className="settings__note is-error">Impossible de lire les disques : {error}</p>}
      {!disks && !error && <p className="settings__note">Lecture des disques…</p>}

      {disks?.map((disk) => {
        const list = groups.byDisk.get(disk.mountPoint) ?? []
        const gamesBytes = Math.min(
          list.reduce((sum, game) => sum + (game.sizeBytes ?? 0), 0),
          disk.total - disk.available,
        )
        const used = disk.total - disk.available
        const share = (bytes: number) => `${(bytes / disk.total) * 100}%`
        return (
          <Group key={disk.mountPoint} title={diskTitle(disk)}>
            <div className="disk">
              <div className="disk__meta">
                {[KIND_LABELS[disk.kind], disk.fileSystem, disk.removable ? 'Amovible' : null]
                  .filter(Boolean)
                  .join('  ·  ')}
                <span>
                  {formatBytes(disk.available)} libres sur {formatBytes(disk.total)}
                </span>
              </div>
              <div
                className="disk__bar"
                role="img"
                aria-label={`${formatBytes(used)} utilisés dont ${formatBytes(gamesBytes)} de jeux, ${formatBytes(disk.available)} libres`}
              >
                <span className="disk__games" style={{ width: share(gamesBytes) }} />
                <span className="disk__other" style={{ width: share(used - gamesBytes) }} />
              </div>
              <ul className="disk__legend">
                <li>
                  <i className="disk__games" /> Jeux du Hub · {formatBytes(gamesBytes)}
                </li>
                <li>
                  <i className="disk__other" /> Autres fichiers · {formatBytes(used - gamesBytes)}
                </li>
                <li>
                  <i className="disk__free" /> Libre · {formatBytes(disk.available)}
                </li>
              </ul>
              {list.length > 0 ? (
                <GameSizes games={list} onNotice={onNotice} />
              ) : (
                <p className="settings__note">Aucun jeu de la bibliothèque sur ce disque.</p>
              )}
            </div>
          </Group>
        )
      })}

      {disks && groups.unknown.length > 0 && (
        <Group title="Emplacement inconnu">
          <p className="settings__note">
            Ces jeux sont lancés par leur plateforme sans dossier connu, ou sont sur un disque
            déconnecté.
          </p>
          <GameSizes games={groups.unknown} onNotice={onNotice} />
        </Group>
      )}
    </>
  )
}

function GameSizes({ games, onNotice }: { games: Game[]; onNotice: (message: string) => void }) {
  return (
    <ul className="sizes">
      {games.map((game) => (
        <li key={game.id} className="sizes__row">
          <span className="sizes__title">
            {game.title}
            <small>{PLATFORM_LABELS[game.platform]}</small>
          </span>
          <span className="sizes__value">{game.sizeBytes ? formatBytes(game.sizeBytes) : '—'}</span>
          {game.installPath && (
            <button
              type="button"
              className="icon-button"
              aria-label={`Ouvrir le dossier de ${game.title}`}
              title="Ouvrir le dossier"
              onClick={() => libraryService.openInstallFolder(game.id).catch((e) => onNotice(errorMessage(e)))}
            >
              <FolderIcon />
            </button>
          )}
        </li>
      ))}
    </ul>
  )
}

/* ------------------------------------------------------------------ */
/* Performances                                                        */
/* ------------------------------------------------------------------ */

const HISTORY = 60

type History = { cpu: number[]; memory: number[]; gpu: number[] }

/** Courbe des 60 dernières secondes, avec lecture au survol. */
function Sparkline({ values, label }: { values: number[]; label: string }) {
  const [hover, setHover] = useState<number | null>(null)
  const width = 240
  const height = 56
  const x = (i: number) => (i / (HISTORY - 1)) * width
  const offset = HISTORY - values.length
  const points = values.map((v, i) => `${x(i + offset).toFixed(1)},${(height - (v / 100) * (height - 4) - 2).toFixed(1)}`)
  const hovered = hover !== null ? values[hover - offset] : undefined

  return (
    <div className="spark">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={`${label} sur la dernière minute`}
        onPointerMove={(event) => {
          const box = event.currentTarget.getBoundingClientRect()
          const index = Math.round(((event.clientX - box.left) / box.width) * (HISTORY - 1))
          setHover(index >= offset ? index : null)
        }}
        onPointerLeave={() => setHover(null)}
      >
        <line className="spark__grid" x1="0" x2={width} y1={height / 2} y2={height / 2} />
        {points.length > 1 && (
          <>
            <polygon className="spark__area" points={`${points.join(' ')} ${width},${height} ${x(offset)},${height}`} />
            <polyline className="spark__line" points={points.join(' ')} />
          </>
        )}
        {hover !== null && hovered !== undefined && (
          <line className="spark__cursor" x1={x(hover)} x2={x(hover)} y1="0" y2={height} />
        )}
      </svg>
      {hovered !== undefined && hover !== null && (
        <span className="spark__tip">
          {percent(hovered)} · il y a {HISTORY - 1 - hover} s
        </span>
      )}
    </div>
  )
}

function StatTile({
  title,
  value,
  detail,
  history,
}: {
  title: string
  value: string
  detail: React.ReactNode
  history?: number[]
}) {
  return (
    <div className="stat">
      <span className="stat__label">{title}</span>
      <span className="stat__value">{value}</span>
      <span className="stat__detail">{detail}</span>
      {history && <Sparkline values={history} label={title} />}
    </div>
  )
}

export function PerformanceSettings({ games, onOpenAnalyzer }: { games: Game[]; onOpenAnalyzer: () => void }) {
  const preferences = usePreferences()
  const [snapshot, setSnapshot] = useState<SystemSnapshot | null>(null)
  const [h, setHistory] = useState<History>({ cpu: [], memory: [], gpu: [] })
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    let timer = 0
    const push = (list: number[], value: number) => [...list, value].slice(-HISTORY)
    const tick = async () => {
      // Fenêtre masquée : pas de relevé inutile.
      if (!document.hidden) {
        try {
          const next = await systemService.snapshot()
          if (cancelled) return
          setHistory((h) => ({
            cpu: push(h.cpu, next.cpu.usage),
            memory: push(h.memory, (next.memory.used / Math.max(next.memory.total, 1)) * 100),
            gpu: next.gpu?.usage != null ? push(h.gpu, next.gpu.usage) : h.gpu,
          }))
          setSnapshot(next)
          setError(null)
        } catch (e) {
          if (!cancelled) setError(errorMessage(e))
        }
      }
      if (!cancelled) timer = window.setTimeout(tick, 1000)
    }
    void tick()
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [])

  const fpsGames = games
    .filter((game) => game.averageFps)
    .sort((a, b) => (b.averageFps ?? 0) - (a.averageFps ?? 0))

  if (!snapshot) {
    return <p className="settings__note">{error ? `Mesures indisponibles : ${error}` : 'Mesure en cours…'}</p>
  }
  const { cpu, memory, gpu } = snapshot

  return (
    <>
      <Group title="Game Performance Analyzer">
        <SettingRow
          label="Analyse automatique des jeux"
          description="Mesure FPS, freezes et charge du matériel de chaque jeu (lancé depuis le Hub ou ailleurs, Steam…), puis génère un rapport et des recommandations graphiques à la fermeture du jeu."
        >
          <Toggle label="Analyse automatique des jeux" checked={preferences.perfAuto} onChange={(perfAuto) => updatePreferences({ perfAuto })} />
        </SettingRow>
        <SettingRow label="Rapports, optimisations et configuration PC" description="Performance Live, historique des sessions et profil matériel détecté.">
          <Button onClick={onOpenAnalyzer}>Ouvrir les Performances</Button>
        </SettingRow>
      </Group>

      <Group title="En direct">
        <div className="stats">
          <StatTile
            title="Processeur"
            value={percent(cpu.usage)}
            detail={
              <>
                {cpu.name}
                <br />
                {[
                  cpu.physicalCores && `${cpu.physicalCores} cœurs`,
                  `${cpu.threads} threads`,
                  cpu.frequencyMhz && `${(cpu.frequencyMhz / 1000).toFixed(2)} GHz`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </>
            }
            history={h.cpu}
          />
          <StatTile
            title="Mémoire"
            value={percent((memory.used / Math.max(memory.total, 1)) * 100)}
            detail={
              <>
                {formatBytes(memory.used)} sur {formatBytes(memory.total)}
                <br />
                Fichier d’échange : {formatBytes(memory.swapUsed)} sur {formatBytes(memory.swapTotal)}
              </>
            }
            history={h.memory}
          />
          {gpu && (
            <StatTile
              title="Carte graphique"
              value={gpu.usage != null ? percent(gpu.usage) : 'Indisponible'}
              detail={
                <>
                  {gpu.name ?? 'Carte graphique'}
                  <br />
                  {gpu.vramUsed != null && gpu.vramTotal
                    ? `Mémoire vidéo : ${formatBytes(gpu.vramUsed)} sur ${formatBytes(gpu.vramTotal)}`
                    : gpu.vramTotal
                      ? `Mémoire vidéo : ${formatBytes(gpu.vramTotal)}`
                      : 'Mémoire vidéo inconnue'}
                </>
              }
              history={gpu.usage != null ? h.gpu : undefined}
            />
          )}
        </div>
      </Group>

      <Group title="Charge par cœur">
        <div className="cores" role="img" aria-label={`Charge des ${cpu.perCore.length} threads du processeur`}>
          {cpu.perCore.map((usage, index) => (
            <span key={index} className="cores__bar" title={`Thread ${index + 1} : ${percent(usage)}`}>
              <span style={{ height: `${Math.max(usage, 2)}%` }} />
            </span>
          ))}
        </div>
      </Group>

      <Group title="Jeux en cours">
        {snapshot.games.length ? (
          <ul className="sizes">
            {snapshot.games.map((game) => (
              <li key={game.id} className="sizes__row">
                <span className="sizes__title">{game.title}</span>
                <span className="sizes__value">
                  Processeur {percent(game.cpu)} · Mémoire {formatBytes(game.memory)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="settings__note">Aucun jeu lancé depuis le Hub n’est en cours d’exécution.</p>
        )}
      </Group>

      {snapshot.temperatures.length > 0 && (
        <Group title="Températures">
          {snapshot.temperatures.map((t) => (
            <SettingRow key={t.label} label={t.label}>
              <span className="setting__value">{Math.round(t.celsius)} °C</span>
            </SettingRow>
          ))}
        </Group>
      )}

      {fpsGames.length > 0 && (
        <Group title="FPS moyens (mesurés par le Hub ou AMD Software)">
          <ul className="sizes">
            {fpsGames.map((game) => (
              <li key={game.id} className="sizes__row">
                <span className="sizes__title">{game.title}</span>
                <span className="sizes__value">{Math.round(game.averageFps ?? 0)} FPS</span>
              </li>
            ))}
          </ul>
        </Group>
      )}

      <p className="settings__note">
        PC allumé depuis {formatDuration(snapshot.uptimeSeconds)}. Mesures locales actualisées
        chaque seconde : processeur et mémoire par le système, carte graphique par les compteurs
        de performance de Windows.
        {snapshot.temperatures.length === 0 &&
          ' Windows n’expose aucune température sur ce PC sans pilote tiers : elles ne sont pas affichées.'}{' '}
        Les images par seconde d’un jeu sont mesurées par le Game Performance Analyzer, pendant la partie.
      </p>
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Notifications                                                       */
/* ------------------------------------------------------------------ */

const NOTIFICATION_TOGGLES: { key: keyof Preferences; label: string; description: string }[] = [
  {
    key: 'notifyNewGames',
    label: 'Nouveaux jeux',
    description: 'Un jeu installé apparaît lors d’une analyse de la bibliothèque.',
  },
  {
    key: 'notifyUpdates',
    label: 'Mises à jour installées',
    description: 'La version installée d’un jeu a changé depuis l’analyse précédente.',
  },
  {
    key: 'notifyNews',
    label: 'Actualités et notes de patch',
    description: 'Nouvelles annonces officielles (Steam) de vos favoris et des jeux joués ce mois-ci.',
  },
  {
    key: 'notifySessions',
    label: 'Fin de session',
    description: 'Durée de jeu mesurée quand vous quittez un jeu lancé depuis le Hub.',
  },
  {
    key: 'notifyPerformance',
    label: 'Rapports de performance',
    description: 'Note de fluidité, FPS moyens et freezes à la fin d’une session analysée.',
  },
]

/** Catégories sociales : actives seulement si « Notifications sociales » l’est. */
const SOCIAL_TOGGLES: { key: keyof Preferences; label: string; description: string }[] = [
  { key: 'notifyFriendOnline', label: 'Ami en ligne', description: 'Un ami se connecte à Gaming Hub.' },
  { key: 'notifyFriendOffline', label: 'Ami hors ligne', description: 'Un ami se déconnecte.' },
  { key: 'notifyFriendGame', label: 'Ami en jeu', description: 'Un ami lance un jeu (s’il partage son activité).' },
  { key: 'notifyMessages', label: 'Messages privés', description: 'Nouveau message d’un ami, hors de la conversation ouverte.' },
  { key: 'notifyFriendRequests', label: 'Demandes d’amis reçues', description: 'Un joueur vous envoie une demande d’ami.' },
  { key: 'notifyRequestAccepted', label: 'Demandes acceptées', description: 'Un joueur accepte votre demande d’ami.' },
  { key: 'notifyGroups', label: 'Groupes', description: 'Un ami vous invite dans un groupe, ou rejoint un groupe où vous l’avez invité.' },
]

export function NotificationSettings({
  confirm,
  onClear,
}: {
  confirm: (c: Confirmation) => void
  onClear: () => unknown
}) {
  const preferences = usePreferences()
  return (
    <>
      <Group title="Types de notifications">
        {NOTIFICATION_TOGGLES.map((toggle) => (
          <SettingRow key={toggle.key} label={toggle.label} description={toggle.description}>
            <Toggle
              label={toggle.label}
              checked={preferences[toggle.key] as boolean}
              onChange={(checked) => updatePreferences({ [toggle.key]: checked })}
            />
          </SettingRow>
        ))}
      </Group>
      <Group title="Social">
        <SettingRow
          label="Notifications sociales"
          description="Activité de vos amis et de votre compte Gaming Hub. Hors du Hub, elles s’affichent aussi dans une petite fenêtre en haut à droite, par-dessus le jeu (sauf plein écran exclusif)."
        >
          <Toggle
            label="Notifications sociales"
            checked={preferences.notifySocial}
            onChange={(notifySocial) => updatePreferences({ notifySocial })}
          />
        </SettingRow>
        {preferences.notifySocial &&
          SOCIAL_TOGGLES.map((toggle) => (
            <SettingRow key={toggle.key} label={toggle.label} description={toggle.description}>
              <Toggle
                label={toggle.label}
                checked={preferences[toggle.key] as boolean}
                onChange={(checked) => updatePreferences({ [toggle.key]: checked })}
              />
            </SettingRow>
          ))}
      </Group>
      <Group title="Trophées">
        <SettingRow
          label="Trophées et défis"
          description="Animation à l’obtention d’un trophée, d’un défi ou d’un niveau (fenêtre flottante par-dessus le jeu quand le Hub est en arrière-plan). Plusieurs d’un coup : un seul récapitulatif."
        >
          <Toggle label="Trophées et défis" checked={preferences.notifyTrophies} onChange={(notifyTrophies) => updatePreferences({ notifyTrophies })} />
        </SettingRow>
        <SettingRow label="Son de trophée" description="Joué à l’obtention d’un trophée, si les effets sonores sont activés (Paramètres › Audio et sons).">
          <Toggle label="Son de trophée" checked={preferences.trophySound} onChange={(trophySound) => updatePreferences({ trophySound })} />
        </SettingRow>
        <SettingRow label="Gaming Wrapped" description="Prévient au début de chaque mois (et de chaque année) quand votre bilan de jeu est prêt.">
          <Toggle label="Gaming Wrapped" checked={preferences.notifyWrapped} onChange={(notifyWrapped) => updatePreferences({ notifyWrapped })} />
        </SettingRow>
      </Group>
      <Group title="Affichage">
        <SettingRow
          label="Bannière à l’arrivée"
          description="Affiche brièvement une nouvelle notification en bas de l’écran."
        >
          <Toggle
            label="Bannière à l’arrivée"
            checked={preferences.notifyBanners}
            onChange={(notifyBanners) => updatePreferences({ notifyBanners })}
          />
        </SettingRow>
        <SettingRow label="Effacer les notifications" description="Vide le centre de notifications.">
          <Button
            variant="danger"
            onClick={() =>
              confirm({
                title: 'Effacer les notifications ?',
                message: 'Toutes les notifications seront supprimées. Cette action est définitive.',
                confirmLabel: 'Effacer',
                action: onClear,
              })
            }
          >
            Effacer
          </Button>
        </SettingRow>
      </Group>
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Manette                                                             */
/* ------------------------------------------------------------------ */

const KIND_NAMES: Record<PadKind, string> = {
  xbox: 'Manette Xbox',
  playstation: 'Manette PlayStation',
  generic: 'Manette générique',
}

const MAPPING: { buttons: PadButton[]; action: string }[] = [
  { buttons: ['south'], action: 'Valider, jouer au jeu sélectionné' },
  { buttons: ['east'], action: 'Retour, fermer' },
  { buttons: ['north'], action: 'Ajouter ou retirer des favoris' },
  { buttons: ['west'], action: 'Options du jeu' },
  { buttons: ['lb', 'rb'], action: 'Catégorie précédente / suivante (onglets de l’écran)' },
  { buttons: ['start'], action: 'Ouvrir ou fermer les Paramètres' },
  { buttons: ['select'], action: 'Centre de notifications' },
  { buttons: ['rs'], action: 'Faire défiler (stick droit)' },
]

/** Résultat du bouton « Tester » : qui a reçu la vibration, ou pourquoi personne. */
function describeHaptics(result: HapticResult): string {
  switch (result.via) {
    case 'native': {
      const targets = [
        ...result.xinput.map((slot) => `manette Xbox (XInput n° ${slot + 1})`),
        ...(result.dualsense > 0 ? [result.dualsense > 1 ? `${result.dualsense} manettes DualSense` : 'manette DualSense (PS5)'] : []),
      ]
      return `Vibration envoyée à : ${targets.join(', ')}.`
    }
    case 'gamepad':
      return `Vibration envoyée à « ${result.pad} » par le moteur de l’application.`
    case 'skipped':
      return 'Vibrations désactivées.'
    default:
      return 'Aucune manette n’a reçu la vibration. Vérifiez que la manette est allumée et reliée (avec un câble de données, pas seulement de charge). Les manettes Xbox et DualSense (PS5) sont prises en charge directement ; les autres, via DS4Windows ou Steam Input.'
  }
}

export function ControllerSettings() {
  const preferences = usePreferences()
  const input = useInputState()
  const [testResult, setTestResult] = useState<string | null>(null)
  const kind = preferences.padGlyphs === 'auto' ? input.kind : preferences.padGlyphs

  return (
    <>
      <Group title="Manette détectée">
        {input.connected ? (
          <SettingRow label={KIND_NAMES[input.kind]} description={input.name ?? undefined}>
            <span className="setting__value">Connectée</span>
          </SettingRow>
        ) : (
          <p className="settings__note">
            Aucune manette détectée. Branchez-en une ou connectez-la en Bluetooth, puis appuyez sur
            un bouton : le navigateur intégré ne la signale qu’à la première pression.
          </p>
        )}
      </Group>
      <Group title="Vibrations">
        <SettingRow
          label="Retour haptique"
          description="Petites vibrations en naviguant : déplacement, validation, retour, bord de l’écran. Manettes Xbox et DualSense (PS5), en USB ou en Bluetooth ; les autres via DS4Windows ou Steam Input."
        >
          <Toggle label="Retour haptique" checked={preferences.haptics} onChange={(haptics) => updatePreferences({ haptics })} />
        </SettingRow>
        {preferences.haptics && (
          <SettingRow label="Intensité" description="De très légère à maximale. Chaque réglage se fait ressentir aussitôt.">
            <Segmented
              label="Intensité des vibrations"
              value={String(preferences.hapticsIntensity) as `${Preferences['hapticsIntensity']}`}
              onChange={(value) => {
                updatePreferences({ hapticsIntensity: Number(value) as Preferences['hapticsIntensity'] })
                // Aperçu immédiat du nouveau réglage.
                requestAnimationFrame(() => void rumble('select'))
              }}
              options={[
                { value: '1', label: 'Très légère' },
                { value: '2', label: 'Légère' },
                { value: '3', label: 'Moyenne' },
                { value: '4', label: 'Forte' },
                { value: '5', label: 'Maximale' },
              ]}
            />
          </SettingRow>
        )}
        {preferences.haptics && (
          <SettingRow
            label="Tester"
            description={testResult ?? 'Joue la vibration de validation puis celle du bord de l’écran, et indique quelle manette l’a reçue.'}
          >
            <Button
              onClick={async () => {
                const result = await rumble('select', { force: true })
                window.setTimeout(() => void rumble('edge', { force: true }), 320)
                setTestResult(describeHaptics(result))
              }}
            >
              Tester
            </Button>
          </SettingRow>
        )}
      </Group>
      <Group title="Affichage">
        <SettingRow
          label="Symboles des boutons"
          description="Automatique : selon la manette branchée (Xbox, PlayStation, sinon générique)."
        >
          <Segmented
            label="Symboles des boutons"
            value={preferences.padGlyphs}
            onChange={(padGlyphs) => updatePreferences({ padGlyphs })}
            options={[
              { value: 'auto', label: 'Auto' },
              { value: 'xbox', label: 'Xbox' },
              { value: 'playstation', label: 'PlayStation' },
              { value: 'generic', label: 'Générique' },
            ]}
          />
        </SettingRow>
        <SettingRow
          label="Aide des boutons"
          description="Rappel des boutons utiles en bas de l’écran quand une manette est branchée."
        >
          <Toggle
            label="Aide des boutons"
            checked={preferences.padHints}
            onChange={(padHints) => updatePreferences({ padHints })}
          />
        </SettingRow>
      </Group>
      <Group title="Commandes">
        <ul className="mapping">
          <li className="mapping__row">
            <span className="mapping__buttons">
              <span className="glyph glyph--pill">Croix / stick gauche</span>
            </span>
            Se déplacer dans toute l’interface
          </li>
          {MAPPING.map((row) => (
            <li key={row.action} className="mapping__row">
              <span className="mapping__buttons">
                {row.buttons.map((button) => (
                  <PadGlyph key={button} button={button} kind={kind} />
                ))}
              </span>
              {row.action}
            </li>
          ))}
        </ul>
      </Group>
    </>
  )
}
