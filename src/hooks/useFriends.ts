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
import { hubStatusService } from '../services/hubStatusService'
import { isQuickMenuWindow } from '../services/quickMenuService'
import { socialSystemService } from '../services/socialSystemService'
import { startActivityPublisher } from '../social/activityPublisher'
import { startLibraryPublisher } from '../social/libraryPublisher'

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
  /** Listes lues au moins une fois depuis la connexion. */
  listsLoaded: boolean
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
  listsLoaded: false,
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
    set({ friends, requests, listsLoaded: true, error: null })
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

function startLive(userId: string) {
  stopLive?.()
  const stops: Array<() => void> = []
  stops.push(
    friendsService.subscribe(userId, (kind, row) => {
      // friend_presence ne change que sur un vrai changement visible
      // (statut, jeu, partie rejoignable) : chaque événement est relu.
      if (kind === 'presence' && row.user_id === userId) return
      scheduleRefresh()
    }),
  )
  // Ami parti sans prévenir (PC éteint) : seul le temps écoulé le révèle.
  const poll = setInterval(() => void loadLists(), REFRESH_MS)
  stops.push(() => clearInterval(poll))

  if (!isQuickMenuWindow) {
    stops.push(startActivityPublisher())
    stops.push(startLibraryPublisher())
    void socialSystemService.prewarmToast().catch(() => {})
    // Compte suspendu, banni ou sessions fermées depuis la console : le
    // serveur le signale au signe de vie et la session est fermée ici.
    const beat = () =>
      void hubStatusService
        .heartbeat()
        .then((account) => {
          if (account.state !== 'ok' && state.userId === userId) void accountService.signOut().catch(() => {})
        })
        .catch(() => {})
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
  set({ userId, ready: true, me: null, friends: [], requests: [], listsLoaded: false, error: null })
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
