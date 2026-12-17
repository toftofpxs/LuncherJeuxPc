// Fonction Edge « admin-api » : API de la Developer Console Gaming Hub.
// La logique est dans handler.ts ; ici, seulement les services réels.
//
// - Connexion PostgreSQL avec le rôle dédié `gh_console` (CONSOLE_DB_URL),
//   jamais avec la clé service_role : ce rôle ne peut exécuter que le point
//   d'entrée de la console, et n'a aucun droit sur le contenu privé.
// - Déploiement sans vérification JWT (la console a ses propres comptes et
//   sessions, vérifiés par la base) :
//   `supabase functions deploy admin-api --no-verify-jwt`.
//
// Secrets (Edge Functions › Secrets) : CONSOLE_DB_URL, CONSOLE_TOTP_KEY,
// CONSOLE_ORIGINS. Voir console/README.md.
import postgres from 'npm:postgres@3.4.5'
import { createHandler, type Probe } from './handler.ts'

const env = (name: string) => Deno.env.get(name)?.trim() ?? ''

const DB_URL = env('CONSOLE_DB_URL')
const TOTP_KEY = env('CONSOLE_TOTP_KEY')
const ORIGINS = env('CONSOLE_ORIGINS').split(',').map((o) => o.trim()).filter(Boolean)
const SUPABASE_URL = env('SUPABASE_URL').replace(/\/$/, '')
const ANON_KEY = env('SUPABASE_ANON_KEY')

const missing = [
  ...(DB_URL ? [] : ['CONSOLE_DB_URL']),
  ...(TOTP_KEY ? [] : ['CONSOLE_TOTP_KEY']),
  ...(ORIGINS.length ? [] : ['CONSOLE_ORIGINS']),
]

// Mode transaction du pooler Supabase (port 6543) : pas de requêtes préparées.
const db = DB_URL ? postgres(DB_URL, { prepare: false, max: 4, idle_timeout: 20, connect_timeout: 10 }) : null

const probes: Probe[] = SUPABASE_URL
  ? [
      { service: 'auth', url: `${SUPABASE_URL}/auth/v1/health`, headers: { apikey: ANON_KEY } },
      { service: 'rest', url: `${SUPABASE_URL}/rest/v1/`, headers: { apikey: ANON_KEY }, okStatus: [200, 401, 404] },
      { service: 'storage', url: `${SUPABASE_URL}/storage/v1/bucket`, headers: { apikey: ANON_KEY }, okStatus: [200, 400, 401, 403] },
      { service: 'realtime', url: `${SUPABASE_URL}/realtime/v1/api/ping`, headers: { apikey: ANON_KEY }, okStatus: [200, 401, 404] },
      { service: 'auth-email', url: `${SUPABASE_URL}/functions/v1/auth-email`, okStatus: [200, 204, 400, 401, 405] },
      { service: 'gif-search', url: `${SUPABASE_URL}/functions/v1/gif-search`, okStatus: [200, 204, 400, 401, 405], optional: true },
      { service: 'steam-presence', url: `${SUPABASE_URL}/functions/v1/steam-presence`, okStatus: [200, 204, 400, 401, 405], optional: true },
      { service: 'steam-library', url: `${SUPABASE_URL}/functions/v1/steam-library`, okStatus: [200, 204, 400, 401, 405], optional: true },
    ]
  : []

const handler = db
  ? createHandler({
      sql: async (text, params) => (await db.unsafe(text, params as never[])) as unknown as Record<string, unknown>[],
      totpKey: TOTP_KEY,
      origins: ORIGINS,
      probes,
      fetch,
      now: () => Date.now(),
    })
  : null

Deno.serve((req) => {
  if (missing.length || !handler) {
    console.error(`admin-api : secrets manquants (${missing.join(', ')})`)
    return new Response(JSON.stringify({ error: 'not_configured' }), {
      status: 503,
      headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
    })
  }
  return handler(req)
})
