// Logique de la fonction Edge « auth-email », sans dépendance à Deno ni à un
// service précis (injectées par index.ts) : testable telle quelle sous Node
// (supabase/tests/auth-email.test.mjs).
//
// Deux sortes de requêtes :
//
// 1. Send Email Hook de Supabase Auth (en-têtes Standard Webhooks signés
//    avec SEND_EMAIL_HOOK_SECRET). Supabase Auth n'envoie plus ses e-mails :
//    il appelle ce hook à l'inscription (et au renvoi), au mot de passe oublié
//    et au changement d'adresse. On crée alors un jeton (32 octets
//    aléatoires ; seule l'empreinte SHA-256 va en base), puis on envoie
//    l'e-mail avec Resend.
//
// 2. Actions de la page publique (lien reçu) : vérifier l'état d'un lien,
//    confirmer l'adresse, confirmer la nouvelle adresse, choisir un nouveau
//    mot de passe. Le jeton est utilisé une seule fois (verrou en base) et
//    seule cette fonction (clé service_role) modifie le compte, via l'API
//    d'administration de Supabase Auth.
//
// Jamais : de jeton ni de mot de passe dans les journaux ; d'adresse
// révélée lors d'un mot de passe oublié (le hook n'est appelé que pour un
// compte existant, et répond toujours « envoyé » pour cet usage).
import { renderEmail, type EmailKind } from './templates.ts'

export type Mail = { to: string; subject: string; html: string; text: string }

export type AdminAttributes = { email?: string; password?: string; email_confirm?: boolean }

/** Erreur de l'API d'administration (code Supabase Auth, ex. `email_exists`). */
export type AdminError = { code?: string; status?: number; message?: string }

export type Deps = {
  /** Secret du hook tel que donné par Supabase (`v1,whsec_…`). */
  hookSecret: string
  /** Page publique qui reçoit les liens (ex. https://…github.io/…/auth/). */
  pageUrl: string
  /** Logo PNG en HTTPS pour les e-mails. */
  logoUrl: string
  /** Appel d'une fonction SQL (lignes renvoyées) ; lève une Error en cas d'échec. */
  rpc: (name: string, args: Record<string, unknown>) => Promise<unknown>
  /** Modification d'un compte Supabase Auth ; lève une AdminError. */
  updateUser: (userId: string, attributes: AdminAttributes) => Promise<void>
  /** Envoi d'un e-mail (Resend) ; lève une Error en cas d'échec. */
  sendMail: (mail: Mail) => Promise<void>
  log?: (event: string, detail?: Record<string, unknown>) => void
  now?: () => number
}

export const TTL_MINUTES: Record<EmailKind, number> = { verify: 24 * 60, reset: 60, email_change: 60 }

const HOOK_TOLERANCE_S = 5 * 60
const MAX_BODY = 16 * 1024
const TOKEN_RULE = /^[A-Za-z0-9_-]{43}$/

/* ---------------- Jetons ---------------- */

function base64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** 32 octets du générateur cryptographique, en base64url (43 caractères). */
export function newToken(): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(32)))
}

export async function hashToken(token: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)))
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('')
}

/* ---------------- Standard Webhooks ---------------- */

function base64Decode(value: string): Uint8Array {
  const binary = atob(value)
  return Uint8Array.from(binary, (c) => c.charCodeAt(0))
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

async function hmacBase64(secret: string, content: string): Promise<string> {
  const keyBytes = base64Decode(secret.replace(/^v1,/, '').replace(/^whsec_/, ''))
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(content)))
  let binary = ''
  for (const b of signature) binary += String.fromCharCode(b)
  return btoa(binary)
}

/** Signature Standard Webhooks (utilisée aussi par les tests). */
export async function signHook(secret: string, id: string, timestamp: number, body: string): Promise<string> {
  return `v1,${await hmacBase64(secret, `${id}.${timestamp}.${body}`)}`
}

async function verifyHook(secret: string, headers: Headers, body: string, nowMs: number): Promise<boolean> {
  const id = headers.get('webhook-id')
  const timestamp = Number(headers.get('webhook-timestamp'))
  const signatures = headers.get('webhook-signature')
  if (!id || !signatures || !Number.isFinite(timestamp)) return false
  if (Math.abs(nowMs / 1000 - timestamp) > HOOK_TOLERANCE_S) return false
  const expected = (await signHook(secret, id, timestamp, body)).slice(3)
  return signatures
    .split(' ')
    .map((part) => part.split(','))
    .some(([version, signature]) => version === 'v1' && typeof signature === 'string' && timingSafeEqual(signature, expected))
}

/* ---------------- Réponses ---------------- */

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { ...headers, 'Content-Type': 'application/json' } })

/** Erreur au format attendu par Supabase Auth pour un hook. */
const hookError = (status: number, message: string) => json({ error: { http_code: status, message } }, status)

/** Compte introuvable (inscription annulée après l'envoi, compte supprimé). */
const isMissingUser = (error: unknown) => {
  const e = error as AdminError | null
  return e?.code === 'user_not_found' || e?.status === 404 || /user not found/i.test(e?.message ?? '')
}

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : typeof error === 'object' && error && 'message' in error ? String((error as { message: unknown }).message) : String(error)

/* ---------------- Gestionnaire ---------------- */

type HookPayload = {
  user?: { id?: unknown; email?: unknown; new_email?: unknown; user_metadata?: { username?: unknown } | null }
  email_data?: { email_action_type?: unknown }
}

const ACTIONS: Record<string, EmailKind> = { signup: 'verify', recovery: 'reset', email_change: 'email_change' }

const PAGE_ACTION: Record<EmailKind, string> = { verify: 'verify', reset: 'reset', email_change: 'email-change' }

type TokenRow = { status: string; user_id?: string | null; email?: string | null }

export function createHandler(deps: Deps) {
  const log = deps.log ?? (() => {})
  const now = deps.now ?? Date.now
  const pageOrigin = new URL(deps.pageUrl).origin
  const cors = {
    'Access-Control-Allow-Origin': pageOrigin,
    'Access-Control-Allow-Headers': 'content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  }
  const pageJson = (body: unknown, status = 200) => json(body, status, cors)

  const firstRow = (rows: unknown): TokenRow => (Array.isArray(rows) ? rows[0] : rows) as TokenRow

  const linkFor = (kind: EmailKind, token: string) => {
    const url = new URL(deps.pageUrl)
    // Jeton dans le fragment : jamais envoyé au serveur de la page ni dans
    // un en-tête Referer.
    url.hash = new URLSearchParams({ action: PAGE_ACTION[kind], token }).toString()
    return url.toString()
  }

  /* ----- 1. Hook : créer le jeton et envoyer l'e-mail ----- */

  async function handleHook(request: Request, body: string): Promise<Response> {
    if (!(await verifyHook(deps.hookSecret, request.headers, body, now()))) {
      log('hook_rejected')
      return hookError(401, 'invalid_signature')
    }
    let payload: HookPayload
    try {
      payload = JSON.parse(body)
    } catch {
      return hookError(400, 'invalid_payload')
    }
    const action = String(payload.email_data?.email_action_type ?? '')
    const kind = ACTIONS[action]
    const userId = typeof payload.user?.id === 'string' ? payload.user.id : null
    if (!kind) {
      log('hook_unsupported', { action })
      return hookError(400, 'unsupported_email_action')
    }
    const recipient = kind === 'email_change' ? payload.user?.new_email : payload.user?.email
    if (!userId || typeof recipient !== 'string' || !recipient.includes('@')) return hookError(400, 'invalid_payload')
    // Mot de passe oublié : toujours « envoyé », quoi qu'il arrive, pour ne
    // rien laisser deviner du compte (limite atteinte, envoi échoué).
    const silent = kind === 'reset'

    const token = newToken()
    const hash = await hashToken(token)
    try {
      await deps.rpc('issue_email_token', { p_user: userId, p_purpose: kind, p_hash: hash, p_email: recipient, p_ttl_minutes: TTL_MINUTES[kind] })
    } catch (error) {
      const message = errorMessage(error)
      if (message.includes('email_rate_limited')) {
        log('email_rate_limited', { user: userId, kind })
        return silent ? json({}) : hookError(429, 'email_rate_limited')
      }
      log('token_store_failed', { user: userId, kind, error: message })
      return silent ? json({}) : hookError(503, 'email_send_failed')
    }

    const username = typeof payload.user?.user_metadata?.username === 'string' ? payload.user.user_metadata.username : null
    const mail = renderEmail({
      kind,
      link: linkFor(kind, token),
      username,
      ttlMinutes: TTL_MINUTES[kind],
      logoUrl: deps.logoUrl,
      newEmail: kind === 'email_change' ? recipient : null,
    })
    try {
      await deps.sendMail({ to: recipient, ...mail })
    } catch (error) {
      // Lien jamais reçu : on l'annule, pour que rien ne traîne en base.
      await deps.rpc('revoke_email_token', { p_hash: hash }).catch(() => {})
      log('email_send_failed', { user: userId, kind, error: errorMessage(error) })
      return silent ? json({}) : hookError(503, 'email_send_failed')
    }
    log('email_sent', { user: userId, kind })
    return json({})
  }

  /* ----- 2. Actions de la page ----- */

  const consume = async (kind: EmailKind, hash: string) =>
    firstRow(await deps.rpc('consume_email_token', { p_hash: hash, p_purpose: kind }))

  async function handlePage(body: string): Promise<Response> {
    let input: { action?: unknown; token?: unknown; purpose?: unknown; password?: unknown }
    try {
      input = JSON.parse(body)
    } catch {
      return pageJson({ status: 'bad_request' }, 400)
    }
    const token = typeof input.token === 'string' ? input.token : ''
    if (!TOKEN_RULE.test(token)) return pageJson({ status: 'invalid' })
    const hash = await hashToken(token)

    try {
      switch (input.action) {
        case 'check': {
          const kind = input.purpose as EmailKind
          if (!(kind in TTL_MINUTES)) return pageJson({ status: 'bad_request' }, 400)
          const row = firstRow(await deps.rpc('check_email_token', { p_hash: hash, p_purpose: kind }))
          // L'adresse n'est montrée que pour les liens valides d'adresse.
          const email = row.status === 'valid' && kind !== 'reset' ? row.email : undefined
          return pageJson({ status: row.status, email })
        }

        case 'verify': {
          const row = await consume('verify', hash)
          if (row.status !== 'ok') return pageJson({ status: row.status })
          try {
            await deps.updateUser(row.user_id!, { email_confirm: true })
          } catch (error) {
            if (isMissingUser(error)) return pageJson({ status: 'invalid' })
            await deps.rpc('release_email_token', { p_hash: hash }).catch(() => {})
            log('verify_failed', { user: row.user_id, error: errorMessage(error) })
            return pageJson({ status: 'service_unavailable' }, 503)
          }
          log('email_verified', { user: row.user_id })
          return pageJson({ status: 'ok', email: row.email })
        }

        case 'confirm_email_change': {
          const row = await consume('email_change', hash)
          if (row.status !== 'ok') return pageJson({ status: row.status })
          try {
            await deps.updateUser(row.user_id!, { email: row.email!, email_confirm: true })
          } catch (error) {
            if (isMissingUser(error)) return pageJson({ status: 'invalid' })
            const code = (error as AdminError)?.code
            if (code === 'email_exists' || /already been registered|already exists/i.test(errorMessage(error))) {
              log('email_change_taken', { user: row.user_id })
              return pageJson({ status: 'email_taken' })
            }
            await deps.rpc('release_email_token', { p_hash: hash }).catch(() => {})
            log('email_change_failed', { user: row.user_id, error: errorMessage(error) })
            return pageJson({ status: 'service_unavailable' }, 503)
          }
          log('email_changed', { user: row.user_id })
          return pageJson({ status: 'ok', email: row.email })
        }

        case 'reset_password': {
          const password = typeof input.password === 'string' ? input.password : ''
          const bytes = new TextEncoder().encode(password).length
          if (password.length < 8) return pageJson({ status: 'password_too_short' })
          if (bytes > 72) return pageJson({ status: 'password_too_long' })
          const row = await consume('reset', hash)
          if (row.status !== 'ok') return pageJson({ status: row.status })
          try {
            // L'API d'administration ferme toutes les sessions du compte
            // quand le mot de passe change ; le lien reçu par e-mail prouve
            // aussi la possession de l'adresse.
            await deps.updateUser(row.user_id!, { password, email_confirm: true })
          } catch (error) {
            if (isMissingUser(error)) return pageJson({ status: 'invalid' })
            await deps.rpc('release_email_token', { p_hash: hash }).catch(() => {})
            const code = (error as AdminError)?.code
            if (code === 'weak_password' || /Password should/i.test(errorMessage(error))) return pageJson({ status: 'weak_password' })
            log('reset_failed', { user: row.user_id, error: errorMessage(error) })
            return pageJson({ status: 'service_unavailable' }, 503)
          }
          log('password_reset', { user: row.user_id })
          return pageJson({ status: 'ok' })
        }

        default:
          return pageJson({ status: 'bad_request' }, 400)
      }
    } catch (error) {
      log('page_action_failed', { action: String(input.action), error: errorMessage(error) })
      return pageJson({ status: 'service_unavailable' }, 503)
    }
  }

  return async function handle(request: Request): Promise<Response> {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)
    const body = await request.text()
    if (body.length > MAX_BODY) return json({ error: 'payload_too_large' }, 413)
    if (request.headers.has('webhook-signature')) return handleHook(request, body)
    return handlePage(body)
  }
}
