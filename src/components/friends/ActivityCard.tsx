import { useEffect, useState, useSyncExternalStore } from 'react'
import { accountService, friendlyError } from '../../services/friendsService'
import { socialSystemService, type SteamAccount } from '../../services/socialSystemService'
import { updatePreferences, usePreferences } from '../../settings/store'
import { resetSteamPresenceState, steamPresence } from '../../social/activityPublisher'
import { Button, Toggle } from '../Controls'

const STEAM_STATE_TEXT = {
  unknown: 'Vérifié au prochain lancement d’un jeu Steam.',
  not_configured:
    'La lecture de la présence Steam n’est pas configurée sur le serveur du Gaming Hub : vos amis voient votre jeu, sans pouvoir le rejoindre.',
  not_linked: 'Compte Steam non lié.',
  private:
    'Steam ne publie pas votre partie : passez « Détails des jeux » en Public dans les paramètres de confidentialité de votre profil Steam.',
  ok: 'Présence Steam lue : vos amis peuvent rejoindre votre salon ou serveur quand le jeu le permet.',
} as const

/**
 * Partage du jeu en cours et compte Steam lié (pour « Rejoindre la partie »).
 * Le compte Steam n'est jamais lié sans action de l'utilisateur ; seul son
 * SteamID64 public est enregistré, et seul le serveur le lit.
 */
export function ActivityCard({ onNotice }: { onNotice: (message: string) => void }) {
  const preferences = usePreferences()
  const steamState = useSyncExternalStore(steamPresence.subscribe, steamPresence.get)
  const [linked, setLinked] = useState<string | null | undefined>(undefined)
  const [local, setLocal] = useState<SteamAccount | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let alive = true
    void accountService.steamLink().then(
      (id) => alive && setLinked(id),
      () => alive && setLinked(null),
    )
    void socialSystemService.steamLocalAccount().then((account) => alive && setLocal(account), () => {})
    return () => {
      alive = false
    }
  }, [])

  const act = async (action: () => Promise<unknown>, next: string | null, message: string) => {
    setBusy(true)
    try {
      await action()
      setLinked(next)
      resetSteamPresenceState()
      onNotice(message)
    } catch (error) {
      onNotice(friendlyError(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="perf-card friends-activity">
      <h3 className="center__subtitle">Jeu en cours</h3>
      <div className="friends-activity__row">
        <span className="perf-row__text">
          <strong>Partager mon jeu en cours</strong>
          <small>
            Vos amis voient le jeu lancé et sa plateforme (seulement s’il est dans votre bibliothèque). Jamais visible en
            statut Invisible.
          </small>
        </span>
        <Toggle
          label="Partager mon jeu en cours"
          checked={preferences.shareActivity !== false}
          onChange={(shareActivity) => updatePreferences({ shareActivity })}
        />
      </div>
      <div className="friends-activity__row">
        <span className="perf-row__text">
          <strong>Compte Steam {linked ? 'lié' : ''}</strong>
          <small>
            {linked === undefined
              ? 'Vérification…'
              : linked
                ? `SteamID ${linked}${local && local.steamId === linked && local.personaName ? ` (${local.personaName})` : ''}. ${STEAM_STATE_TEXT[steamState === 'not_linked' ? 'unknown' : steamState]}`
                : local
                  ? `Compte détecté sur ce PC : ${local.personaName ?? local.steamId}. Le lier permet à vos amis de rejoindre vos parties Steam quand le jeu l’autorise.`
                  : 'Aucun compte Steam détecté sur ce PC (ouvrez Steam au moins une fois).'}
          </small>
        </span>
        {linked ? (
          <Button disabled={busy} onClick={() => void act(() => accountService.unlinkSteam(), null, 'Compte Steam délié.')}>
            Délier
          </Button>
        ) : (
          local &&
          linked === null && (
            <Button
              variant="primary"
              disabled={busy}
              onClick={() => void act(() => accountService.linkSteam(local.steamId), local.steamId, 'Compte Steam lié.')}
            >
              Lier ce compte
            </Button>
          )
        )}
      </div>
    </section>
  )
}
