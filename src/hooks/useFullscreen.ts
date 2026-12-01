import { useEffect } from 'react'
import { windowService } from '../services/libraryService'
import { getPreferences, updatePreferences, usePreferences } from '../settings/store'

/** Délai pendant lequel un redimensionnement est attribué à notre propre
 * changement de mode (et ne doit pas modifier le réglage). */
const OWN_CHANGE_MS = 900

/**
 * Plein écran piloté par le réglage `fullscreen` : appliqué au démarrage et
 * à chaque changement, basculé par F11. Si la fenêtre quitte le plein écran
 * autrement (raccourci Windows…), le réglage suit.
 */
export function useFullscreen() {
  const { fullscreen } = usePreferences()

  useEffect(() => {
    lastOwnChange = Date.now()
    void windowService.setFullscreen(fullscreen).catch((error) => {
      console.error('Plein écran indisponible', error)
    })
  }, [fullscreen])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'F11') return
      event.preventDefault()
      updatePreferences({ fullscreen: !getPreferences().fullscreen })
    }
    let timer = 0
    const onResize = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(async () => {
        if (Date.now() - lastOwnChange < OWN_CHANGE_MS) return
        const actual = await windowService.isFullscreen().catch(() => null)
        if (actual !== null && actual !== getPreferences().fullscreen) {
          updatePreferences({ fullscreen: actual })
        }
      }, 300)
    }
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('resize', onResize)
      window.clearTimeout(timer)
    }
  }, [])
}

let lastOwnChange = 0
