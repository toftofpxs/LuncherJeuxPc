import { GLOBAL_PROFILE_ID } from '../../lib/controller/pad'
import { libraryService } from '../../services/libraryService'
import type { ControllerProfile, ControllerStatus, DeviceInfo, EngineConfig } from '../../types/controller'
import { Button, Group, SettingRow, Toggle } from '../Controls'
import { ControllerSettings } from '../SystemSections'

const VIGEM_URL = 'https://github.com/nefarius/ViGEmBus/releases'
const HIDHIDE_URL = 'https://github.com/nefarius/HidHide/releases'

type Props = {
  config: EngineConfig
  status: ControllerStatus | null
  device: DeviceInfo | null
  profiles: ControllerProfile[]
  native: boolean
  onChange: (config: EngineConfig) => void
}

/** Réglages du remapping en jeu, compatibilité, puis manette dans le Hub. */
export function EngineSettings({ config, status, device, profiles, native, onChange }: Props) {
  const drivers = status?.drivers
  const set = (patch: Partial<EngineConfig>) => onChange({ ...config, ...patch })
  const defaultName = profiles.find((profile) => profile.id === config.defaultProfileId)?.name ?? 'Profil global'

  return (
    <>
      <Group title="Dans les jeux">
        {!native && (
          <p className="settings__note">Mode démo : le remapping en jeu fonctionne dans l’application desktop.</p>
        )}
        <SettingRow
          label="Appliquer les profils dans les jeux"
          description="Le Hub présente aux jeux une manette Xbox virtuelle qui reçoit vos réglages. Sans profil modifié, aucune manette virtuelle n’est créée : la vôtre reste telle quelle."
        >
          <Toggle label="Appliquer les profils dans les jeux" checked={config.enabled} onChange={(enabled) => set({ enabled })} />
        </SettingRow>
        <SettingRow
          label="Profil automatique selon le jeu"
          description="Au lancement d’un jeu suivi par le Hub, son profil s’applique ; à sa fermeture, le profil par défaut revient. Pour un jeu lancé hors du Hub, comptez jusqu’à 20 s."
        >
          <Toggle label="Profil automatique selon le jeu" checked={config.autoSwitch} onChange={(autoSwitch) => set({ autoSwitch })} />
        </SettingRow>
        <SettingRow label="Profil par défaut" description={`${defaultName} : utilisé hors des jeux qui ont leur propre profil.`}>
          {config.defaultProfileId !== GLOBAL_PROFILE_ID && (
            <Button onClick={() => set({ defaultProfileId: GLOBAL_PROFILE_ID })}>Revenir au profil global</Button>
          )}
        </SettingRow>
        <SettingRow
          label="Manettes PlayStation vues comme Xbox"
          description="Même sans réglage modifié, la DualSense ou la DualShock 4 est présentée aux jeux comme une manette Xbox : utile pour les jeux qui ne reconnaissent que les manettes Xbox."
        >
          <Toggle
            label="Manettes PlayStation vues comme Xbox"
            checked={config.emulatePlaystation}
            onChange={(emulatePlaystation) => set({ emulatePlaystation })}
          />
        </SettingRow>
        <SettingRow
          label="Vibrations des jeux"
          description="Les vibrations demandées par le jeu sont renvoyées à votre manette (Xbox et DualSense). La DualShock 4 ne les reçoit pas encore."
        >
          <Toggle label="Vibrations des jeux" checked={config.forwardRumble} onChange={(forwardRumble) => set({ forwardRumble })} />
        </SettingRow>
      </Group>

      <Group title="Compatibilité">
        <SettingRow
          label="Pilote ViGEmBus"
          description={
            drivers?.vigem
              ? 'Installé : la manette virtuelle peut être créée.'
              : `${drivers?.vigemMessage ?? 'Non détecté.'} Le pilote gratuit de Nefarius (projet archivé par son auteur, toujours fonctionnel) est celui qu’utilisent DS4Windows et d’autres outils de remapping. Sans lui, vos réglages sont enregistrés mais ne s’appliquent pas en jeu.`
          }
        >
          {drivers?.vigem ? (
            <span className="setting__value">Prêt</span>
          ) : (
            <Button onClick={() => void libraryService.openExternal(VIGEM_URL)}>Télécharger</Button>
          )}
        </SettingRow>
        <SettingRow
          label="Doubles entrées"
          description={
            device?.kind === 'xbox'
              ? 'Avec une manette Xbox, le jeu voit deux manettes : la vôtre et la virtuelle. Selon le jeu, il lit la mauvaise ou les deux. Pour l’éviter, masquez la manette physique aux jeux avec HidHide, en autorisant Gaming Hub à la lire.'
              : 'Avec une manette PlayStation, la plupart des jeux ne lisent que la manette virtuelle. Ceux qui gèrent la DualSense nativement peuvent voir les deux : masquez alors la manette physique avec HidHide, en autorisant Gaming Hub à la lire.'
          }
        >
          {drivers?.hidhide ? (
            <span className="setting__value">HidHide installé</span>
          ) : (
            <Button onClick={() => void libraryService.openExternal(HIDHIDE_URL)}>HidHide</Button>
          )}
        </SettingRow>
        <SettingRow
          label="Steam Input"
          description={
            drivers?.steamRunning
              ? 'Steam est ouvert. Si Steam Input est actif pour un jeu, il ajoute sa propre manette virtuelle : désactivez Steam Input pour ce jeu (Propriétés › Manette) ou n’utilisez pas de profil Gaming Hub dessus.'
              : 'Si Steam Input est actif pour un jeu, il ajoute sa propre manette virtuelle : désactivez-le pour ce jeu (Propriétés › Manette) ou n’utilisez pas de profil Gaming Hub dessus.'
          }
        >
          <span className="setting__value">{drivers?.steamRunning ? 'Steam ouvert' : 'Steam fermé'}</span>
        </SettingRow>
        <p className="settings__note">
          Prises en charge pour le remapping : manettes Xbox (XInput), DualSense et DualShock 4 en USB ou Bluetooth. Les
          autres manettes sont visibles dans le test mais ne peuvent pas être réaffectées.
        </p>
      </Group>

      <ControllerSettings />
    </>
  )
}
