import { useEffect, useRef, useSyncExternalStore } from 'react'
import { updateService } from '../services/libraryService'
import { getPreferences, usePreferences } from '../settings/store'
import type { Game } from '../types/game'
import { ACTIVE_STATUSES, type UpdateInfo } from '../types/updates'

/**
 * État partagé des mises à jour (accueil, centre des mises à jour,
 * Paramètres). Les vérifications sont locales (fichiers des launchers) et
 * faites jeu par jeu : les résultats arrivent au fur et à mesure, sans
 * bloquer l'interface.
 */
type State = {
  items: Record<string, UpdateInfo>
  run: { running: boolean; checked: number; total: number; finishedAt: number | null }
  /** Demandes en cours d'envoi (anti double clic). */
  busy: Record<string, boolean>
  /** Dernière erreur d'une demande, par jeu. */
  errors: Record<string, string>
}

let state: State = {
  items: {},
  run: { running: false, checked: 0, total: 0, finishedAt: null },
  busy: {},
  errors: {},
}
const listeners = new Set<() => void>()
const set = (patch: Partial<State>) => {
  state = { ...state, ...patch }
  listeners.forEach((listener) => listener())
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
const store = (info: UpdateInfo) => set({ items: { ...state.items, [info.gameId]: info } })
const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error))

export const isActive = (info: UpdateInfo | undefined) => !!info && ACTIVE_STATUSES.includes(info.status)

let statesLoaded = false
/** Derniers états connus, affichés avant toute nouvelle vérification. */
export async function loadUpdateStates() {
  if (statesLoaded) return
  statesLoaded = true
  try {
    const list = await updateService.states()
    const items = { ...Object.fromEntries(list.map((info) => [info.gameId, info])), ...state.items }
    set({ items })
  } catch (error) {
    console.error('États des mises à jour illisibles', error)
  }
}

/** Demande la mise à jour au launcher officiel (une seule fois à la fois). */
export async function requestUpdate(game: Game): Promise<string | null> {
  if (state.busy[game.id] || isActive(state.items[game.id])) return null
  set({ busy: { ...state.busy, [game.id]: true } })
  try {
    store(await updateService.request(game.id))
    const { [game.id]: _, ...errors } = state.errors
    set({ errors })
    return null
  } catch (error) {
    const message = errorMessage(error)
    set({ errors: { ...state.errors, [game.id]: message } })
    return message
  } finally {
    const { [game.id]: _, ...busy } = state.busy
    set({ busy })
  }
}

/** Mise à jour automatique : uniquement pour les plateformes activées dont
 * le launcher accepte une demande. */
async function autoRequest(games: Game[]) {
  const prefs = getPreferences()
  if (!prefs.autoUpdate) return
  for (const game of games) {
    const info = state.items[game.id]
    if (info?.status === 'available' && info.canAuto && prefs.autoUpdatePlatforms[game.platform]) {
      await requestUpdate(game)
    }
  }
}

/** Parcourt les jeux installés et vérifie chacun. */
export async function checkUpdates(games: Game[]) {
  if (state.run.running || games.length === 0) return
  set({ run: { running: true, checked: 0, total: games.length, finishedAt: null } })
  for (const game of games) {
    try {
      store(await updateService.check(game.id))
    } catch (error) {
      console.error(`Vérification impossible : ${game.title}`, error)
    }
    set({ run: { ...state.run, checked: state.run.checked + 1 } })
  }
  set({ run: { ...state.run, running: false, finishedAt: Date.now() } })
  await autoRequest(games)
}

/** Re-vérifie seulement les jeux dont la mise à jour est en cours. */
async function refreshActive(games: Game[]) {
  for (const game of games) {
    if (!isActive(state.items[game.id])) continue
    try {
      store(await updateService.check(game.id))
    } catch {
      // Réessayé au prochain passage.
    }
  }
}

export function useUpdates(): State {
  return useSyncExternalStore(subscribe, () => state)
}

export type UpdateSummary = { available: number; active: number; upToDate: number; unavailable: number; failed: number }

export function summarize(items: Record<string, UpdateInfo>, games: Game[]): UpdateSummary {
  const summary: UpdateSummary = { available: 0, active: 0, upToDate: 0, unavailable: 0, failed: 0 }
  for (const game of games) {
    const status = items[game.id]?.status
    if (status === 'available' || status === 'action_required') summary.available++
    else if (status && ACTIVE_STATUSES.includes(status)) summary.active++
    else if (status === 'up_to_date' || status === 'done') summary.upToDate++
    else if (status === 'failed') summary.failed++
    else if (status === 'unavailable') summary.unavailable++
  }
  return summary
}

const ACTIVE_POLL_MS = 8000

/**
 * Recherche au démarrage, recherche périodique, suivi des mises à jour en
 * cours et notification de fin de vague. À monter une seule fois (App).
 */
export function useUpdateScheduler(games: Game[], ready: boolean) {
  const preferences = usePreferences()
  const { items } = useUpdates()
  const gamesRef = useRef(games)
  useEffect(() => {
    gamesRef.current = games
  })

  // Démarrage : derniers états connus, puis nouvelle recherche si demandée.
  const started = useRef(false)
  useEffect(() => {
    if (!ready || started.current) return
    started.current = true
    void loadUpdateStates().then(() => {
      if (getPreferences().updateCheckOnStart) void checkUpdates(gamesRef.current)
    })
  }, [ready])

  // Recherche périodique.
  const hours = Number(preferences.updateCheckHours)
  useEffect(() => {
    if (!ready || !hours) return
    const timer = window.setInterval(() => void checkUpdates(gamesRef.current), hours * 3600 * 1000)
    return () => window.clearInterval(timer)
  }, [ready, hours])

  // Mises à jour en cours : suivies jusqu'à la confirmation du launcher.
  const activeCount = games.filter((game) => isActive(items[game.id])).length
  useEffect(() => {
    if (!activeCount) return
    const timer = window.setInterval(() => void refreshActive(gamesRef.current), ACTIVE_POLL_MS)
    return () => window.clearInterval(timer)
  }, [activeCount])

  // Fin de vague : une notification quand plus rien n'est en cours.
  const tracked = useRef(new Set<string>())
  useEffect(() => {
    for (const game of games) if (isActive(items[game.id])) tracked.current.add(game.id)
    if (activeCount || tracked.current.size === 0) return
    const total = tracked.current.size
    const done = [...tracked.current].filter((id) => items[id]?.status === 'done').length
    tracked.current.clear()
    // Un seul jeu : sa propre notification « mis à jour » suffit.
    if (total > 1 && done > 0) void updateService.notifyFinished(done).catch(() => {})
  }, [items, games, activeCount])
}
