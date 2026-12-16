/**
 * Gaming Wrapped (fenêtre principale) : calcule les bilans mensuels de ce PC
 * à partir de l'historique local, les dépose sur le compte, récupère ceux des
 * autres PC du compte et fusionne le tout. Annonce le bilan du mois (et de
 * l'année) écoulé au début du mois suivant.
 *
 * Sans compte ou hors ligne, le Wrapped fonctionne avec les seules données
 * de ce PC. Un mois déjà déposé n'est jamais remplacé par une version plus
 * pauvre (historique local effacé, Hub réinstallé) : la version en ligne est
 * alors gardée.
 */
import { useSyncExternalStore } from 'react'
import { buildMonths, buildRecap, mergeMonths, monthKey, ofPeriod, prevMonth, unlockDates, validMonth, type MonthAgg } from '../lib/wrapped'
import { getPreferences } from '../settings/store'
import { friendlyError, friendsConfigured } from '../services/friendsService'
import { libraryService, systemService } from '../services/libraryService'
import { isQuickMenuWindow } from '../services/quickMenuService'
import { deviceId, wrappedService, type LocalGame } from '../services/wrappedService'
import { friendsActions } from './useFriends'

export type WrappedState = {
  status: 'idle' | 'loading' | 'ready' | 'error'
  error: string | null
  /** Agrégats mensuels fusionnés (tous les PC du compte), par mois « AAAA-MM ». */
  months: Record<string, MonthAgg>
  catalog: Map<string, LocalGame>
  /** PC dont les données sont incluses. */
  devices: number
  /** Synchronisation avec le compte. */
  online: 'signed-out' | 'synced' | 'offline' | 'disabled'
  /** Mois en cours (heure locale) au dernier calcul. */
  current: string
  /** Bilans prêts que le joueur n'a pas encore ouverts. */
  unseen: string[]
  /** Heure du dernier calcul (ms) : référence des périodes en cours. */
  now: number
}

const STARTUP_DELAY_MS = 15_000
const REFRESH_MS = 30 * 60_000
const STALE_MS = 2 * 60_000
const SEEN_KEY = 'gh-wrapped-seen'
const ANNOUNCED_KEY = 'gh-wrapped-announced'
/** « off » : bilans gardés sur ce PC seulement (choix du joueur). */
const SYNC_KEY = 'gh-wrapped-sync'
const syncEnabled = () => localStorage.getItem(SYNC_KEY) !== 'off'

let state: WrappedState = {
  status: 'idle',
  error: null,
  months: {},
  catalog: new Map(),
  devices: 1,
  online: 'signed-out',
  current: monthKey(new Date()),
  unseen: [],
  now: Date.now(),
}
const listeners = new Set<() => void>()
const set = (patch: Partial<WrappedState>) => {
  state = { ...state, ...patch }
  listeners.forEach((listener) => listener())
}

let loading: Promise<void> | null = null
let loadedAt = 0
let userId: string | null = null

const readList = (key: string): string[] => {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? '[]')
    return Array.isArray(value) ? value.filter((item) => typeof item === 'string') : []
  } catch {
    return []
  }
}
const writeList = (key: string, list: string[]) => localStorage.setItem(key, JSON.stringify(list.slice(-60)))

/** Mois (et année) écoulés dont le bilan est prêt. */
function readyPeriods(months: Record<string, MonthAgg>, catalog: Map<string, LocalGame>, now: Date): string[] {
  const current = monthKey(now)
  const previous = prevMonth(current)
  const out: string[] = []
  if (months[previous] && buildRecap(previous, months, catalog, now, 1).enough) out.push(previous)
  if (current.endsWith('-01')) {
    const year = String(now.getFullYear() - 1)
    if (buildRecap(year, months, catalog, now, 1).enough) out.push(year)
  }
  return out
}

async function load() {
  const now = new Date()
  const current = monthKey(now)
  set({ status: state.status === 'ready' ? 'ready' : 'loading', error: null })
  try {
    const [history, library] = await Promise.all([wrappedService.localHistory(current), libraryService.getGames().catch(() => [])])
    const catalog = new Map(history.games.map((game) => [game.id, game]))
    const local = buildMonths(history, unlockDates(library), current)
    const me = deviceId()
    let online: WrappedState['online'] = userId ? 'disabled' : 'signed-out'
    const mine: Record<string, MonthAgg> = { ...local }
    const others = new Map<string, Record<string, MonthAgg>>()

    if (userId && syncEnabled()) {
      try {
        const remote = await wrappedService.remote()
        const saved: Record<string, MonthAgg> = {}
        for (const report of remote) {
          const agg = validMonth(report.data, report.period)
          if (!agg) continue
          if (report.device === me) saved[report.period] = agg
          else {
            if (!others.has(report.device)) others.set(report.device, {})
            others.get(report.device)![report.period] = agg
          }
        }
        // À déposer : mois nouveaux ou enrichis. Une version en ligne plus riche est gardée.
        const uploads: { period: string; data: MonthAgg }[] = []
        for (const [period, agg] of Object.entries(local)) {
          const server = saved[period]
          if (server && (agg.minutes < server.minutes || agg.launches < server.launches)) {
            mine[period] = server
            continue
          }
          if (!server || JSON.stringify(server) !== JSON.stringify(agg)) uploads.push({ period, data: agg })
        }
        for (const [period, agg] of Object.entries(saved)) mine[period] ??= agg
        for (let index = 0; index < uploads.length; index += 36) await wrappedService.save(uploads.slice(index, index + 36))
        online = 'synced'
      } catch {
        online = 'offline'
      }
    }

    const periods = new Set([...Object.keys(mine), ...[...others.values()].flatMap((months) => Object.keys(months))])
    const months: Record<string, MonthAgg> = {}
    for (const period of periods) {
      const merged = mergeMonths([mine[period], ...[...others.values()].map((device) => device[period])].filter((agg): agg is MonthAgg => !!agg))
      if (merged) months[period] = merged
    }
    const devices = 1 + others.size

    const ready = readyPeriods(months, catalog, now)
    const seen = readList(SEEN_KEY)
    set({ status: 'ready', months, catalog, devices, online, current, now: now.getTime(), unseen: ready.filter((period) => !seen.includes(period)) })
    loadedAt = Date.now()
    announce(ready)
  } catch (error) {
    set({ status: state.status === 'ready' ? 'ready' : 'error', error: friendlyError(error) })
  }
}

/** Notification « Ton Wrapped est prêt », une fois par bilan. */
function announce(ready: string[]) {
  const announced = readList(ANNOUNCED_KEY)
  const fresh = ready.filter((period) => !announced.includes(period))
  if (fresh.length === 0) return
  writeList(ANNOUNCED_KEY, [...announced, ...fresh])
  if (getPreferences().notifyWrapped === false) return
  for (const period of fresh) {
    const year = /^\d{4}$/.test(period)
    void systemService
      .pushSocial({
        category: 'wrapped',
        title: year ? `Ton année ${period} en jeu est prête` : `Ton Gaming Wrapped ${ofPeriod(period)} est prêt`,
        body: year ? 'Revis ton année de gaming, écran par écran.' : 'Temps de jeu, top 5, habitudes et records : découvre ton mois.',
        target: `wrapped/${period}`,
        dedupe: `wrapped:${period}`,
        avatarUrl: null,
        toast: getPreferences().notifyBanners !== false && !(document.visibilityState === 'visible' && document.hasFocus()),
      })
      .catch(() => {})
  }
}

function refresh(force = false) {
  if (loading) return loading
  if (!force && Date.now() - loadedAt < STALE_MS && state.status === 'ready') return Promise.resolve()
  loading = load().finally(() => {
    loading = null
  })
  return loading
}

let started = false
function start() {
  if (started || isQuickMenuWindow) return
  started = true
  if (friendsConfigured) {
    userId = friendsActions.current().userId
    friendsActions.subscribe(() => {
      const next = friendsActions.current().userId
      if (next === userId) return
      userId = next
      if (state.status !== 'idle') void refresh(true)
    })
  }
  setTimeout(() => void refresh(true), STARTUP_DELAY_MS)
  setInterval(() => void refresh(true), REFRESH_MS)
}

function subscribe(listener: () => void) {
  start()
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useWrapped(): WrappedState {
  return useSyncExternalStore(subscribe, () => state)
}

export const wrappedActions = {
  /** Démarrage avec l'application (calcul et annonce même sans ouvrir la page). */
  start,
  /** Page ouverte : relit si les données ont plus de deux minutes. */
  refresh: (force = false) => {
    start()
    return refresh(force)
  },
  /** Bilan ouvert : il n'est plus signalé comme nouveau. */
  seen(period: string) {
    const seen = readList(SEEN_KEY)
    if (!seen.includes(period)) writeList(SEEN_KEY, [...seen, period])
    if (state.unseen.includes(period)) set({ unseen: state.unseen.filter((item) => item !== period) })
  },
  /** Efface les bilans enregistrés sur le compte et arrête leur sauvegarde (les données locales restent). */
  async clearOnline() {
    await wrappedService.clear()
    localStorage.setItem(SYNC_KEY, 'off')
    await refresh(true)
  },
  /** Reprend la sauvegarde des bilans sur le compte. */
  enableSync() {
    localStorage.removeItem(SYNC_KEY)
    return refresh(true)
  },
}
