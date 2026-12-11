import { useEffect, useState } from 'react'
import { backgroundChoices, steamAppIdOf } from '../../customization/atmosphere'
import { visualOf, WALLPAPERS } from '../../customization/wallpapers'
import { customizationService, isVideo } from '../../services/customizationService'
import { storeService } from '../../services/storeService'
import { atmosphereOf, resetAtmosphere, updateAtmosphere, useAtmospheres, usePreferences } from '../../settings/store'
import { ACCENTS } from '../../settings/types'
import type { Game } from '../../types/game'
import { Button, ColorField, Group, SettingRow, Toggle } from '../Controls'
import { Modal } from './Modal'

const fileName = (path: string) => path.split(/[\\/]/).pop()?.replace(/-\d+(\.\w+)$/, '$1') ?? path

/** Captures d'écran Steam du jeu (1920 × 1080), lues dans sa fiche du Store. */
function useScreenshots(appId: string | null): string[] {
  const [result, setResult] = useState<{ appId: string; urls: string[] } | null>(null)
  useEffect(() => {
    if (!appId || storeService.demo) return
    const controller = new AbortController()
    storeService
      .details(`steam:${appId}`, controller.signal)
      .then((details) => setResult({ appId, urls: details.game.screenshots }))
      .catch(() => {})
    return () => controller.abort()
  }, [appId])
  return result?.appId === appId ? result.urls : []
}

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

/** Personnaliser l'ambiance d'un jeu : fonds et couleur. */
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

  const screenshots = useScreenshots(steamAppIdOf(game))
  const artworks = [...new Set([...backgroundChoices(game), ...screenshots])]
  // Fonds déjà choisis absents des listes (fichier importé, capture d'une
  // fiche qui n'a pas pu être relue) : toujours visibles pour être décochés.
  const imported = atmosphere.backgrounds.filter((source) => !source.startsWith('preset:') && !artworks.includes(source))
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
          <SettingRow label="Dynamic Game Atmosphere pour ce jeu" description="Désactivé : ce jeu garde l’apparence globale.">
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
                label={screenshots.includes(source) ? `Capture ${screenshots.indexOf(source) + 1}` : `Visuel du jeu ${index + 1}`}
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
