/**
 * Trophées du compte connecté (fenêtre principale) : déclare au serveur ce
 * que seul ce PC connaît (jeux de la bibliothèque, sessions mesurées,
 * lancements depuis le Hub, sections ouvertes), demande une évaluation
 * régulière et annonce ce qui vient d'être obtenu. Le serveur décide de tout
 * (voir `trophyService`) : rien n'est débloqué ici.
 *
 * Annonces : une animation dans le Hub, ou la fenêtre flottante par-dessus le
 * jeu quand le Hub n'est pas au premier plan, plus une entrée du centre de
 * notifications. Plusieurs trophées d'un coup (premier passage d'un compte
 * déjà actif) : les deux premiers, puis un récapitulatif.
 *
 * GH Coins : le solde vient du serveur (profil), relu au retour sur la
 * fenêtre (achat fait depuis un autre PC) ; chaque gain est annoncé, avec le
 * trophée ou le défi qui l'a rapporté, ou seul (événements, rattrapage).
 */
import { useSyncExternalStore } from 'react'
import { playSfx } from '../audio/sfx'
import { getPreferences } from '../settings/store'
import { friendsConfigured } from '../services/friendsService'
import { libraryService, systemService } from '../services/libraryService'
import { isQuickMenuWindow } from '../services/quickMenuService'
import { formatCoins } from '../services/coinService'
import { RARITIES, RARITY_LABEL, trophyService, type HubSection, type Rarity, type SyncResult, type TrophyProfile } from '../services/trophyService'
import { gameKey } from '../social/librarySnapshot'
import type { Game } from '../types/game'
import { friendsActions } from './useFriends'

/** Annonce affichée dans le Hub. */
export type TrophyAnnouncement =
  | { kind: 'trophy'; key: string; id: string; name: string; description: string; rarity: Rarity; icon: string; xp: number; coins: number }
  | { kind: 'challenge'; key: string; id: string; name: string; xp: number; coins: number; icon: string }
  | { kind: 'level'; key: string; level: number }
  | { kind: 'summary'; key: string; count: number; xp: number; coins: number }
  /** GH Coins gagnés hors trophée et défi annoncés (événements, saisons, rattrapage). */
  | { kind: 'coins'; key: string; amount: number; reason: string; count: number }

export type TrophyState = {
  /** Profil trophées du joueur connecté (`null` : pas encore lu, ou hors ligne). */
  profile: Extract<TrophyProfile, { visible: true }> | null
  /** Incrémenté à chaque changement côté serveur : les pages relisent. */
  version: number
  queue: TrophyAnnouncement[]
  /** Service sans la migration des trophées. */
  unavailable: boolean
  /** Solde de GH Coins (`null` : inconnu). */
  coins: number | null
  /** Dernier gain de GH Coins (animation du solde) : montant et horodatage. */
  coinPulse: { amount: number; at: number } | null
}

const SYNC_MS = 3 * 60_000
const REPORT_MS = 10 * 60_000
const FIRST_REPORT_MS = 12_000
/** Annonces individuelles par évaluation ; au-delà, un récapitulatif. */
const MAX_INDIVIDUAL = 2

let state: TrophyState = { profile: null, version: 0, queue: [], unavailable: false, coins: null, coinPulse: null }
const listeners = new Set<() => void>()
const set = (patch: Partial<TrophyState>) => {
  state = { ...state, ...patch }
  listeners.forEach((listener) => listener())
}

let userId: string | null = null
let stopLive: (() => void) | null = null
let syncing = false
let pendingSync: ReturnType<typeof setTimeout> | undefined
const discovered = new Set<string>()
let announced = 0

const isMissing = (error: unknown) => /Fonction pas encore disponible|Could not find the function/i.test(String(error))

async function loadProfile() {
  if (!userId) return
  try {
    const profile = await trophyService.profile(userId)
    if (profile?.visible) set({ profile, unavailable: false, coins: profile.coins })
  } catch (error) {
    if (isMissing(error)) set({ unavailable: true })
  }
}

function announce(result: SyncResult) {
  const preferences = getPreferences()
  const items: TrophyAnnouncement[] = []
  const stamp = `${Date.now()}-${announced++}`
  const trophies = [...result.unlocked].sort((a, b) => rank(b.rarity) - rank(a.rarity))
  for (const trophy of trophies.slice(0, MAX_INDIVIDUAL))
    items.push({ kind: 'trophy', key: `t-${trophy.id}-${stamp}`, ...trophy, coins: trophy.coins ?? 0 })
  const rest = trophies.slice(MAX_INDIVIDUAL)
  for (const challenge of result.challenges.slice(0, 1))
    items.push({ kind: 'challenge', key: `c-${challenge.id}-${stamp}`, ...challenge, coins: challenge.coins ?? 0 })
  const extra = rest.length + Math.max(0, result.challenges.length - 1)
  if (extra > 0) {
    const others = [...rest, ...result.challenges.slice(1)]
    const xp = others.reduce((sum, item) => sum + item.xp, 0)
    const coins = others.reduce((sum, item) => sum + (item.coins ?? 0), 0)
    items.push({ kind: 'summary', key: `s-${stamp}`, count: extra, xp, coins })
  }
  // GH Coins qui n'accompagnent pas un trophée ou un défi déjà annoncé.
  const reasons = new Set([...result.unlocked.map((item) => `Trophée « ${item.name} »`), ...result.challenges.map((item) => `Défi « ${item.name} »`)])
  const loose = result.coins.filter((gain) => gain.retro || !reasons.has(gain.reason))
  if (loose.length) {
    const amount = loose.reduce((sum, gain) => sum + gain.amount, 0)
    const reason = loose.length === 1 ? loose[0].reason : loose.every((gain) => gain.retro) ? 'Trophées et défis déjà obtenus' : `${loose.length} récompenses`
    items.push({ kind: 'coins', key: `g-${stamp}`, amount, reason, count: loose.length })
  }
  if (result.level > result.levelBefore) items.push({ kind: 'level', key: `l-${result.level}-${stamp}`, level: result.level })
  if (result.coinsGained > 0) {
    const pulse = { amount: result.coinsGained, at: Date.now() }
    set({ coinPulse: pulse })
    setTimeout(() => state.coinPulse === pulse && set({ coinPulse: null }), 4000)
  }
  if (!items.length) return

  const foreground = document.visibilityState === 'visible' && document.hasFocus()
  if (preferences.notifyTrophies !== false) {
    set({ queue: [...state.queue, ...items].slice(-8) })
    if (foreground && preferences.trophySound !== false) playSfx('trophy')
    // Centre de notifications (une entrée par trophée) et, hors du Hub, fenêtre flottante.
    for (const trophy of trophies)
      void push(`Trophée ${RARITY_LABEL[trophy.rarity].toLowerCase()} : ${trophy.name}`, `+${trophy.xp} XP${trophy.coins ? ` · +${formatCoins(trophy.coins)} GH Coins` : ''} · ${trophy.description}`, `trophies/${trophy.id}`, `trophy:${trophy.id}`, !foreground && trophies.indexOf(trophy) === 0)
    for (const challenge of result.challenges)
      void push(`Défi réussi : ${challenge.name}`, `+${challenge.xp} XP${challenge.coins ? ` · +${formatCoins(challenge.coins)} GH Coins` : ''}`, 'trophies/challenges', `challenge:${challenge.id}:${new Date().toISOString().slice(0, 10)}`, !foreground && !trophies.length)
    for (const gain of loose.filter((item) => !item.retro))
      void push(`+${formatCoins(gain.amount)} GH Coins`, gain.reason, 'ghstore/earn', `coins:${gain.kind}:${gain.reason}`, !foreground && !trophies.length && !result.challenges.length)
    if (result.level > result.levelBefore)
      void push(`Niveau ${result.level} atteint`, 'Votre niveau Gaming Hub progresse.', 'trophies', `level:${result.level}`, !foreground && !trophies.length && !result.challenges.length)
  }
}

const rank = (rarity: Rarity) => RARITIES.indexOf(rarity)

function push(title: string, body: string, target: string, dedupe: string, toast: boolean) {
  return systemService
    .pushSocial({ category: 'trophy', title, body, target, dedupe, avatarUrl: null, toast: toast && getPreferences().notifyBanners !== false })
    .catch(() => {})
}

async function sync() {
  if (!userId || syncing) return
  syncing = true
  try {
    const result = await trophyService.sync()
    if (result.throttled) return
    const changed = result.unlocked.length || result.challenges.length || result.rewards.length || result.xpGained || result.coinsGained
    if (result.coinsBalance !== null) set({ coins: result.coinsBalance })
    if (changed) {
      announce(result)
      set({ version: state.version + 1 })
    }
    if (changed || !state.profile) await loadProfile()
  } catch (error) {
    if (isMissing(error)) set({ unavailable: true })
  } finally {
    syncing = false
  }
}

/** Évaluation dans `delay` ms (plusieurs demandes rapprochées : une seule). */
function scheduleSync(delay = 2500) {
  clearTimeout(pendingSync)
  pendingSync = setTimeout(() => void sync(), delay)
}

/** Jeux de la bibliothèque et sessions mesurées des 90 derniers jours. */
async function report() {
  if (!userId) return
  try {
    const [games, sessions] = await Promise.all([libraryService.getGames(), libraryService.recentSessions().catch(() => [])])
    const keys = new Map(games.map((game) => [game.id, gameKey(game)]))
    const since = Date.now() / 1000 - 90 * 86_400
    const played = sessions
      .filter((session) => keys.has(session.gameId) && session.startedAt >= since && (session.durationSeconds ?? 0) >= 60)
      .slice(0, 500)
      .map((session) => ({
        key: keys.get(session.gameId)!,
        started_at: new Date(session.startedAt * 1000).toISOString(),
        minutes: Math.min(1440, Math.round(session.durationSeconds! / 60)),
      }))
    await trophyService.report([...new Set(keys.values())].slice(0, 2000), played)
    scheduleSync(1500)
  } catch {
    // Hors ligne, déclaration trop rapprochée ou migration absente : prochain passage.
  }
}

function startLive() {
  stopLive?.()
  const first = setTimeout(() => void report(), FIRST_REPORT_MS)
  const syncTimer = setInterval(() => void sync(), SYNC_MS)
  const reportTimer = setInterval(() => void report(), REPORT_MS)
  // Amis ajoutés ou retirés : évaluation sans attendre le passage suivant.
  let friendCount = friendsActions.current().friends.length
  const stopFriends = friendsActions.subscribe(() => {
    const count = friendsActions.current().friends.length
    if (count !== friendCount) {
      friendCount = count
      scheduleSync(4000)
    }
  })
  // Retour sur le Hub : évaluation, et relecture du solde et de l'équipement
  // (achat ou personnalisation faits depuis une autre session).
  const onFocus = () => {
    scheduleSync(800)
    void loadProfile()
    set({ version: state.version + 1 })
  }
  window.addEventListener('focus', onFocus)
  void sync()
  stopLive = () => {
    clearTimeout(first)
    clearTimeout(pendingSync)
    clearInterval(syncTimer)
    clearInterval(reportTimer)
    stopFriends()
    window.removeEventListener('focus', onFocus)
  }
}

function applyUser(next: string | null) {
  if (next === userId) return
  stopLive?.()
  stopLive = null
  userId = next
  discovered.clear()
  set({ profile: null, queue: [], version: state.version + 1, unavailable: false, coins: null, coinPulse: null })
  if (next && !isQuickMenuWindow) startLive()
}

let started = false
function start() {
  if (started || !friendsConfigured) return
  started = true
  applyUser(friendsActions.current().userId)
  friendsActions.subscribe(() => applyUser(friendsActions.current().userId))
}

function subscribe(listener: () => void) {
  start()
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useTrophies(): TrophyState {
  return useSyncExternalStore(subscribe, () => state)
}

export const trophyActions = {
  /** Section du Hub ouverte (une déclaration par section et par lancement). */
  discover(section: HubSection) {
    start()
    if (!userId || discovered.has(section)) return
    discovered.add(section)
    trophyService.discover(section).then(
      (isNew) => isNew && scheduleSync(1200),
      () => discovered.delete(section),
    )
  },
  /** Jeu lancé depuis le Hub. */
  launched(game: Game) {
    if (!userId) return
    void trophyService.launched(gameKey(game)).then(() => scheduleSync(3000), () => {})
  },
  /** Après une action qui peut débloquer quelque chose (achat, objet porté…). */
  refresh: () => {
    scheduleSync(300)
    void loadProfile()
  },
  /** Relit seulement le profil (solde et équipement après un achat). */
  reloadProfile: loadProfile,
  /** Solde confirmé par le serveur (réponse d'un achat). */
  setCoins: (coins: number) => set({ coins, profile: state.profile ? { ...state.profile, coins } : null }),
  dismiss(key: string) {
    set({ queue: state.queue.filter((item) => item.key !== key) })
  },
  bump: () => set({ version: state.version + 1 }),
}
