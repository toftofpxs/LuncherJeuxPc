import { playSfx, SFX_LABELS, SOUND_PACKS, type SfxEvent } from '../../audio/sfx'
import { updatePreferences, usePreferences } from '../../settings/store'
import { DEFAULT_PREFERENCES, type Preferences, type SoundPackId } from '../../settings/types'
import type { Confirmation } from '../ConfirmDialog'
import { Button, Group, SettingRow, Slider, Toggle } from '../Controls'
import { PlayIcon } from '../Icons'

const PREVIEW_ORDER: SfxEvent[] = ['move', 'tab', 'select', 'click', 'confirm', 'back', 'open', 'close', 'toggleOn', 'toggleOff', 'launch', 'notify', 'edge', 'quit']

export function AudioSettings({ confirm }: { confirm: (c: Confirmation) => void }) {
  const preferences = usePreferences()
  const set = (patch: Partial<Preferences>) => updatePreferences(patch)

  return (
    <>
      <Group title="Activation">
        <SettingRow label="Sons d’interface" description="Navigation, validation, retour, menus, lancement d’un jeu, notifications.">
          <Toggle label="Sons d’interface" checked={preferences.sfxEnabled} onChange={(sfxEnabled) => set({ sfxEnabled })} />
        </SettingRow>
      </Group>

      <Group title="Volumes">
        <SettingRow label="Volume général">
          <Slider label="Volume général" value={preferences.masterVolume} onChange={(masterVolume) => set({ masterVolume })} />
        </SettingRow>
        <SettingRow label="Effets sonores">
          <Slider label="Volume des effets" value={preferences.sfxVolume} onChange={(sfxVolume) => set({ sfxVolume })} />
        </SettingRow>
      </Group>

      <Group title="Pack sonore">
        <div className="pack-grid" role="radiogroup" aria-label="Pack sonore">
          {(Object.keys(SOUND_PACKS) as SoundPackId[]).map((id) => {
            const pack = SOUND_PACKS[id]
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={preferences.soundPack === id}
                data-sound="none"
                className={`pack-card ${preferences.soundPack === id ? 'is-selected' : ''}`}
                onClick={() => {
                  set({ soundPack: id })
                  playSfx('confirm', { force: true, pack: id })
                }}
              >
                <strong>{pack.label}</strong>
                <small>{pack.description}</small>
              </button>
            )
          })}
        </div>
      </Group>

      <Group title="Écouter chaque son">
        <ul className="sfx-list">
          {PREVIEW_ORDER.map((event) => (
            <li key={event}>
              <button type="button" className="sfx-list__play" data-sound="none" onClick={() => playSfx(event, { force: true })}>
                <PlayIcon />
                <span>{SFX_LABELS[event]}</span>
              </button>
            </li>
          ))}
        </ul>
      </Group>

      <Group>
        <Button
          onClick={() =>
            confirm({
              title: 'Réinitialiser les paramètres audio ?',
              message: 'Activation, volumes et pack sonore reviendront à leurs valeurs d’origine.',
              confirmLabel: 'Réinitialiser',
              action: () =>
                set({
                  sfxEnabled: DEFAULT_PREFERENCES.sfxEnabled,
                  masterVolume: DEFAULT_PREFERENCES.masterVolume,
                  sfxVolume: DEFAULT_PREFERENCES.sfxVolume,
                  soundPack: DEFAULT_PREFERENCES.soundPack,
                }),
            })
          }
        >
          Réinitialiser l’audio
        </Button>
      </Group>
    </>
  )
}
