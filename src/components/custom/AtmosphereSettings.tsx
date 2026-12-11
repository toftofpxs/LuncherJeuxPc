import { useMemo, useState } from 'react'
import { fallbackGradient, tileImage } from '../../lib/gamePresentation'
import { atmosphereOf, resetAtmosphere, updatePreferences, useAtmospheres, usePreferences } from '../../settings/store'
import type { Preferences } from '../../settings/types'
import type { Game } from '../../types/game'
import type { Confirmation } from '../ConfirmDialog'
import { Button, Group, Segmented, SettingRow, Toggle } from '../Controls'
import { GameAtmosphereDialog } from './GameAtmosphereDialog'

/** Résumé de l'ambiance d'un jeu, pour la liste. */
function summary(game: Game): string {
  const atmosphere = atmosphereOf(game.id)
  if (!atmosphere.enabled) return 'Ambiance désactivée'
  const parts = [
    atmosphere.backgrounds.length ? `${atmosphere.backgrounds.length} fond${atmosphere.backgrounds.length > 1 ? 's' : ''}` : 'Visuel du jeu',
    atmosphere.autoColors ? 'couleurs auto' : atmosphere.accent ? 'couleur choisie' : 'couleurs du thème',
  ]
  return parts.join(' · ')
}

export function AtmosphereSettings({
  games,
  onNotice,
  confirm,
}: {
  games: Game[]
  onNotice: (message: string) => void
  confirm: (c: Confirmation) => void
}) {
  const preferences = usePreferences()
  const atmospheres = useAtmospheres()
  const set = (patch: Partial<Preferences>) => updatePreferences(patch)
  const [editing, setEditing] = useState<Game | null>(null)
  const [showAll, setShowAll] = useState(false)

  // Jeux personnalisés d'abord, puis par nom.
  const sorted = useMemo(
    () =>
      [...games].sort(
        (a, b) => Number(b.id in atmospheres) - Number(a.id in atmospheres) || a.title.localeCompare(b.title, 'fr', { sensitivity: 'base' }),
      ),
    [games, atmospheres],
  )
  const customized = games.filter((game) => game.id in atmospheres).length
  const listed = showAll ? sorted : sorted.slice(0, 12)

  return (
    <>
      <Group>
        <p className="settings__note">
          Quand vous parcourez la bibliothèque, l’interface prend l’univers du jeu sélectionné : son visuel en fond,
          ses couleurs dominantes (extraites automatiquement et mises en cache), avec des transitions progressives d’un jeu à l’autre.
        </p>
        <SettingRow label="Dynamic Game Atmosphere" description="Interrupteur global. Désactivé : fond global, et couleurs du thème pour tous les jeux.">
          <Toggle label="Dynamic Game Atmosphere" checked={preferences.atmosphere} onChange={(atmosphere) => set({ atmosphere })} />
        </SettingRow>
      </Group>

      <Group title="Univers visuel">
        <SettingRow label="Couleurs dynamiques" description="Accent, bordures de sélection, lueurs et dégradés suivent le visuel du jeu.">
          <Toggle label="Couleurs dynamiques" checked={preferences.atmosphereColors} onChange={(atmosphereColors) => set({ atmosphereColors })} />
        </SettingRow>
        <SettingRow label="Fonds dynamiques" description="Le fond change dès qu’une jaquette est sélectionnée. Réglage de la source dans Fonds d’écran.">
          <Toggle
            label="Fonds dynamiques"
            checked={preferences.backdrop === 'artwork' || preferences.backdrop === 'dimmed'}
            onChange={(on) => set({ backdrop: on ? 'artwork' : 'wallpaper' })}
          />
        </SettingRow>
      </Group>

      <Group title="Pendant une partie">
        <SettingRow
          label="Quand un jeu est lancé"
          description={
            preferences.atmosphereWhilePlaying === 'visual'
              ? 'Le visuel du jeu reste affiché dans le Hub.'
              : 'Le Hub revient à son apparence neutre.'
          }
        >
          <Segmented
            label="Quand un jeu est lancé"
            value={preferences.atmosphereWhilePlaying}
            onChange={(atmosphereWhilePlaying) => set({ atmosphereWhilePlaying })}
            options={[
              { value: 'visual', label: 'Garder le visuel' },
              { value: 'off', label: 'Désactiver' },
            ]}
          />
        </SettingRow>
      </Group>

      <Group title={`Ambiance de chaque jeu${customized ? ` · ${customized} personnalisé${customized > 1 ? 's' : ''}` : ''}`}>
        <ul className="atmo-list">
          {listed.map((game) => (
            <li key={game.id}>
              <span className="atmo-list__art" style={{ backgroundImage: [tileImage(game), fallbackGradient(game)].filter(Boolean).join(', ') }} />
              <span className="atmo-list__text">
                <strong>{game.title}</strong>
                <small>{summary(game)}</small>
              </span>
              <Button onClick={() => setEditing(game)}>Personnaliser</Button>
              {game.id in atmospheres && <Button onClick={() => resetAtmosphere(game.id)}>Automatique</Button>}
            </li>
          ))}
        </ul>
        {sorted.length > listed.length && <Button onClick={() => setShowAll(true)}>Afficher les {sorted.length} jeux</Button>}
        {customized > 0 && (
          <Button
            variant="danger"
            onClick={() =>
              confirm({
                title: 'Restaurer toutes les ambiances automatiques ?',
                message: 'Fonds et couleurs choisis jeu par jeu seront oubliés. Les fichiers importés restent dans le Hub.',
                confirmLabel: 'Restaurer',
                action: () => games.forEach((game) => game.id in atmospheres && resetAtmosphere(game.id)),
              })
            }
          >
            Tout restaurer
          </Button>
        )}
      </Group>

      {editing && <GameAtmosphereDialog game={editing} onClose={() => setEditing(null)} onNotice={onNotice} />}
    </>
  )
}
