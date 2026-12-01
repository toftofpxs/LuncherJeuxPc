import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { autoAmbience, atmosphereActive } from '../customization/atmosphere'
import { toSrc } from '../lib/gamePresentation'
import { getInputMode } from '../lib/inputState'
import { atmosphereOf, useAtmospheres } from '../settings/store'
import type { Preferences, SoundPackId } from '../settings/types'
import type { Game } from '../types/game'
import { gainOf, installAudioUnlock, setBusVolumes } from './engine'
import { isAmbienceId, setMusic, type AmbienceId, type MusicTarget } from './music'
import { playSfx, preloadPack, type SfxEvent } from './sfx'

/** Musique d'ambiance globale de chaque pack sonore. */
export const PACK_MUSIC: Record<SoundPackId, AmbienceId> = {
  classic: 'serene',
  playstation: 'airy',
  futuristic: 'drive',
  minimal: 'minimal',
  cyberpunk: 'synthwave',
}

/** Les ambiances générées sont discrètes : ce facteur les met au niveau des fichiers. */
const STYLE_LEVEL = 3

/** Délai de stabilité de la sélection avant de changer d'ambiance sonore. */
const SETTLE_MS = 900

/* Écoute d'une ambiance depuis les paramètres (bouton « Écouter »). */
let preview: MusicTarget | null = null
const previewListeners = new Set<() => void>()
export function previewAmbience(target: MusicTarget | null) {
  preview = target
  previewListeners.forEach((listener) => listener())
}
const usePreview = () =>
  useSyncExternalStore(
    (listener) => {
      previewListeners.add(listener)
      return () => previewListeners.delete(listener)
    },
    () => preview,
  )

function useSettled<T>(value: T, delay: number): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), delay)
    return () => window.clearTimeout(timer)
  }, [value, delay])
  return settled
}

function usePageVisible(): boolean {
  const [visible, setVisible] = useState(() => document.visibilityState !== 'hidden')
  useEffect(() => {
    const update = () => setVisible(document.visibilityState !== 'hidden')
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [])
  return visible
}

/** Ambiance sonore d'un jeu (réglage `sound` : auto, aucune, générée ou fichier). */
export function gameSoundTarget(game: Game, sound: string, level: number): MusicTarget | null {
  if (sound === 'none') return null
  if (sound === 'auto' || isAmbienceId(sound)) {
    const style = sound === 'auto' ? autoAmbience(game) : (sound as AmbienceId)
    return { id: `style:${style}`, kind: 'style', style, level: level * STYLE_LEVEL }
  }
  const src = toSrc(sound)
  return src ? { id: `file:${sound}`, kind: 'file', src, level } : null
}

/**
 * Chef d'orchestre : choisit à chaque instant entre l'ambiance du jeu
 * sélectionné, la musique globale du pack ou le silence (partie en cours,
 * fenêtre réduite), et applique les volumes.
 */
export function useAudioDirector({
  preferences,
  game,
  onHome,
  anyRunning,
  gameRunning,
}: {
  preferences: Preferences
  game: Game | undefined
  onHome: boolean
  anyRunning: boolean
  gameRunning: boolean
}) {
  useAtmospheres()
  const visible = usePageVisible()

  useEffect(() => installAudioUnlock(), [])
  useEffect(() => {
    setBusVolumes({ master: preferences.masterVolume, sfx: preferences.sfxVolume })
  }, [preferences.masterVolume, preferences.sfxVolume])
  useEffect(() => {
    void preloadPack(preferences.soundPack)
  }, [preferences.soundPack])

  const settledGame = useSettled(game, SETTLE_MS)
  const atmosphere = atmosphereOf(settledGame?.id)
  const silenced = !visible || (anyRunning && preferences.atmosphereWhilePlaying !== 'keep')

  const previewing = usePreview()
  let target: MusicTarget | null = null
  if (previewing) target = previewing
  else if (!silenced) {
    const gameAmbience =
      onHome &&
      settledGame &&
      preferences.atmosphereSound &&
      atmosphere.soundEnabled &&
      atmosphereActive(preferences, atmosphere, gameRunning)
        ? gameSoundTarget(settledGame, atmosphere.sound, gainOf(preferences.ambienceVolume) * gainOf(atmosphere.soundVolume))
        : null
    if (gameAmbience) target = gameAmbience
    else if (preferences.musicEnabled) {
      const style = PACK_MUSIC[preferences.soundPack]
      target = { id: `style:${style}`, kind: 'style', style, level: gainOf(preferences.musicVolume) * STYLE_LEVEL }
    }
  }

  const key = target ? `${target.id}@${target.level.toFixed(3)}` : 'none'
  const targetRef = useRef(target)
  useEffect(() => {
    targetRef.current = target
  })
  useEffect(() => {
    setMusic(targetRef.current, preferences.masterVolume)
  }, [key, preferences.masterVolume])

  // Fermeture de l'application ou rechargement : silence immédiat.
  useEffect(() => () => setMusic(null, 0, 0.1), [])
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
