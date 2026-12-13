import { useEffect, useState, useSyncExternalStore } from 'react'
import { usePolling } from '../../hooks/usePolling'
import { formatDateTime } from '../../lib/gamePresentation'
import { systemService } from '../../services/libraryService'
import { quickMenuService } from '../../services/quickMenuService'
import { socialService } from '../../services/socialService'
import { useProfile } from '../../settings/store'
import { STATUS_LABELS } from '../../settings/types'
import { Avatar } from '../Avatar'
import { ActionButton, Card, Empty, type SectionProps } from './QuickMenuParts'
import { BellIcon, ChatIcon, UserIcon, UsersIcon } from './QuickMenuIcons'

const subscribeOnline = (listener: () => void) => {
  window.addEventListener('online', listener)
  window.addEventListener('offline', listener)
  return () => {
    window.removeEventListener('online', listener)
    window.removeEventListener('offline', listener)
  }
}

/** Profil, amis, messages, invitations et notifications du Hub. */
export function QuickMenuProfile({ active, notify }: SectionProps) {
  const profile = useProfile()
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine)
  const social = usePolling(() => socialService.snapshot(), 15000, active)
  const notifications = usePolling(() => systemService.notifications(), 5000, active)
  const refreshSocial = social.refresh
  useEffect(() => socialService.subscribe(() => void refreshSocial()), [refreshSocial])
  const [marking, setMarking] = useState(false)

  const items = (notifications.data ?? []).slice(0, 6)
  const unread = (notifications.data ?? []).filter((item) => !item.read).length
  const snapshot = social.data

  return (
    <div className="qm-section qm-profile">
      <Card className="qm-me">
        <div className="qm-me__identity">
          <Avatar profile={profile} size="large" />
          <div>
            <h2>{profile.name || 'Joueur'}</h2>
            <span className={`qm-presence qm-presence--${profile.status}`}>
              {STATUS_LABELS[profile.status]}
              {profile.statusText ? ` · ${profile.statusText}` : ''}
            </span>
            <span className={`qm-net ${online ? 'is-online' : 'is-offline'}`}>
              {online ? 'Connecté à Internet' : 'Hors ligne'}
            </span>
          </div>
        </div>
        <div className="qm-actions qm-actions--compact">
          <ActionButton
            icon={<UserIcon />}
            label="Modifier le profil"
            primary
            onClick={() => void quickMenuService.hub('settings', { section: 'profile' })}
          />
        </div>
      </Card>

      <Card title="Amis" icon={<UsersIcon />} aside={snapshot?.connected ? `${snapshot.friends.filter((f) => f.presence !== 'offline').length} en ligne` : undefined}>
        {snapshot?.connected && snapshot.friends.length > 0 ? (
          <ul className="qm-list">
            {snapshot.friends.slice(0, 5).map((friend) => (
              <li key={friend.id} className="qm-list__item">
                <span className={`qm-dot qm-dot--${friend.presence}`} />
                <span className="qm-list__main">{friend.name}</span>
                <span className="qm-list__meta">{friend.playing ?? ''}</span>
              </li>
            ))}
          </ul>
        ) : (
          <Empty title={snapshot?.connected ? 'Aucun ami pour l’instant' : 'Non connecté'}>
            {snapshot?.connected
              ? 'Ajoutez des amis depuis la page Amis du Hub.'
              : 'Connectez-vous à votre compte Gaming Hub (page Amis) pour retrouver vos amis.'}
          </Empty>
        )}
      </Card>

      <Card title="Messages et invitations" icon={<ChatIcon />}>
        {snapshot?.connected && (snapshot.conversations.length > 0 || snapshot.invitations.length > 0) ? (
          <ul className="qm-list">
            {snapshot.invitations.map((invitation) => (
              <li key={invitation.id} className="qm-list__item">
                <span className="qm-list__main">
                  {invitation.kind === 'friend' ? 'Demande d’ami' : 'Invitation'} de {invitation.fromName}
                </span>
                <button
                  type="button"
                  className="qm-link"
                  onClick={() =>
                    socialService.answerInvitation(invitation.id, true).then(refreshSocial, (error) => notify(String(error)))
                  }
                >
                  Accepter
                </button>
              </li>
            ))}
            {snapshot.conversations.map((message) => (
              <li key={message.id} className={`qm-list__item ${message.read ? '' : 'is-unread'}`}>
                <span className="qm-list__main">{message.text}</span>
                <span className="qm-list__meta">{formatDateTime(message.sentAt)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <Empty title="Aucun message">Les messages et invitations reçus apparaîtront ici.</Empty>
        )}
      </Card>

      <Card
        title="Notifications"
        icon={<BellIcon />}
        aside={unread > 0 ? `${unread} non lue${unread > 1 ? 's' : ''}` : undefined}
      >
        {items.length === 0 ? (
          <Empty title="Aucune notification" />
        ) : (
          <>
            <ul className="qm-list">
              {items.map((item) => (
                <li key={item.id} className={`qm-list__item ${item.read ? '' : 'is-unread'}`}>
                  <button
                    type="button"
                    className="qm-list__button"
                    onClick={() => {
                      void systemService.markRead(item.id)
                      if (item.kind === 'social') void quickMenuService.hub('friends', { section: item.url?.startsWith('hub:') ? item.url.slice(4) : 'friends' })
                      else if (item.gameId) void quickMenuService.hub('game', { gameId: item.gameId })
                    }}
                  >
                    <span className="qm-list__main">{item.title}</span>
                    <span className="qm-list__meta">{formatDateTime(item.createdAt)}</span>
                  </button>
                </li>
              ))}
            </ul>
            {unread > 0 && (
              <button
                type="button"
                className="qm-link"
                disabled={marking}
                onClick={async () => {
                  setMarking(true)
                  await systemService.markRead().catch(() => {})
                  await notifications.refresh()
                  setMarking(false)
                }}
              >
                Tout marquer comme lu
              </button>
            )}
          </>
        )}
      </Card>
    </div>
  )
}
