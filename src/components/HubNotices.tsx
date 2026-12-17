import { hubStatusService, useHubStatus } from '../services/hubStatusService'
import { Modal } from './custom/Modal'
import './hubNotices.css'

const dateTime = (value: string | null | undefined) =>
  value ? new Date(value).toLocaleString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) : null

/**
 * Messages publiés par l'équipe Gaming Hub : maintenance, version trop
 * ancienne, annonces (fermables), et avis de compte suspendu ou déconnecté.
 */
export function HubNotices({ enabled }: { enabled: boolean }) {
  const { status, account, dismissed, appVersion } = useHubStatus()
  const maintenance = status?.maintenance
  const showMaintenance = !!maintenance && (maintenance.active || maintenance.scheduled) && !!maintenance.message
  const minimum = status?.versions.minimum
  const outdated = !!(minimum && appVersion) && hubStatusService.outdated()
  const announcements = (status?.announcements ?? []).filter((a) => !dismissed.includes(a.id)).slice(0, 2)

  return (
    <>
      {enabled && (showMaintenance || outdated || announcements.length > 0) && (
        <div className="hub-notices" role="region" aria-label="Annonces Gaming Hub">
          {showMaintenance && (
            <div className={`hub-notice hub-notice--${maintenance.active ? 'critical' : 'warning'}`} role="status">
              <strong>{maintenance.active ? 'Maintenance en cours' : 'Maintenance prévue'}</strong>
              <span>
                {maintenance.message}
                {maintenance.starts_at && !maintenance.active && ` · à partir du ${dateTime(maintenance.starts_at)}`}
                {maintenance.ends_at && ` · fin prévue ${dateTime(maintenance.ends_at)}`}
              </span>
            </div>
          )}
          {outdated && (
            <div className="hub-notice hub-notice--warning" role="status">
              <strong>Mise à jour requise</strong>
              <span>
                Cette version du Hub (v{appVersion}) n’est plus prise en charge : installez la v{minimum} ou plus récente depuis
                Paramètres › Mises à jour.
              </span>
            </div>
          )}
          {announcements.map((a) => (
            <div key={a.id} className={`hub-notice hub-notice--${a.level}`}>
              <strong>{a.title}</strong>
              <span>{a.body}</span>
              <button type="button" className="hub-notice__close" aria-label="Masquer l’annonce" onClick={() => hubStatusService.dismiss(a.id)}>
                ×
              </button>
            </div>
          ))}
        </div>
      )}

      {account.state !== 'ok' && (
        <Modal title={account.state === 'revoked' ? 'Session fermée' : account.kind === 'ban' ? 'Compte banni' : 'Compte suspendu'} onClose={() => hubStatusService.resetAccount()}>
          {account.state === 'revoked' ? (
            <p className="hub-account__text">La session a été fermée par l’équipe Gaming Hub. Reconnectez-vous pour continuer.</p>
          ) : (
            <>
              <p className="hub-account__text">
                {account.kind === 'ban'
                  ? 'Ce compte a été banni de Gaming Hub par l’équipe de modération.'
                  : `Ce compte est suspendu${account.until ? ` jusqu’au ${dateTime(account.until)}` : ''}.`}
              </p>
              {account.reason && <p className="hub-account__reason">Motif : {account.reason}</p>}
              <p className="hub-account__text">Vos jeux restent accessibles ; les fonctions en ligne sont indisponibles pendant la sanction.</p>
            </>
          )}
          <div className="hub-account__actions">
            <button type="button" className="button button--primary" data-autofocus onClick={() => hubStatusService.resetAccount()}>
              Compris
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}
