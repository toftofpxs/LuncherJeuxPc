import { useEffect, useState } from 'react'
import { getVersion } from '@tauri-apps/api/app'
import { relaunch } from '@tauri-apps/plugin-process'
import { check, type Update } from '@tauri-apps/plugin-updater'
import { isDesktop, libraryService } from '../../services/libraryService'
import { updatePreferences, usePreferences } from '../../settings/store'
import { Button, Group, SettingRow, Toggle } from '../Controls'

const RELEASES_URL = 'https://github.com/toftofpxs/LuncherJeuxPc/releases'

type Status =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'latest'; at: Date }
  | { kind: 'available'; update: Update }
  | { kind: 'installing'; update: Update; progress: number | null }
  | { kind: 'error'; message: string }

const messageOf = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason))

/**
 * Paramètres › Mises à jour du Hub : version installée, recherche d'une
 * nouvelle version publiée sur GitHub, installation (signature vérifiée)
 * puis redémarrage. Les nouvelles versions trouvées automatiquement
 * arrivent aussi dans les notifications.
 */
export function HubUpdateSettings({ onNotice }: { onNotice: (message: string) => void }) {
  const preferences = usePreferences()
  const [version, setVersion] = useState<string | null>(null)
  const [status, setStatus] = useState<Status>({ kind: 'idle' })

  useEffect(() => {
    if (isDesktop) void getVersion().then(setVersion).catch(() => {})
  }, [])

  const search = async () => {
    setStatus({ kind: 'checking' })
    try {
      const update = await check()
      setStatus(update ? { kind: 'available', update } : { kind: 'latest', at: new Date() })
    } catch (reason) {
      setStatus({ kind: 'error', message: messageOf(reason) })
    }
  }

  // Ouverture de la section (depuis une notification, par exemple) : la
  // recherche part tout de suite.
  useEffect(() => {
    if (!isDesktop) return
    let cancelled = false
    check()
      .then((update) => {
        if (!cancelled) setStatus(update ? { kind: 'available', update } : { kind: 'latest', at: new Date() })
      })
      .catch((reason) => {
        if (!cancelled) setStatus({ kind: 'error', message: messageOf(reason) })
      })
    return () => {
      cancelled = true
    }
  }, [])

  const install = async (update: Update) => {
    setStatus({ kind: 'installing', update, progress: null })
    let total = 0
    let received = 0
    try {
      await update.downloadAndInstall((event) => {
        if (event.event === 'Started') total = event.data.contentLength ?? 0
        if (event.event === 'Progress') {
          received += event.data.chunkLength
          if (total) setStatus({ kind: 'installing', update, progress: Math.min(99, Math.round((received / total) * 100)) })
        }
      })
      await relaunch()
    } catch (reason) {
      setStatus({ kind: 'available', update })
      onNotice(`Mise à jour impossible : ${messageOf(reason)}`)
    }
  }

  if (!isDesktop) {
    return (
      <Group>
        <p className="settings__note">Les mises à jour du Hub se gèrent dans l’application desktop.</p>
      </Group>
    )
  }

  return (
    <>
      <Group>
        <SettingRow label="Version installée" description="Les nouvelles versions sont publiées sur GitHub, signées et vérifiées avant installation.">
          <span className="setting__value">{version ?? '…'}</span>
        </SettingRow>
        <SettingRow
          label="Rechercher une mise à jour"
          description={
            status.kind === 'checking'
              ? 'Recherche en cours…'
              : status.kind === 'latest'
                ? `Le Hub est à jour (vérifié à ${status.at.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}).`
                : status.kind === 'error'
                  ? `Recherche impossible : ${status.message}`
                  : status.kind === 'available' || status.kind === 'installing'
                    ? `Version ${status.update.version} disponible.`
                    : undefined
          }
        >
          <Button onClick={() => void search()} disabled={status.kind === 'checking' || status.kind === 'installing'}>
            Rechercher
          </Button>
        </SettingRow>
      </Group>

      {(status.kind === 'available' || status.kind === 'installing') && (
        <Group title={`Nouvelle version · ${status.update.version}`}>
          {status.update.body && <p className="settings__note update-notes">{status.update.body}</p>}
          <SettingRow
            label="Installer la mise à jour"
            description="Quelques secondes : le Hub se ferme, s’installe puis redémarre. Jeux, réglages et clips sont conservés."
          >
            {status.kind === 'installing' ? (
              <span className="setting__value">
                {status.progress === null ? 'Préparation…' : `Téléchargement… ${status.progress} %`}
              </span>
            ) : (
              <Button variant="primary" onClick={() => void install(status.update)}>
                Installer et redémarrer
              </Button>
            )}
          </SettingRow>
          {status.kind === 'installing' && status.progress !== null && (
            <div className="meter" role="progressbar" aria-valuenow={status.progress} aria-valuemin={0} aria-valuemax={100}>
              <span className="meter__fill" style={{ width: `${status.progress}%` }} />
            </div>
          )}
        </Group>
      )}

      <Group title="Automatique">
        <SettingRow
          label="Rechercher automatiquement"
          description="Au démarrage puis toutes les 6 heures. Chaque nouvelle version apparaît dans les notifications."
        >
          <Toggle
            label="Rechercher automatiquement"
            checked={preferences.hubUpdateCheck}
            onChange={(hubUpdateCheck) => updatePreferences({ hubUpdateCheck })}
          />
        </SettingRow>
        <SettingRow label="Toutes les versions" description="Notes de chaque version et installeurs sur GitHub.">
          <Button onClick={() => void libraryService.openExternal(RELEASES_URL).catch((reason) => onNotice(messageOf(reason)))}>Ouvrir GitHub</Button>
        </SettingRow>
      </Group>
    </>
  )
}
