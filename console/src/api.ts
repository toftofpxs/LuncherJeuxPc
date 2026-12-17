// Accès à admin-api. Le jeton de session vit en mémoire et dans sessionStorage
// (onglet courant seulement, effacé à la fermeture) ; aucune clé ni aucun
// secret dans cette application : chaque requête est vérifiée par la base.

declare global {
  interface Window {
    GH_CONSOLE?: { supabaseUrl?: string }
  }
}

export const SUPABASE_URL = (window.GH_CONSOLE?.supabaseUrl ?? '').replace(/\/$/, '')
export const API_URL = SUPABASE_URL ? `${SUPABASE_URL}/functions/v1/admin-api` : ''

const TOKEN_KEY = 'gh-console-token'
let token: string | null = sessionStorage.getItem(TOKEN_KEY)
const listeners = new Set<() => void>()

export function getToken() {
  return token
}
export function setToken(t: string | null) {
  token = t
  if (t) sessionStorage.setItem(TOKEN_KEY, t)
  else sessionStorage.removeItem(TOKEN_KEY)
}
/** Appelé quand la session devient invalide (expirée, révoquée). */
export function onSessionLost(fn: () => void) {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

export class ApiError extends Error {
  code: string
  status: number
  detail?: string
  constructor(code: string, status: number, detail?: string) {
    super(code)
    this.code = code
    this.status = status
    this.detail = detail
  }
}

async function post(path: string, payload: unknown, auth = true): Promise<unknown> {
  if (!API_URL) throw new ApiError('not_configured', 0)
  let res: Response
  try {
    res = await fetch(`${API_URL}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(auth && token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(payload ?? {}),
      credentials: 'omit',
      cache: 'no-store',
    })
  } catch {
    throw new ApiError('network', 0)
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new ApiError(data.error ?? 'server_error', res.status, data.detail)
    if (res.status === 401 && auth && path.startsWith('/rpc/')) {
      setToken(null)
      listeners.forEach((l) => l())
    }
    throw err
  }
  return data
}

export const auth = {
  login: (email: string, password: string) =>
    post('/auth/login', { email, password }, false) as Promise<{ token: string; stage: Stage; name: string }>,
  setPassword: (new_password: string) => post('/auth/password', { new_password }) as Promise<{ stage: Stage }>,
  enroll: () => post('/auth/enroll', {}) as Promise<{ secret: string; otpauth: string }>,
  verify: (code: string) => post('/auth/verify', { code }) as Promise<{ stage: Stage }>,
  logout: () => post('/auth/logout', {}).catch(() => null),
}

export type Stage = 'password' | 'enroll' | 'mfa' | 'active'

/** Appel d'une fonction de la console (`console.api_<fn>`). */
export async function rpc<T = unknown>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const r = (await post(`/rpc/${fn}`, args)) as { data: T }
  return r.data
}

/* ---------------- Flux temps réel ---------------- */

export type StreamHandlers = {
  onEvent: (event: string, data: unknown) => void
  onState?: (state: 'live' | 'reconnecting' | 'stopped') => void
}

/** Flux SSE lu avec fetch (en-tête d'autorisation), reconnecté sans fin. */
export function openStream(after: number, h: StreamHandlers): () => void {
  let stopped = false
  let last = after
  let ctrl: AbortController | null = null
  let delay = 1000

  const loop = async () => {
    while (!stopped) {
      ctrl = new AbortController()
      try {
        const res = await fetch(`${API_URL}/stream`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
          body: JSON.stringify({ after: last }),
          signal: ctrl.signal,
          cache: 'no-store',
        })
        if (res.status === 401) {
          setToken(null)
          listeners.forEach((l) => l())
          break
        }
        if (!res.ok || !res.body) throw new Error(String(res.status))
        h.onState?.('live')
        delay = 1000
        const reader = res.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ''
        for (;;) {
          const { value, done } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
          let idx
          while ((idx = buffer.indexOf('\n\n')) >= 0) {
            const chunk = buffer.slice(0, idx)
            buffer = buffer.slice(idx + 2)
            const event = /^event: (.*)$/m.exec(chunk)?.[1] ?? 'message'
            const raw = /^data: (.*)$/m.exec(chunk)?.[1]
            if (!raw) continue
            const data = JSON.parse(raw)
            if ((event === 'ping' || event === 'reconnect') && typeof data.last_id === 'number') last = Math.max(last, data.last_id)
            if (event === 'error' && (data.code === 'session_invalid' || data.code === 'session_expired')) {
              setToken(null)
              listeners.forEach((l) => l())
              stopped = true
            }
            h.onEvent(event, data)
          }
        }
      } catch {
        if (stopped) break
        h.onState?.('reconnecting')
        await new Promise((r) => setTimeout(r, delay))
        delay = Math.min(delay * 2, 15000)
      }
    }
    h.onState?.('stopped')
  }
  void loop()
  return () => {
    stopped = true
    ctrl?.abort()
  }
}

export function avatarUrl(path: string | null | undefined): string | null {
  if (!path || !SUPABASE_URL) return null
  return `${SUPABASE_URL}/storage/v1/object/public/avatars/${path.split('/').map(encodeURIComponent).join('/')}`
}
