import { useState } from 'react'
import { usePolling } from '../../hooks/usePolling'
import { errorMessage } from '../../lib/quickMenuFormat'
import { quickMenuService } from '../../services/quickMenuService'
import { usePreferences } from '../../settings/store'
import type { PadDevice } from '../../types/quickMenu'
import { ActionButton, Card, Empty, VolumeSlider, type SectionProps } from './QuickMenuParts'
import {
  BluetoothIcon,
  BoltIcon,
  FullscreenIcon,
  GamepadIcon,
  KeyboardIcon,
  SlidersIcon,
  VolumeIcon,
} from './QuickMenuIcons'

const CONNECTIONS: Record<PadDevice['connection'], string> = {
  usb: 'Filaire',
  bluetooth: 'Bluetooth',
  wireless: 'Sans fil',
  unknown: 'Connexion inconnue',
}

function battery(device: PadDevice): string | null {
  if (device.batteryPercent != null) return `${device.batteryPercent} %${device.charging ? ' · en charge' : ''}`
  if (device.batteryLevel) return `Batterie : ${device.batteryLevel}`
  return null
}

/** Volumes, plein écran, mode performances, manettes, raccourcis. */
export function QuickMenuSettings({ active, games, context, notify }: SectionProps) {
  const preferences = usePreferences()
  const running = context?.games.find((game) => game.wasForeground) ?? context?.games[0] ?? null
  const runningTitle = running ? games.find((game) => game.id === running.id)?.title : null
  const audio = usePolling(() => quickMenuService.audio(running?.id ?? null, null), 2000, active, running?.id ?? '')
  const power = usePolling(() => quickMenuService.power(), 5000, active)
  const devices = usePolling(() => quickMenuService.devices(), 2000, active)
  const config = usePolling(() => quickMenuService.config(), 10000, active)
  const [pending, setPending] = useState<Record<string, number>>({})
  const [fullscreen, setFullscreen] = useState<boolean | null>(null)

  const setVolume = async (target: 'master' | 'game', change: { volume?: number; muted?: boolean }) => {
    if (change.volume != null) setPending((current) => ({ ...current, [target]: change.volume! * 100 }))
    try {
      await quickMenuService.setVolume(target, change, { gameId: running?.id ?? null })
    } catch (error) {
      notify(errorMessage(error))
    }
    await audio.refresh()
    setPending((current) => {
      const next = { ...current }
      delete next[target]
      return next
    })
  }

  const master = audio.data?.master
  const gameLevel = audio.data?.game
  const hubFullscreen = fullscreen ?? preferences.fullscreen

  return (
    <div className="qm-section qm-settings">
      <Card title="Son" icon={<VolumeIcon />}>
        {master ? (
          <div className="qm-setting">
            <span className="qm-setting__label">Volume général</span>
            <div className="qm-volume">
              <button
                type="button"
                className={`qm-round qm-round--small ${master.muted ? 'is-on' : ''}`}
                aria-label={master.muted ? 'Rétablir le son' : 'Couper le son'}
                aria-pressed={master.muted}
                onClick={() => void setVolume('master', { muted: !master.muted })}
              >
                <VolumeIcon muted={master.muted} />
              </button>
              <VolumeSlider
                label="Volume général"
                value={pending.master ?? master.volume * 100}
                onChange={(value) => void setVolume('master', { volume: value / 100 })}
              />
              <span className="qm-volume__value">{Math.round(pending.master ?? master.volume * 100)}</span>
            </div>
          </div>
        ) : (
          <Empty title="Sortie audio indisponible" />
        )}
        {running && (
          <div className="qm-setting">
            <span className="qm-setting__label">Volume du jeu{runningTitle ? ` · ${runningTitle}` : ''}</span>
            {gameLevel ? (
              <div className="qm-volume">
                <button
                  type="button"
                  className={`qm-round qm-round--small ${gameLevel.muted ? 'is-on' : ''}`}
                  aria-label={gameLevel.muted ? 'Rétablir le son du jeu' : 'Couper le son du jeu'}
                  aria-pressed={gameLevel.muted}
                  onClick={() => void setVolume('game', { muted: !gameLevel.muted })}
                >
                  <VolumeIcon muted={gameLevel.muted} />
                </button>
                <VolumeSlider
                  label="Volume du jeu"
                  value={pending.game ?? gameLevel.volume * 100}
                  onChange={(value) => void setVolume('game', { volume: value / 100 })}
                />
                <span className="qm-volume__value">{Math.round(pending.game ?? gameLevel.volume * 100)}</span>
              </div>
            ) : (
              <span className="qm-hint">Le jeu n’a pas (encore) de session dans le mélangeur de volume de Windows.</span>
            )}
          </div>
        )}
      </Card>

      <Card title="Manettes" icon={<GamepadIcon />}>
        {(devices.data ?? []).length === 0 ? (
          <Empty title="Aucune manette détectée">Branchez une manette ou appairez-la en Bluetooth.</Empty>
        ) : (
          <ul className="qm-list">
            {(devices.data ?? []).map((device, index) => (
              <li key={`${device.name}-${index}`} className="qm-list__item">
                <span className={`qm-pad-kind qm-pad-kind--${device.kind}`}>{device.kind === 'xbox' ? 'Xbox' : 'PS'}</span>
                <span className="qm-list__main">{device.name}</span>
                <span className="qm-list__meta">
                  {[CONNECTIONS[device.connection], battery(device)].filter(Boolean).join(' · ')}
                </span>
              </li>
            ))}
          </ul>
        )}
        <button
          type="button"
          className="qm-link"
          onClick={() => void quickMenuService.openSystem('bluetooth').catch((error) => notify(errorMessage(error)))}
        >
          <BluetoothIcon /> Connecter une manette
        </button>
      </Card>

      <div className="qm-actions qm-actions--grid">
        <ActionButton
          icon={<BoltIcon />}
          label={power.data?.performance ? 'Mode performances : activé' : 'Mode performances'}
          pressed={power.data?.performance}
          variant={power.data?.performance ? 'accent' : 'default'}
          disabled={!power.data?.available}
          primary
          onClick={async () => {
            try {
              await quickMenuService.setPower(!power.data?.performance)
              await power.refresh()
            } catch (error) {
              notify(errorMessage(error))
            }
          }}
        />
        <ActionButton
          icon={<FullscreenIcon />}
          label={hubFullscreen ? 'Hub en plein écran' : 'Hub en fenêtre'}
          pressed={hubFullscreen}
          onClick={async () => {
            setFullscreen(!hubFullscreen)
            await quickMenuService.hub('fullscreen')
          }}
        />
        <ActionButton
          icon={<KeyboardIcon />}
          label="Raccourcis du menu"
          onClick={() => void quickMenuService.hub('settings', { section: 'quickmenu' })}
        />
        <ActionButton
          icon={<SlidersIcon />}
          label="Tous les paramètres"
          onClick={() => void quickMenuService.hub('settings')}
        />
        {power.data && !power.data.available && power.data.detail && (
          <p className="qm-hint qm-actions__note">Mode performances : {power.data.detail}</p>
        )}
        {config.data && (
          <p className="qm-hint qm-actions__note">
            Ouverture : {config.data.hotkey || 'aucun raccourci clavier'}
            {config.data.guideButton ? ' · touche Xbox' : ''}
            {config.data.psButton ? ' · touche PS' : ''}
          </p>
        )}
      </div>
    </div>
  )
}
