import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { friendlyError } from '../../../services/friendsService'
import { saveImage } from '../../../services/groupService'
import { ChevronLeftIcon, ChevronRightIcon, CloseIcon, DownloadIcon } from '../../Icons'

export type ViewerImage = { url: string | undefined; mime: string; width: number; height: number; name: string }

/** Rendu dans `.shell` (thème) plutôt que dans le fil, qui défile. */
const overlayRoot = () => document.querySelector('.shell') ?? document.body

/**
 * Visionneuse plein écran des images d'un message : Échap, clic à côté ou ×
 * pour fermer, ← / → pour passer d'une image à l'autre, téléchargement.
 */
export function ImageViewer({
  images,
  start,
  caption,
  onClose,
  onNotice,
}: {
  images: ViewerImage[]
  start: number
  caption?: string
  onClose: () => void
  onNotice?: (text: string) => void
}) {
  const [index, setIndex] = useState(Math.min(start, images.length - 1))
  const [saving, setSaving] = useState(false)
  const image = images[index]
  const many = images.length > 1

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      let handled = true
      if (event.key === 'Escape') onClose()
      else if (event.key === 'ArrowLeft' && many) setIndex((current) => (current - 1 + images.length) % images.length)
      else if (event.key === 'ArrowRight' && many) setIndex((current) => (current + 1) % images.length)
      else handled = false
      if (handled) {
        // La page en dessous (Échap = retour) n'en reçoit rien.
        event.preventDefault()
        event.stopImmediatePropagation()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [images.length, many, onClose])

  if (!image) return null

  const download = async () => {
    if (!image.url || saving) return
    setSaving(true)
    try {
      if (await saveImage(image.url, image.mime, image.name)) onNotice?.('Image enregistrée.')
    } catch (error) {
      onNotice?.(friendlyError(error))
    } finally {
      setSaving(false)
    }
  }

  return createPortal(
    <div
      className="image-viewer"
      role="dialog"
      aria-modal="true"
      aria-label={many ? `Image ${index + 1} sur ${images.length}` : 'Image'}
      onPointerDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div className="image-viewer__bar">
        {many && (
          <span className="image-viewer__count">
            {index + 1} / {images.length}
          </span>
        )}
        <button type="button" onClick={download} disabled={!image.url || saving} aria-label="Télécharger l’image" title="Télécharger">
          <DownloadIcon />
        </button>
        <button type="button" onClick={onClose} aria-label="Fermer" title="Fermer (Échap)">
          <CloseIcon />
        </button>
      </div>
      {many && (
        <button
          type="button"
          className="image-viewer__nav image-viewer__nav--prev"
          aria-label="Image précédente"
          onClick={() => setIndex((index - 1 + images.length) % images.length)}
        >
          <ChevronLeftIcon />
        </button>
      )}
      <figure className="image-viewer__figure" onPointerDown={(event) => event.target === event.currentTarget && onClose()}>
        {image.url ? (
          <img key={image.url} src={image.url} width={image.width} height={image.height} alt="" draggable={false} />
        ) : (
          <p className="is-muted">Chargement de l’image…</p>
        )}
        {caption && <figcaption>{caption}</figcaption>}
      </figure>
      {many && (
        <button
          type="button"
          className="image-viewer__nav image-viewer__nav--next"
          aria-label="Image suivante"
          onClick={() => setIndex((index + 1) % images.length)}
        >
          <ChevronRightIcon />
        </button>
      )}
    </div>,
    overlayRoot(),
  )
}
