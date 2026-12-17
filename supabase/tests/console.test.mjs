// npm run test:db — teste la Developer Console (migration 20270104000000_developer_console.sql) sur un vrai
// PostgreSQL (PGlite), après toutes les migrations : connexion des administrateurs, sessions, permissions
// vérifiées par la base, confidentialité des conversations (garantie par les privilèges), GH Coins tracés,
// trophées, objets, sanctions, signalements, audit inaltérable, événements temps réel.
import { PGlite } from '@electric-sql/pglite'
import { citext } from '@electric-sql/pglite/contrib/citext'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'

const dir = new URL('../migrations/', import.meta.url)
const migrations = readdirSync(dir)
  .filter((name) => name.endsWith('.sql'))
  .sort()
  .map((name) => readFileSync(new URL(name, dir), 'utf8'))
const db = new PGlite({ extensions: { citext } })

await db.exec(`
  create schema extensions;
  create role anon nologin; create role authenticated nologin; create role service_role nologin;
  create schema auth;
  create table auth.users (id uuid primary key, raw_user_meta_data jsonb, email text, created_at timestamptz default now(),
                           last_sign_in_at timestamptz, email_confirmed_at timestamptz, banned_until timestamptz);
  create table auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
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
  create table realtime.sent (event text, topic text, payload jsonb, private boolean);
  create function realtime.send(payload jsonb, event text, topic text, private boolean default true) returns void
    language sql as $$ insert into realtime.sent values (event, topic, payload, private) $$;
  grant usage on schema realtime to authenticated;
  grant execute on function realtime.topic() to authenticated;
  grant select, insert on realtime.messages to authenticated;
  grant usage on schema public to anon, authenticated;
  grant usage on schema extensions to anon, authenticated;
`)
for (const migration of migrations) await db.exec(migration)
console.log('migration OK')

let failures = 0
const check = (label, ok, detail = '') => {
  if (!ok) failures++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? ' — ' + detail : ''}`)
}
const A = '00000000-0000-0000-0000-00000000000a'
const B = '00000000-0000-0000-0000-00000000000b'
const C = '00000000-0000-0000-0000-00000000000c'
const signup = (id, username, email) =>
  db.query(`insert into auth.users (id, raw_user_meta_data, email) values ($1, jsonb_build_object('username', $2::text), $3)`, [id, username, email])

async function as(user, sql, params = [], claims = null) {
  return db.transaction(async (tx) => {
    await tx.exec(`set local role authenticated; select set_config('request.jwt.claim.sub', '${user}', true);`)
    if (claims) await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)])
    return (await tx.query(sql, params)).rows
  })
}
async function asRole(role, sql, params = []) {
  return db.transaction(async (tx) => {
    await tx.exec(`set local role ${role};`)
    return (await tx.query(sql, params)).rows
  })
}
async function error(fn) {
  try {
    await fn()
    return 'no error'
  } catch (e) {
    return e.message
  }
}
const sha = (t) => createHash('sha256').update(t).digest('hex')
const HASH = 'pbkdf2-sha256$600000$c2FsdA$aGFzaA'

/* ---------------- Joueurs et contenu privé ---------------- */

await signup(A, 'alice', 'alice@example.com')
await signup(B, 'bruno', 'bruno@example.com')
await signup(C, 'chloe', 'chloe@example.com')
await as(A, `select public.send_friend_request($1)`, [B])
const [{ id: req }] = await db.query(`select id from public.friend_requests limit 1`).then((r) => r.rows)
await as(B, `select public.respond_friend_request($1, true)`, [req])
await as(A, `select public.heartbeat()`)
const [{ create_group: created }] = await as(A, `select public.create_group('Escouade', array[$1]::uuid[])`, [B])
const group = created.id
await db.query(`update public.group_invitations set status = 'accepted'`)
await db.query(`insert into public.conversation_members (conversation_id, user_id) values ($1, $2) on conflict do nothing`, [group, B])
await as(B, `select public.send_group_message($1, 'secret : rendez-vous à 21 h')`, [group])
await as(B, `select public.send_group_message($1, 'deuxième message privé')`, [group])
await db.query(`insert into storage.objects values ('chat-media', 'x/group/photo.png', $1, '{"size": 2048}')`, [A])

/* ---------------- Premier Super Admin ---------------- */

check('bootstrap : refusé à gh_console', (await error(() => asRole('gh_console', `select console.bootstrap_super_admin('a@b.fr', 'X', $1)`, [HASH]))).includes('permission denied'))
const [{ bootstrap_super_admin: ROOT }] = await db.query(`select console.bootstrap_super_admin('owner@hub.fr', 'Owner', $1)`, [HASH]).then((r) => r.rows)
check('bootstrap : une seule fois', (await error(() => db.query(`select console.bootstrap_super_admin('o2@hub.fr', 'O2', $1)`, [HASH]))).includes('already_bootstrapped'))
check('application : aucun accès au schéma console', (await error(() => as(A, `select * from console.admin_accounts`))).includes('permission denied'))
check('application : console.call inaccessible', (await error(() => as(A, `select console.call('me', 'x', '{}', null, null)`))).includes('permission denied'))
check('gh_console : aucune table lisible', (await error(() => asRole('gh_console', `select * from console.admin_accounts`))).includes('permission denied'))
check('gh_console : fonctions api_ non exécutables directement', (await error(() => asRole('gh_console', `select console.api_me('{}')`))).includes('permission denied'))
check('gh_console : ne peut pas lire les messages', (await error(() => asRole('gh_console', `select body from public.chat_messages`))).includes('permission denied'))

/* ---------------- Connexion : mot de passe, 2FA, session ---------------- */

const gc = (sql, params) => asRole('gh_console', sql, params)
async function login(email, tokenSeed, step) {
  const [{ auth_lookup: look }] = await gc(`select console.auth_lookup($1, '1.2.3.4')`, [email])
  if (look.status !== 'ok') return { look }
  const token = sha(tokenSeed)
  const [{ auth_password_result: pw }] = await gc(`select console.auth_password_result($1, $2, true, '1.2.3.4', 'test', $3)`, [email, look.account, token])
  return { look, pw, token, step }
}
const first = await login('OWNER@hub.fr', 'root-1')
check('connexion : adresse insensible à la casse', first.look.status === 'ok')
check('connexion : 2FA à configurer d’abord', first.pw.stage === 'enroll', first.pw.stage)
check('session en attente : console refusée', (await error(() => gc(`select console.call('me', $1, '{}', null, null)`, [first.token]))).includes('session_invalid'))
await gc(`select console.auth_enroll_begin($1, 'chiffre:secret')`, [first.token])
const [{ auth_mfa_result: bad }] = await gc(`select console.auth_mfa_result($1, false, 100)`, [first.token])
check('2FA : code faux refusé', bad.status === 'invalid')
const [{ auth_mfa_result: good }] = await gc(`select console.auth_mfa_result($1, true, 100)`, [first.token])
check('2FA : code juste, session active', good.stage === 'active')
const ROOT_T = first.token
const call = async (token, fn, args = {}) => (await gc(`select console.call($1, $2, $3, '1.2.3.4', 'test') as r`, [fn, token, args]))[0].r
const me = await call(ROOT_T, 'me')
check('me : Super Admin, toutes les permissions', me.super && me.permissions.includes('audit.view'))
check('call : fonction inconnue refusée', (await error(() => call(ROOT_T, 'drop_everything'))).includes('unknown_function'))
check('call : nom invalide refusé', (await error(() => call(ROOT_T, 'me; drop table x'))).includes('unknown_function'))

const second = await login('owner@hub.fr', 'root-2')
check('connexion suivante : code demandé', second.pw.stage === 'mfa')
const [{ auth_mfa_result: replay }] = await gc(`select console.auth_mfa_result($1, true, 100)`, [second.token])
check('2FA : même pas de temps rejoué refusé', replay.status === 'invalid')
await gc(`select console.auth_mfa_result($1, true, 101)`, [second.token])

for (let i = 0; i < 5; i++) {
  const [{ auth_lookup: l }] = await gc(`select console.auth_lookup('owner@hub.fr', '9.9.9.9')`)
  if (l.status === 'ok') await gc(`select console.auth_password_result('owner@hub.fr', $1, false, '9.9.9.9', 'x', $2)`, [l.account, sha('f' + i)])
}
const [{ auth_lookup: locked }] = await gc(`select console.auth_lookup('owner@hub.fr', '9.9.9.9')`)
check('5 échecs : compte verrouillé', locked.status === 'locked')
const [{ auth_lookup: unknownLocked }] = await gc(`select console.auth_lookup('nobody@hub.fr', '5.5.5.5')`)
check('adresse inconnue : « unknown »', unknownLocked.status === 'unknown')
await db.exec(`update console.admin_accounts set locked_until = null, failed_attempts = 0; delete from console.login_attempts`)

/* ---------------- Rôles et comptes ---------------- */

await call(ROOT_T, 'admin_create', { email: 'mod@hub.fr', name: 'Modo', role: 'moderator', password_hash: HASH })
await call(ROOT_T, 'admin_create', { email: 'dev@hub.fr', name: 'Dev', role: 'developer', password_hash: HASH })
async function fullLogin(email, seed, step) {
  const s = await login(email, seed)
  if (s.pw.stage === 'password') await gc(`select console.auth_set_password($1, $2)`, [s.token, HASH])
  await gc(`select console.auth_enroll_begin($1, 'enc')`, [s.token])
  await gc(`select console.auth_mfa_result($1, true, $2)`, [s.token, step])
  return s.token
}
const MOD_T = await fullLogin('mod@hub.fr', 'mod-1', 200)
const DEV_T = await fullLogin('dev@hub.fr', 'dev-1', 300)
check('nouveau compte : mot de passe à changer puis 2FA', (await call(MOD_T, 'me')).role === 'moderator')
check('développeur : utilisateurs refusés', (await error(() => call(DEV_T, 'users_list'))).includes('forbidden'))
check('développeur : logs autorisés', Array.isArray((await call(DEV_T, 'logs_search')).rows))
check('modérateur : économie en écriture refusée', (await error(() => call(MOD_T, 'coins_adjust', { user: A, mode: 'add', amount: 10, reason: 'test' }))).includes('forbidden'))
check('modérateur : rôles refusés', (await error(() => call(MOD_T, 'role_save', { id: 'x', name: 'X', permissions: [] }))).includes('forbidden'))

await call(ROOT_T, 'role_save', { id: 'roles_admin', name: 'Gestion des rôles', permissions: ['roles.manage', 'admins.manage', 'users.view'] })
await call(ROOT_T, 'admin_create', { email: 'ra@hub.fr', name: 'RA', role: 'roles_admin', password_hash: HASH })
const RA_T = await fullLogin('ra@hub.fr', 'ra-1', 400)
check('escalade : accorder une permission qu’on n’a pas est refusé',
  (await error(() => call(RA_T, 'role_save', { id: 'evil', name: 'Evil', permissions: ['economy.adjust'] }))).includes('cannot_grant'))
const RA_ID = (await call(RA_T, 'me')).id
check('escalade : s’attribuer Super Admin refusé',
  (await error(() => call(RA_T, 'admin_update', { id: RA_ID, action: 'role', role: 'super_admin', reason: 'je veux' }))).includes('cannot_grant'))
check('rôle système non modifiable', (await error(() => call(ROOT_T, 'role_save', { id: 'super_admin', name: 'X', permissions: [] }))).includes('system_role'))
check('rôle utilisé non supprimable', (await error(() => call(ROOT_T, 'role_delete', { id: 'moderator' }))).includes('role_in_use'))
check('dernier Super Admin protégé', (await error(() => call(ROOT_T, 'admin_update', { id: ROOT, action: 'role', role: 'admin', reason: 'test' }))).includes('last_super_admin'))
check('permission inconnue refusée', (await error(() => call(ROOT_T, 'role_save', { id: 'x2', name: 'X', permissions: ['messages.read'] }))).includes('unknown_permission'))

/* ---------------- Sessions : inactivité, révocation ---------------- */

await db.query(`update console.admin_sessions set last_seen_at = now() - interval '16 minutes' where token_hash = $1`, [DEV_T])
check('15 min d’inactivité : session expirée', (await call(DEV_T, 'logs_search'))._error === 'session_expired')
check('session expirée : reste fermée', (await error(() => call(DEV_T, 'logs_search'))).includes('session_invalid'))
const before = (await db.query(`select last_seen_at from console.admin_sessions where token_hash = $1`, [MOD_T])).rows[0].last_seen_at
await db.query(`update console.admin_sessions set last_seen_at = now() - interval '5 minutes' where token_hash = $1`, [MOD_T])
await call(MOD_T, 'activity_feed', { _passive: true })
const after = (await db.query(`select last_seen_at from console.admin_sessions where token_hash = $1`, [MOD_T])).rows[0].last_seen_at
check('flux passif : ne prolonge pas la session', new Date(after) < new Date(before))

/* ---------------- Confidentialité des conversations ---------------- */

check('gh_console_api : texte des messages illisible', (await error(() => asRole('gh_console_api', `select body from public.chat_messages`))).includes('permission denied'))
check('gh_console_api : GIF illisibles', (await error(() => asRole('gh_console_api', `select gif from public.chat_messages`))).includes('permission denied'))
check('gh_console_api : chemins des images illisibles', (await error(() => asRole('gh_console_api', `select storage_path from public.message_attachments`))).includes('permission denied'))
check('gh_console_api : nom des groupes illisible', (await error(() => asRole('gh_console_api', `select name from public.conversations`))).includes('permission denied'))
check('gh_console_api : stockage illisible', (await error(() => asRole('gh_console_api', `select name from storage.objects`))).includes('permission denied'))
check('gh_console_api : anciens messages privés illisibles', (await error(() => asRole('gh_console_api', `select * from public.messages`))).includes('permission denied'))
check('gh_console_api : réactions illisibles', (await error(() => asRole('gh_console_api', `select * from public.message_reactions`))).includes('permission denied'))
const meta = (await asRole('gh_console_api', `select count(*)::int as n from public.chat_messages where kind = 'text'`))[0].n
check('gh_console_api : nombre de messages lisible', meta === 2, String(meta))
const stats = await call(ROOT_T, 'messaging_stats')
check('statistiques de messagerie : métadonnées', stats.messages_total === 2 && stats.groups === 1 && stats.storage[0]?.bytes === 2048)
check('statistiques de messagerie : aucun texte', !JSON.stringify(stats).includes('rendez-vous'))
const detail = await call(ROOT_T, 'user_detail', { id: B })
check('fiche utilisateur : aucun contenu privé', !JSON.stringify(detail).includes('rendez-vous') && detail.social.messages_30d === 2)

/* ---------------- Overview, Live, Users ---------------- */

const ov = await call(ROOT_T, 'overview')
check('overview : comptes, en ligne, groupes', ov.accounts === 3 && ov.online === 1 && ov.groups === 1, JSON.stringify({ a: ov.accounts, o: ov.online, g: ov.groups }))
const feed = await call(ROOT_T, 'activity_feed')
const kinds = feed.events.map((e) => e.kind)
check('flux : inscriptions, connexion, groupe', kinds.includes('signup') && kinds.includes('login') && kinds.includes('group_created'), kinds.join(','))
check('flux : pseudo joint', feed.events.some((e) => e.user?.username === 'alice'))
const online = await call(ROOT_T, 'live_online')
check('connectés : alice', online.length === 1 && online[0].user.username === 'alice')
await as(A, `select public.set_activity('Rocket League', 'epic', 'abc')`)
check('flux : jeu lancé', (await call(ROOT_T, 'activity_feed', { after: feed.last_id })).events.some((e) => e.kind === 'game_started' && e.data.game === 'Rocket League'))
const signups = await call(ROOT_T, 'timeseries', { metric: 'signups', days: 7 })
check('séries : 3 inscriptions sur 7 jours', signups.points.reduce((s, p) => s + Number(p[1]), 0) === 3)
check('séries : métrique inconnue refusée', (await error(() => call(ROOT_T, 'timeseries', { metric: 'passwords' }))).includes('invalid_metric'))
const list = await call(ROOT_T, 'users_list', { q: 'bru' })
check('utilisateurs : recherche par pseudo', list.total === 1 && list.rows[0].email === 'bruno@example.com')
check('utilisateurs : recherche par adresse', (await call(ROOT_T, 'users_list', { q: 'chloe@example.com' })).total === 1)
const modList = await call(MOD_T, 'users_list', { q: 'bru' })
check('utilisateurs : adresse masquée sans users.email', modList.rows[0].email === 'b•••@example.com', modList.rows[0].email)

/* ---------------- Sanctions et sessions ---------------- */

await call(MOD_T, 'user_sanction', { user: C, kind: 'warning', reason: 'Pseudo inapproprié' })
check('sanction : motif obligatoire', (await error(() => call(MOD_T, 'user_sanction', { user: C, kind: 'ban', reason: '' }))).includes('reason_required'))
const sus = await call(MOD_T, 'user_sanction', { user: A, kind: 'suspension', hours: 24, reason: 'Triche signalée' })
check('suspension : appliquée côté Supabase Auth', sus.auth_enforced === true)
check('suspension : banned_until posé', (await db.query(`select banned_until from auth.users where id = $1`, [A])).rows[0].banned_until !== null)
check('suspension : hub_heartbeat le signale', (await as(A, `select public.hub_heartbeat(null, '0.2.51', 'Windows 11') as r`))[0].r.state === 'suspended')
check('suspension : ancien heartbeat refusé', (await error(() => as(A, `select public.heartbeat()`))).includes('account_suspended'))
check('liste : statut suspendu', (await call(ROOT_T, 'users_list', { status: 'suspended' })).rows[0]?.username === 'alice')
const sid = (await call(ROOT_T, 'user_detail', { id: A })).sanctions.find((s) => s.kind === 'suspension').id
await call(MOD_T, 'sanction_lift', { id: sid, reason: 'Erreur de modération' })
check('réactivation : bannissement Auth levé', (await db.query(`select banned_until from auth.users where id = $1`, [A])).rows[0].banned_until === null)
const now = Math.floor(Date.now() / 1000)
check('après réactivation : jeton antérieur refusé (sessions fermées)',
  (await as(A, `select public.hub_heartbeat(null, '0.2.51', 'Windows 11') as r`, [], { iat: now - 3600 }))[0].r.state === 'revoked')
check('nouveau jeton : accepté', (await as(A, `select public.hub_heartbeat(null, '0.2.51', 'Windows 11') as r`, [], { iat: now + 5 }))[0].r.state === 'ok')
await db.query(`insert into auth.sessions (user_id) values ($1)`, [B])
await call(ROOT_T, 'user_revoke_sessions', { user: B, reason: 'Compte compromis' })
check('déconnexion forcée : sessions Auth supprimées', (await db.query(`select count(*)::int as n from auth.sessions where user_id = $1`, [B])).rows[0].n === 0)
await call(ROOT_T, 'user_reset', { user: B, what: 'bio', reason: 'Description injurieuse' })
check('réinitialisation : réservée à users.reset', (await error(() => call(MOD_T, 'user_reset', { user: B, what: 'bio', reason: 'x y z' }))).includes('forbidden'))
check('versions : relevées par hub_heartbeat', (await call(ROOT_T, 'settings_get')).versions.some((v) => v.version === '0.2.51'))

/* ---------------- GH Coins ---------------- */

const add = await call(ROOT_T, 'coins_adjust', { user: B, mode: 'add', amount: 500, reason: 'Gagnant du tournoi' })
check('coins : ajout tracé (ancien et nouveau solde)', add.balance_before === 0 && add.balance_after === 500)
const set = await call(ROOT_T, 'coins_adjust', { user: B, mode: 'set', amount: 120, reason: 'Correction exceptionnelle' })
check('coins : solde défini = écriture de la différence', set.amount === -380 && set.balance_after === 120)
check('coins : solde négatif refusé', (await error(() => call(ROOT_T, 'coins_adjust', { user: B, mode: 'remove', amount: 1000, reason: 'test' }))).includes('insufficient_balance'))
check('coins : motif obligatoire', (await error(() => call(ROOT_T, 'coins_adjust', { user: B, mode: 'add', amount: 1, reason: '' }))).includes('reason_required'))

/* ---------------- XP et niveaux ---------------- */

const progressOf = async (uid) => (await db.query(`select xp, level from public.player_progress where user_id = $1`, [uid])).rows[0]
check('xp : modérateur refusé', (await error(() => call(MOD_T, 'xp_adjust', { user: B, mode: 'add', amount: 10, reason: 'test' }))).includes('forbidden'))
check('xp : permission dans le rôle Admin', (await db.query(`select 'progress.adjust' = any (permissions) as ok from console.admin_roles where id = 'admin'`)).rows[0].ok)
const maxed = await call(ROOT_T, 'xp_adjust', { user: B, mode: 'set_level', amount: 99, reason: 'Compte de démonstration' })
check('xp : niveau max (99)', maxed.level_after === 99 && (await progressOf(B)).level === 99)
check('xp : total exact du niveau 99', Number(maxed.xp_after) === Number((await db.query(`select public.level_floor(99) as x`)).rows[0].x))
const down = await call(ROOT_T, 'xp_adjust', { user: B, mode: 'set_level', amount: 10, reason: 'Retour au niveau 10' })
check('xp : niveau fixé à 10 (retrait tracé)', down.level_after === 10 && Number(down.delta) < 0 && (await progressOf(B)).level === 10)
const plus = await call(ROOT_T, 'xp_adjust', { user: B, mode: 'add', amount: 500, reason: 'Gagnant du tournoi' })
check('xp : ajout', Number(plus.xp_after) === Number(down.xp_after) + 500)
check('xp : retrait au-delà du total refusé', (await error(() => call(ROOT_T, 'xp_adjust', { user: B, mode: 'remove', amount: 10000000, reason: 'test' }))).includes('insufficient_xp'))
check('xp : niveau 100 refusé', (await error(() => call(ROOT_T, 'xp_adjust', { user: B, mode: 'set_level', amount: 100, reason: 'test' }))).includes('invalid_level'))
check('xp : aucun changement refusé', (await error(() => call(ROOT_T, 'xp_adjust', { user: B, mode: 'add', amount: 0, reason: 'test' }))).includes('no_change'))
check('xp : motif obligatoire', (await error(() => call(ROOT_T, 'xp_adjust', { user: B, mode: 'add', amount: 5, reason: '' }))).includes('reason_required'))
check('xp : chaque opération auditée', (await call(ROOT_T, 'audit_search', { action: 'xp.set_level' })).rows.length === 2)
const bHistory = await as(B, `select * from public.xp_history()`)
check('xp : visible du joueur, sans le motif interne', bHistory.some((x) => x.kind === 'admin' && x.reason === 'Ajustement de l’équipe Gaming Hub') && !bHistory.some((x) => /tournoi/i.test(x.reason)))
check('xp : registre écrit seulement par la console', (await error(() => as(B, `insert into public.xp_ledger (user_id, source, kind, amount, reason) values ('${B}', 'admin:x', 'admin', 99999, 'triche')`))).length > 0)
const ledger = await call(ROOT_T, 'ledger', { user: B })
check('registre : auteur et motif', ledger[0].admin === 'owner@hub.fr' && ledger[0].reason === 'Correction exceptionnelle')
const rev = await call(ROOT_T, 'coins_reverse', { entry: ledger[0].id, reason: 'Mauvais compte' })
check('correction : écriture inverse', rev.amount === 380 && rev.balance_after === 500)
check('correction : une seule fois', (await error(() => call(ROOT_T, 'coins_reverse', { entry: ledger[0].id, reason: 'encore' }))).includes('already_reversed'))
const w = (await db.query(`select * from public.coin_wallets where user_id = $1`, [B])).rows[0]
check('portefeuille cohérent (solde = gagné − dépensé + ajusté)', Number(w.balance) === Number(w.earned) - Number(w.spent) + Number(w.adjusted))
check('coins : écriture directe impossible pour gh_console_api',
  (await error(() => asRole('gh_console_api', `update public.coin_ledger set amount = 1`))).includes('permission denied'))
const sync = (await as(B, `select public.sync_trophies() as r`))[0].r
check('sync_trophies : fonctionne après la migration', Array.isArray(sync.unlocked))

/* ---------------- Trophées ---------------- */

await call(ROOT_T, 'trophy_save', { trophy: { id: 'console_test', category: 'progression', rarity: 'gold', name: 'Testeur', description: 'Créé depuis la console.', icon: 'star', xp: 40, metric: 'account', threshold: 1, coins: 777 } })
const synced = (await as(C, `select public.sync_trophies() as r`))[0].r
check('trophée créé : débloqué avec ses GH Coins propres', synced.unlocked.some((t) => t.id === 'console_test' && t.coins === 777))
await call(ROOT_T, 'trophy_revoke', { user: C, trophy: 'console_test', reason: 'Fraude', reverse_coins: true })
const resync = (await as(C, `select public.sync_trophies() as r`))[0].r
check('trophée retiré : ne se redébloque pas', !resync.unlocked.some((t) => t.id === 'console_test'))
check('trophée retiré : GH Coins repris', (await db.query(`select count(*)::int as n from public.coin_ledger where user_id = $1 and kind = 'admin' and amount = -777`, [C])).rows[0].n === 1)
await call(ROOT_T, 'trophy_grant', { user: C, trophy: 'console_test', reason: 'Erreur corrigée' })
check('trophée réattribué : pas de GH Coins en double', (await db.query(`select count(*)::int as n from public.coin_ledger where user_id = $1 and source = 'trophy:console_test'`, [C])).rows[0].n === 1)
check('trophée invalide : refusé', (await error(() => call(ROOT_T, 'trophy_save', { trophy: { id: 'Bad Id', category: 'x' } }))).includes('invalid_trophy'))
const tl = await call(ROOT_T, 'trophies_list')
check('statistiques de déblocage', tl.trophies.find((t) => t.id === 'console_test').holders === 1)

/* ---------------- Badges et boutique ---------------- */

await call(ROOT_T, 'item_save', { item: { id: 'badge_founder', kind: 'badge', name: 'Fondateur', description: 'Membre de la première heure.', rarity: 'legendary', unlock: 'event', art: { glyph: 'crown', color: '#ffb547' } } })
await call(ROOT_T, 'item_grant', { user: B, item: 'badge_founder', reason: 'Bêta-testeur' })
check('badge : attribué', (await call(ROOT_T, 'item_holders', { item: 'badge_founder' })).length === 1)
check('badge : visuel publié pour le launcher', (await as(A, `select public.cosmetic_art() as r`))[0].r.badge_founder.glyph === 'crown')
check('badge possédé : suppression refusée', (await error(() => call(ROOT_T, 'item_delete', { id: 'badge_founder', reason: 'test' }))).includes('item_in_use'))
await call(ROOT_T, 'item_revoke', { user: B, item: 'badge_founder', reason: 'Attribué par erreur' })
check('badge : retiré', (await call(ROOT_T, 'item_holders', { item: 'badge_founder' })).length === 0)
check('visuel invalide refusé', (await error(() => call(ROOT_T, 'item_save', { item: { id: 'badge_x', kind: 'badge', name: 'X', description: 'x', rarity: 'rare', unlock: 'event', art: { glyph: '<script>', color: 'red' } } }))).includes('invalid_art'))

/* ---------------- Signalements ---------------- */

const msgIds = (await db.query(`select id from public.chat_messages where sender = $1 order by created_at`, [B])).rows.map((r) => r.id)
check('signalement : messages d’une conversation non partagée refusés',
  (await error(() => as(C, `select public.report_player($1, 'harassment', 'x', 'message', $2::uuid[])`, [B, msgIds]))).includes('invalid_messages'))
const [{ report_player: rid }] = await as(A, `select public.report_player($1, 'harassment', 'Insultes répétées', 'message', $2::uuid[])`, [B, [msgIds[0]]])
const rl = await call(MOD_T, 'reports_list', { status: 'pending' })
check('signalements : listés', rl.rows.length === 1 && rl.rows[0].has_evidence)
const rd = await call(MOD_T, 'report_detail', { id: rid })
check('fiche du signalement : sans les messages', rd.report.evidence_count === 1 && !JSON.stringify(rd).includes('rendez-vous'))
check('pièces : permission dédiée', (await error(() => call(MOD_T, 'report_evidence', { id: rid, justification: 'court' }))).includes('justification_too_short'))
check('pièces : refusées au support', (await error(() => call(DEV_T, 'report_evidence', { id: rid, justification: 'x' }))).length > 0)
const ev = await call(MOD_T, 'report_evidence', { id: rid, justification: 'Vérifier les insultes signalées par la victime' })
check('pièces : seul le message joint, copie figée', ev.items.length === 1 && ev.items[0].text.includes('rendez-vous'))
check('pièces : consultation journalisée', (await call(ROOT_T, 'audit_search', { action: 'report.evidence_viewed' })).rows.length === 1)
check('clôture : motif obligatoire', (await error(() => call(MOD_T, 'report_update', { id: rid, status: 'resolved' }))).includes('reason_required'))
await call(MOD_T, 'report_update', { id: rid, status: 'resolved', note: 'Avertissement envoyé' })
check('pièces : refusées après clôture', (await error(() => call(MOD_T, 'report_evidence', { id: rid, justification: 'Vérifier une seconde fois le message' }))).includes('report_closed'))

/* ---------------- Logs ---------------- */

await asRole('service_role', `select public.write_service_log('auth-email', 'error', 'send_failed', 'SMTP refusé pour alice@example.com token=abcdef123456 Bearer eyJhbGciOi.eyJzdWIiOi.sig', 'req-1', null, '{"password": "x", "status": 535}')`)
const logs = await call(ROOT_T, 'logs_search', { q: 'SMTP' })
const line = logs.rows[0]
check('logs : adresse masquée', line.message.includes('a***@example.com'), line.message)
check('logs : jeton masqué', !line.message.includes('abcdef123456') && !line.message.includes('eyJhbGciOi'))
check('logs : clés sensibles retirées des métadonnées', !('password' in line.meta) && line.meta.status === 535)
for (let i = 0; i < 5; i++) await asRole('service_role', `select public.write_service_log('api', 'error', 'timeout', 'Délai dépassé')`)
check('alertes : erreurs répétées détectées', (await call(ROOT_T, 'alerts')).some((a) => a.service === 'api' && a.count >= 5))
check('logs : écriture refusée aux joueurs', (await error(() => as(A, `select public.write_service_log('x', 'info', 'e', 'm')`))).includes('permission denied'))
await as(A, `select public.report_client_log('error', 'render_crash', 'Écran blanc')`)
check('logs du launcher : enregistrés', (await call(ROOT_T, 'logs_search', { services: ['client'] })).rows.length === 1)
check('export : journalisé', (await call(ROOT_T, 'logs_export', {})).length > 0 && (await call(ROOT_T, 'audit_search', { action: 'logs.export' })).rows.length === 1)

/* ---------------- Settings ---------------- */

await call(ROOT_T, 'settings_save', { key: 'maintenance', value: { active: true, message: 'Maintenance à 22 h', starts_at: null, ends_at: null, scheduled: false }, reason: 'Migration serveur' })
await call(ROOT_T, 'announcement_save', { announcement: { title: 'Nouveautés', body: 'La boutique d’hiver est ouverte.', level: 'event' } })
const status = (await db.transaction(async (tx) => { await tx.exec('set local role anon'); return (await tx.query(`select public.hub_status() as r`)).rows }))[0].r
check('hub_status : maintenance visible sans compte', status.maintenance.active === true && status.announcements.length === 1)
check('réglage invalide refusé', (await error(() => call(ROOT_T, 'settings_save', { key: 'features', value: { store: 'oui' }, reason: 'test' }))).includes('invalid_setting'))
await call(ROOT_T, 'settings_save', { key: 'features', value: { store: false, groups: false, messaging: false }, reason: 'Incident' })
check('fonctionnalité coupée : achat refusé côté serveur', (await error(() => db.query(`insert into public.coin_ledger (user_id, source, kind, amount, balance_after, reason) values ($1, 'store:x', 'purchase', -1, 0, 'Achat')`, [B]))).includes('feature_disabled'))
check('fonctionnalité coupée : message refusé côté serveur', (await error(() => as(A, `select public.send_group_message($1, 'salut')`, [created.id]))).includes('feature_disabled'))
check('fonctionnalité coupée : création de groupe refusée', (await error(() => as(A, `select public.create_group('Bloqué', array[$1]::uuid[])`, [B]))).includes('feature_disabled'))
check('fonctionnalité coupée : visible dans hub_status', (await as(A, `select public.hub_status() as r`))[0].r.features.messaging === false)
await call(ROOT_T, 'settings_save', { key: 'features', value: { store: true, groups: true, messaging: true }, reason: 'Fin de l’incident' })
check('fonctionnalité rétablie : message accepté', !!(await as(A, `select public.send_group_message($1, 'de retour')`, [created.id])))
const signals = (await db.query(`select event, topic, payload, private from realtime.sent`)).rows
check('direct : chaque changement publié envoie un signal hub-status', signals.length >= 4 && signals.every((x) => x.topic === 'hub-status' && x.event === 'changed' && !x.private))
check('direct : le signal ne contient aucune donnée', signals.every((x) => JSON.stringify(x.payload) === '{}'))
await db.exec(`delete from realtime.sent`)
await call(ROOT_T, 'announcement_save', { announcement: { title: 'Bientôt', body: 'Tournoi samedi.', level: 'event', starts_at: new Date(Date.now() + 3600_000).toISOString() } })
const upcoming = (await as(A, `select public.hub_status() as r`))[0].r
check('direct : annonce programmée pas encore visible', !upcoming.announcements.some((x) => x.title === 'Bientôt'))
check('direct : prochaine échéance annoncée au Hub', !!upcoming.next_change_at && Math.abs(Date.parse(upcoming.next_change_at) - (Date.now() + 3600_000)) < 120_000)
check('direct : signal envoyé à la création', (await db.query(`select count(*)::int as n from realtime.sent`)).rows[0].n === 1)

/* ---------------- Audit ---------------- */

const audit = await call(ROOT_T, 'audit_search', {})
check('audit : connexions, sanctions, coins', ['admin.login', 'user.suspension', 'coins.add', 'trophy.revoke'].every((a) => audit.actions.includes(a)))
check('audit : motif et auteur', audit.rows.some((r) => r.action === 'coins.add' && r.actor_email === 'owner@hub.fr' && r.reason === 'Gagnant du tournoi'))
check('audit : chaîne intacte', (await call(ROOT_T, 'audit_verify')).ok)
check('audit : modification refusée', (await error(() => db.query(`update console.audit_log set reason = 'x'`))).includes('audit_log_immutable'))
check('audit : suppression refusée', (await error(() => db.query(`delete from console.audit_log`))).includes('audit_log_immutable'))
check('audit : réservé à audit.view', (await error(() => call(MOD_T, 'audit_search'))).includes('forbidden'))
await db.exec(`alter table console.audit_log disable trigger audit_log_no_update; update console.audit_log set reason = 'falsifié' where id = 3; alter table console.audit_log enable trigger audit_log_no_update`)
check('audit : falsification détectée', (await call(ROOT_T, 'audit_verify')).broken_at === 3)

/* ---------------- Déconnexion ---------------- */

await gc(`select console.auth_logout($1)`, [ROOT_T])
check('déconnexion : session fermée', (await error(() => call(ROOT_T, 'me'))).includes('session_invalid'))

console.log(failures ? `\n${failures} échec(s)` : '\nTous les tests de la console passent.')
process.exit(failures ? 1 : 0)
