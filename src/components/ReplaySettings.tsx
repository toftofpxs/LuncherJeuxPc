import { useEffect, useState } from 'react'
import { replayService } from '../services/libraryService'
import type { ClipRecord, ReplayConfig, ReplayStatus } from '../types/replay'
import { Button, Group, Segmented, SettingRow, Toggle } from './Controls'
import { FolderIcon } from './Icons'

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error))

const formatBytes = (bytes: number) =>
  bytes >= 1024 ** 3
    ? `${(bytes / 1024 ** 3).toFixed(2).replace('.', ',')} Go`
    : `${Math.round(bytes / 1024 ** 2)} Mo`

const formatMs = (ms: number) =>
  ms >= 1000 ? `${(ms / 1000).toFixed(2).replace('.', ',')} s` : `${Math.round(ms)} ms`

const formatSeconds = (seconds: number) => {
  const rounded = Math.round(seconds)
  return rounded >= 60 ? `${Math.floor(rounded / 60)} min ${String(rounded % 60).padStart(2, '0')}` : `${rounded} s`
}

const STATE_LABELS: Record<ReplayStatus['state'], string> = {
  off: 'Arrêté',
  waiting: 'En attente d’un jeu',
  starting: 'Démarrage de la capture…',
  buffering: 'Enregistrement en continu',
  error: 'Erreur de capture',
  missing: 'FFmpeg requis',
}

const SOURCE_LABELS: Record<ClipRecord['source'], string> = {
  keyboard: 'clavier',
  controller: 'manette',
  app: 'bouton du Hub',
}

const PAD_COMBOS: { value: ReplayConfig['padCombo']; label: string }[] = [
  { value: 'view_rb', label: 'View + RB' },
  { value: 'view_lb', label: 'View + LB' },
  { value: 'l3_r3', label: 'L3 + R3' },
  { value: 'view_menu', label: 'View + Menu' },
  { value: 'off', label: 'Aucune' },
]

/** Nom d'une touche au format attendu par le backend (« Alt+F10 »). */
function keyName(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3)
  if (/^Digit[0-9]$/.test(code)) return code.slice(5)
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code
  const named: Record<string, string> = {
    PrintScreen: 'PrintScreen',
    Pause: 'Pause',
    ScrollLock: 'ScrollLock',
    Insert: 'Insert',
    Delete: 'Delete',
    Home: 'Home',
    End: 'End',
    PageUp: 'PageUp',
    PageDown: 'PageDown',
    Space: 'Space',
  }
  return named[code] ?? null
}

/** Bouton qui enregistre la prochaine combinaison de touches. */
export function HotkeyInput({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [listening, setListening] = useState(false)

  useEffect(() => {
    if (!listening) return
    const capture = (event: KeyboardEvent) => {
      event.preventDefault()
      event.stopPropagation()
      if (event.code === 'Escape') {
        setListening(false)
        return
      }
      if (event.code === 'Backspace') {
        onChange('')
        setListening(false)
        return
      }
      const key = keyName(event.code)
      if (!key) return // modificateur seul : on attend la touche
      const parts = [
        event.ctrlKey && 'Ctrl',
        event.altKey && 'Alt',
        event.shiftKey && 'Shift',
        event.metaKey && 'Win',
        key,
      ].filter(Boolean)
      onChange(parts.join('+'))
      setListening(false)
    }
    // Impr. écran n'émet souvent que « keyup ».
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'PrintScreen') capture(event)
    }
    window.addEventListener('keydown', capture, true)
    window.addEventListener('keyup', onKeyUp, true)
    return () => {
      window.removeEventListener('keydown', capture, true)
      window.removeEventListener('keyup', onKeyUp, true)
    }
  }, [listening, onChange])

  return (
    <button
      type="button"
      className={`button button--secondary replay-hotkey ${listening ? 'is-listening' : ''}`}
      onClick={() => setListening((on) => !on)}
      onBlur={() => setListening(false)}
    >
      {listening ? 'Appuyez sur la combinaison… (Échap : annuler, ⌫ : aucun)' : value || 'Aucun raccourci'}
    </button>
  )
}

export function ReplaySettings({
  onNotice,
  onOpenClips,
}: {
  onNotice: (message: string) => void
  onOpenClips: () => void
}) {
  const [config, setConfig] = useState<ReplayConfig | null>(null)
  const [status, setStatus] = useState<ReplayStatus | null>(null)

  useEffect(() => {
    let alive = true
    const refresh = () =>
      replayService
        .status()
        .then((next) => alive && setStatus(next))
        .catch(() => {})
    void replayService.config().then((next) => alive && setConfig(next))
    void refresh()
    const timer = window.setInterval(refresh, 1000)
    const unlisten = replayService.onStatus(() => void refresh())
    return () => {
      alive = false
      window.clearInterval(timer)
      void unlisten.then((stop) => stop())
    }
  }, [])

  const update = (patch: Partial<ReplayConfig>) => {
    if (!config) return
    const next = { ...config, ...patch }
    setConfig(next)
    replayService
      .setConfig(next)
      .then(setConfig)
      .catch((error) => {
        onNotice(errorMessage(error))
        void replayService.config().then(setConfig)
      })
  }

  if (!config || !status) return <p className="settings__note">Chargement…</p>

  const buffering = status.state === 'buffering'
  const installProgress =
    status.installTotal && status.installTotal > 0
      ? `${Math.round((status.installReceived / status.installTotal) * 100)} %`
      : formatBytes(status.installReceived)

  return (
    <>
      <Group>
        <div className={`replay-status replay-status--${status.state}`}>
          <span className="replay-status__dot" aria-hidden />
          <div className="replay-status__text">
            <strong>{STATE_LABELS[status.state]}</strong>
            {buffering ? (
              <span>
                {formatSeconds(status.bufferedSeconds)} en mémoire ({formatBytes(status.bufferBytes)})
                {status.game ? ` · ${status.game}` : ''}
              </span>
            ) : (
              status.message && <span>{status.message}</span>
            )}
          </div>
          {config.mode === 'manual' && status.state !== 'missing' && (
            <Button onClick={() => void replayService.toggle()}>
              {status.active ? 'Arrêter' : 'Démarrer'}
              {config.toggleHotkey ? ` (${config.toggleHotkey})` : ''}
            </Button>
          )}
          <Button variant="primary" onClick={() => void replayService.saveNow()} disabled={!buffering || status.saving}>
            {status.saving ? 'Enregistrement…' : 'Enregistrer le clip'}
          </Button>
        </div>
        {buffering && status.pipeline && (
          <p className="settings__note">
            {status.pipeline}
            {status.output ? ` · ${status.output}` : ''}
            {status.hardware === false &&
              ' — encodage par le processeur : les FPS du jeu peuvent baisser, vérifiez le pilote AMD.'}
          </p>
        )}
      </Group>

      {(status.state === 'missing' || status.installing || status.installError) && (
        <Group title="FFmpeg">
          <SettingRow
            label="Moteur de capture"
            description="Gaming Hub utilise FFmpeg (gratuit, open source) pour capturer l’écran et piloter l’encodeur matériel AMD. Téléchargement unique d’environ 110 Mo depuis gyan.dev, installé dans le dossier de données du Hub."
          >
            <Button
              variant="primary"
              onClick={() => void replayService.installFfmpeg().catch((e) => onNotice(errorMessage(e)))}
              disabled={status.installing}
            >
              {status.installing ? `Téléchargement… ${installProgress}` : 'Installer FFmpeg'}
            </Button>
          </SettingRow>
          {status.installError && <p className="settings__note is-error">{status.installError}</p>}
        </Group>
      )}

      <Group title="Déclenchement">
        <SettingRow
          label="Démarrage de l’enregistrement"
          description="Manuel : rien ne tourne tant que vous ne l’activez pas (raccourci ci-dessous ou bouton Démarrer). Pendant les jeux : démarre seul quand un jeu de la bibliothèque est lancé. Rien n’est écrit sur le disque avant la sauvegarde d’un clip."
        >
          <Segmented
            label="Démarrage de l’enregistrement"
            value={config.mode}
            onChange={(mode) => update({ mode })}
            options={[
              { value: 'manual', label: 'Manuel' },
              { value: 'auto', label: 'Pendant les jeux' },
              { value: 'always', label: 'Toujours' },
            ]}
          />
        </SettingRow>
        <SettingRow
          label="Raccourci démarrer / arrêter"
          description="Lance ou coupe l’enregistrement en continu, même en jeu. Une notification confirme l’état."
        >
          <HotkeyInput value={config.toggleHotkey} onChange={(toggleHotkey) => update({ toggleHotkey })} />
        </SettingRow>
        <SettingRow label="Durée du clip" description="Les dernières secondes avant l’appui (début calé sur l’image clé précédente, ≤ 1 s de plus).">
          <Segmented
            label="Durée du clip"
            value={String(config.duration) as `${ReplayConfig['duration']}`}
            onChange={(value) => update({ duration: Number(value) as ReplayConfig['duration'] })}
            options={[
              { value: '15', label: '15 s' },
              { value: '30', label: '30 s' },
              { value: '60', label: '1 min' },
              { value: '120', label: '2 min' },
            ]}
          />
        </SettingRow>
        <SettingRow
          label="Raccourci sauvegarder le clip"
          description={
            status.hotkeyError ? (
              <span className="is-error">{status.hotkeyError}</span>
            ) : (
              'Global : fonctionne pendant le jeu. Désactivez l’Instant Replay d’AMD Adrenalin s’il utilise la même combinaison.'
            )
          }
        >
          <HotkeyInput value={config.hotkey} onChange={(hotkey) => update({ hotkey })} />
        </SettingRow>
        <SettingRow
          label="Combinaison manette"
          description={`Lue en arrière-plan (XInput : manettes Xbox, ou PlayStation via Steam Input / DS4Windows). ${status.padConnected ? 'Manette détectée.' : 'Aucune manette XInput détectée.'}`}
        >
          <Segmented label="Combinaison manette" value={config.padCombo} onChange={(padCombo) => update({ padCombo })} options={PAD_COMBOS} />
        </SettingRow>
        <SettingRow label="Notification après sauvegarde" description="Petit encart en haut à droite, sans prendre le focus du jeu, invisible dans les clips.">
          <Toggle label="Notification après sauvegarde" checked={config.notify} onChange={(notify) => update({ notify })} />
        </SettingRow>
      </Group>

      <Group title="Vidéo">
        <SettingRow label="Définition" description="Native : celle de l’écran. Réduire allège le débit et la mémoire (jamais d’agrandissement).">
          <Segmented
            label="Définition"
            value={config.resolution}
            onChange={(resolution) => update({ resolution })}
            options={[
              { value: 'native', label: 'Native' },
              { value: '1080', label: '1080p' },
              { value: '720', label: '720p' },
            ]}
          />
        </SettingRow>
        <SettingRow label="Images par seconde">
          <Segmented
            label="Images par seconde"
            value={String(config.fps) as `${ReplayConfig['fps']}`}
            onChange={(value) => update({ fps: Number(value) as ReplayConfig['fps'] })}
            options={[
              { value: '30', label: '30' },
              { value: '60', label: '60' },
              { value: '120', label: '120' },
            ]}
          />
        </SettingRow>
        <SettingRow label="Qualité" description="Débit adapté à la définition et aux FPS (≈ 35 Mb/s en 1440p60 « Élevée »).">
          <Segmented
            label="Qualité"
            value={config.quality}
            onChange={(quality) => update({ quality })}
            options={[
              { value: 'standard', label: 'Standard' },
              { value: 'high', label: 'Élevée' },
              { value: 'max', label: 'Maximale' },
            ]}
          />
        </SettingRow>
        <SettingRow
          label="Format"
          description="HEVC (recommandé) : encodé entièrement par la carte graphique, sans toucher au processeur, fichiers ~30 % plus légers. H.264 : lu partout, mais sur les Radeon RX 6000 l’image passe par le processeur (≈ 45 i/s en 1440p, charge CPU)."
        >
          <Segmented
            label="Format"
            value={config.codec}
            onChange={(codec) => update({ codec })}
            options={[
              { value: 'h264', label: 'H.264' },
              { value: 'hevc', label: 'HEVC' },
            ]}
          />
        </SettingRow>
        <SettingRow label="Écran capturé" description="1 : écran principal dans la plupart des configurations.">
          <Segmented
            label="Écran capturé"
            value={String(config.monitor)}
            onChange={(value) => update({ monitor: Number(value) })}
            options={[
              { value: '0', label: '1' },
              { value: '1', label: '2' },
              { value: '2', label: '3' },
            ]}
          />
        </SettingRow>
      </Group>

      <Group title="Audio">
        <SettingRow label="Son du jeu" description="Tout ce que joue la sortie audio par défaut de Windows.">
          <Toggle label="Son du jeu" checked={config.desktopAudio} onChange={(desktopAudio) => update({ desktopAudio })} />
        </SettingRow>
        <SettingRow label="Microphone" description="Micro par défaut de Windows, mélangé au son du jeu.">
          <Toggle label="Microphone" checked={config.microphone} onChange={(microphone) => update({ microphone })} />
        </SettingRow>
      </Group>

      <Group title="Dossier des clips">
        <SettingRow label={status.folder} description="Un sous-dossier par jeu." stacked>
          <div className="replay-actions">
            <Button variant="primary" onClick={onOpenClips}>
              Galerie des clips
            </Button>
            <Button onClick={() => void replayService.open().catch((e) => onNotice(errorMessage(e)))}>
              <FolderIcon /> Ouvrir
            </Button>
            <Button
              onClick={() =>
                void replayService.chooseFolder().then((folder) => folder && update({ folder }))
              }
            >
              Changer…
            </Button>
            {config.folder && <Button onClick={() => update({ folder: null })}>Dossier par défaut</Button>}
          </div>
        </SettingRow>
      </Group>

      <Group title="Derniers clips et mesures">
        {status.clips.length === 0 ? (
          <p className="settings__note">
            Aucun clip depuis l’ouverture du Hub. Chaque sauvegarde est chronométrée de l’appui jusqu’au fichier MP4
            complet, puis relue (images clés, durées, synchronisation audio). Historique complet :
            replay-log.jsonl dans le dossier de données.
          </p>
        ) : (
          <ul className="replay-clips">
            {status.clips.map((clip) => (
              <li key={clip.id} className="replay-clip">
                <div className="replay-clip__head">
                  <strong>{clip.fileName}</strong>
                  <Button onClick={() => void replayService.open(clip.path).catch((e) => onNotice(errorMessage(e)))}>Lire</Button>
                </div>
                <span>
                  {formatSeconds(clip.seconds)} · {formatBytes(clip.sizeBytes)} · {SOURCE_LABELS[clip.source]}
                </span>
                <span>
                  Appui → fichier prêt : <strong>{formatMs(clip.timings.pressToReadyMs)}</strong> (prise en compte{' '}
                  {formatMs(clip.timings.pressToStartMs)}, attente de la dernière image {formatMs(clip.timings.tailWaitMs)},
                  assemblage {formatMs(clip.timings.assembleMs)})
                </span>
                <span className={clip.check && !clip.check.ok ? 'is-error' : 'is-muted'}>
                  {clip.checking ? 'Vérification du fichier…' : (clip.check?.summary ?? 'Non vérifié (ffprobe absent)')}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Group>
    </>
  )
}
