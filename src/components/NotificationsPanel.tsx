import { useState } from 'react'
import { formatDate } from '../lib/gamePresentation'
import type { AppNotification, NotificationKind } from '../types/system'
import { ConfirmDialog, type Confirmation } from './ConfirmDialog'
import { ChatIcon, ClockIcon, CloseIcon, DownloadIcon, GaugeIcon, NewsIcon, SparkIcon } from './Icons'

const KIND_ICON: Record<NotificationKind, () => React.JSX.Element> = {
  new_game: SparkIcon,
  update: DownloadIcon,
  patch: DownloadIcon,
  news: NewsIcon,
  session: ClockIcon,
  performance: GaugeIcon,
  hub_update: SparkIcon,
  social: ChatIcon,
}

function formatAgo(timestamp: number): string {
  const seconds = Date.now() / 1000 - timestamp
  if (seconds < 60) return 'À l’instant'
  if (seconds < 3600) return `Il y a ${Math.floor(seconds / 60)} min`
  if (seconds < 86400) return `Il y a ${Math.floor(seconds / 3600)} h`
  if (seconds < 86400 * 2) return 'Hier'
  if (seconds < 86400 * 7) return `Il y a ${Math.floor(seconds / 86400)} jours`
  return formatDate(timestamp)
}

type Props = {
  items: AppNotification[]
  unread: number
  onOpen: (notification: AppNotification) => void
  onMarkAllRead: () => void
  onClear: () => void
  onClose: () => void
}

/** Centre de notifications : panneau latéral, les plus récentes d'abord. */
export function NotificationsPanel({ items, unread, onOpen, onMarkAllRead, onClear, onClose }: Props) {
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)

  return (
    <>
      <aside className="panel notifications" aria-label="Notifications">
        <header className="panel__header">
          <div>
            <h2>Notifications</h2>
            <p>{unread ? `${unread} non lue${unread > 1 ? 's' : ''}` : 'Tout est lu'}</p>
          </div>
          <button type="button" className="icon-button" aria-label="Fermer" onClick={onClose}>
            <CloseIcon />
          </button>
        </header>

        {items.length > 0 && (
          <div className="notifications__actions">
            <button type="button" className="link-button" disabled={!unread} onClick={onMarkAllRead}>
              Tout marquer comme lu
            </button>
            <button
              type="button"
              className="link-button"
              onClick={() =>
                setConfirmation({
                  title: 'Effacer les notifications ?',
                  message: 'Toutes les notifications seront supprimées. Cette action est définitive.',
                  confirmLabel: 'Effacer',
                  action: onClear,
                })
              }
            >
              Effacer tout
            </button>
          </div>
        )}

        {items.length === 0 ? (
          <p className="notifications__empty">
            Aucune notification. Les nouveaux jeux détectés, les mises à jour installées, les annonces
            officielles de vos jeux favoris ou récents et la fin de vos sessions apparaîtront ici.
          </p>
        ) : (
          <ul className="panel__list notifications__list">
            {items.map((notification) => {
              const Icon = KIND_ICON[notification.kind] ?? NewsIcon
              return (
                <li key={notification.id}>
                  <button
                    type="button"
                    className={`notice ${notification.read ? '' : 'is-unread'}`}
                    onClick={() => onOpen(notification)}
                  >
                    <span className="notice__icon">
                      <Icon />
                    </span>
                    <span className="notice__text">
                      <strong>{notification.title}</strong>
                      {notification.body && <span>{notification.body}</span>}
                      <time>{formatAgo(notification.createdAt)}</time>
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </aside>
      {/* Hors du panneau : son flou d'arrière-plan piégerait la position fixe. */}
      {confirmation && (
        <ConfirmDialog confirmation={confirmation} onClose={() => setConfirmation(null)} />
      )}
    </>
  )
}
