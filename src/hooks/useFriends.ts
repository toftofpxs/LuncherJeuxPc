import { useSyncExternalStore } from 'react'
import {
  accountService,
  friendlyError,
  friendsConfigured,
  friendsService,
  type ChosenStatus,
  type FriendEntry,
  type FriendRequest,
  type MyProfile,
} from '../services/friendsService'
import { isQuickMenuWindow } from '../services/quickMenuService'

/**
 * État partagé du compte et des amis (une seule source pour la page Amis,
 * la barre du haut et le Quick Menu). Dans la fenêtre principale, il envoie
 * aussi le signe de vie qui fait apparaître le joueur « en ligne ».
 */
export type FriendsState = {
  configured: boolean
  /** Session vérifiée (avant : on ne sait pas encore si un compte est ouvert). */
  ready: boolean
  userId: string | null
  me: MyProfile | null
  friends: FriendEntry[]
  requests: FriendRequest[]
  /** Dernière erreur de chargement (réseau…), `null` si tout va bien. */
  error: string | null
}

const HEARTBEAT_MS = 60_000
const REFRESH_MS = 45_000

let state: FriendsState = {
  configured: friendsConfigured,
  ready: !friendsConfigured,
  userId: null,
  me: null,
  friends: [],
  requests: [],
  error: null,
}
const listeners = new Set<() => void>()
const set = (patch: Partial<FriendsState>) => {
  state = { ...state, ...patch }
  listeners.forEach((listener) => listener())
}

let started = false
let stopSession: (() => void) | null = null
let stopLive: (() => void) | null = null

async function loadMe() {
  try {
    set({ me: await accountService.me(), error: null })
  } catch (error) {
    set({ error: friendlyError(error) })
  }
}

async function loadLists() {
  if (!state.userId) return
  try {
    const [friends, requests] = await Promise.all([friendsService.friends(), friendsService.requests()])
    set({ friends, requests, error: null })
  } catch (error) {
    set({ error: friendlyError(error) })
  }
}

let refreshTimer: ReturnType<typeof setTimeout> | undefined
/** Plusieurs événements rapprochés : une seule relecture. */
function scheduleRefresh() {
  clearTimeout(refreshTimer)
  refreshTimer = setTimeout(() => void loadLists(), 300)
}

/** Statut que verraient les amis, d'après une ligne `presence` reçue. */
function visibleStatus(row: Record<string, unknown>) {
  const lastSeen = typeof row.last_seen === 'string' ? Date.parse(row.last_seen) : NaN
  if (row.status === 'invisible' || !Number.isFinite(lastSeen) || Date.now() - lastSeen > 150_000) return 'offline'
  return row.status
}

function startLive(userId: string) {
  stopLive?.()
  const stops: Array<() => void> = []
  stops.push(
    friendsService.subscribe(userId, (kind, row) => {
      if (kind !== 'presence') return scheduleRefresh()
      if (row.user_id === userId) return
      // Simple signe de vie d'un ami déjà affiché avec ce statut : rien à relire.
      const friend = state.friends.find((item) => item.id === row.user_id)
      if (!friend || friend.status !== visibleStatus(row)) scheduleRefresh()
    }),
  )
  // Ami parti sans prévenir (PC éteint) : seul le temps écoulé le révèle.
  const poll = setInterval(() => void loadLists(), REFRESH_MS)
  stops.push(() => clearInterval(poll))

  if (!isQuickMenuWindow) {
    const beat = () => void accountService.heartbeat().catch(() => {})
    beat()
    const timer = setInterval(beat, HEARTBEAT_MS)
    const onUnload = () => void accountService.goOffline().catch(() => {})
    window.addEventListener('beforeunload', onUnload)
    stops.push(() => {
      clearInterval(timer)
      window.removeEventListener('beforeunload', onUnload)
    })
  }
  const onOnline = () => {
    void loadMe()
    void loadLists()
  }
  window.addEventListener('online', onOnline)
  stops.push(() => window.removeEventListener('online', onOnline))
  stopLive = () => stops.forEach((stop) => stop())
}

async function applySession(userId: string | null) {
  if (userId === state.userId && state.ready) return
  stopLive?.()
  stopLive = null
  set({ userId, ready: true, me: null, friends: [], requests: [], error: null })
  if (!userId) return
  await loadMe()
  await loadLists()
  if (state.userId === userId) startLive(userId)
}

function start() {
  if (started || !friendsConfigured) return
  started = true
  void accountService
    .session()
    .then((session) => applySession(session?.user.id ?? null))
    .catch((error) => set({ ready: true, error: friendlyError(error) }))
  stopSession = accountService.onSessionChange((session) => void applySession(session?.user.id ?? null))
}

function subscribe(listener: () => void) {
  start()
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useFriends(): FriendsState {
  return useSyncExternalStore(subscribe, () => state)
}

/** Actions : chacune relit ce qu'elle a changé. */
export const friendsActions = {
  refresh: () => Promise.all([loadMe(), loadLists()]),
  reloadMe: loadMe,
  reloadLists: loadLists,
  async setStatus(status: ChosenStatus) {
    await accountService.setStatus(status)
    if (state.me) set({ me: { ...state.me, status } })
  },
  async signOut() {
    stopLive?.()
    stopLive = null
    await accountService.signOut()
  },
  /** Pour les tests et le rechargement à chaud. */
  stop() {
    stopLive?.()
    stopSession?.()
    started = false
  },
  /** État courant, hors React (fournisseur social du Quick Menu). */
  current: () => {
    start()
    return state
  },
  subscribe,
}
