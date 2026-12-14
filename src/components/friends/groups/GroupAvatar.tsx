import { useState } from 'react'
import { initials } from '../../../lib/gamePresentation'

/** Teinte stable par groupe (dégradé de l'initiale quand il n'a pas d'image). */
function hue(id: string) {
  let hash = 0
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) | 0
  return Math.abs(hash) % 360
}

/** Image d'un groupe (lien signé) ou ses initiales sur un dégradé propre au groupe. */
export function GroupAvatar({ id, name, url, size = 'medium' }: { id: string; name: string; url: string | null; size?: 'small' | 'medium' | 'large' }) {
  const [failed, setFailed] = useState<string | null>(null)
  const h = hue(id)
  return (
    <span
      className={`avatar avatar--${size} group-avatar`}
      style={{ background: `linear-gradient(140deg, hsl(${h} 85% 62%), hsl(${(h + 50) % 360} 75% 42%))` }}
    >
      {url && failed !== url ? (
        <img src={url} alt="" draggable={false} onError={() => setFailed(url)} />
      ) : (
        <span className="avatar__initials">{initials(name) || '#'}</span>
      )}
    </span>
  )
}
