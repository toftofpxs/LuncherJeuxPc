import { useEffect, useState } from 'react'
import { replayService } from '../services/libraryService'
import type { ReplayToast as Toast } from '../types/replay'

/**
 * Contenu de la petite fenêtre affichée par-dessus le jeu après une
 * sauvegarde. Le backend la montre et la cache (sans jamais lui donner le
 * focus) ; elle ne fait qu'afficher le dernier message reçu.
 */
export function ReplayToast() {
  const [toast, setToast] = useState<Toast | null>(null)

  useEffect(() => {
    void replayService.lastToast().then((last) => last && setToast(last))
    const unlisten = replayService.onToast(setToast)
    return () => void unlisten.then((stop) => stop())
  }, [])

  if (!toast) return <div className="replay-toast" />
  return (
    <div key={toast.id} className={`replay-toast ${toast.ok ? 'is-ok' : 'is-error'}`}>
      <span className="replay-toast__icon" aria-hidden>
        {toast.ok ? '●' : '!'}
      </span>
      <div className="replay-toast__text">
        <strong>{toast.title}</strong>
        <span>{toast.detail}</span>
      </div>
    </div>
  )
}
