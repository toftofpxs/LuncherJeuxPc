import { useCallback, useEffect, useMemo, useState } from 'react'
import { errorMessage } from '../lib/quickMenuFormat'
import { libraryService } from '../services/libraryService'
import { quickMenuService } from '../services/quickMenuService'
import type { Game } from '../types/game'
import type { QuickMenuContext, RunningGameInfo } from '../types/quickMenu'

/** Délai laissé au jeu pour se fermer normalement avant de proposer la
 * fermeture forcée. */
const GRACEFUL_CLOSE_MS = 8000

export type RunningEntry = { game: Game; info: RunningGameInfo }

/**
 * Jeu en cours vu par le Quick Menu : jeux qui tournent (le premier plan
 * d'abord), durée de session, retour au jeu et fermeture en deux temps
 * (normale, puis forcée si le jeu ne se ferme pas).
 */
export function useQuickMenuGame(games: Game[], context: QuickMenuContext | undefined, refreshContext: () => void) {
  const running = useMemo<RunningEntry[]>(() => {
    const byId = new Map(games.map((game) => [game.id, game]))
    return (context?.games ?? [])
      .map((info) => ({ info, game: byId.get(info.id) }))
      .filter((entry): entry is RunningEntry => !!entry.game)
      .sort((a, b) => Number(b.info.wasForeground) - Number(a.info.wasForeground))
  }, [games, context])

  const [chosenId, setChosenId] = useState<string | null>(null)
  const current = running.find((entry) => entry.game.id === chosenId) ?? running[0] ?? null

  // Durée de session, rafraîchie chaque seconde.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!current) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [current])
  const sessionSeconds = current?.info.startedAt ? now / 1000 - current.info.startedAt : null

  // Fermeture : id du jeu prié de se fermer, et moment de la demande.
  const [closing, setClosing] = useState<{ id: string; at: number } | null>(null)
  const stillRunning = !!closing && running.some((entry) => entry.game.id === closing.id)
  const canForce = stillRunning && !!closing && now - closing.at > GRACEFUL_CLOSE_MS
  useEffect(() => {
    if (!closing) return
    const timer = window.setInterval(refreshContext, 1500)
    return () => window.clearInterval(timer)
  }, [closing, refreshContext])
  useEffect(() => {
    if (closing && !stillRunning) {
      const timer = window.setTimeout(() => setClosing(null), 0)
      return () => window.clearTimeout(timer)
    }
  }, [closing, stillRunning])

  const returnToGame = useCallback(async (id: string) => {
    await quickMenuService.focusGame(id)
  }, [])

  const closeGame = useCallback(
    async (id: string, force: boolean): Promise<string | null> => {
      try {
        await quickMenuService.closeGame(id, force)
        setClosing({ id, at: Date.now() })
        refreshContext()
        return null
      } catch (error) {
        return errorMessage(error)
      }
    },
    [refreshContext],
  )

  const recent = useMemo(
    () =>
      games
        .filter((game) => game.lastPlayed)
        .sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0))
        .slice(0, 6),
    [games],
  )

  const launch = useCallback(async (game: Game): Promise<string | null> => {
    try {
      await libraryService.launch(game.id)
      // Le jeu prendra le premier plan : le menu se ferme sans rien restaurer.
      await quickMenuService.close()
      return null
    } catch (error) {
      return errorMessage(error)
    }
  }, [])

  return {
    running,
    current,
    choose: setChosenId,
    sessionSeconds,
    closingId: stillRunning ? closing?.id ?? null : null,
    canForce,
    returnToGame,
    closeGame,
    recent,
    launch,
  }
}
