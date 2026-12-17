import { useEffect, useState } from 'react'
import { errorMessage } from '../../lib/quickMenuFormat'
import { quickMenuService } from '../../services/quickMenuService'
import type { QuickMenuConfig as Config, QuickMenuStatus } from '../../types/quickMenu'
import { Button, Group, Segmented, SettingRow, Toggle } from '../Controls'
import { HotkeyInput } from '../ReplaySettings'

const COMBOS: { value: Config['padCombo']; label: string }[] = [
  { value: 'off', label: 'Aucune' },
  { value: 'view_menu', label: 'View + Menu' },
  { value: 'l3_r3', label: 'L3 + R3' },
  { value: 'lb_rb_view', label: 'LB + RB + View' },
]

const GAME_INPUTS: { value: Config['gameInput']; label: string }[] = [
  { value: 'pause', label: 'Mettre en pause' },
  { value: 'block', label: 'Bloquer la manette' },
  { value: 'keep', label: 'Laisser tourner' },
]

const GAME_INPUT_TEXT: Record<Config['gameInput'], string> = {
  pause:
    'Le jeu se fige pendant que le menu est ouvert et reprend à la fermeture : la manette ne le fait plus bouger. Jamais quand un anti-triche tourne (un jeu en ligne suspendu peut vous exclure de la partie) : la manette est alors seulement bloquée.',
  block:
    'Le jeu continue de tourner, mais la manette virtuelle du Hub (remapping actif) lui envoie une manette au repos. Sans remapping, le jeu lit la manette directement et peut encore réagir.',
  keep: 'Le jeu continue de tourner et reçoit aussi les appuis faits dans le menu.',
}

/** Paramètres › Quick Menu : ouverture (touches, raccourci) et affichage. */
export function QuickMenuConfig({ onNotice }: { onNotice: (message: string) => void }) {
  const [config, setConfig] = useState<Config | null>(null)
  const [status, setStatus] = useState<QuickMenuStatus | null>(null)

  useEffect(() => {
    let alive = true
    const refresh = () =>
      quickMenuService
        .status()
        .then((next) => alive && setStatus(next))
        .catch(() => {})
    void quickMenuService.config().then((next) => alive && setConfig(next))
    void refresh()
    const timer = window.setInterval(refresh, 3000)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [])

  if (!config) return null

  const save = async (patch: Partial<Config>) => {
    const previous = config
    setConfig({ ...config, ...patch })
    try {
      setConfig(await quickMenuService.setConfig({ ...config, ...patch }))
      window.setTimeout(() => void quickMenuService.status().then(setStatus).catch(() => {}), 300)
    } catch (error) {
      setConfig(previous)
      onNotice(errorMessage(error))
    }
  }

  return (
    <>
      <Group>
        <SettingRow
          label="Quick Menu"
          description="Menu rapide façon console, par-dessus le jeu en cours ou le Hub : jeu, musique, amis, téléchargements, volumes."
        >
          <Toggle checked={config.enabled} label="Activer le Quick Menu" onChange={(enabled) => void save({ enabled })} />
        </SettingRow>
        <SettingRow label="Essayer" description="Ouvre le menu tout de suite (B, Rond ou Échap pour le fermer).">
          <Button onClick={() => void quickMenuService.toggle().catch((error) => onNotice(errorMessage(error)))}>
            Ouvrir le Quick Menu
          </Button>
        </SettingRow>
      </Group>

      <Group title="Ouverture">
        <SettingRow
          label="Touche Xbox"
          description={
            status && !status.guideSupported
              ? 'Windows ne donne pas accès à la touche Xbox sur ce PC : utilisez une combinaison de secours.'
              : 'Manettes Xbox et manettes passées par Steam Input ou DS4Windows.'
          }
        >
          <Toggle checked={config.guideButton} label="Ouvrir avec la touche Xbox" onChange={(guideButton) => void save({ guideButton })} />
        </SettingRow>
        {config.guideButton && status?.gameBarUsesGuide && (
          <SettingRow
            label="Xbox Game Bar"
            description="La Xbox Game Bar s’ouvre elle aussi avec la touche Xbox. Désactivez « Ouvrir la Xbox Game Bar avec ce bouton de la manette » pour n’ouvrir que le Quick Menu."
          >
            <Button onClick={() => void quickMenuService.openSystem('gamebar').catch((error) => onNotice(errorMessage(error)))}>
              Réglages de la Game Bar
            </Button>
          </SettingRow>
        )}
        <SettingRow
          label="Touche PS"
          description="DualSense et DualShock 4, en USB ou en Bluetooth, lues directement (sans DS4Windows). Si Steam est ouvert, il peut aussi réagir à cette touche (Steam › Paramètres › Contrôleur › bouton Guide)."
        >
          <Toggle checked={config.psButton} label="Ouvrir avec la touche PS" onChange={(psButton) => void save({ psButton })} />
        </SettingRow>
        <SettingRow
          label="Combinaison de secours"
          description="Pour les manettes dont la touche centrale est prise par une autre application."
          stacked
        >
          <Segmented
            value={config.padCombo}
            options={COMBOS}
            label="Combinaison de secours"
            onChange={(padCombo) => void save({ padCombo })}
          />
        </SettingRow>
        <SettingRow
          label="Raccourci clavier"
          description={
            status?.hotkeyError ?? 'Fonctionne aussi en jeu. Cliquez puis appuyez sur la combinaison voulue.'
          }
        >
          <HotkeyInput value={config.hotkey} onChange={(hotkey) => void save({ hotkey })} />
        </SettingRow>
      </Group>

      <Group title="Pendant le menu">
        <SettingRow label="Jeu en arrière-plan" description={GAME_INPUT_TEXT[config.gameInput]} stacked>
          <Segmented
            value={config.gameInput}
            options={GAME_INPUTS}
            label="Jeu en arrière-plan"
            onChange={(gameInput) => void save({ gameInput })}
          />
        </SettingRow>
        <SettingRow
          label="Musique à la manette"
          description="Dans le menu, depuis n’importe quelle section : LT / RT changent de morceau, le stick droit règle le volume du lecteur (Spotify, navigateur…) et Y met en pause."
        >
          <span />
        </SettingRow>
      </Group>

      <Group title="Affichage">
        <SettingRow
          label="Jeux en plein écran exclusif"
          description="Windows réduit un jeu en plein écran exclusif dès qu’une autre fenêtre s’affiche : le menu apparaît alors sur le bureau et « Revenir au jeu » le restaure. En plein écran fenêtré (sans bordure), le menu s’affiche par-dessus le jeu."
        >
          <span />
        </SettingRow>
      </Group>
    </>
  )
}
