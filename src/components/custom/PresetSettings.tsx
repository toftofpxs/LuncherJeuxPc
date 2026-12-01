import { useState } from 'react'
import { resolveTheme } from '../../customization/themes'
import { wallpaperPreset } from '../../customization/wallpapers'
import { SOUND_PACKS } from '../../audio/sfx'
import { withViewTransition } from '../../customization/viewTransition'
import { customizationService } from '../../services/customizationService'
import {
  exportCustomization,
  importCustomization,
  presetActions,
  resetCustomization,
  usePreferences,
  usePresets,
} from '../../settings/store'
import { DEFAULT_PREFERENCES, type Preset } from '../../settings/types'
import type { Confirmation } from '../ConfirmDialog'
import { Button, Group, SettingRow } from '../Controls'

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Aperçu d'un preset : fond, panneau et accent de son thème. */
function PresetSwatch({ preset }: { preset: Preset }) {
  const values = { ...DEFAULT_PREFERENCES, ...preset.values }
  const theme = resolveTheme(values)
  const wallpaper = wallpaperPreset(values.wallpaper)
  return (
    <span className="preset-swatch" style={{ background: wallpaper?.background ?? theme.bg }} aria-hidden="true">
      <i style={{ background: theme.surface }} />
      <b style={{ background: values.accent }} />
    </span>
  )
}

function describe(preset: Preset): string {
  const values = { ...DEFAULT_PREFERENCES, ...preset.values }
  return [resolveTheme(values).label, SOUND_PACKS[values.soundPack].label, values.musicEnabled ? 'musique' : 'sans musique'].join(' · ')
}

export function PresetSettings({ confirm, onNotice }: { confirm: (c: Confirmation) => void; onNotice: (message: string) => void }) {
  const presets = usePresets()
  usePreferences()
  const [name, setName] = useState('')
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)

  const create = () => {
    const preset = presetActions.create(name || `Preset ${presets.length + 1}`)
    setName('')
    onNotice(`Preset « ${preset.name} » enregistré.`)
  }

  const exportAll = async () => {
    try {
      const saved = await customizationService.exportConfig(exportCustomization(), 'gaming-hub-personnalisation.json')
      if (saved) onNotice('Configuration exportée.')
    } catch (error) {
      onNotice(errorMessage(error))
    }
  }

  const importAll = async () => {
    try {
      const data = await customizationService.importConfig()
      if (!data) return
      const imported = importCustomization(data)
      onNotice(imported.length ? `Importé : ${imported.join(', ')}.` : 'Rien à importer dans ce fichier.')
    } catch (error) {
      onNotice(errorMessage(error))
    }
  }

  return (
    <>
      <Group title="Mes presets">
        <p className="settings__note">
          Un preset enregistre le thème, les couleurs, le fond, les sons, la musique, les animations et les préférences
          Dynamic Game Atmosphere. Il s’active en un clic.
        </p>
        <ul className="preset-list">
          {presets.map((preset) => (
            <li key={preset.id}>
              <PresetSwatch preset={preset} />
              {renaming?.id === preset.id ? (
                <input
                  className="field preset-list__name"
                  type="text"
                  maxLength={40}
                  aria-label="Nom du preset"
                  value={renaming.name}
                  onChange={(event) => setRenaming({ id: preset.id, name: event.target.value })}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      presetActions.rename(preset.id, renaming.name)
                      setRenaming(null)
                    }
                  }}
                />
              ) : (
                <span className="preset-list__text">
                  <strong>{preset.name}</strong>
                  <small>{describe(preset)}</small>
                </span>
              )}
              <span className="preset-list__actions">
                {renaming?.id === preset.id ? (
                  <Button
                    variant="primary"
                    onClick={() => {
                      presetActions.rename(preset.id, renaming.name)
                      setRenaming(null)
                    }}
                  >
                    OK
                  </Button>
                ) : (
                  <>
                    <Button
                      variant="primary"
                      onClick={() => {
                        withViewTransition(() => presetActions.apply(preset.id))
                        onNotice(`Preset « ${preset.name} » activé.`)
                      }}
                    >
                      Activer
                    </Button>
                    <Button onClick={() => setRenaming({ id: preset.id, name: preset.name })}>Renommer</Button>
                    <Button
                      onClick={() =>
                        confirm({
                          title: `Mettre à jour « ${preset.name} » ?`,
                          message: 'Le preset prendra la configuration actuelle (thème, fonds, sons, animations, ambiance).',
                          confirmLabel: 'Mettre à jour',
                          action: () => presetActions.overwrite(preset.id),
                        })
                      }
                    >
                      Modifier
                    </Button>
                    <Button
                      variant="danger"
                      onClick={() =>
                        confirm({
                          title: `Supprimer « ${preset.name} » ?`,
                          message: 'La configuration actuelle n’est pas modifiée.',
                          confirmLabel: 'Supprimer',
                          action: () => presetActions.remove(preset.id),
                        })
                      }
                    >
                      Supprimer
                    </Button>
                  </>
                )}
              </span>
            </li>
          ))}
        </ul>
        <SettingRow label="Enregistrer la configuration actuelle" stacked>
          <div className="preset-create">
            <input
              className="field"
              type="text"
              maxLength={40}
              placeholder="Nom du preset (ex. Soirée course)"
              value={name}
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => event.key === 'Enter' && create()}
            />
            <Button variant="primary" onClick={create}>
              Créer le preset
            </Button>
          </div>
        </SettingRow>
      </Group>

      <Group title="Sauvegarde">
        <SettingRow label="Exporter la configuration" description="Fichier .json : personnalisation, profil, ambiances de chaque jeu et presets.">
          <Button onClick={() => void exportAll()}>Exporter…</Button>
        </SettingRow>
        <SettingRow label="Importer une configuration" description="Applique un fichier exporté depuis le Gaming Hub. Les presets existants sont conservés.">
          <Button onClick={() => void importAll()}>Importer…</Button>
        </SettingRow>
        <SettingRow label="Réinitialiser la personnalisation" description="Thème, couleurs, fonds, sons, animations et ambiances par jeu reviennent à l’origine. Profil, presets et bibliothèque sont conservés.">
          <Button
            variant="danger"
            onClick={() =>
              confirm({
                title: 'Réinitialiser la personnalisation ?',
                message: 'Thème, couleurs, fonds, sons, animations et ambiances de chaque jeu reviendront à leurs valeurs d’origine.',
                confirmLabel: 'Réinitialiser',
                action: resetCustomization,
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
