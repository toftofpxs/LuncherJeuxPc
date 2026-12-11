import { useEffect, useState } from 'react'
import { fitFor, type ImageFit } from '../lib/imageFit'

type Loaded = { key: string; src: string; fit: ImageFit; ratio: number }

/** Première image qui charge parmi les candidates, avec son cadrage. */
function useBestImage(images: string[]): Loaded | null {
  const key = images.join('|')
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  useEffect(() => {
    if (!key) return
    let cancelled = false
    const candidates = key.split('|')
    const tryAt = (index: number) => {
      if (cancelled || index >= candidates.length) return
      const image = new Image()
      image.decoding = 'async'
      image.onload = () => {
        if (cancelled) return
        const scale = window.devicePixelRatio || 1
        const fit = fitFor(image.naturalWidth, image.naturalHeight, window.innerWidth * scale, window.innerHeight * scale)
        setLoaded({ key, src: candidates[index], fit, ratio: image.naturalWidth / image.naturalHeight })
      }
      image.onerror = () => tryAt(index + 1)
      image.src = candidates[index]
    }
    tryAt(0)
    return () => {
      cancelled = true
    }
  }, [key])
  return loaded?.key === key ? loaded : null
}

/**
 * Visuel plein écran cadré d'après sa taille réelle (voir `imageFit`) :
 * jamais d'agrandissement flou ni de rognage excessif. En attendant le
 * chargement, le fond de secours (`fallback`) est affiché.
 */
export function BackdropImage({ images, fallback }: { images: string[]; fallback?: string }) {
  const loaded = useBestImage(images)
  const url = loaded ? `url("${loaded.src}")` : null
  return (
    <>
      {fallback && <div className="backdrop__media" style={{ background: fallback }} />}
      {url && loaded && loaded.fit !== 'cover' && <div className="backdrop__ambient" style={{ backgroundImage: url }} />}
      {url && loaded && loaded.fit !== 'soft' && (
        <div
          className={`backdrop__media backdrop__media--${loaded.fit} backdrop__media--image`}
          style={{ backgroundImage: url, aspectRatio: loaded.fit === 'wide' ? String(loaded.ratio) : undefined }}
        />
      )}
    </>
  )
}
