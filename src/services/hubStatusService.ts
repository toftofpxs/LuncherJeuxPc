import { useSyncExternalStore } from 'react'
import { friendsConfigured, rpc, supabase } from './friendsService'
import { isDesktop, settingsService } from './libraryService'

/**
 * État publié par l'équipe Gaming Hub (Developer Console) : maintenance,
 * fonctionnalités coupées, versions minimale et conseillée, annonces, et
 * état du compte (avertissement, suspension, déconnexion forcée).
 */
export type Announcement = {
  id: string
  title: string
  body: string
  level: 'info' | 'event' | 'warning' | 'critical'
  starts_at: string
  ends_at: string | null
}

export type HubStatus = {
  maintenance: { active: boolean; message: string; starts_at: string | null; ends_at: string | null; scheduled: boolean } | null
  features: Record<string, boolean>
  versions: { minimum: string | null; recommended: string | null }
  announcements: Announcement[]
  /** Prochaine heure où l'état change tout seul (annonce ou maintenance programmée). */
  next_change_at?: string | null
}

export type AccountState =
  | { state: 'ok' }
  | { state: 'suspended'; kind: 'suspension' | 'ban'; until: string | null; reason: string | null }
  | { state: 'revoked' }

export type CosmeticArt = Record<string, { glyph?: string; color?: string }>

type Store = {
  status: HubStatus | null
  account: AccountState
  appVersion: string | null
  art: CosmeticArt
  dismissed: string[]
}

const DISMISSED_KEY = 'gaming-hub:announcements-read'
/** Filet de sécurité si le temps réel est coupé. */
const STATUS_MS = 5 * 60_000
/** setTimeout ne gère pas plus de ~24,8 jours. */
const MAX_TIMER_MS = 2 ** 31 - 1

let nextChangeTimer: ReturnType<typeof setTimeout> | undefined
/** Relit l'état pile quand une annonce ou une maintenance programmée commence ou finit. */
function scheduleNextChange(at: string | null | undefined) {
  clearTimeout(nextChangeTimer)
  const delay = at ? Date.parse(at) - Date.now() : NaN
  if (!Number.isFinite(delay) || delay > MAX_TIMER_MS) return
  nextChangeTimer = setTimeout(() => void hubStatusService.refresh(), Math.max(delay, 0) + 1000)
}

const readDismissed = (): string[] => {
  try {
    const raw = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? '[]')
    return Array.isArray(raw) ? raw.filter((id) => typeof id === 'string').slice(-100) : []
  } catch {
    return []
  }
}

let store: Store = { status: null, account: { state: 'ok' }, appVersion: null, art: {}, dismissed: readDismissed() }
const listeners = new Set<() => void>()
const set = (patch: Partial<Store>) => {
  store = { ...store, ...patch }
  listeners.forEach((listener) => listener())
}

let versionPromise: Promise<string | null> | null = null
const appVersion = () =>
  (versionPromise ??= (isDesktop ? settingsService.appVersion() : Promise.resolve<string | null>(null))
    .catch(() => null)
    .then((version) => {
      set({ appVersion: version })
      return version
    }))

const osName = () => {
  const agent = navigator.userAgent
  if (/Windows NT 10/.test(agent)) return 'Windows'
  if (/Windows/.test(agent)) return 'Windows (ancien)'
  if (/Mac OS X/.test(agent)) return 'macOS'
  if (/Linux/.test(agent)) return 'Linux'
  return 'Autre'
}

/** Fonction pas encore déployée côté serveur : on retombe sur l'ancien appel. */
const missingFunction = (error: unknown) => /Could not find the function|PGRST202|does not exist/i.test(error instanceof Error ? error.message : String(error))

const compareVersions = (a: string, b: string) => {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0)
  return 0
}

let legacyHeartbeat = false

export const hubStatusService = {
  /**
   * Signe de vie du compte (statut, version du Hub, système) ; renvoie l'état
   * du compte décidé côté serveur.
   */
  async heartbeat(status?: string | null): Promise<AccountState> {
    if (!legacyHeartbeat) {
      try {
        const result = await rpc<AccountState>('hub_heartbeat', {
          new_status: status ?? null,
          app_version: await appVersion(),
          os: osName(),
        })
        const account = result && typeof result === 'object' && 'state' in result ? result : ({ state: 'ok' } as const)
        if (account.state !== store.account.state) set({ account })
        return account
      } catch (error) {
        if (!missingFunction(error)) throw error
        legacyHeartbeat = true
      }
    }
    await rpc<void>('heartbeat', status ? { new_status: status } : undefined)
    return { state: 'ok' }
  },

  /** Compte rouvert, ou session fermée par le joueur : état remis à zéro. */
  resetAccount() {
    if (store.account.state !== 'ok') set({ account: { state: 'ok' } })
  },

  async refresh() {
    if (!friendsConfigured) return
    try {
      const status = await rpc<HubStatus>('hub_status')
      if (status) {
        set({
          status: {
            maintenance: status.maintenance ?? null,
            features: status.features ?? {},
            versions: status.versions ?? { minimum: null, recommended: null },
            announcements: Array.isArray(status.announcements) ? status.announcements : [],
          },
        })
        scheduleNextChange(status.next_change_at)
      }
    } catch {
      // Serveur pas encore à jour ou hors ligne : rien à afficher.
    }
    void appVersion()
  },

  async loadArt() {
    if (!friendsConfigured) return
    try {
      const art = await rpc<CosmeticArt>('cosmetic_art')
      if (art && typeof art === 'object') set({ art })
    } catch {
      // Sans visuels personnalisés, les badges gardent leur symbole par défaut.
    }
  },

  dismiss(id: string) {
    const dismissed = [...store.dismissed.filter((other) => other !== id), id].slice(-100)
    localStorage.setItem(DISMISSED_KEY, JSON.stringify(dismissed))
    set({ dismissed })
  },

  /** Fonctionnalité coupée par l'équipe (absente : active). */
  featureEnabled: (name: string) => store.status?.features[name] !== false,

  /** Version du Hub sous la version minimale exigée. */
  outdated(): boolean {
    const minimum = store.status?.versions.minimum
    return !!(minimum && store.appVersion && compareVersions(store.appVersion, minimum) < 0)
  },

  /**
   * Signalement d'un joueur à la modération. Pour un message, seuls les
   * messages reçus de ce joueur et choisis ici sont joints au dossier.
   */
  reportPlayer: (input: { target: string; category: string; description: string; context: 'profile' | 'message' | 'group'; messageIds?: string[] }) =>
    rpc<string>('report_player', {
      target: input.target,
      category: input.category,
      description: input.description,
      context: input.context,
      message_ids: input.messageIds ?? [],
    }),

  /** Erreur du launcher remontée au suivi technique (sans données personnelles). */
  async reportError(event: string, message: string, meta: Record<string, string | number | boolean> = {}) {
    if (!friendsConfigured) return
    try {
      const { data } = await supabase().auth.getSession()
      if (!data.session) return
      await rpc('report_client_log', { level: 'error', event: event.slice(0, 60), message: message.slice(0, 500), meta: { ...meta, version: store.appVersion ?? '' } })
    } catch {
      // Le suivi ne doit jamais gêner le Hub.
    }
  },

  subscribe(listener: () => void) {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  },
  get: () => store,
}

let started = false
/** Relit l'état publié au lancement puis toutes les 5 minutes. */
export function startHubStatus() {
  if (started || !friendsConfigured) return
  started = true
  void hubStatusService.refresh()
  void hubStatusService.loadArt()
  setInterval(() => void hubStatusService.refresh(), STATUS_MS)
  window.addEventListener('online', () => void hubStatusService.refresh())
  window.addEventListener('focus', () => void hubStatusService.refresh())
  // Signal envoyé par la base à chaque annonce ou réglage modifié depuis la
  // console (canal public, sans aucune donnée) : relecture immédiate.
  let burst: ReturnType<typeof setTimeout> | undefined
  supabase()
    .channel('hub-status')
    .on('broadcast', { event: 'changed' }, () => {
      clearTimeout(burst)
      burst = setTimeout(() => {
        void hubStatusService.refresh()
        void hubStatusService.loadArt()
      }, 300)
    })
    .subscribe((state) => {
      // Reconnexion après une coupure : des changements ont pu être manqués.
      if (state === 'SUBSCRIBED') void hubStatusService.refresh()
    })
}

export function useHubStatus() {
  return useSyncExternalStore(hubStatusService.subscribe, hubStatusService.get)
}

/** Visuel d'un objet créé depuis la console (badge), s'il en a un. */
export const cosmeticArt = (id: string) => store.art[id]

/** Erreurs remontées : une même erreur au plus une fois par minute. */
const recent = new Map<string, number>()
export function installErrorReporting() {
  const send = (event: string, error: unknown) => {
    const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
    const key = event + message
    const now = Date.now()
    if ((recent.get(key) ?? 0) > now - 60_000) return
    recent.set(key, now)
    void hubStatusService.reportError(event, message)
  }
  window.addEventListener('error', (event) => send('window_error', event.error ?? event.message))
  window.addEventListener('unhandledrejection', (event) => send('unhandled_rejection', event.reason))
}
