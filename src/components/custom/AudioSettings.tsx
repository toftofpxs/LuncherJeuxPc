import { AMBIENCES } from '../../audio/music'
import { playSfx, SFX_LABELS, SOUND_PACKS, type SfxEvent } from '../../audio/sfx'
import { PACK_MUSIC } from '../../audio/useAudio'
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
        <SettingRow label="Musique d’ambiance" description="Musique discrète de l’interface, remplacée par l’ambiance du jeu sélectionné si elle est active. Coupée pendant une partie (voir Dynamic Game Atmosphere).">
          <Toggle label="Musique d’ambiance" checked={preferences.musicEnabled} onChange={(musicEnabled) => set({ musicEnabled })} />
        </SettingRow>
      </Group>

      <Group title="Volumes">
        <SettingRow label="Volume général">
          <Slider label="Volume général" value={preferences.masterVolume} onChange={(masterVolume) => set({ masterVolume })} />
        </SettingRow>
        <SettingRow label="Effets sonores">
          <Slider label="Volume des effets" value={preferences.sfxVolume} onChange={(sfxVolume) => set({ sfxVolume })} />
        </SettingRow>
        <SettingRow label="Musique">
          <Slider label="Volume de la musique" value={preferences.musicVolume} onChange={(musicVolume) => set({ musicVolume })} />
        </SettingRow>
        <SettingRow label="Ambiances des jeux">
          <Slider label="Volume des ambiances" value={preferences.ambienceVolume} onChange={(ambienceVolume) => set({ ambienceVolume })} />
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
                <small className="pack-card__music">Musique : {AMBIENCES[PACK_MUSIC[id]].label}</small>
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
                  musicEnabled: DEFAULT_PREFERENCES.musicEnabled,
                  masterVolume: DEFAULT_PREFERENCES.masterVolume,
                  sfxVolume: DEFAULT_PREFERENCES.sfxVolume,
                  musicVolume: DEFAULT_PREFERENCES.musicVolume,
                  ambienceVolume: DEFAULT_PREFERENCES.ambienceVolume,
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
