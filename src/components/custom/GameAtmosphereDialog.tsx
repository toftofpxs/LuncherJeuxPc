import { useEffect, useState } from 'react'
import { AMBIENCES, AMBIENCE_IDS, isAmbienceId } from '../../audio/music'
import { gameSoundTarget, previewAmbience } from '../../audio/useAudio'
import { gainOf } from '../../audio/engine'
import { artworkSources, autoAmbience } from '../../customization/atmosphere'
import { visualOf, WALLPAPERS } from '../../customization/wallpapers'
import { customizationService, isLocalFile, isVideo } from '../../services/customizationService'
import { atmosphereOf, resetAtmosphere, updateAtmosphere, useAtmospheres, usePreferences } from '../../settings/store'
import { ACCENTS } from '../../settings/types'
import type { Game } from '../../types/game'
import { Button, ColorField, Group, SettingRow, Slider, Toggle } from '../Controls'
import { Modal } from './Modal'

const fileName = (path: string) => path.split(/[\\/]/).pop()?.replace(/-\d+(\.\w+)$/, '$1') ?? path

/** Vignette d'un fond (visuel du jeu, preset ou fichier importé). */
export function BackgroundThumb({ source, selected, onClick, label }: { source: string; selected: boolean; onClick: () => void; label: string }) {
  const visual = visualOf(source)
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={selected}
      aria-label={label}
      title={label}
      className={`bg-thumb ${selected ? 'is-selected' : ''}`}
      onClick={onClick}
    >
      {visual?.video ? (
        <video className="bg-thumb__media" src={visual.video} muted preload="metadata" />
      ) : (
        <span className="bg-thumb__media" style={{ background: visual?.background, backgroundSize: 'cover', backgroundPosition: 'center' }} />
      )}
      {isVideo(source) && <span className="bg-thumb__badge">Vidéo</span>}
    </button>
  )
}

/** Personnaliser l'ambiance d'un jeu : fonds, couleur, ambiance sonore. */
export function GameAtmosphereDialog({
  game,
  onClose,
  onNotice,
}: {
  game: Game
  onClose: () => void
  onNotice: (message: string) => void
}) {
  useAtmospheres()
  const preferences = usePreferences()
  const atmosphere = atmosphereOf(game.id)
  const set = (patch: Parameters<typeof updateAtmosphere>[1]) => updateAtmosphere(game.id, patch)
  const [previewing, setPreviewing] = useState(false)

  // Fermeture : l'écoute s'arrête et l'ambiance normale reprend.
  useEffect(() => () => previewAmbience(null), [])

  const artworks = artworkSources(game)
  const imported = atmosphere.backgrounds.filter((source) => isLocalFile(source) && !artworks.includes(source))
  const toggleBackground = (source: string) => {
    const selected = atmosphere.backgrounds.includes(source)
    set({ backgrounds: selected ? atmosphere.backgrounds.filter((s) => s !== source) : [...atmosphere.backgrounds, source] })
  }

  const run = async (task: () => Promise<unknown>) => {
    try {
      await task()
    } catch (error) {
      onNotice(error instanceof Error ? error.message : String(error))
    }
  }

  const importBackground = () =>
    run(async () => {
      const path = await customizationService.importMedia('wallpaper', `Fond pour ${game.title}`)
      if (path) set({ backgrounds: [...atmosphere.backgrounds, path] })
    })

  const importSound = () =>
    run(async () => {
      const path = await customizationService.importMedia('audio', `Ambiance pour ${game.title}`)
      if (path) set({ sound: path, soundEnabled: true })
    })

  const togglePreview = () => {
    if (previewing) {
      previewAmbience(null)
      setPreviewing(false)
      return
    }
    const level = gainOf(preferences.ambienceVolume || 50) * gainOf(atmosphere.soundVolume)
    previewAmbience(gameSoundTarget(game, atmosphere.sound === 'none' ? 'auto' : atmosphere.sound, level))
    setPreviewing(true)
  }

  const auto = AMBIENCES[autoAmbience(game)].label
  const soundIsFile = atmosphere.sound !== 'auto' && atmosphere.sound !== 'none' && !isAmbienceId(atmosphere.sound)
  const soundOptions = [
    { value: 'auto', label: `Automatique (${auto})` },
    { value: 'none', label: 'Aucune' },
    ...AMBIENCE_IDS.map((id) => ({ value: id, label: AMBIENCES[id].label })),
    ...(soundIsFile ? [{ value: atmosphere.sound, label: `Fichier : ${fileName(atmosphere.sound)}` }] : []),
  ]

  return (
    <Modal title={`Ambiance · ${game.title}`} onClose={onClose} wide className="atmo-dialog">
      {!preferences.atmosphere && (
        <p className="settings__note is-warning">
          Dynamic Game Atmosphere est désactivé pour tous les jeux (Paramètres › Dynamic Game Atmosphere). Ces réglages
          s’appliqueront quand il sera réactivé.
        </p>
      )}
      <div className="atmo-dialog__body">
        <Group>
          <SettingRow label="Dynamic Game Atmosphere pour ce jeu" description="Désactivé : ce jeu garde l’apparence et la musique globales.">
            <Toggle label="Ambiance de ce jeu" checked={atmosphere.enabled} onChange={(enabled) => set({ enabled })} />
          </SettingRow>
        </Group>

        <Group title="Fonds">
          <p className="settings__note">
            Aucun fond coché : le visuel du jeu. Plusieurs fonds cochés : choisissez s’ils alternent toutes les 20 s.
          </p>
          <div className="bg-grid" role="group" aria-label="Fonds du jeu">
            {artworks.map((source, index) => (
              <BackgroundThumb
                key={source}
                source={source}
                label={`Visuel du jeu ${index + 1}`}
                selected={atmosphere.backgrounds.includes(source)}
                onClick={() => toggleBackground(source)}
              />
            ))}
            {imported.map((source) => (
              <BackgroundThumb key={source} source={source} label={fileName(source)} selected onClick={() => toggleBackground(source)} />
            ))}
            {WALLPAPERS.map((wallpaper) => (
              <BackgroundThumb
                key={wallpaper.id}
                source={`preset:${wallpaper.id}`}
                label={wallpaper.name}
                selected={atmosphere.backgrounds.includes(`preset:${wallpaper.id}`)}
                onClick={() => toggleBackground(`preset:${wallpaper.id}`)}
              />
            ))}
          </div>
          <SettingRow label="Importer un fond" description="Image, GIF ou vidéo courte (MP4, WEBM). Le fichier est copié dans le Hub.">
            <Button onClick={() => void importBackground()}>Importer…</Button>
            {atmosphere.backgrounds.length > 0 && <Button onClick={() => set({ backgrounds: [] })}>Visuel du jeu</Button>}
          </SettingRow>
          {atmosphere.backgrounds.length > 1 && (
            <SettingRow label="Alterner les fonds">
              <Toggle label="Alterner les fonds" checked={atmosphere.rotate} onChange={(rotate) => set({ rotate })} />
            </SettingRow>
          )}
        </Group>

        <Group title="Couleurs">
          <SettingRow label="Couleurs automatiques" description="Tirées du fond affiché (couleurs dominantes, mises en cache).">
            <Toggle label="Couleurs automatiques" checked={atmosphere.autoColors} onChange={(autoColors) => set({ autoColors })} />
          </SettingRow>
          {!atmosphere.autoColors && (
            <SettingRow label="Couleur d’accentuation du jeu" description="Vide : la couleur de votre thème." stacked>
              <ColorField label="Couleur du jeu" value={atmosphere.accent} onChange={(accent) => set({ accent })} swatches={ACCENTS} emptyLabel="Thème" />
            </SettingRow>
          )}
        </Group>

        <Group title="Ambiance sonore">
          <SettingRow label="Ambiance sonore de ce jeu">
            <Toggle label="Ambiance sonore de ce jeu" checked={atmosphere.soundEnabled} onChange={(soundEnabled) => set({ soundEnabled })} />
          </SettingRow>
          <SettingRow label="Ambiance" description="Compositions originales générées par le Hub, ou votre propre fichier libre de droits." stacked>
            <div className="choice-chips" role="radiogroup" aria-label="Ambiance">
              {soundOptions.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={atmosphere.sound === option.value}
                  className={`choice-chip ${atmosphere.sound === option.value ? 'is-selected' : ''}`}
                  onClick={() => set({ sound: option.value })}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </SettingRow>
          <SettingRow label="Volume de l’ambiance">
            <Slider label="Volume de l’ambiance" value={atmosphere.soundVolume} onChange={(soundVolume) => set({ soundVolume })} />
          </SettingRow>
          <SettingRow label="Écouter, importer">
            <Button onClick={togglePreview} disabled={atmosphere.sound === 'none'}>
              {previewing ? 'Arrêter l’écoute' : 'Écouter'}
            </Button>
            <Button onClick={() => void importSound()}>Importer un fichier audio…</Button>
          </SettingRow>
        </Group>
      </div>

      <div className="dialog__actions">
        <Button
          onClick={() => {
            resetAtmosphere(game.id)
            onNotice('Ambiance automatique rétablie.')
          }}
        >
          Restaurer les paramètres automatiques
        </Button>
        <Button variant="primary" onClick={onClose}>
          Terminé
        </Button>
      </div>
    </Modal>
  )
}
