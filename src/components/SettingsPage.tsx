import { useEffect, useState } from 'react'
import { SETTINGS_SECTIONS, type SettingsSection } from '../lib/settingsSections'
import {
  libraryService,
  settingsService,
  startupService,
  type AutostartStatus,
} from '../services/libraryService'
import { resetPreferences, updatePreferences, usePreferences } from '../settings/store'
import { SORT_LABELS, type Preferences } from '../settings/types'
import { PLATFORM_LABELS, type Game, type HiddenGame } from '../types/game'
import { ConfirmDialog, type Confirmation } from './ConfirmDialog'
import { AnimationSettings } from './custom/AnimationSettings'
import { AppearanceSettings } from './custom/AppearanceSettings'
import { AtmosphereSettings } from './custom/AtmosphereSettings'
import { AudioSettings } from './custom/AudioSettings'
import { HubUpdateSettings } from './custom/HubUpdateSettings'
import { PresetSettings } from './custom/PresetSettings'
import { ProfileSettings } from './custom/ProfileSettings'
import { WallpaperSettings } from './custom/WallpaperSettings'
import { Button, Group, Segmented, SettingRow, Toggle } from './Controls'
import { FolderIcon } from './Icons'
import { ReplaySettings } from './ReplaySettings'
import { QuickMenuConfig } from './quickmenu/QuickMenuConfig'
import { checkUpdates, summarize, useUpdates } from '../hooks/useUpdates'
import { AUTO_UPDATE_PLATFORMS, LAUNCHER_NAMES } from '../types/updates'
import { ControllerCenter } from './controller/ControllerCenter'
import {
  NotificationSettings,
  PerformanceSettings,
  StorageSettings,
} from './SystemSections'

type Props = {
  section: SettingsSection
  onSectionChange: (section: SettingsSection) => void
  libraryStatus: 'loading' | 'scanning' | 'ready'
  gameCount: number
  /** Incrémenté quand la bibliothèque change (jeux masqués à recharger). */
  libraryVersion: number
  onRescan: () => unknown
  onAddGame: () => unknown
  onSetHidden: (id: string, hidden: boolean) => unknown
  onResetStatistics: () => unknown
  onNotice: (message: string) => void
  games: Game[]
  onClearNotifications: () => unknown
  onOpenUpdates: () => void
  onOpenClips: () => void
  onOpenPerformance: () => void
  /** Rouvre un guide de découverte (Préférences générales). */
  onReplayGuide: (guide: 'gaming' | 'social') => void
}

const UPDATE_INTERVALS: { value: Preferences['updateCheckHours']; label: string }[] = [
  { value: '0', label: 'Jamais' },
  { value: '1', label: '1 h' },
  { value: '6', label: '6 h' },
  { value: '12', label: '12 h' },
  { value: '24', label: '24 h' },
]

function UpdateSettings({ games, onOpenUpdates }: { games: Game[]; onOpenUpdates: () => void }) {
  const preferences = usePreferences()
  const { items, run } = useUpdates()
  const summary = summarize(items, games)
  const platforms = [...new Set(games.map((game) => game.platform))].filter((platform) => LAUNCHER_NAMES[platform])

  return (
    <Group title="Mises à jour">
      <SettingRow
        label="Rechercher les mises à jour"
        description={
          run.running
            ? `Recherche en cours… ${run.checked} / ${run.total} jeux vérifiés`
            : run.finishedAt
              ? `${summary.available} disponible${summary.available > 1 ? 's' : ''}, ${summary.active} en cours, ${summary.upToDate} à jour, ${summary.unavailable} vérification${summary.unavailable > 1 ? 's' : ''} impossible${summary.unavailable > 1 ? 's' : ''}.`
              : 'Lit l’état des jeux dans les fichiers des launchers officiels, sans connexion.'
        }
      >
        <Button onClick={() => void checkUpdates(games)} disabled={run.running}>
          {run.running ? 'Recherche…' : 'Rechercher'}
        </Button>
        <Button onClick={onOpenUpdates}>Centre des mises à jour</Button>
      </SettingRow>
      <SettingRow label="Recherche au démarrage">
        <Toggle
          label="Recherche au démarrage"
          checked={preferences.updateCheckOnStart}
          onChange={(updateCheckOnStart) => updatePreferences({ updateCheckOnStart })}
        />
      </SettingRow>
      <SettingRow label="Recherche périodique">
        <Segmented
          label="Recherche périodique"
          value={preferences.updateCheckHours}
          onChange={(updateCheckHours) => updatePreferences({ updateCheckHours })}
          options={UPDATE_INTERVALS}
        />
      </SettingRow>
      <SettingRow
        label="Mettre à jour automatiquement les jeux"
        description="Demande la mise à jour au launcher officiel dès qu’elle est signalée. Le launcher la télécharge et l’installe lui-même ; le Hub ne modifie jamais les fichiers des jeux."
      >
        <Toggle
          label="Mettre à jour automatiquement les jeux"
          checked={preferences.autoUpdate}
          onChange={(autoUpdate) => updatePreferences({ autoUpdate })}
        />
      </SettingRow>
      {platforms.map((platform) => {
        const supported = AUTO_UPDATE_PLATFORMS.includes(platform)
        return (
          <SettingRow
            key={platform}
            label={PLATFORM_LABELS[platform]}
            description={
              supported
                ? `Ouvre la file de téléchargement de ${LAUNCHER_NAMES[platform]}, qui applique la mise à jour.`
                : `Non disponible : ${LAUNCHER_NAMES[platform]} ne permet pas au Hub de détecter ni de déclencher ses mises à jour. Il les applique lui-même à son ouverture.`
            }
          >
            {supported ? (
              <Toggle
                label={`Mise à jour automatique ${PLATFORM_LABELS[platform]}`}
                checked={preferences.autoUpdate && !!preferences.autoUpdatePlatforms[platform]}
                onChange={(enabled) =>
                  updatePreferences({
                    autoUpdate: enabled ? true : preferences.autoUpdate,
                    autoUpdatePlatforms: { ...preferences.autoUpdatePlatforms, [platform]: enabled },
                  })
                }
              />
            ) : (
              <span className="is-muted">Indisponible</span>
            )}
          </SettingRow>
        )
      })}
    </Group>
  )
}

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function SettingsPage(props: Props) {
  const { section, onSectionChange } = props
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)
  const current = SETTINGS_SECTIONS.find((item) => item.id === section) ?? SETTINGS_SECTIONS[0]

  return (
    <div className={`page settings ${section === 'controller' ? 'settings--wide' : ''}`}>
      <nav className="settings__nav" aria-label="Catégories de paramètres">
        <h1 className="page__title">Paramètres</h1>
        <ul>
          {SETTINGS_SECTIONS.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                className={`settings__link ${item.id === section ? 'is-active' : ''}`}
                aria-current={item.id === section ? 'page' : undefined}
                onClick={() => onSectionChange(item.id)}
                // Manette et flèches : la catégorie suit le focus.
                onFocus={() => onSectionChange(item.id)}
              >
                <span>{item.label}</span>
                <small>{item.hint}</small>
              </button>
            </li>
          ))}
        </ul>
      </nav>

      <div className="settings__content" key={section}>
        <h2 className="settings__heading">{current.label}</h2>
        {section === 'profile' && <ProfileSettings onNotice={props.onNotice} />}
        {section === 'appearance' && <AppearanceSettings confirm={setConfirmation} />}
        {section === 'wallpapers' && <WallpaperSettings onNotice={props.onNotice} confirm={setConfirmation} />}
        {section === 'atmosphere' && <AtmosphereSettings games={props.games} onNotice={props.onNotice} confirm={setConfirmation} />}
        {section === 'audio' && <AudioSettings confirm={setConfirmation} />}
        {section === 'animations' && <AnimationSettings />}
        {section === 'presets' && <PresetSettings confirm={setConfirmation} onNotice={props.onNotice} />}
        {section === 'library' && <LibrarySettings {...props} />}
        {section === 'replay' && <ReplaySettings onNotice={props.onNotice} onOpenClips={props.onOpenClips} />}
        {section === 'storage' &&<StorageSettings games={props.games} onNotice={props.onNotice} />}
        {section === 'performance' && <PerformanceSettings games={props.games} onOpenAnalyzer={props.onOpenPerformance} />}
        {section === 'notifications' && (
          <NotificationSettings confirm={setConfirmation} onClear={props.onClearNotifications} />
        )}
        {section === 'quickmenu' && <QuickMenuConfig onNotice={props.onNotice} />}
        {section === 'controller' && (
          <ControllerCenter games={props.games} confirm={setConfirmation} onNotice={props.onNotice} />
        )}
        {section === 'system' && <SystemSettings confirm={setConfirmation} onNotice={props.onNotice} onReplayGuide={props.onReplayGuide} />}
        {section === 'hubupdate' && <HubUpdateSettings onNotice={props.onNotice} />}
        {section === 'privacy' && <PrivacySettings {...props} confirm={setConfirmation} />}
      </div>

      {confirmation && (
        <ConfirmDialog confirmation={confirmation} onClose={() => setConfirmation(null)} />
      )}
    </div>
  )
}


/* ------------------------------------------------------------------ */

function LibrarySettings({
  libraryStatus,
  gameCount,
  libraryVersion,
  onRescan,
  onAddGame,
  onSetHidden,
  onNotice,
  games,
  onOpenUpdates,
}: Props) {
  const preferences = usePreferences()
  const [hidden, setHiddenGames] = useState<HiddenGame[] | null>(null)

  useEffect(() => {
    let active = true
    libraryService
      .getHiddenGames()
      .then((list) => active && setHiddenGames(list))
      .catch((error) => onNotice(errorMessage(error)))
    return () => {
      active = false
    }
  }, [libraryVersion, onNotice])

  return (
    <>
      <Group title="Détection">
        <SettingRow
          label="Analyse au démarrage"
          description="Steam, Epic, Xbox / Microsoft Store, Ubisoft Connect, EA App et Rockstar."
        >
          <Toggle
            label="Analyse au démarrage"
            checked={preferences.scanOnStartup}
            onChange={(scanOnStartup) => updatePreferences({ scanOnStartup })}
          />
        </SettingRow>
        <SettingRow
          label="Actualiser la bibliothèque"
          description={
            libraryStatus === 'ready'
              ? `${gameCount} jeu${gameCount > 1 ? 'x' : ''} dans la bibliothèque.`
              : 'Analyse en cours…'
          }
        >
          <Button onClick={() => void onRescan()} disabled={libraryStatus !== 'ready'}>
            Analyser maintenant
          </Button>
        </SettingRow>
        <SettingRow label="Ajouter un jeu" description="Pour un jeu installé hors des launchers pris en charge.">
          <Button onClick={() => void onAddGame()}>Choisir un .exe…</Button>
        </SettingRow>
      </Group>

      <UpdateSettings games={games} onOpenUpdates={onOpenUpdates} />

      <Group title="Affichage">
        <SettingRow label="Ordre des jeux">
          <Segmented
            label="Ordre des jeux"
            value={preferences.homeOrder}
            onChange={(homeOrder) => updatePreferences({ homeOrder })}
            options={(Object.keys(SORT_LABELS) as Preferences['homeOrder'][]).map((sort) => ({
              value: sort,
              label: SORT_LABELS[sort],
            }))}
          />
        </SettingRow>
      </Group>

      <Group title="Jeux masqués">
        <p className="settings__note">
          Masquer un jeu le retire de la bibliothèque sans le désinstaller (menu « ⋯ » à côté de
          Jouer). Il reste masqué après chaque analyse.
        </p>
        {hidden === null ? null : hidden.length === 0 ? (
          <p className="is-muted">Aucun jeu masqué.</p>
        ) : (
          <ul className="hidden-list">
            {hidden.map((game) => (
              <li key={game.id}>
                <span>
                  <strong>{game.title}</strong>
                  <small>{PLATFORM_LABELS[game.platform]}</small>
                </span>
                <Button onClick={() => void onSetHidden(game.id, false)}>Réafficher</Button>
              </li>
            ))}
          </ul>
        )}
      </Group>
    </>
  )
}

/* ------------------------------------------------------------------ */

function StartupSettings({ onNotice }: { onNotice: (message: string) => void }) {
  const preferences = usePreferences()
  const [status, setStatus] = useState<AutostartStatus | null>(null)
  useEffect(() => {
    startupService.status().then(setStatus).catch(() => setStatus(null))
  }, [])

  const toggle = (enabled: boolean) =>
    startupService
      .setEnabled(enabled)
      .then(setStatus)
      .catch((error) => onNotice(errorMessage(error)))

  return (
    <Group title="Démarrage">
      <SettingRow
        label="Lancer avec Windows"
        description={
          !status
            ? 'Disponible dans l’application desktop.'
            : status.devBuild
              ? 'Disponible avec la version installée du Gaming Hub : cette version de développement a besoin de son serveur et s’ouvrirait vide au démarrage du PC.'
              : 'Le Gaming Hub démarre à l’ouverture de votre session Windows.'
        }
      >
        <Toggle
          label="Lancer avec Windows"
          checked={!!status?.enabled}
          onChange={(enabled) => void toggle(enabled)}
        />
      </SettingRow>
      <SettingRow
        label="Demander si je veux jouer"
        description="Au démarrage du PC, une petite fenêtre discrète demande « Envie de jouer aujourd’hui ? ». Sans cette question, le Hub s’ouvre directement."
      >
        <Toggle
          label="Demander si je veux jouer"
          checked={preferences.autostartPrompt}
          onChange={(autostartPrompt) => updatePreferences({ autostartPrompt })}
        />
      </SettingRow>
      <SettingRow label="Aperçu de la question" description="Affiche la petite fenêtre maintenant. « Pas aujourd’hui » la ferme simplement.">
        <Button onClick={() => void startupService.testPrompt().catch((error) => onNotice(errorMessage(error)))}>
          Tester
        </Button>
      </SettingRow>
    </Group>
  )
}

function SystemSettings({
  confirm,
  onNotice,
  onReplayGuide,
}: {
  confirm: (c: Confirmation) => void
  onNotice: (message: string) => void
  onReplayGuide: (guide: 'gaming' | 'social') => void
}) {
  const [version, setVersion] = useState<string | null>(null)
  useEffect(() => {
    settingsService.appVersion().then(setVersion).catch(() => setVersion(null))
  }, [])

  return (
    <>
      <StartupSettings onNotice={onNotice} />
      <Group title="Application">
        <SettingRow label="Version">
          <span className="setting__value">{version ?? 'Mode démo'}</span>
        </SettingRow>
        <SettingRow label="Langue" description="Seule langue disponible pour l’instant.">
          <span className="setting__value">Français</span>
        </SettingRow>
      </Group>
      <Group title="Guides de découverte">
        <SettingRow
          label="Revoir le guide de bienvenue"
          description="L’espace Gaming en quelques étapes : bibliothèque, accueil, overlay, personnalisation."
        >
          <Button variant="primary" onClick={() => onReplayGuide('gaming')}>
            Revoir le guide
          </Button>
        </SettingRow>
        <SettingRow
          label="Revoir le guide du Social"
          description="L’espace Social : profil, amis, messages, présence et notifications. Démonstrations fictives, rien n’est envoyé."
        >
          <Button onClick={() => onReplayGuide('social')}>Revoir le guide</Button>
        </SettingRow>
      </Group>
      <Group title="Réinitialisation">
        <SettingRow
          label="Réinitialiser les paramètres"
          description="Rétablit toutes les préférences d’affichage et de bibliothèque. Le profil, les favoris et les statistiques sont conservés."
        >
          <Button
            variant="danger"
            onClick={() =>
              confirm({
                title: 'Réinitialiser les paramètres ?',
                message: 'Toutes les préférences reviendront à leurs valeurs d’origine.',
                confirmLabel: 'Réinitialiser',
                action: resetPreferences,
              })
            }
          >
            Réinitialiser
          </Button>
        </SettingRow>
      </Group>
      <UninstallSettings confirm={confirm} onNotice={onNotice} />
    </>
  )
}

function UninstallSettings({
  confirm,
  onNotice,
}: {
  confirm: (c: Confirmation) => void
  onNotice: (message: string) => void
}) {
  const [info, setInfo] = useState<{ hasUninstaller: boolean } | null>(null)
  useEffect(() => {
    startupService.uninstallInfo().then(setInfo).catch(() => setInfo(null))
  }, [])

  return (
    <Group title="Désinstallation">
      <SettingRow
        label="Désinstaller le Gaming Hub"
        description={
          !info
            ? 'Disponible dans l’application desktop.'
            : info.hasUninstaller
              ? 'Ferme le Hub et ouvre le désinstalleur de Windows, qui propose aussi de supprimer vos données (bibliothèque, profil, réglages). Vos jeux ne sont jamais touchés.'
              : 'Cette version n’a pas de désinstalleur à côté d’elle (version de développement ou installation .msi) : la page « Applications installées » de Windows s’ouvrira.'
        }
      >
        <Button
          variant="danger"
          disabled={!info}
          onClick={() =>
            confirm({
              title: 'Désinstaller le Gaming Hub ?',
              message: info?.hasUninstaller
                ? 'Le Hub va se fermer et le désinstalleur de Windows s’ouvrir. Cochez la case de suppression des données de l’application pour tout effacer (bibliothèque, profil, réglages). Vos jeux et leurs plateformes ne sont pas concernés.'
                : 'La page « Applications installées » de Windows va s’ouvrir : choisissez-y Gaming Hub › Désinstaller.',
              confirmLabel: 'Désinstaller',
              action: () => startupService.uninstall().catch((error) => onNotice(errorMessage(error))),
            })
          }
        >
          Désinstaller…
        </Button>
      </SettingRow>
    </Group>
  )
}

/* ------------------------------------------------------------------ */

function PrivacySettings({
  onResetStatistics,
  onNotice,
  confirm,
}: Props & { confirm: (c: Confirmation) => void }) {
  const [folder, setFolder] = useState<string | null>(null)
  useEffect(() => {
    settingsService.dataFolder().then(setFolder).catch(() => setFolder(null))
  }, [])

  return (
    <>
      <Group title="Données locales">
        <p className="settings__note">
          Bibliothèque, statistiques, profil et préférences restent sur ce PC. Le Gaming Hub
          n’envoie aucune donnée : il ne contacte le Steam Store que pour lire les fiches de jeux,
          leurs images et leurs annonces officielles.
        </p>
        <SettingRow label="Dossier des données" description={folder ?? 'Indisponible en mode démo.'}>
          <Button
            onClick={() => settingsService.openDataFolder().catch((e) => onNotice(errorMessage(e)))}
            disabled={!folder}
          >
            <FolderIcon /> Ouvrir
          </Button>
        </SettingRow>
        <SettingRow label="Télémétrie" description="Aucune collecte : rien à désactiver.">
          <span className="setting__value">Aucune</span>
        </SettingRow>
      </Group>

      <Group title="Historique et statistiques">
        <SettingRow
          label="Effacer l’historique des sessions"
          description="Supprime la liste des parties lancées depuis le Hub. Le temps de jeu n’est pas modifié."
        >
          <Button
            variant="danger"
            onClick={() =>
              confirm({
                title: 'Effacer l’historique des sessions ?',
                message: 'Cette action est définitive.',
                confirmLabel: 'Effacer',
                action: () =>
                  libraryService
                    .clearActivityHistory()
                    .then(() => onNotice('Historique des sessions effacé.'))
                    .catch((e) => onNotice(errorMessage(e))),
              })
            }
          >
            Effacer
          </Button>
        </SettingRow>
        <SettingRow
          label="Réinitialiser les statistiques du Hub"
          description="Remet à zéro les lancements, le temps chronométré par le Hub et l’historique. Les temps de jeu fournis par Steam et AMD Software reviendront à la prochaine analyse."
        >
          <Button
            variant="danger"
            onClick={() =>
              confirm({
                title: 'Réinitialiser les statistiques ?',
                message: 'Lancements, temps mesuré par le Hub et historique des sessions seront remis à zéro. Cette action est définitive.',
                confirmLabel: 'Réinitialiser',
                action: onResetStatistics,
              })
            }
          >
            Réinitialiser
          </Button>
        </SettingRow>
      </Group>
    </>
  )
}
