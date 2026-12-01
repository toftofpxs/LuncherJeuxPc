import { updatePreferences, usePreferences } from '../../settings/store'
import type { Preferences } from '../../settings/types'
import { Group, Segmented, SettingRow, Toggle } from '../Controls'

export function AnimationSettings() {
  const preferences = usePreferences()
  const set = (patch: Partial<Preferences>) => updatePreferences(patch)

  return (
    <>
      <Group title="Niveau d’animation">
        <SettingRow
          label="Animations"
          description={
            preferences.motion === 'full'
              ? 'Complètes : transitions, apparitions progressives, fonds animés.'
              : preferences.motion === 'reduced'
                ? 'Réduites : plus courtes, sans boucle ni fond animé.'
                : 'Désactivées : changements instantanés.'
          }
        >
          <Segmented
            label="Animations"
            value={preferences.motion}
            onChange={(motion) => set({ motion })}
            options={[
              { value: 'full', label: 'Complètes' },
              { value: 'reduced', label: 'Réduites' },
              { value: 'off', label: 'Désactivées' },
            ]}
          />
        </SettingRow>
        <div className="motion-demo" aria-hidden="true">
          <span className="motion-demo__card" />
          <span className="motion-demo__card" />
          <span className="motion-demo__card" />
        </div>
      </Group>

      <Group title="Détails">
        <SettingRow label="Transitions" description="Fondu entre les jeux et les fonds, entrée en cascade des jaquettes, changement de couleurs et de thème en douceur.">
          <Toggle label="Transitions" checked={preferences.transitions} onChange={(transitions) => set({ transitions })} />
        </SettingRow>
        <SettingRow label="Micro-interactions" description="Cartes qui se soulèvent au survol, boutons qui réagissent à la pression.">
          <Toggle label="Micro-interactions" checked={preferences.microInteractions} onChange={(microInteractions) => set({ microInteractions })} />
        </SettingRow>
        <SettingRow label="Effets visuels" description="Flous, reflets et ombres portées. Les désactiver allège l’affichage sur les PC modestes.">
          <Toggle label="Effets visuels" checked={preferences.effects} onChange={(effects) => set({ effects })} />
        </SettingRow>
        <SettingRow label="Fonds animés et profondeur" description="Mouvement lent des fonds et léger effet de profondeur.">
          <Toggle label="Fonds animés" checked={preferences.wallpaperMotion} onChange={(wallpaperMotion) => set({ wallpaperMotion })} />
        </SettingRow>
      </Group>
    </>
  )
}
