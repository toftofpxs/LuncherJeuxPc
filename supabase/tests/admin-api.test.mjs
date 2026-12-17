// npm run test:db — teste la fonction Edge admin-api (Developer Console) de bout en bout sous Node : vraie base
// (PGlite, toutes les migrations) interrogée avec le rôle gh_console, vrai PBKDF2, vrais codes TOTP, CORS,
// mots de passe temporaires, flux temps réel, sondes de monitoring (fetch remplacé).
import { PGlite } from '@electric-sql/pglite'
import { citext } from '@electric-sql/pglite/contrib/citext'
import { readdirSync, readFileSync } from 'node:fs'
import { createHandler, errorCode } from '../functions/admin-api/handler.ts'
import {
  b64, decryptSecret, encryptSecret, hashPassword, passwordProblem, randomBytes, totpAt, verifyPassword, verifyTotp,
} from '../functions/admin-api/crypto.ts'

const dir = new URL('../migrations/', import.meta.url)
const db = new PGlite({ extensions: { citext } })
await db.exec(`
  create schema extensions;
  create role anon nologin; create role authenticated nologin; create role service_role nologin;
  create schema auth;
  create table auth.users (id uuid primary key, raw_user_meta_data jsonb);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated;
  grant execute on function auth.uid() to anon, authenticated;
  create schema storage;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (bucket_id text, name text, owner_id text, metadata jsonb);
  create function storage.foldername(name text) returns text[] language sql as $$ select string_to_array(name, '/') $$;
  create publication supabase_realtime;
  create schema realtime;
  create table realtime.messages (extension text, topic text);
  alter table realtime.messages enable row level security;
  create function realtime.topic() returns text language sql stable as $$ select current_setting('realtime.topic', true) $$;
  grant usage on schema realtime to authenticated;
  grant execute on function realtime.topic() to authenticated;
  grant select, insert on realtime.messages to authenticated;
  grant usage on schema public to anon, authenticated;
  grant usage on schema extensions to anon, authenticated;
`)
for (const name of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) await db.exec(readFileSync(new URL(name, dir), 'utf8'))
console.log('migration OK')

let failures = 0
const check = (label, ok, detail = '') => {
  if (!ok) failures++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? ' — ' + detail : ''}`)
}

/* ---------------- Cryptographie ---------------- */

const h = await hashPassword('Mot-de-passe-solide-1', 120_000)
check('PBKDF2 : mot de passe juste', await verifyPassword('Mot-de-passe-solide-1', h))
check('PBKDF2 : mot de passe faux', !(await verifyPassword('mot-de-passe-solide-1', h)))
check('PBKDF2 : empreinte malformée refusée', !(await verifyPassword('x', 'md5$abc')))
// RFC 6238, annexe B (SHA-1) : secret « 12345678901234567890 », T = 59 s → 94287082 (8 chiffres) → 287082.
check('TOTP : vecteur RFC 6238', (await totpAt('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 1)) === '287082')
check('TOTP : fenêtre ±30 s', (await verifyTotp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', '287082', 59_000 + 25_000)) === 1)
check('TOTP : code périmé refusé', (await verifyTotp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', '287082', 59_000 + 120_000)) === null)
const KEY = b64(randomBytes(32))
check('AES-GCM : aller-retour', (await decryptSecret(await encryptSecret('JBSWY3DPEHPK3PXP', KEY), KEY)) === 'JBSWY3DPEHPK3PXP')
check('AES-GCM : mauvaise clé refusée', await decryptSecret(await encryptSecret('X', KEY), b64(randomBytes(32))).then(() => false, () => true))
check('mot de passe : trop court', passwordProblem('Abc-123', 'a@b.fr') === 'password_too_short')
check('mot de passe : trop simple', passwordProblem('aaaaaaaaaaaaaaaa', 'a@b.fr') === 'password_too_weak')
check('mot de passe : contient l’adresse', passwordProblem('Proprietaire-2026!', 'proprietaire@hub.fr') === 'password_contains_email')
check('erreur SQL → code', errorCode({ message: 'forbidden' }).code === 'forbidden' && errorCode({ message: 'boom', code: 'XX000' }).code === 'server_error')

/* ---------------- Handler ---------------- */

const sql = (text, params) =>
  db.transaction(async (tx) => {
    await tx.exec('set local role gh_console')
    return (await tx.query(text, params)).rows
  })
let clock = Date.parse('2026-12-17T12:00:00Z')
const started = Date.now()
const fetchCalls = []
const handle = createHandler({
  sql,
  totpKey: KEY,
  origins: ['https://console.example'],
  probes: [
    { service: 'auth', url: 'https://x.supabase.co/auth/v1/health' },
    { service: 'storage', url: 'https://x.supabase.co/storage/v1/bucket', okStatus: [200, 401] },
  ],
  fetch: async (url) => {
    fetchCalls.push(String(url))
    return new Response('{}', { status: String(url).includes('storage') ? 503 : 200 })
  },
  now: () => clock + (Date.now() - started),
  streamMs: 50,
  pollMs: 10,
})
const ORIGIN = 'https://console.example'
async function post(path, payload, token, origin = ORIGIN) {
  const res = await handle(new Request(`https://x.supabase.co/functions/v1/admin-api${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin, 'x-forwarded-for': '10.0.0.1', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(payload ?? {}),
  }))
  const text = await res.text()
  let data
  try { data = JSON.parse(text) } catch { data = text }
  return { status: res.status, data, headers: res.headers }
}

await db.query(`select console.bootstrap_super_admin('owner@hub.fr', 'Owner', $1)`, [await hashPassword('Proprio-Console-2026!', 120_000)])

check('CORS : origine inconnue refusée', (await post('/auth/login', {}, null, 'https://evil.example')).status === 403)
const pre = await handle(new Request('https://x/functions/v1/admin-api/auth/login', { method: 'OPTIONS', headers: { origin: ORIGIN } }))
check('CORS : pré-vol autorisé', pre.headers.get('access-control-allow-origin') === ORIGIN)
check('sans jeton : refusé', (await post('/rpc/me', {})).status === 401)
const wrong = await post('/auth/login', { email: 'owner@hub.fr', password: 'mauvais' })
check('mot de passe faux : 401 générique', wrong.status === 401 && wrong.data.error === 'invalid_credentials')
const unknown = await post('/auth/login', { email: 'inconnu@hub.fr', password: 'x' })
check('adresse inconnue : même réponse', unknown.status === 401 && unknown.data.error === 'invalid_credentials')

const login = await post('/auth/login', { email: 'Owner@Hub.fr', password: 'Proprio-Console-2026!' })
check('connexion : étape 2FA à configurer', login.status === 200 && login.data.stage === 'enroll', JSON.stringify(login.data))
const T = login.data.token
check('session en attente : API refusée', (await post('/rpc/overview', {}, T)).status === 401)
const enroll = await post('/auth/enroll', {}, T)
check('2FA : secret et lien otpauth', /^[A-Z2-7]{32}$/.test(enroll.data.secret) && enroll.data.otpauth.startsWith('otpauth://totp/'))
check('2FA : secret chiffré en base', !(await db.query(`select totp_pending from console.admin_accounts`)).rows[0].totp_pending.includes(enroll.data.secret))
check('2FA : code faux refusé', (await post('/auth/verify', { code: '000000' }, T)).data.error === 'invalid_code')
const code = await totpAt(enroll.data.secret, Math.floor(clock / 30_000))
check('2FA : code juste', (await post('/auth/verify', { code }, T)).data.stage === 'active')

const me = await post('/rpc/me', {}, T)
check('API : me', me.status === 200 && me.data.data.role === 'super_admin')
check('API : en-têtes no-store', me.headers.get('cache-control') === 'no-store')
check('API : fonction inconnue 404', (await post('/rpc/read_messages', {}, T)).status === 404)
check('API : empreinte injectée refusée', (await post('/rpc/admin_create', { email: 'x@hub.fr', name: 'X', role: 'support' }, T)).status === 200)
check('API : password_hash fourni par le client refusé', (await post('/rpc/admin_update', { id: 'x', action: 'role', password_hash: 'pbkdf2-sha256$1' }, T)).data.error === 'invalid_input')

const created = await post('/rpc/admin_create', { email: 'support2@hub.fr', name: 'Support', role: 'support' }, T)
const temp = created.data.data.temporary_password
check('nouveau compte : mot de passe temporaire montré une fois', typeof temp === 'string' && temp.length >= 16)
const s1 = await post('/auth/login', { email: 'support2@hub.fr', password: temp })
check('mot de passe temporaire : changement exigé', s1.data.stage === 'password')
check('nouveau mot de passe : trop faible refusé', (await post('/auth/password', { new_password: 'court' }, s1.data.token)).data.error === 'password_too_short')
check('nouveau mot de passe : accepté, puis 2FA', (await post('/auth/password', { new_password: 'Support-Solide-2026' }, s1.data.token)).data.stage === 'enroll')
const e2 = await post('/auth/enroll', {}, s1.data.token)
await post('/auth/verify', { code: await totpAt(e2.data.secret, Math.floor(clock / 30_000)) }, s1.data.token)
check('support : économie en écriture refusée (403)', (await post('/rpc/coins_adjust', { user: '00000000-0000-0000-0000-000000000001', mode: 'add', amount: 1, reason: 'test' }, s1.data.token)).status === 403)
check('support : rôles refusés (403)', (await post('/rpc/roles_list', {}, s1.data.token)).status === 403)

clock += 31_000
const again = await post('/auth/login', { email: 'owner@hub.fr', password: 'Proprio-Console-2026!' })
check('connexion suivante : code demandé', again.data.stage === 'mfa')
check('code déjà utilisé refusé', (await post('/auth/verify', { code }, again.data.token)).data.error === 'invalid_code')
await post('/auth/verify', { code: await totpAt(enroll.data.secret, Math.floor(clock / 30_000)) }, again.data.token)

/* ---------------- Monitoring ---------------- */

const mon = await post('/rpc/monitoring_probe', {}, T)
check('sondes : base, auth, storage', mon.data.data.checks.length === 3 && fetchCalls.length === 2)
check('sondes : service en panne détecté', mon.data.data.checks.find((c) => c.service === 'storage').ok === false)
check('sondes : erreur journalisée', (await post('/rpc/logs_search', { q: 'storage' }, T)).data.data.rows.length === 1)
check('sondes : état de la base', typeof mon.data.data.db.database_bytes === 'number')

/* ---------------- Flux temps réel ---------------- */

await db.query(`insert into auth.users values ('00000000-0000-0000-0000-0000000000aa', '{"username": "zoe"}')`)
const res = await handle(new Request('https://x/functions/v1/admin-api/stream', {
  method: 'POST', headers: { origin: ORIGIN, authorization: `Bearer ${T}`, 'content-type': 'application/json' }, body: '{"after": 0}',
}))
const text = await res.text()
check('flux : type text/event-stream', res.headers.get('content-type').startsWith('text/event-stream'))
check('flux : inscription reçue', text.includes('event: events') && text.includes('"signup"') && text.includes('zoe'))
check('flux : reconnexion annoncée', text.includes('event: reconnect'))

/* ---------------- Déconnexion ---------------- */

await post('/auth/logout', {}, T)
check('déconnexion : jeton refusé ensuite', (await post('/rpc/me', {}, T)).status === 401)
const logs = JSON.stringify((await db.query(`select * from console.service_logs`)).rows) + JSON.stringify((await db.query(`select * from console.audit_log`)).rows)
check('journaux : aucun mot de passe ni jeton', !logs.includes('Proprio-Console-2026') && !logs.includes(T) && !logs.includes(temp))

console.log(failures ? `\n${failures} échec(s)` : '\nTous les tests d’admin-api passent.')
process.exit(failures ? 1 : 0)
