import { useEffect, useState } from 'react'
import type { Confirmation } from '../ConfirmDialog'
import { WALLPAPER_CATEGORIES, WALLPAPERS, type WallpaperCategory } from '../../customization/wallpapers'
import { customizationService, isLocalFile } from '../../services/customizationService'
import { updatePreferences, usePreferences } from '../../settings/store'
import type { Preferences } from '../../settings/types'
import { Button, Group, Segmented, SettingRow, Slider, Toggle } from '../Controls'
import { BackgroundThumb } from './GameAtmosphereDialog'

export function WallpaperSettings({
  onNotice,
  confirm,
}: {
  onNotice: (message: string) => void
  confirm: (c: Confirmation) => void
}) {
  const preferences = usePreferences()
  const set = (patch: Partial<Preferences>) => updatePreferences(patch)
  const backdrop = preferences.backdrop === 'dimmed' ? 'artwork' : preferences.backdrop
  // Fonds déjà importés (dossier « wallpapers » du Hub).
  const [imported, setImported] = useState<string[]>([])
  const [version, setVersion] = useState(0)
  useEffect(() => {
    customizationService.listMedia('wallpaper').then(setImported).catch(() => setImported([]))
  }, [version])

  const fail = (error: unknown) => onNotice(error instanceof Error ? error.message : String(error))

  const importWallpaper = async () => {
    try {
      const path = await customizationService.importMedia('wallpaper', 'Choisir un fond d’écran')
      if (!path) return
      set({ wallpaper: path, backdrop: backdrop === 'solid' ? 'wallpaper' : backdrop })
      setVersion((n) => n + 1)
    } catch (error) {
      fail(error)
    }
  }

  const removeImported = (path: string) =>
    confirm({
      title: 'Supprimer ce fond importé ?',
      message: 'La copie gardée par le Hub est supprimée. Le fichier d’origine sur votre PC n’est pas touché.',
      confirmLabel: 'Supprimer',
      action: () =>
        customizationService
          .deleteMedia(path)
          .then(() => {
            if (preferences.wallpaper === path) set({ wallpaper: '' })
            setVersion((n) => n + 1)
          })
          .catch(fail),
    })

  const choose = (wallpaper: string) => set({ wallpaper })

  return (
    <>
      <Group title="Fond de l’accueil">
        <SettingRow
          label="Source"
          description={
            backdrop === 'artwork'
              ? 'Le fond suit le jeu sélectionné (Dynamic Game Atmosphere). Le fond global s’affiche quand l’ambiance est désactivée.'
              : backdrop === 'wallpaper'
                ? 'Le fond global reste affiché quel que soit le jeu ; les couleurs peuvent toujours suivre le jeu.'
                : 'Fond uni aux couleurs du thème.'
          }
        >
          <Segmented
            label="Source du fond"
            value={backdrop}
            onChange={(value) => set({ backdrop: value })}
            options={[
              { value: 'artwork', label: 'Jeu sélectionné' },
              { value: 'wallpaper', label: 'Fond global' },
              { value: 'solid', label: 'Uni' },
            ]}
          />
        </SettingRow>
      </Group>

      <Group title="Fond global">
        <div className="bg-grid" role="radiogroup" aria-label="Fond global">
          <button
            type="button"
            role="radio"
            aria-checked={!preferences.wallpaper}
            className={`bg-thumb bg-thumb--none ${!preferences.wallpaper ? 'is-selected' : ''}`}
            onClick={() => choose('')}
          >
            Thème
          </button>
          {imported.map((path, index) => (
            <BackgroundThumb
              key={path}
              source={path}
              label={`Fond importé ${index + 1}`}
              selected={preferences.wallpaper === path}
              onClick={() => choose(path)}
            />
          ))}
        </div>
        {(Object.keys(WALLPAPER_CATEGORIES) as WallpaperCategory[]).map((category) => (
          <div key={category} className="bg-category">
            <h4 className="bg-category__title">{WALLPAPER_CATEGORIES[category]}</h4>
            <div className="bg-grid" role="radiogroup" aria-label={WALLPAPER_CATEGORIES[category]}>
              {WALLPAPERS.filter((wallpaper) => wallpaper.category === category).map((wallpaper) => (
                <BackgroundThumb
                  key={wallpaper.id}
                  source={`preset:${wallpaper.id}`}
                  label={`${wallpaper.name}${wallpaper.animated ? ' (animé)' : ''}`}
                  selected={preferences.wallpaper === `preset:${wallpaper.id}`}
                  onClick={() => choose(`preset:${wallpaper.id}`)}
                />
              ))}
            </div>
          </div>
        ))}
        <SettingRow label="Importer depuis le PC" description="Image, GIF animé ou vidéo courte (MP4, WEBM). Copié dans le dossier du Hub : il reste disponible même si l’original est déplacé.">
          <Button onClick={() => void importWallpaper()}>Importer…</Button>
          {isLocalFile(preferences.wallpaper) && (
            <Button variant="danger" onClick={() => removeImported(preferences.wallpaper)}>
              Supprimer le fond sélectionné
            </Button>
          )}
        </SettingRow>
        <p className="settings__note">Un fond différent par jeu se règle dans le menu « ⋯ » du jeu › Personnaliser l’ambiance.</p>
      </Group>

      <Group title="Réglages du fond">
        <SettingRow label="Flou">
          <Slider label="Flou du fond" value={preferences.wallpaperBlur} onChange={(wallpaperBlur) => set({ wallpaperBlur })} />
        </SettingRow>
        <SettingRow label="Luminosité">
          <Slider label="Luminosité du fond" min={30} max={130} value={preferences.wallpaperBrightness} onChange={(wallpaperBrightness) => set({ wallpaperBrightness })} />
        </SettingRow>
        <SettingRow label="Opacité">
          <Slider label="Opacité du fond" min={10} value={preferences.wallpaperOpacity} onChange={(wallpaperOpacity) => set({ wallpaperOpacity })} />
        </SettingRow>
        <SettingRow label="Dégradé de lisibilité" description="Assombrit les bords derrière le texte et les menus.">
          <Toggle label="Dégradé de lisibilité" checked={preferences.wallpaperGradient} onChange={(wallpaperGradient) => set({ wallpaperGradient })} />
        </SettingRow>
        <SettingRow label="Fonds animés et profondeur" description="Mouvement lent des fonds, léger effet de profondeur au changement de jeu. Suit le réglage des animations.">
          <Toggle label="Fonds animés" checked={preferences.wallpaperMotion} onChange={(wallpaperMotion) => set({ wallpaperMotion })} />
        </SettingRow>
        <SettingRow label="Revenir au fond par défaut" description="Visuel du jeu sélectionné, sans flou, luminosité et opacité d’origine.">
          <Button
            onClick={() =>
              set({
                backdrop: 'artwork',
                wallpaper: '',
                wallpaperBlur: 0,
                wallpaperBrightness: 100,
                wallpaperOpacity: 100,
                wallpaperGradient: true,
                wallpaperMotion: true,
              })
            }
          >
            Rétablir
          </Button>
        </SettingRow>
      </Group>
    </>
  )
}
