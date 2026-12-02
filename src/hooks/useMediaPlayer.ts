import { useCallback, useEffect, useRef, useState } from 'react'
import { errorMessage } from '../lib/quickMenuFormat'
import { quickMenuService } from '../services/quickMenuService'
import type { MediaState } from '../types/quickMenu'
import { usePolling } from './usePolling'

/**
 * Lecture en cours (contrôles multimédias de Windows) : état relevé chaque
 * seconde, position extrapolée entre deux relevés, commandes, recherche
 * dans le morceau et volume du lecteur (ou volume général à défaut).
 */
export function useMediaPlayer(active: boolean) {
  const media = usePolling(() => quickMenuService.media(), 1000, active)
  const state: MediaState | null = media.data ?? null
  const audio = usePolling(() => quickMenuService.audio(null, state?.appId ?? null), 2000, active, state?.appId ?? '')
  const [now, setNow] = useState(() => Date.now())
  const playing = state?.status === 'playing'
  useEffect(() => {
    if (!active || !playing) return
    const timer = window.setInterval(() => setNow(Date.now()), 250)
    return () => window.clearInterval(timer)
  }, [active, playing])

  // Recherche en cours : la position affichée suit le curseur jusqu'à l'envoi.
  const [seeking, setSeeking] = useState<number | null>(null)
  const seekTimer = useRef(0)

  let position: number | null = null
  if (state?.positionMs != null && state.durationMs) {
    const elapsed = playing && state.updatedAtMs ? Math.max(0, now - state.updatedAtMs) : 0
    position = Math.min(state.durationMs, state.positionMs + elapsed)
  }
  if (seeking != null) position = seeking

  const [error, setError] = useState<string | null>(null)
  const refreshMedia = media.refresh
  const run = useCallback(
    async (action: 'toggle' | 'next' | 'previous') => {
      try {
        const accepted = await quickMenuService.mediaControl(action)
        setError(accepted ? null : 'Le lecteur a refusé la commande.')
      } catch (caught) {
        setError(errorMessage(caught))
      }
      window.setTimeout(() => void refreshMedia(), 250)
    },
    [refreshMedia],
  )

  const seek = useCallback(
    (ms: number) => {
      setSeeking(ms)
      window.clearTimeout(seekTimer.current)
      seekTimer.current = window.setTimeout(async () => {
        await quickMenuService.mediaControl('seek', ms).catch(() => false)
        await refreshMedia()
        setSeeking(null)
      }, 350)
    },
    [refreshMedia],
  )

  // Volume : celui du lecteur dans le mélangeur, sinon le volume général.
  const level = audio.data?.player ?? audio.data?.master ?? null
  const target: 'player' | 'master' = audio.data?.player ? 'player' : 'master'
  const [pendingVolume, setPendingVolume] = useState<number | null>(null)
  const refreshAudio = audio.refresh
  const setVolume = useCallback(
    async (percent: number) => {
      setPendingVolume(percent)
      await quickMenuService
        .setVolume(target, { volume: percent / 100 }, { player: state?.appId ?? null })
        .catch((caught) => setError(errorMessage(caught)))
      await refreshAudio()
      setPendingVolume(null)
    },
    [target, state?.appId, refreshAudio],
  )

  return {
    state,
    loading: media.data === undefined && !media.error,
    unavailable: media.error,
    position,
    error,
    run,
    seek,
    volume: pendingVolume ?? (level ? level.volume * 100 : null),
    volumeTarget: target,
    setVolume,
  }
}
