import { useState } from 'react'
import { initials } from '../../lib/gamePresentation'
import { STATUS_TEXT, type OnlineStatus } from '../../services/friendsService'

/** Avatar d'un joueur du compte en ligne (image ou initiales) et sa pastille de statut. */
export function PlayerAvatar({
  url,
  name,
  status,
  size = 'medium',
}: {
  url: string | null
  name: string
  status?: OnlineStatus | 'invisible'
  size?: 'small' | 'medium' | 'large'
}) {
  const [failed, setFailed] = useState<string | null>(null)
  return (
    <span className={`avatar avatar--${size}`}>
      {url && failed !== url ? (
        <img src={url} alt="" draggable={false} onError={() => setFailed(url)} />
      ) : (
        <span className="avatar__initials">{initials(name)}</span>
      )}
      {status && <span className={`avatar__status avatar__status--${status}`} title={STATUS_TEXT[status]} />}
    </span>
  )
}
