import { useEffect, useState } from 'react'
import { initials } from '../lib/gamePresentation'
import { socialSystemService, type SocialToast as Toast } from '../services/socialSystemService'

const CATEGORY_LABEL: Record<string, string> = {
  online: 'Ami en ligne',
  offline: 'Ami hors ligne',
  game: 'Activité',
  message: 'Message',
  request: 'Demande d’ami',
  accepted: 'Nouvel ami',
  group: 'Groupe',
  trophy: 'Trophées',
  wrapped: 'Gaming Wrapped',
}

/**
 * Contenu de la fenêtre flottante des notifications sociales, posée en haut
 * à droite par-dessus le jeu. Le backend la montre et la cache sans lui
 * donner le focus ; un clic ouvre le Hub sur la conversation, les demandes
 * ou la liste d'amis.
 */
export function SocialToast() {
  const [toast, setToast] = useState<Toast | null>(null)
  const [failedImage, setFailedImage] = useState<string | null>(null)

  useEffect(() => {
    void socialSystemService.lastToast().then((last) => last && setToast(last))
    const unlisten = socialSystemService.onToast(setToast)
    return () => void unlisten.then((stop) => stop())
  }, [])

  if (!toast) return <div className="social-toast" />
  const image = toast.avatarUrl && failedImage !== toast.avatarUrl ? toast.avatarUrl : null
  return (
    <button
      key={toast.id}
      type="button"
      className={`social-toast is-shown social-toast--${toast.category}`}
      onClick={() => void socialSystemService.openTarget(toast.target)}
    >
      <span className="social-toast__avatar" aria-hidden>
        {image ? (
          <img src={image} alt="" draggable={false} onError={() => setFailedImage(image)} />
        ) : (
          <span>{initials(toast.title.split(' ')[0])}</span>
        )}
      </span>
      <span className="social-toast__text">
        <small>{CATEGORY_LABEL[toast.category] ?? 'Gaming Hub'}</small>
        <strong>{toast.title}</strong>
        {toast.body && <span>{toast.body}</span>}
      </span>
    </button>
  )
}
