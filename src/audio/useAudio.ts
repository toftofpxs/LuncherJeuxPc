import { useEffect } from 'react'
import { getInputMode } from '../lib/inputState'
import type { Preferences } from '../settings/types'
import { installAudioUnlock, setBusVolumes } from './engine'
import { playSfx, preloadPack, type SfxEvent } from './sfx'

/** Prépare le moteur audio : autorisation de lecture, volumes, pack sonore. */
export function useAudioEngine(preferences: Preferences) {
  useEffect(() => installAudioUnlock(), [])
  useEffect(() => {
    setBusVolumes({ master: preferences.masterVolume, sfx: preferences.sfxVolume })
  }, [preferences.masterVolume, preferences.sfxVolume])
  useEffect(() => {
    void preloadPack(preferences.soundPack)
  }, [preferences.soundPack])
}
/** Son d'un clic, d'après l'élément cliqué. */
function clickSound(element: Element): SfxEvent | null {
  const explicit = element.closest('[data-sound]')?.getAttribute('data-sound')
  if (explicit) return explicit === 'none' ? null : (explicit as SfxEvent)
  const control = element.closest('button, a[href], [role="button"], [role="switch"], [role="radio"], [role="menuitem"], summary')
  if (!control || control.matches(':disabled, [aria-disabled="true"]')) return null
  // Les menus et panneaux jouent leur propre son à l'ouverture / fermeture.
  if (control.hasAttribute('aria-expanded')) return null
  if (control.matches('[role="switch"]')) return control.getAttribute('aria-checked') === 'true' ? 'toggleOff' : 'toggleOn'
  if (control.matches('.tab, .settings__link, [role="tab"], .center__tabs button, .store__nav button, .perf__nav button, .updates__filters button'))
    return 'tab'
  if (control.matches('[role="radio"], [role="menuitem"], .tile, .swatch')) return 'select'
  if (control.matches('.back-button')) return 'back'
  if (control.matches('.button--primary, .dialog .button--danger')) return 'confirm'
  return 'click'
}

/**
 * Sons d'interface déclenchés par délégation : un seul écouteur pour toute
 * l'application, aucun composant à modifier. Clics (souris, Entrée, A) et
 * déplacements du focus au clavier ou à la manette.
 */
export function useUiSounds() {
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return
      const sound = clickSound(event.target)
      if (sound) playSfx(sound)
    }
    const onFocus = (event: FocusEvent) => {
      if (getInputMode() === 'mouse' || !(event.target instanceof Element)) return
      if (event.target.closest('[data-sound="none"], .vkeyboard')) return
      playSfx('move')
    }
    document.addEventListener('click', onClick, true)
    document.addEventListener('focusin', onFocus, true)
    return () => {
      document.removeEventListener('click', onClick, true)
      document.removeEventListener('focusin', onFocus, true)
    }
  }, [])
}
