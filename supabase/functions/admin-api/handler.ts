// Logique de la fonction Edge « admin-api » (Developer Console), sans
// dépendance à Deno : testable sous Node (supabase/tests/admin-api.test.mjs).
//
// - Connexion à PostgreSQL avec le rôle `gh_console` (jamais la clé
//   service_role). Ce rôle n'exécute que `console.call` et les étapes de
//   connexion : la session et la permission sont vérifiées par la base à
//   chaque requête, et le contenu des conversations est illisible par
//   construction (privilèges PostgreSQL).
// - Ici : mot de passe (PBKDF2), code TOTP, jeton de session (seule son
//   empreinte SHA-256 va en base), CORS, flux temps réel, sondes.
// - Jamais de mot de passe, de jeton ni de secret dans les journaux.
import {
  decryptSecret, DUMMY_HASH, encryptSecret, hashPassword, newToken, newTotpSecret, otpauthUrl,
  passwordProblem, sha256Hex, temporaryPassword, verifyPassword, verifyTotp,
} from './crypto.ts'

export type Sql = (text: string, params: unknown[]) => Promise<Record<string, unknown>[]>

/** `optional` : fonction facultative ; absente (404), elle est « non déployée », pas en panne. */
export type Probe = { service: string; url: string; headers?: Record<string, string>; okStatus?: number[]; optional?: boolean }

export type Deps = {
  sql: Sql
  /** Clé AES-256 (base64) des secrets TOTP. */
  totpKey: string
  /** Origines autorisées (CORS), ex. https://…github.io */
  origins: string[]
  /** Sondes de monitoring (Auth, REST, Storage, Realtime, fonctions Edge). */
  probes: Probe[]
  fetch: typeof fetch
  now: () => number
  /** Durée d'un flux temps réel avant reconnexion (ms). */
  streamMs?: number
  pollMs?: number
}

const HTTP: Record<string, number> = {
  session_invalid: 401, session_expired: 401, not_authenticated: 401,
  forbidden: 403, not_found: 404, unknown_function: 404, rate_limited: 429,
}

class ApiError extends Error {
  code: string
  status: number
  detail?: string
  constructor(code: string, status = 400, detail?: string) {
    super(code)
    this.code = code
    this.status = status
    this.detail = detail
  }
}

/** Code d'erreur lisible depuis une exception PostgreSQL (`raise exception 'code'`). */
export function errorCode(e: unknown): { code: string; detail?: string } {
  if (e instanceof ApiError) return { code: e.code, detail: e.detail }
  const err = e as { message?: string; detail?: string; code?: string }
  const msg = String(err?.message ?? '')
  // Codes métier : `raise exception 'code'` (P0001) seulement.
  if ((err?.code === 'P0001' || err?.code === undefined) && /^[a-z_]{3,40}$/.test(msg)) return { code: msg, detail: err.detail ?? undefined }
  if (err?.code === '42501') return { code: 'forbidden' }
  if (err?.code === '23505') return { code: 'duplicate' }
  if (err?.code === '23514' || err?.code === '22P02' || err?.code === '22007') return { code: 'invalid_input' }
  return { code: 'server_error' }
}

function clientIp(req: Request): string {
  return (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim().slice(0, 80) || 'unknown'
}

function bearer(req: Request): string | null {
  const h = req.headers.get('authorization') ?? ''
  const m = /^Bearer ([A-Za-z0-9_-]{40,60})$/.exec(h)
  return m ? m[1] : null
}

export function createHandler(deps: Deps) {
  const { sql } = deps

  const one = async (text: string, params: unknown[]) => {
    const rows = await sql(text, params)
    return rows[0] ? Object.values(rows[0])[0] as Record<string, unknown> : null
  }

  const log = (level: string, event: string, message: string, meta: Record<string, unknown> = {}) =>
    sql('select console.write_log($1, $2, $3, $4, $5, null, $6::text::jsonb)', ['admin-api', level, event, message, null, JSON.stringify(meta)]).catch(() => {})

  function cors(req: Request): Record<string, string> {
    const origin = req.headers.get('origin') ?? ''
    const allowed = deps.origins.includes(origin)
    return {
      ...(allowed ? { 'access-control-allow-origin': origin, vary: 'origin' } : {}),
      'access-control-allow-methods': 'POST, OPTIONS',
      'access-control-allow-headers': 'authorization, content-type',
      'access-control-max-age': '600',
    }
  }

  function json(req: Request, status: number, body: unknown): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: {
        ...cors(req),
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
      },
    })
  }

  async function body(req: Request): Promise<Record<string, unknown>> {
    const text = await req.text()
    if (text.length > 64 * 1024) throw new ApiError('payload_too_large', 413)
    if (!text) return {}
    try {
      const parsed = JSON.parse(text)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
    } catch {
      /* ci-dessous */
    }
    throw new ApiError('invalid_json')
  }

  /* ---------------- Connexion ---------------- */

  async function login(req: Request) {
    const b = await body(req)
    const email = String(b.email ?? '').trim().toLowerCase().slice(0, 200)
    const password = String(b.password ?? '')
    const ip = clientIp(req)
    const look = await one('select console.auth_lookup($1, $2)', [email, ip]) as { status: string; account?: string; hash?: string }
    if (look.status === 'locked') {
      await verifyPassword(password, DUMMY_HASH)
      throw new ApiError('too_many_attempts', 429)
    }
    const ok = await verifyPassword(password, look.hash ?? DUMMY_HASH)
    const token = newToken()
    const res = await one('select console.auth_password_result($1, $2, $3, $4, $5, $6)', [
      email, look.account ?? null, ok && look.status === 'ok', ip, (req.headers.get('user-agent') ?? '').slice(0, 300), await sha256Hex(token),
    ]) as { status: string; stage?: string; name?: string }
    if (res.status !== 'ok') throw new ApiError('invalid_credentials', 401)
    return { token, stage: res.stage, name: res.name }
  }

  async function pending(token: string) {
    const p = await one('select console.auth_pending($1)', [await sha256Hex(token)]) as Record<string, unknown>
    if (p.status !== 'ok') throw new ApiError('session_expired', 401)
    return p as { stage: string; email: string; secret: string | null; pending: string | null; last_step: number }
  }

  async function setPassword(req: Request, token: string) {
    const b = await body(req)
    const p = await pending(token)
    if (p.stage !== 'password') throw new ApiError('wrong_stage', 409)
    const password = String(b.new_password ?? '')
    const problem = passwordProblem(password, p.email)
    if (problem) throw new ApiError(problem)
    const r = await one('select console.auth_set_password($1, $2)', [await sha256Hex(token), await hashPassword(password)]) as { status: string; stage: string }
    if (r.status !== 'ok') throw new ApiError('session_expired', 401)
    return { stage: r.stage }
  }

  async function enroll(token: string) {
    const p = await pending(token)
    if (p.stage !== 'enroll') throw new ApiError('wrong_stage', 409)
    const secret = newTotpSecret()
    await one('select console.auth_enroll_begin($1, $2)', [await sha256Hex(token), await encryptSecret(secret, deps.totpKey)])
    return { secret, otpauth: otpauthUrl(secret, p.email) }
  }

  async function verify(req: Request, token: string) {
    const b = await body(req)
    const p = await pending(token)
    if (p.stage !== 'enroll' && p.stage !== 'mfa') throw new ApiError('wrong_stage', 409)
    const sealed = p.stage === 'enroll' ? p.pending : p.secret
    if (!sealed) throw new ApiError('enroll_first', 409)
    const step = await verifyTotp(await decryptSecret(sealed, deps.totpKey), String(b.code ?? '').replace(/\s/g, ''), deps.now())
    const r = await one('select console.auth_mfa_result($1, $2, $3)', [await sha256Hex(token), step !== null, step]) as { status: string }
    if (r.status === 'expired') throw new ApiError('session_expired', 401)
    if (r.status !== 'ok') throw new ApiError('invalid_code', 401)
    return { stage: 'active' }
  }

  /* ---------------- API ---------------- */

  async function call(token: string, fn: string, args: Record<string, unknown>, req: Request) {
    const r = await one('select console.call($1, $2, $3::text::jsonb, $4, $5)', [
      fn, await sha256Hex(token), JSON.stringify(args), clientIp(req), (req.headers.get('user-agent') ?? '').slice(0, 300),
    ])
    if (r && typeof r === 'object' && !Array.isArray(r) && typeof (r as { _error?: string })._error === 'string') {
      throw new ApiError((r as { _error: string })._error, 401)
    }
    return r
  }

  async function rpc(req: Request, token: string, fn: string) {
    const args = await body(req)
    if (!/^[a-z][a-z0-9_]{1,40}$/.test(fn)) throw new ApiError('unknown_function', 404)
    // Mots de passe temporaires : générés ici, montrés une seule fois.
    if (fn === 'admin_create' || (fn === 'admin_update' && args.action === 'reset_password')) {
      const temp = temporaryPassword()
      const result = await call(token, fn, { ...args, password_hash: await hashPassword(temp) }, req)
      return { ...(result as object), temporary_password: temp }
    }
    if ('password_hash' in args) throw new ApiError('invalid_input')
    if (fn === 'monitoring_probe') return probe(req, token)
    return call(token, fn, args, req)
  }

  /* ---------------- Monitoring ---------------- */

  async function timed(service: string, run: () => Promise<{ ok: boolean; detail?: string; absent?: boolean }>) {
    const t0 = deps.now()
    try {
      const r = await run()
      return { service, ok: r.ok, latency_ms: Math.round(deps.now() - t0), detail: r.detail ?? null, absent: r.absent ?? false }
    } catch (e) {
      return { service, ok: false, latency_ms: Math.round(deps.now() - t0), detail: String((e as Error)?.message ?? e).slice(0, 200) }
    }
  }

  async function probe(req: Request, token: string) {
    await call(token, 'me', { _passive: true }, req)
    const checks = await Promise.all([
      timed('database', async () => {
        await sql('select 1', [])
        return { ok: true }
      }),
      ...deps.probes.map((p) => timed(p.service, async () => {
        const ctrl = new AbortController()
        const timer = setTimeout(() => ctrl.abort(), 5000)
        try {
          const res = await deps.fetch(p.url, { method: 'GET', headers: p.headers, signal: ctrl.signal })
          await res.body?.cancel()
          if (p.optional && res.status === 404) return { ok: true, absent: true }
          const ok = (p.okStatus ?? [200]).includes(res.status)
          return { ok, detail: ok ? undefined : `HTTP ${res.status}` }
        } finally {
          clearTimeout(timer)
        }
      })),
    ])
    const present = checks.filter((c) => !c.absent).map(({ absent: _absent, ...c }) => c)
    await call(token, 'health_record', { checks: present, _passive: true }, req)
    const db = await call(token, 'db_health', { _passive: true }, req)
    return { checks: present, absent: checks.filter((c) => c.absent).map((c) => c.service), db, at: new Date(deps.now()).toISOString() }
  }

  /* ---------------- Flux temps réel (SSE sur fetch) ---------------- */

  function stream(req: Request, token: string, after: number): Response {
    const encoder = new TextEncoder()
    const streamMs = deps.streamMs ?? 110_000
    const pollMs = deps.pollMs ?? 2000
    let closed = false
    const body = new ReadableStream({
      async start(controller) {
        const send = (event: string, data: unknown) => {
          if (!closed) controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`))
        }
        const end = deps.now() + streamMs
        let last = after
        let tick = 0
        try {
          while (!closed && deps.now() < end) {
            const feed = await call(token, 'activity_feed', { after: last, limit: 100, _passive: true }, req) as { events: unknown[]; last_id: number }
            if (feed.events.length) send('events', feed.events)
            last = Math.max(last, Number(feed.last_id) || last)
            if (tick % 5 === 0) {
              send('online', await call(token, 'live_online', { _passive: true }, req))
            }
            send('ping', { last_id: last })
            tick++
            await new Promise((r) => setTimeout(r, pollMs))
          }
          send('reconnect', { last_id: last })
        } catch (e) {
          const { code } = errorCode(e)
          send('error', { code })
        } finally {
          if (!closed) {
            closed = true
            controller.close()
          }
        }
      },
      cancel() {
        closed = true
      },
    })
    return new Response(body, {
      headers: {
        ...cors(req),
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store',
        'x-accel-buffering': 'no',
      },
    })
  }

  /* ---------------- Routage ---------------- */

  return async function handle(req: Request): Promise<Response> {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) })
    const origin = req.headers.get('origin')
    if (origin && !deps.origins.includes(origin)) return json(req, 403, { error: 'origin_not_allowed' })
    if (req.method !== 'POST') return json(req, 405, { error: 'method_not_allowed' })
    const path = new URL(req.url).pathname.replace(/^.*\/admin-api/, '') || '/'
    try {
      if (path === '/auth/login') return json(req, 200, await login(req))
      const token = bearer(req)
      if (!token) throw new ApiError('session_invalid', 401)
      if (path === '/auth/password') return json(req, 200, await setPassword(req, token))
      if (path === '/auth/enroll') return json(req, 200, await enroll(token))
      if (path === '/auth/verify') return json(req, 200, await verify(req, token))
      if (path === '/auth/logout') {
        await one('select console.auth_logout($1)', [await sha256Hex(token)])
        return json(req, 200, { ok: true })
      }
      if (path === '/stream') {
        const b = await body(req)
        await call(token, 'me', { _passive: true }, req)
        return stream(req, token, Number(b.after) || 0)
      }
      const m = /^\/rpc\/([a-z0-9_]+)$/.exec(path)
      if (m) return json(req, 200, { data: await rpc(req, token, m[1]) })
      return json(req, 404, { error: 'not_found' })
    } catch (e) {
      const { code, detail } = errorCode(e)
      const status = e instanceof ApiError ? e.status : (HTTP[code] ?? (code === 'server_error' ? 500 : 400))
      if (status >= 500) {
        // Journal de la fonction (dashboard) : type et message seulement, jamais les paramètres.
        const err = e as { name?: string; message?: string; code?: string }
        console.error(`admin-api ${path} : ${err?.name ?? 'Error'} ${err?.code ?? ''} ${String(err?.message ?? e).slice(0, 300)}`)
        await log('error', 'request_failed', `Erreur interne sur ${path}`, { path, pg_code: (e as { code?: string })?.code ?? null })
      }
      return json(req, status, { error: code, ...(detail && status < 500 && !/password|token|secret/i.test(detail) ? { detail: String(detail).slice(0, 200) } : {}) })
    }
  }
}
