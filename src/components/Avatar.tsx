import { useState } from 'react'
import { avatarPreset } from '../customization/avatars'
import { initials, toSrc } from '../lib/gamePresentation'
import { STATUS_LABELS, type Profile } from '../settings/types'

/** Photo de profil, avatar prédéfini ou initiales du pseudo, avec pastille
 * de statut et anneau de la couleur personnelle. */
export function Avatar({
  profile,
  size = 'small',
  showStatus = true,
}: {
  profile: Profile
  size?: 'small' | 'medium' | 'large'
  showStatus?: boolean
}) {
  const src = toSrc(profile.avatarPath)
  // Image supprimée ou illisible : on revient aux initiales.
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const showImage = src && failedSrc !== src
  const preset = !showImage ? avatarPreset(profile.avatarPreset) : undefined
  const status = profile.statusText ? `${STATUS_LABELS[profile.status]} · ${profile.statusText}` : STATUS_LABELS[profile.status]

  return (
    <span
      className={`avatar avatar--${size} ${profile.color ? 'avatar--ringed' : ''}`}
      style={profile.color ? ({ '--profile-color': profile.color } as React.CSSProperties) : undefined}
    >
      {showImage ? (
        <img src={src} alt="" draggable={false} onError={() => setFailedSrc(src)} />
      ) : preset ? (
        <span className="avatar__preset" style={{ background: preset.gradient }}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d={preset.path} fill="currentColor" />
          </svg>
        </span>
      ) : (
        <span className="avatar__initials">{initials(profile.name || 'J')}</span>
      )}
      {showStatus && <span className={`avatar__status avatar__status--${profile.status}`} title={status} />}
    </span>
  )
}
