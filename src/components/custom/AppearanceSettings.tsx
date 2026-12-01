import { THEMES, type ThemeDef } from '../../customization/themes'
import { withViewTransition } from '../../customization/viewTransition'
import { updatePreferences, usePreferences } from '../../settings/store'
import { ACCENTS, type Preferences } from '../../settings/types'
import type { Confirmation } from '../ConfirmDialog'
import { Button, ColorField, Group, Segmented, SettingRow, Slider, Toggle } from '../Controls'

const SURFACE_SWATCHES = [
  { value: '#05070c', label: 'Noir bleuté' },
  { value: '#000a24', label: 'Bleu nuit' },
  { value: '#0a0612', label: 'Violet nuit' },
  { value: '#0d1a12', label: 'Vert forêt' },
  { value: '#1a0d0a', label: 'Brun chaud' },
  { value: '#eaedf3', label: 'Gris clair' },
] as const

/** Mini-maquette d'un thème : fond, panneau, tuiles, bouton et accent. */
function ThemePreview({ theme, accent }: { theme: ThemeDef; accent: string }) {
  const ink = theme.base === 'light' ? '#10141e' : '#ffffff'
  const mark = accent.toLowerCase() === '#ffffff' && theme.base === 'light' ? '#10141e' : accent
  return (
    <span
      className="theme-preview"
      style={{ background: `radial-gradient(90% 80% at 80% 0%, ${theme.glow[0]}, transparent 70%), ${theme.bg}` }}
      aria-hidden="true"
    >
      <span className="theme-preview__bar">
        <i style={{ background: mark }} />
        <i style={{ background: ink, opacity: 0.35 }} />
        <i style={{ background: ink, opacity: 0.35 }} />
      </span>
      <span className="theme-preview__tiles">
        <i style={{ boxShadow: `0 0 0 2px ${mark}`, background: theme.glow[0] }} />
        <i style={{ background: theme.surface }} />
        <i style={{ background: theme.surface }} />
      </span>
      <span className="theme-preview__panel" style={{ background: theme.surface }}>
        <i style={{ background: ink, opacity: 0.5 }} />
        <i style={{ background: ink, opacity: 0.25 }} />
        <b style={{ background: ink }} />
      </span>
    </span>
  )
}

/** Aperçu en direct des réglages actuels (mêmes classes que l'interface). */
function LivePreview() {
  return (
    <div className="live-preview" aria-label="Aperçu en direct">
      <div className="live-preview__tabs">
        <span className="tab is-active">Tous</span>
        <span className="tab">Course</span>
        <span className="tab">Action</span>
      </div>
      <div className="live-preview__row">
        <span className="live-preview__tile is-active" />
        <span className="live-preview__tile" />
        <span className="live-preview__tile" />
      </div>
      <div className="live-preview__panel">
        <strong>Panneau</strong>
        <span>Transparence, verre, flou et arrondi appliqués en direct.</span>
        <span className="live-preview__actions">
          <span className="button button--primary">Jouer</span>
          <span className="button button--secondary">Options</span>
          <span className="toggle is-on">
            <span className="toggle__thumb" />
          </span>
        </span>
      </div>
    </div>
  )
}

export function AppearanceSettings({ confirm }: { confirm: (c: Confirmation) => void }) {
  const preferences = usePreferences()
  const set = (patch: Partial<Preferences>) => updatePreferences(patch)

  return (
    <>
      <Group title="Thème">
        <div className="theme-grid" role="radiogroup" aria-label="Thème">
          {THEMES.map((theme) => {
            const custom = theme.id === 'custom'
            const shown = custom ? { ...theme, bg: preferences.customBg, surface: preferences.customSurface } : theme
            return (
              <button
                key={theme.id}
                type="button"
                role="radio"
                aria-checked={preferences.theme === theme.id}
                className={`theme-card ${preferences.theme === theme.id ? 'is-selected' : ''}`}
                // Choisir un thème applique aussi sa couleur ; le thème
                // personnalisé garde la couleur actuelle.
                onClick={() => withViewTransition(() => set(custom ? { theme: theme.id } : { theme: theme.id, accent: theme.accent }))}
              >
                <ThemePreview theme={shown} accent={preferences.theme === theme.id ? preferences.accent : theme.accent} />
                <span className="theme-card__name">{theme.label}</span>
                <small className="theme-card__description">{theme.description}</small>
              </button>
            )
          })}
        </div>
        {preferences.theme === 'custom' && (
          <>
            <SettingRow label="Fond du thème personnalisé" stacked>
              <ColorField label="Fond" value={preferences.customBg} onChange={(customBg) => customBg && set({ customBg })} swatches={SURFACE_SWATCHES} />
            </SettingRow>
            <SettingRow label="Panneaux du thème personnalisé" description="Menus, boîtes de dialogue, notifications." stacked>
              <ColorField
                label="Panneaux"
                value={preferences.customSurface}
                onChange={(customSurface) => customSurface && set({ customSurface })}
                swatches={[
                  { value: '#141822', label: 'Ardoise' },
                  { value: '#1a2238', label: 'Marine' },
                  { value: '#22102f', label: 'Prune' },
                  { value: '#15291c', label: 'Mousse' },
                  { value: '#2a1a14', label: 'Cuir' },
                  { value: '#f8f9fc', label: 'Blanc' },
                ]}
              />
            </SettingRow>
          </>
        )}
      </Group>

      <Group title="Aperçu en temps réel">
        <LivePreview />
      </Group>

      <Group title="Couleurs">
        <SettingRow label="Couleur principale (accentuation)" description="Onglet actif, liens, focus. Remplacée par celle du jeu si Dynamic Game Atmosphere l’indique." stacked>
          <ColorField label="Couleur d’accentuation" value={preferences.accent} onChange={(accent) => accent && set({ accent })} swatches={ACCENTS} />
        </SettingRow>
        <SettingRow label="Éléments sélectionnés" description="Contour de la jaquette active et du focus clavier / manette." stacked>
          <ColorField
            label="Couleur de sélection"
            value={preferences.selectionColor}
            onChange={(selectionColor) => set({ selectionColor })}
            swatches={ACCENTS}
            emptyLabel="Accent"
          />
        </SettingRow>
        <SettingRow label="Boutons principaux" description="« Jouer », boutons de validation." stacked>
          <ColorField
            label="Couleur des boutons"
            value={preferences.buttonColor}
            onChange={(buttonColor) => set({ buttonColor })}
            swatches={ACCENTS}
            emptyLabel="Thème"
          />
        </SettingRow>
      </Group>

      <Group title="Panneaux et formes">
        <SettingRow label="Opacité des panneaux" description="Menus, panneaux latéraux, notifications.">
          <Slider label="Opacité des panneaux" value={preferences.panelOpacity} onChange={(panelOpacity) => set({ panelOpacity })} />
        </SettingRow>
        <SettingRow label="Effet verre (glassmorphism)" description="Reflet et liseré lumineux des panneaux.">
          <Slider label="Effet verre" value={preferences.glass} onChange={(glass) => set({ glass })} />
        </SettingRow>
        <SettingRow label="Intensité du flou" description={preferences.effects ? 'Flou derrière les panneaux.' : 'Sans effet : les effets visuels sont désactivés (Animations).'}>
          <Slider label="Intensité du flou" value={preferences.blur} onChange={(blur) => set({ blur })} />
        </SettingRow>
        <SettingRow label="Arrondi des cartes et boutons">
          <Slider label="Arrondi" value={preferences.radius} onChange={(radius) => set({ radius })} />
        </SettingRow>
        <SettingRow label="Style de navigation" description="Repère de l’onglet et de la catégorie actifs.">
          <Segmented
            label="Style de navigation"
            value={preferences.navStyle}
            onChange={(navStyle) => set({ navStyle })}
            options={[
              { value: 'underline', label: 'Souligné' },
              { value: 'pill', label: 'Pastille' },
              { value: 'minimal', label: 'Minimal' },
            ]}
          />
        </SettingRow>
      </Group>

      <Group title="Affichage">
        <SettingRow label="Plein écran" description="Masque la barre de titre et la barre des tâches. Touche F11 pour basculer à tout moment.">
          <Toggle label="Plein écran" checked={preferences.fullscreen} onChange={(fullscreen) => set({ fullscreen })} />
        </SettingRow>
        <SettingRow label="Animation de bienvenue" description="« Bon retour » et votre pseudo à l’ouverture. Désactivée si les animations le sont.">
          <Toggle label="Animation de bienvenue" checked={preferences.welcomeIntro} onChange={(welcomeIntro) => set({ welcomeIntro })} />
        </SettingRow>
        <SettingRow label="Taille des jaquettes">
          <Segmented
            label="Taille des jaquettes"
            value={preferences.density}
            onChange={(density) => set({ density })}
            options={[
              { value: 'compact', label: 'Compacte' },
              { value: 'standard', label: 'Standard' },
              { value: 'large', label: 'Grande' },
            ]}
          />
        </SettingRow>
      </Group>

      <Group>
        <Button
          onClick={() =>
            confirm({
              title: 'Rétablir l’apparence par défaut ?',
              message: 'Thème, couleurs, panneaux et formes reviendront à leurs valeurs d’origine.',
              confirmLabel: 'Rétablir',
              action: () =>
                set({
                  theme: 'dark',
                  accent: '#ffffff',
                  selectionColor: '',
                  buttonColor: '',
                  panelOpacity: 50,
                  glass: 50,
                  blur: 50,
                  radius: 50,
                  navStyle: 'underline',
                  density: 'standard',
                }),
            })
          }
        >
          Rétablir l’apparence par défaut
        </Button>
      </Group>
    </>
  )
}
