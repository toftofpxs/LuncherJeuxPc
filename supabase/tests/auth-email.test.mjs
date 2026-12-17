// npm run test:auth-email — teste les e-mails de compte (migration
// 20261218000000_email_tokens.sql + fonction Edge auth-email) sur un vrai
// PostgreSQL (PGlite) : hook Supabase signé (Standard Webhooks), jetons
// hachés, expiration, usage unique, limites, page publique, modèles.
// Resend et l'API d'administration de Supabase Auth sont remplacés par des
// substituts qui enregistrent les appels (rien n'est envoyé).
import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { createHandler, hashToken, signHook, TTL_MINUTES } from '../functions/auth-email/handler.ts'
import { renderEmail } from '../functions/auth-email/templates.ts'
import { isPermanentSmtpError, mailConfig } from '../functions/auth-email/mail-config.ts'

const db = new PGlite()
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin;
  create schema auth;
  create table auth.users (
    id uuid primary key, email text unique, email_confirmed_at timestamptz,
    encrypted_password text, raw_user_meta_data jsonb
  );
  grant usage on schema public to anon, authenticated, service_role;
`)
for (const name of ['20261218000000_email_tokens.sql', '20261219000000_email_tokens_fk.sql'])
  await db.exec(readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8'))
console.log('migration OK')

let failures = 0
const check = (label, ok, detail = '') => {
  if (!ok) failures++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? ' — ' + detail : ''}`)
}

const A = '00000000-0000-0000-0000-00000000000a'
const B = '00000000-0000-0000-0000-00000000000b'
await db.query(`insert into auth.users (id, email, encrypted_password) values ($1, 'alice@example.com', 'old'), ($2, 'bob@example.com', 'old')`, [A, B])

/* ---------------- Substituts ---------------- */

async function asRole(role, sql, params = []) {
  return db.transaction(async (tx) => {
    await tx.exec(`set local role ${role}`)
    return (await tx.query(sql, params)).rows
  })
}

// rpc comme supabase-js : arguments nommés, rôle service_role.
const rpc = (name, args) => {
  const keys = Object.keys(args)
  return asRole('service_role', `select * from public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')})`, keys.map((k) => args[k]))
}

const sent = []
let mailerDown = false
const adminCalls = []
let adminFailure = null

const PAGE = 'https://hub.example.github.io/LuncherJeuxPc/auth/'
const SECRET = 'v1,whsec_' + Buffer.from('un secret de test pour le hook!!').toString('base64')

const handle = createHandler({
  hookSecret: SECRET,
  pageUrl: PAGE,
  logoUrl: 'https://hub.example.github.io/LuncherJeuxPc/logo.png',
  rpc,
  async updateUser(id, attributes) {
    adminCalls.push({ id, attributes })
    if (!(await db.query('select 1 from auth.users where id = $1', [id])).rows.length) throw { code: 'user_not_found', status: 404, message: 'User not found' }
    if (adminFailure) {
      const failure = adminFailure
      adminFailure = null
      throw failure
    }
    if (attributes.email) {
      const taken = await db.query('select 1 from auth.users where email = $1 and id <> $2', [attributes.email, id])
      if (taken.rows.length) throw { code: 'email_exists', status: 422, message: 'A user with this email address has already been registered' }
      await db.query('update auth.users set email = $1 where id = $2', [attributes.email, id])
    }
    if (attributes.password) await db.query(`update auth.users set encrypted_password = 'bcrypt:' || $1 where id = $2`, [attributes.password, id])
    if (attributes.email_confirm) await db.query('update auth.users set email_confirmed_at = coalesce(email_confirmed_at, now()) where id = $1', [id])
  },
  async sendMail(mail) {
    if (mailerDown) throw new Error('internal_server_error: Resend indisponible')
    sent.push(mail)
  },
})

let hookCount = 0
async function hook(action, user, { secret = SECRET, timestamp = Math.floor(Date.now() / 1000), tamper = false } = {}) {
  const body = JSON.stringify({ user, email_data: { email_action_type: action, token: '123456', token_hash: 'ignored' } })
  const id = `msg_${++hookCount}`
  const signature = await signHook(secret, id, timestamp, body)
  const response = await handle(
    new Request('https://fn.example/auth-email', {
      method: 'POST',
      headers: { 'webhook-id': id, 'webhook-timestamp': String(timestamp), 'webhook-signature': signature, 'content-type': 'application/json' },
      body: tamper ? body.replace('alice', 'mallory') : body,
    }),
  )
  return { status: response.status, body: await response.json() }
}

async function page(payload) {
  const response = await handle(
    new Request('https://fn.example/auth-email', { method: 'POST', headers: { 'content-type': 'application/json', origin: new URL(PAGE).origin }, body: JSON.stringify(payload) }),
  )
  return { status: response.status, body: await response.json(), cors: response.headers.get('access-control-allow-origin') }
}

const tokenOf = (mail) => new URLSearchParams(new URL(mail.text.match(/https:\/\/\S+/)[0]).hash.slice(1)).get('token')
const actionOf = (mail) => new URLSearchParams(new URL(mail.text.match(/https:\/\/\S+/)[0]).hash.slice(1)).get('action')
const age = (user, purpose, interval) =>
  db.query(`update public.email_tokens set created_at = created_at - $3::interval where user_id = $1 and purpose = $2`, [user, purpose, interval])
const alice = { id: A, email: 'alice@example.com', user_metadata: { username: 'Alice' } }

/* ---------------- Droits ---------------- */

for (const role of ['anon', 'authenticated']) {
  let error = 'no error'
  try { await asRole(role, 'select * from public.email_tokens') } catch (e) { error = e.message }
  check(`${role} : table des jetons illisible`, error.includes('permission denied'), error)
  error = 'no error'
  try { await asRole(role, `select public.issue_email_token($1, 'verify', repeat('a', 64), 'x@y.z', 60)`, [A]) } catch (e) { error = e.message }
  check(`${role} : fonctions réservées au serveur`, error.includes('permission denied'), error)
}

/* ---------------- Vérification de l'adresse ---------------- */

let r = await hook('signup', alice)
check('inscription : hook accepté', r.status === 200, JSON.stringify(r.body))
check('inscription : un e-mail envoyé à l’adresse du compte', sent.length === 1 && sent[0].to === 'alice@example.com')
const mail1 = sent[0]
const token1 = tokenOf(mail1)
check('lien : jeton de 43 caractères base64url, action verify, dans le fragment', /^[A-Za-z0-9_-]{43}$/.test(token1) && actionOf(mail1) === 'verify' && mail1.text.includes(PAGE + '#'))
check('e-mail en français, sujet et bouton', mail1.subject.includes('Confirmez votre adresse') && mail1.html.includes('Confirmer mon adresse') && mail1.html.includes('lang="fr"'))
check('e-mail : pseudo et validité de 24 heures', mail1.html.includes('Bonjour Alice') && mail1.text.includes('24 heures'))
let stored = (await db.query('select token_hash, email, expires_at - created_at as ttl from public.email_tokens where user_id = $1', [A])).rows
check('base : seule l’empreinte SHA-256 est stockée', stored.length === 1 && stored[0].token_hash === (await hashToken(token1)) && stored[0].token_hash !== token1)
check('base : aucune trace du jeton en clair', !JSON.stringify((await db.query('select * from public.email_tokens')).rows).includes(token1))

r = await hook('signup', alice)
check('renvoi immédiat refusé (limite d’une minute)', r.status === 429 && r.body.error?.message === 'email_rate_limited' && sent.length === 1, JSON.stringify(r.body))

await age(A, 'verify', '2 minutes')
r = await hook('signup', alice)
const token2 = tokenOf(sent[1])
check('renvoi après une minute : nouvel e-mail, nouveau jeton', r.status === 200 && sent.length === 2 && token2 !== token1)
check('ancien lien : remplacé', (await page({ action: 'check', purpose: 'verify', token: token1 })).body.status === 'replaced')

let p = await page({ action: 'check', purpose: 'verify', token: token2 })
check('lien valide : état et adresse', p.body.status === 'valid' && p.body.email === 'alice@example.com', JSON.stringify(p.body))
check('CORS limité à la page', p.cors === new URL(PAGE).origin)
check('compte encore non vérifié avant le clic', (await db.query('select email_confirmed_at from auth.users where id = $1', [A])).rows[0].email_confirmed_at === null)
check('envoi réussi ≠ adresse vérifiée', adminCalls.length === 0)

p = await page({ action: 'verify', token: token2 })
check('vérification réussie', p.body.status === 'ok' && p.body.email === 'alice@example.com', JSON.stringify(p.body))
check('compte confirmé (API d’administration)', (await db.query('select email_confirmed_at from auth.users where id = $1', [A])).rows[0].email_confirmed_at !== null && adminCalls.at(-1).attributes.email_confirm === true)
p = await page({ action: 'verify', token: token2 })
check('lien déjà utilisé', p.body.status === 'used', JSON.stringify(p.body))
p = await page({ action: 'verify', token: token1 })
check('ancien lien remplacé refusé', p.body.status === 'replaced')
p = await page({ action: 'verify', token: 'A'.repeat(43) })
check('jeton inconnu', p.body.status === 'invalid')
p = await page({ action: 'verify', token: 'court' })
check('jeton mal formé', p.body.status === 'invalid')
p = await page({ action: 'verify', token: token2.slice(0, 42) + (token2.at(-1) === 'A' ? 'B' : 'A') })
check('jeton modifié d’un caractère', p.body.status === 'invalid')

// Expiration
const bobUser = { id: B, email: 'bob@example.com', user_metadata: { username: 'Bob' } }
await hook('signup', bobUser)
const tokenBob = tokenOf(sent.at(-1))
await db.query(`update public.email_tokens set expires_at = now() - interval '1 second' where user_id = $1 and purpose = 'verify'`, [B])
check('lien expiré (vérification de l’état)', (await page({ action: 'check', purpose: 'verify', token: tokenBob })).body.status === 'expired')
check('lien expiré (refusé)', (await page({ action: 'verify', token: tokenBob })).body.status === 'expired')
check('compte expiré toujours non vérifié', (await db.query('select email_confirmed_at from auth.users where id = $1', [B])).rows[0].email_confirmed_at === null)
check('durées : 24 h, 1 h, 1 h', TTL_MINUTES.verify === 1440 && TTL_MINUTES.reset === 60 && TTL_MINUTES.email_change === 60)

// Service d'administration indisponible : le lien reste utilisable.
await age(B, 'verify', '2 minutes')
await hook('signup', bobUser)
const tokenBob2 = tokenOf(sent.at(-1))
adminFailure = { status: 500, message: 'upstream unavailable' }
p = await page({ action: 'verify', token: tokenBob2 })
check('Auth indisponible : erreur 503', p.status === 503 && p.body.status === 'service_unavailable')
p = await page({ action: 'verify', token: tokenBob2 })
check('… puis le même lien fonctionne', p.body.status === 'ok')

/* ---------------- Signature du hook ---------------- */

const before = sent.length
r = await hook('signup', alice, { secret: 'v1,whsec_' + Buffer.from('mauvais secret, mauvais secret!').toString('base64') })
check('hook : mauvaise signature refusée', r.status === 401 && sent.length === before)
r = await hook('signup', alice, { tamper: true })
check('hook : contenu modifié refusé', r.status === 401 && sent.length === before)
r = await hook('signup', alice, { timestamp: Math.floor(Date.now() / 1000) - 600 })
check('hook : horodatage trop ancien refusé', r.status === 401 && sent.length === before)
let plain = await handle(new Request('https://fn.example/auth-email', { method: 'POST', body: '{"user":{}}', headers: { 'webhook-signature': 'v1,abc' } }))
check('hook : signature sans en-têtes refusée', plain.status === 401)
r = await hook('magiclink', alice)
check('hook : action non prise en charge', r.status === 400 && sent.length === before)
plain = await handle(new Request('https://fn.example/auth-email', { method: 'GET' }))
check('GET refusé', plain.status === 405)
plain = await handle(new Request('https://fn.example/auth-email', { method: 'OPTIONS' }))
check('préflight CORS', plain.status === 204 && plain.headers.get('access-control-allow-origin') === new URL(PAGE).origin)

/* ---------------- Échec d'envoi ---------------- */

const C = '00000000-0000-0000-0000-00000000000c'
await db.query(`insert into auth.users (id, email) values ($1, 'carol@example.com')`, [C])
mailerDown = true
r = await hook('signup', { id: C, email: 'carol@example.com' })
mailerDown = false
check('Resend indisponible : erreur signalée à l’inscription', r.status === 503 && r.body.error?.message === 'email_send_failed')
check('… et le jeton jamais reçu est annulé', (await db.query(`select revoked_at from public.email_tokens where user_id = $1`, [C])).rows.every((row) => row.revoked_at !== null))

/* ---------------- Mot de passe oublié ---------------- */

r = await hook('recovery', alice)
const resetMail = sent.at(-1)
const resetToken = tokenOf(resetMail)
check('réinitialisation : e-mail envoyé', r.status === 200 && resetMail.to === 'alice@example.com' && actionOf(resetMail) === 'reset' && resetMail.text.includes('1 heure'))
check('réinitialisation : sujet', resetMail.subject.includes('Réinitialisation'))
const count = sent.length
r = await hook('recovery', alice)
check('réinitialisation trop rapprochée : réponse identique, rien envoyé', r.status === 200 && JSON.stringify(r.body) === '{}' && sent.length === count)
mailerDown = true
await age(A, 'reset', '2 minutes')
r = await hook('recovery', alice)
mailerDown = false
check('réinitialisation : échec d’envoi non révélé', r.status === 200 && JSON.stringify(r.body) === '{}')

// Le dernier jeton (envoi échoué) a annulé le premier : on en redemande un.
await age(A, 'reset', '2 minutes')
await hook('recovery', alice)
const reset2 = tokenOf(sent.at(-1))
check('ancien lien de réinitialisation remplacé', (await page({ action: 'check', purpose: 'reset', token: resetToken })).body.status === 'replaced')
p = await page({ action: 'check', purpose: 'reset', token: reset2 })
check('lien de réinitialisation valide, sans adresse', p.body.status === 'valid' && p.body.email === undefined)
p = await page({ action: 'reset_password', token: reset2, password: 'court' })
check('mot de passe trop court refusé, lien intact', p.body.status === 'password_too_short' && (await page({ action: 'check', purpose: 'reset', token: reset2 })).body.status === 'valid')
p = await page({ action: 'reset_password', token: reset2, password: 'é'.repeat(40) })
check('mot de passe de plus de 72 octets refusé', p.body.status === 'password_too_long')
adminFailure = { code: 'weak_password', status: 422, message: 'Password should contain at least one character of each' }
p = await page({ action: 'reset_password', token: reset2, password: 'abcdefgh' })
check('mot de passe refusé par Supabase : lien rendu', p.body.status === 'weak_password' && (await page({ action: 'check', purpose: 'reset', token: reset2 })).body.status === 'valid')
p = await page({ action: 'reset_password', token: reset2, password: 'Nouveau-mot-de-passe-1' })
check('réinitialisation réussie', p.body.status === 'ok', JSON.stringify(p.body))
check('nouveau mot de passe transmis à Supabase Auth (haché par le service)', adminCalls.at(-1).attributes.password === 'Nouveau-mot-de-passe-1' && adminCalls.at(-1).id === A)
p = await page({ action: 'reset_password', token: reset2, password: 'Encore-un-autre-1' })
check('lien de réinitialisation à usage unique', p.body.status === 'used')
check('un jeton de vérification ne sert pas à réinitialiser', (await page({ action: 'reset_password', token: token2, password: 'abcdefghij' })).body.status === 'invalid')

/* ---------------- Changement d'adresse ---------------- */

await hook('email_change', { ...alice, new_email: 'alice.new@example.com' })
const changeMail = sent.at(-1)
const changeToken = tokenOf(changeMail)
check('changement : e-mail à la nouvelle adresse seulement', changeMail.to === 'alice.new@example.com' && actionOf(changeMail) === 'email-change')
check('changement : contenu', changeMail.subject.includes('nouvelle adresse') && changeMail.html.includes('alice.new@example.com'))
check('adresse inchangée avant confirmation', (await db.query('select email from auth.users where id = $1', [A])).rows[0].email === 'alice@example.com')
p = await page({ action: 'check', purpose: 'email_change', token: changeToken })
check('lien de changement valide (nouvelle adresse affichée)', p.body.status === 'valid' && p.body.email === 'alice.new@example.com')
p = await page({ action: 'confirm_email_change', token: changeToken })
check('changement confirmé', p.body.status === 'ok' && (await db.query('select email from auth.users where id = $1', [A])).rows[0].email === 'alice.new@example.com')
check('changement : lien à usage unique', (await page({ action: 'confirm_email_change', token: changeToken })).body.status === 'used')

await hook('email_change', { ...bobUser, new_email: 'alice.new@example.com' })
p = await page({ action: 'confirm_email_change', token: tokenOf(sent.at(-1)) })
check('changement vers une adresse déjà prise refusé', p.body.status === 'email_taken' && (await db.query('select email from auth.users where id = $1', [B])).rows[0].email === 'bob@example.com')
r = await hook('email_change', { ...bobUser, new_email: null })
check('changement sans nouvelle adresse refusé', r.status === 400)

/* ---------------- Limites horaires ---------------- */

const D = '00000000-0000-0000-0000-00000000000d'
await db.query(`insert into auth.users (id, email) values ($1, 'dan@example.com')`, [D])
let accepted = 0
for (let i = 0; i < 7; i++) {
  if ((await hook('signup', { id: D, email: 'dan@example.com' })).status === 200) accepted++
  await age(D, 'verify', '61 seconds')
}
check('5 e-mails par heure au plus pour un compte', accepted === 5, `${accepted}`)

const victims = Array.from({ length: 12 }, (_, i) => `00000000-0000-0000-0000-0000000001${String(i).padStart(2, '0')}`)
let toVictim = 0
for (const [i, id] of victims.entries()) {
  await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `spam${i}@example.com`])
  if ((await hook('email_change', { id, email: `spam${i}@example.com`, new_email: 'Victim@Example.com' })).status === 200) toVictim++
}
check('10 e-mails par heure au plus vers une même adresse', toVictim === 10, `${toVictim}`)

/* ---------------- Modèles ---------------- */

const evil = renderEmail({ kind: 'verify', link: 'https://x.example/#a="b"&c=<d>', username: '<script>alert(1)</script>', ttlMinutes: 1440, logoUrl: 'https://x.example/logo.png' })
check('modèle : pseudo échappé', !evil.html.includes('<script>alert') && evil.html.includes('&lt;script&gt;'))
check('modèle : lien échappé', evil.html.includes('&quot;b&quot;&amp;c=&lt;d&gt;'))
check('modèle : responsive (viewport, media query, largeur max)', evil.html.includes('name="viewport"') && evil.html.includes('@media (max-width: 600px)') && evil.html.includes('max-width:560px'))
check('modèle : logo, fond sombre, pied de page', evil.html.includes('alt="Gaming Hub"') && evil.html.includes('#05070c') && evil.html.includes('Répondez simplement à ce message') && !evil.html.includes('display:none'))
for (const kind of ['verify', 'reset', 'email_change']) {
  const m = renderEmail({ kind, link: 'https://x.example/', ttlMinutes: TTL_MINUTES[kind], logoUrl: 'https://x.example/logo.png', newEmail: 'n@x.example' })
  check(`modèle ${kind} : version texte avec le lien`, m.text.includes('https://x.example/') && m.subject.endsWith('– Gaming Hub'))
}

/* ---------------- Hook appelé avant l'enregistrement du compte ---------------- */

// Supabase appelle le hook dans la transaction d'inscription : le compte
// n'est pas encore visible pour la fonction Edge.
const E = '00000000-0000-0000-0000-00000000000e'
r = await hook('signup', { id: E, email: 'eve@example.com' })
check('inscription : jeton accepté avant que le compte existe', r.status === 200, JSON.stringify(r.body))
const tokenEve = tokenOf(sent.at(-1))
p = await page({ action: 'verify', token: tokenEve })
check('inscription annulée : lien orphelin invalide', p.body.status === 'invalid', JSON.stringify(p.body))
await db.query(`insert into auth.users (id, email) values ($1, 'eve@example.com')`, [E])
await age(E, 'verify', '2 minutes')
await hook('signup', { id: E, email: 'eve@example.com' })
check('compte supprimé : ses jetons sont effacés', (await db.query('delete from auth.users where id = $1', [E]), (await db.query('select count(*)::int n from public.email_tokens where user_id = $1', [E])).rows[0].n === 0))

/* ---------------- Choix du service d'envoi ---------------- */

const cfg = (vars) => mailConfig((name) => vars[name])
let mc = cfg({ SMTP_USER: 'hub.gaming@gmail.com', SMTP_PASSWORD: 'abcd efgh ijkl mnop' })
check('Gmail : SMTP choisi, port 465, smtp.gmail.com', mc.provider === 'smtp' && mc.port === 465 && mc.host === 'smtp.gmail.com')
check('Gmail : espaces du mot de passe d’application retirés', mc.password === 'abcdefghijklmnop')
check('Gmail : expéditeur par défaut', mc.from === 'Gaming Hub <hub.gaming@gmail.com>')
mc = cfg({ SMTP_USER: 'a@gmail.com', SMTP_PASSWORD: 'x', SMTP_PORT: '587' })
check('SMTP : port 587 refusé (bloqué par Supabase)', mc.provider === null && mc.missing[0].startsWith('SMTP_PORT'))
mc = cfg({ SMTP_USER: 'a@gmail.com' })
check('SMTP : mot de passe manquant signalé', mc.provider === null && mc.missing.includes('SMTP_PASSWORD'))
mc = cfg({ SMTP_USER: 'a@gmail.com', SMTP_PASSWORD: 'x', RESEND_API_KEY: 're_x', EMAIL_FROM: 'Hub <a@gmail.com>' })
check('SMTP prioritaire sur Resend quand les deux sont définis', mc.provider === 'smtp' && mc.from === 'Hub <a@gmail.com>')
mc = cfg({ RESEND_API_KEY: 're_x', EMAIL_FROM: 'Gaming Hub <no-reply@hub.example>' })
check('Resend sans SMTP', mc.provider === 'resend')
check('rien de configuré : signalé', cfg({}).provider === null && cfg({ RESEND_API_KEY: 're_x' }).missing[0] === 'EMAIL_FROM')
check('SMTP : identifiants refusés = définitif', isPermanentSmtpError({ code: 'EAUTH', responseCode: 535 }))
check('SMTP : 421 / coupure réseau = nouvelle tentative', !isPermanentSmtpError({ responseCode: 421 }) && !isPermanentSmtpError({ code: 'ECONNECTION' }))

console.log(failures === 0 ? '\nTous les cas passent.' : `\n${failures} échec(s).`)
process.exit(failures === 0 ? 0 : 1)
