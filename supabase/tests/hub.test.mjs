// npm run test:db — teste les migrations Gaming Hub (amis, messagerie, activité, profils, guide de bienvenue, groupes) sur un PostgreSQL réel (PGlite), avec des
// substituts minimaux des schémas Supabase (auth, storage, rôles, publication).
import { STICKERS } from '../../src/social/stickers.ts'
import { PGlite } from '@electric-sql/pglite'
import { citext } from '@electric-sql/pglite/contrib/citext'
import { readFileSync } from 'node:fs'

const migrations = ['20261213000000_friends.sql', '20261214000000_messages.sql', '20261215000000_activity.sql', '20261216000000_profiles.sql', '20261217000000_privacy.sql', '20261218000000_email_tokens.sql', '20261219000000_email_tokens_fk.sql', '20261220000000_onboarding.sql', '20261221000000_social_onboarding.sql', '20261222000000_groups.sql', '20261223000000_group_roles.sql', '20261224000000_group_messaging.sql', '20261225000000_group_images.sql', '20261226000000_group_gifs.sql', '20261227000000_group_stickers.sql', '20261228000000_group_reactions_replies.sql', '20261229000000_group_organization.sql', '20261230000000_group_hardening.sql', '20261231000000_direct_conversations.sql'].map((name) =>
  readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8'),
)
const db = new PGlite({ extensions: { citext } })

const STUBS = `
  create schema extensions;
  create role anon nologin; create role authenticated nologin; create role service_role nologin;
  create schema auth;
  create table auth.users (id uuid primary key, raw_user_meta_data jsonb);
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
  grant usage on schema realtime to authenticated;
  grant execute on function realtime.topic() to authenticated;
  grant select, insert on realtime.messages to authenticated;
  grant usage on schema public to anon, authenticated;
  grant usage on schema extensions to anon, authenticated;
`
await db.exec(STUBS)
for (const migration of migrations) await db.exec(migration)
console.log('migration OK')

const A = '00000000-0000-0000-0000-00000000000a'
const B = '00000000-0000-0000-0000-00000000000b'
const C = '00000000-0000-0000-0000-00000000000c'
let failures = 0
const check = (label, ok, detail = '') => {
  if (!ok) failures++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? ' — ' + detail : ''}`)
}

const signup = (id, username) =>
  db.query(`insert into auth.users values ($1, jsonb_build_object('username', $2::text))`, [id, username])

// Exécute en tant que joueur (rôle authenticated, RLS active).
async function as(user, sql, params = []) {
  return db.transaction(async (tx) => {
    await tx.exec(`set local role authenticated; select set_config('request.jwt.claim.sub', '${user}', true);`)
    return (await tx.query(sql, params)).rows
  })
}
// Curseur de pagination exact : une Date JS perdrait les microsecondes (comme l’app, on passe le texte).
const cursorAt = async (table, id) => (await db.query(`select created_at::text t from public.${table} where id = $1`, [id])).rows[0].t
async function fails(user, sql, params, expected) {
  try {
    await as(user, sql, params)
    return 'no error'
  } catch (error) {
    return error.message.includes(expected) ? true : error.message
  }
}

await signup(A, 'Alice')
await signup(B, 'Bob_42')
await signup(C, 'Charlie')
let bad = 'no error'
try { await signup('00000000-0000-0000-0000-0000000000dd', 'alice') } catch (e) { bad = e.message }
check('pseudo unique (casse ignorée)', bad.includes('duplicate') || bad.includes('unique'), bad)
bad = 'no error'
try { await signup('00000000-0000-0000-0000-0000000000ee', 'x') } catch (e) { bad = e.message }
check('pseudo invalide refusé', bad.includes('invalid_username'), bad)

const profiles = (await db.query('select username, hub_id from public.profiles order by username')).rows
check('3 profils, identifiants à 8 chiffres', profiles.length === 3 && profiles.every((p) => /^\d{8}$/.test(p.hub_id)), JSON.stringify(profiles))

const avail = await db.transaction(async (tx) => {
  await tx.exec('set local role anon')
  return (await tx.query(`select public.username_available('ALICE') a, public.username_available('Nouveau') b`)).rows[0]
})
check('username_available (anon)', avail.a === false && avail.b === true, JSON.stringify(avail))

check('écriture directe interdite', (await fails(A, `update public.profiles set hub_id = '00000000' where id = $1`, [A], 'permission denied')) === true)
check('insert direct demande interdit', (await fails(A, `insert into public.friend_requests (sender, receiver) values ($1, $2)`, [A, B], 'permission denied')) === true)

// Recherche
let found = await as(A, `select * from public.search_players('bo')`)
check('recherche par début de pseudo', found.length === 1 && found[0].username === 'Bob_42' && found[0].relation === 'none')
const bobHub = profiles.find((p) => p.username === 'Bob_42').hub_id
found = await as(A, `select * from public.search_players($1)`, [`GH-${bobHub.slice(0, 4)}-${bobHub.slice(4)}`])
check('recherche par identifiant GH-xxxx-xxxx', found.length === 1 && found[0].username === 'Bob_42')
found = await as(A, `select * from public.search_players($1)`, [bobHub])
check('recherche par identifiant brut', found.length === 1)
found = await as(A, `select * from public.search_players('al')`)
check('soi-même exclu de la recherche', found.length === 0)
found = await as(A, `select * from public.search_players('%')`)
check('joker % neutralisé', found.length === 0)

// Demandes
let r = await as(A, `select public.send_friend_request($1) r`, [B])
check('demande envoyée', r[0].r === 'sent')
check('double demande refusée', (await fails(A, `select public.send_friend_request($1)`, [B], 'already_sent')) === true)
check('demande à soi refusée', (await fails(A, `select public.send_friend_request($1)`, [A], 'invalid_target')) === true)
found = await as(A, `select * from public.search_players('bob')`)
check('relation « sent » dans la recherche', found[0].relation === 'sent' && found[0].request_id)
let reqB = await as(B, `select * from public.my_requests()`)
check('B voit la demande reçue', reqB.length === 1 && reqB[0].direction === 'incoming' && reqB[0].username === 'Alice')
let reqC = await as(C, `select * from public.friend_requests`)
check('C ne voit pas la demande (RLS)', reqC.length === 0)
check('C ne peut pas accepter', (await fails(C, `select public.respond_friend_request($1, true)`, [reqB[0].id], 'unknown_request')) === true)
check('A ne peut pas accepter sa propre demande', (await fails(A, `select public.respond_friend_request($1, true)`, [reqB[0].id], 'unknown_request')) === true)
await as(B, `select public.respond_friend_request($1, true)`, [reqB[0].id])
let fa = await as(A, `select * from public.my_friends()`)
check('acceptée : A et B amis', fa.length === 1 && fa[0].username === 'Bob_42')
check('statut hors ligne sans signe de vie', fa[0].status === 'offline')
check('amis : nouvelle demande refusée', (await fails(A, `select public.send_friend_request($1)`, [B], 'already_friends')) === true)

// Présence
await as(B, `select public.heartbeat('busy')`)
fa = await as(A, `select * from public.my_friends()`)
check('B occupé visible par A', fa[0].status === 'busy' && fa[0].last_seen)
check('présence de B invisible pour C', (await as(C, `select * from public.presence where user_id = $1`, [B])).length === 0)
check('présence brute de B illisible pour A (correctif)', (await as(A, `select * from public.presence where user_id = $1`, [B])).length === 0)
check('présence visible de B lisible par A', (await as(A, `select status from public.friend_presence where user_id = $1`, [B]))[0]?.status === 'busy')
check('présence visible de B illisible pour C', (await as(C, `select * from public.friend_presence where user_id = $1`, [B])).length === 0)
await as(B, `select public.heartbeat('invisible')`)
fa = await as(A, `select * from public.my_friends()`)
check('invisible → hors ligne, dernière activité masquée', fa[0].status === 'offline' && fa[0].last_seen === null)
await as(B, `select public.heartbeat('online')`)
await db.query(`update public.presence set last_seen = now() - interval '10 minutes' where user_id = $1`, [B])
fa = await as(A, `select * from public.my_friends()`)
check('signe de vie trop ancien → hors ligne', fa[0].status === 'offline')
check('statut inconnu refusé', (await fails(B, `select public.heartbeat('ghost')`, [], 'invalid_status')) === true)
await as(B, `select public.heartbeat()`)
await as(B, `select public.go_offline()`)
fa = await as(A, `select * from public.my_friends()`)
check('go_offline → hors ligne', fa[0].status === 'offline')

// Graphe privé
const peek = await as(C, `select public.are_friends($1, $2) f`, [A, B])
check('C ne peut pas sonder l’amitié A–B', peek[0].f === false)

// Demande croisée → acceptation automatique
await as(C, `select public.send_friend_request($1)`, [A])
r = await as(A, `select public.send_friend_request($1) r`, [C])
check('demande croisée acceptée', r[0].r === 'accepted')
// Annulation
await as(B, `select public.remove_friend($1)`, [A])
check('ami supprimé', (await as(A, `select * from public.my_friends()`)).length === 1)
await as(A, `select public.send_friend_request($1)`, [B])
const sent = await as(A, `select * from public.my_requests()`)
check('B ne peut pas annuler la demande de A', (await fails(B, `select public.cancel_friend_request($1)`, [sent[0].id], 'unknown_request')) === true)
await as(A, `select public.cancel_friend_request($1)`, [sent[0].id])
check('demande annulée', (await as(A, `select * from public.my_requests()`)).length === 0)
// Refus
await as(A, `select public.send_friend_request($1)`, [B])
const pending = await as(B, `select * from public.my_requests()`)
await as(B, `select public.respond_friend_request($1, false)`, [pending[0].id])
check('refus : ni demande ni amitié', (await as(A, `select * from public.my_requests()`)).length === 0 && (await as(A, `select * from public.my_friends()`)).every((f) => f.username !== 'Bob_42'))

// Profil
await as(A, `select public.update_profile('Alice2', $1)`, [`${A}/1.webp`])
check('profil modifié', (await db.query(`select username, avatar_path from public.profiles where id = $1`, [A])).rows[0].username === 'Alice2')
check('avatar d’un autre dossier refusé', (await fails(A, `select public.update_profile('Alice2', $1)`, [`${B}/x.webp`], 'invalid_avatar')) === true)
check('pseudo déjà pris refusé', (await fails(A, `select public.update_profile('bob_42', null)`, [], 'username_taken')) === true)
check('anon ne peut rien appeler', await db.transaction(async (tx) => {
  await tx.exec('set local role anon')
  try { await tx.query(`select * from public.my_friends()`); return false } catch { await tx.rollback(); return true }
}))


/* ---------------- Messagerie ---------------- */
// État : A et C amis ; A et B ne le sont plus.
check('message à un non-ami refusé', (await fails(A, `select public.send_message($1, 'salut')`, [B], 'not_friends')) === true)
let m1 = (await as(A, `select * from public.send_message($1, $2)`, [C, '  Salut C !\n']))[0]
check('message envoyé, espaces retirés', m1.body === 'Salut C !' && m1.sender === A && m1.read_at === null)
check('message vide refusé', (await fails(A, `select public.send_message($1, '   ')`, [C], 'invalid_message')) === true)
check('message trop long refusé', (await fails(A, `select public.send_message($1, $2)`, [C, 'x'.repeat(2001)], 'invalid_message')) === true)
const cid = '11111111-1111-1111-1111-111111111111'
await as(A, `select public.send_message($1, 'deux fois', $2)`, [C, cid])
await as(A, `select public.send_message($1, 'deux fois', $2)`, [C, cid])
check('nouvel essai (même client_id) : un seul message', (await db.query(`select count(*)::int n from public.chat_messages where id = $1`, [cid])).rows[0].n === 1)
check('client_id d’un autre joueur refusé', (await fails(C, `select public.send_message($1, 'vol', $2)`, [A, cid], 'invalid_message')) === true)
check('B ne lit pas la conversation A–C (RLS)', (await as(B, `select * from public.messages`)).length === 0 && (await as(B, `select * from public.chat_messages`)).length === 0)
check('B : historique A–C vide', (await as(B, `select * from public.conversation_messages($1)`, [C])).length === 0)
check('écriture directe d’un message interdite', (await fails(B, `insert into public.messages (sender, receiver, body) values ($1, $2, 'x')`, [B, A], 'permission denied')) === true)
let convC = await as(C, `select * from public.my_conversations()`)
check('C : conversation avec 2 non lus', convC.length === 1 && convC[0].unread === 2 && convC[0].last_body === 'deux fois' && convC[0].last_outgoing === false && convC[0].is_friend === true)
let convA = await as(A, `select * from public.my_conversations()`)
check('A : 0 non lu, dernier message envoyé', convA[0].unread === 0 && convA[0].last_outgoing === true)
check('marquer lu', (await as(C, `select public.mark_conversation_read($1) n`, [A]))[0].n === 2)
convA = await as(A, `select * from public.my_conversations()`)
check('accusé de lecture visible de l’expéditeur', convA[0].last_read_at !== null)
check('B ne peut pas marquer lus les messages de C', (await as(B, `select public.mark_conversation_read($1) n`, [A]))[0].n === 0)
// Pages d'historique (horodatages distincts pour un ordre certain).
await db.query(`update public.chat_messages set created_at = now() - interval '1 hour' where id = $1`, [m1.id])
for (let i = 0; i < 3; i++) await as(C, `select public.send_message($1, $2)`, [A, `réponse ${i}`])
const page1 = await as(A, `select * from public.conversation_messages($1, null, null, 2)`, [C])
const last = page1[page1.length - 1]
const page2 = await as(A, `select * from public.conversation_messages($1, $2, $3, 10)`, [C, await cursorAt('chat_messages', last.id), last.id])
const all = await as(A, `select * from public.conversation_messages($1)`, [C])
check('pagination sans doublon ni trou', page1.length === 2 && page1.length + page2.length === all.length && !page2.some((m) => page1.some((p) => p.id === m.id)), `${page1.length}+${page2.length}/${all.length}`)
check('historique du plus récent au plus ancien', all[all.length - 1].id === m1.id)
// Indicateur de saisie : canal privé des deux amis.
const topic = `typing:${[A, C].sort().join(':')}`
const typing = (user, name) => as(user, `select public.can_use_typing_topic($1) ok`, [name]).then((rows) => rows[0].ok)
check('canal de frappe ouvert à A et C', (await typing(A, topic)) && (await typing(C, topic)))
check('canal de frappe fermé à B', !(await typing(B, topic)))
check('canal mal formé ou non trié refusé', !(await typing(A, `typing:${C}:${A}`)) && !(await typing(A, 'typing:x')))
const broadcast = (user) =>
  db.transaction(async (tx) => {
    await tx.exec(`set local role authenticated; select set_config('request.jwt.claim.sub', '${user}', true); select set_config('realtime.topic', '${topic}', true);`)
    try {
      await tx.query(`insert into realtime.messages (extension, topic) values ('broadcast', $1)`, [topic])
      return true
    } catch {
      await tx.rollback()
      return false
    }
  })
check('règle Realtime : A peut diffuser, B non', (await broadcast(A)) && !(await broadcast(B)))
// Débit : 15 messages par 10 s au plus.
let sentCount = 0
let limited = false
for (let i = 0; i < 20 && !limited; i++) {
  try {
    await as(A, `select public.send_message($1, 'flood')`, [C])
    sentCount++
  } catch (error) {
    limited = error.message.includes('too_fast')
  }
}
check('limite de débit', limited && sentCount <= 15, `${sentCount} envoyés`)
// Amitié retirée : historique en lecture seule.
await as(C, `select public.remove_friend($1)`, [A])
convC = await as(C, `select * from public.my_conversations()`)
check('ancienne conversation toujours listée', convC.length === 1 && convC[0].is_friend === false && convC[0].status === 'offline')
check('ancienne conversation lisible', (await as(C, `select * from public.conversation_messages($1)`, [A])).length > 0)
check('plus d’envoi après la fin de l’amitié', (await fails(C, `select public.send_message($1, 'hé')`, [A], 'not_friends')) === true)
check('canal de frappe fermé après la fin de l’amitié', !(await typing(A, topic)))


/* ---------------- Activité et « Rejoindre » ---------------- */
// A et B redeviennent amis.
await as(A, `select public.send_friend_request($1)`, [B])
const again = await as(B, `select * from public.my_requests()`)
await as(B, `select public.respond_friend_request($1, true)`, [again[0].id])
await as(B, `select public.heartbeat('online')`)
await as(B, `select public.set_activity('Counter-Strike 2', 'steam', '730')`)
let fb = (await as(A, `select * from public.my_friends()`)).find((f) => f.username === 'Bob_42')
check('activité de B visible par A', fb.activity_game === 'Counter-Strike 2' && fb.activity_platform === 'steam' && fb.activity_platform_id === '730' && fb.activity_started)
check('activité dans la présence visible', (await as(A, `select activity_game from public.friend_presence where user_id = $1`, [B]))[0].activity_game === 'Counter-Strike 2')
const stamp = (await db.query(`select updated_at from public.friend_presence where user_id = $1`, [B])).rows[0].updated_at
await new Promise((resolve) => setTimeout(resolve, 20))
await as(B, `select public.heartbeat()`)
const stamp2 = (await db.query(`select updated_at from public.friend_presence where user_id = $1`, [B])).rows[0].updated_at
check('simple signe de vie : présence visible inchangée (pas d’événement)', stamp.getTime() === stamp2.getTime())
check('activité invalide refusée (plateforme)', (await fails(B, `select public.set_activity('X', 'psn', '1')`, [], 'check')) === true)
check('client ne peut pas écrire steam_join', (await fails(B, `update public.presence set steam_join = '{}' where user_id = $1`, [B], 'permission denied')) === true)
// Écrit par la fonction Edge (rôle service) : salon rejoignable.
const join = { appid: '730', lobby: '109775241234567890', server: null, steam_id: '76561198000000001' }
await db.query(`update public.presence set steam_join = $2, steam_join_at = now() where user_id = $1`, [B, JSON.stringify(join)])
fb = (await as(A, `select * from public.my_friends()`)).find((f) => f.username === 'Bob_42')
check('salon Steam rejoignable transmis', fb.steam_join?.lobby === join.lobby)
check('rejoignable signalé aux amis', (await as(A, `select steam_joinable from public.friend_presence where user_id = $1`, [B]))[0].steam_joinable === true)
await db.query(`update public.presence set steam_join_at = now() - interval '10 minutes' where user_id = $1`, [B])
fb = (await as(A, `select * from public.my_friends()`)).find((f) => f.username === 'Bob_42')
check('information Steam périmée ignorée', fb.steam_join === null)
await db.query(`update public.presence set steam_join = $2, steam_join_at = now() where user_id = $1`, [B, JSON.stringify({ ...join, appid: '570' })])
fb = (await as(A, `select * from public.my_friends()`)).find((f) => f.username === 'Bob_42')
check('salon d’un autre jeu ignoré', fb.steam_join === null)
await as(B, `select public.set_activity('Dota 2', 'steam', '570')`)
check('changement de jeu : salon effacé', (await db.query(`select steam_join from public.presence where user_id = $1`, [B])).rows[0].steam_join === null)
await as(B, `select public.heartbeat('invisible')`)
fb = (await as(A, `select * from public.my_friends()`)).find((f) => f.username === 'Bob_42')
check('invisible : activité masquée', fb.status === 'offline' && fb.activity_game === null)
const fpInvisible = (await as(A, `select * from public.friend_presence where user_id = $1`, [B]))[0]
check('invisible : présence visible « hors ligne » sans jeu', fpInvisible.status === 'offline' && fpInvisible.activity_game === null)
check('C (non ami) ne voit pas l’activité', (await as(C, `select * from public.friend_presence where user_id = $1`, [B])).length === 0)
await as(B, `select public.heartbeat('online')`)
await as(B, `select public.go_offline()`)
check('hors ligne : activité effacée', (await db.query(`select activity_game from public.presence where user_id = $1`, [B])).rows[0].activity_game === null)
// Compte Steam lié.
check('SteamID invalide refusé', (await fails(B, `select public.link_steam('123')`, [], 'invalid_steam_id')) === true)
await as(B, `select public.link_steam('76561198000000001')`)
check('compte Steam lié', (await as(B, `select public.my_steam_link() s`))[0].s === '76561198000000001')
check('lien Steam d’un autre illisible', (await fails(A, `select * from public.steam_links`, [], 'permission denied')) === true)
check('A ne voit que son propre lien', (await as(A, `select public.my_steam_link() s`))[0].s === null)
await as(B, `select public.unlink_steam()`)
check('compte Steam délié', (await as(B, `select public.my_steam_link() s`))[0].s === null)

/* ---------------- Profil joueur ---------------- */
// État : A et B amis ; C ami de personne.
const games = [
  { key: 'steam:730', title: 'Counter-Strike 2', platform: 'steam', cover_url: 'https://cdn.example/cs2.jpg', playtime_minutes: 600, last_played: '2026-12-01T10:00:00Z', unlocked: 3, total: 10 },
  { key: 'epic:fn', title: 'Fortnite', platform: 'epic', cover_url: null, playtime_minutes: null, last_played: null, unlocked: null, total: null },
]
const achievements = [
  { key: 'steam:730', name: 'Premier sang', icon_url: 'https://cdn.example/a.jpg', unlocked_at: '2026-12-01T10:00:00Z' },
  { key: 'steam:999', name: 'Jeu absent', icon_url: null, unlocked_at: '2026-12-01T10:00:00Z' },
]
let prof = (await as(C, `select * from public.player_profile($1)`, [B]))[0]
check('profil public : pseudo, identifiant, inscription', prof.username === 'Bob_42' && prof.hub_id && prof.created_at)
check('profil d’un non-ami : statut masqué', prof.status === null && prof.activity_game === null)
check('visibilité par défaut : amis', prof.profile_access === true && prof.see_library === false && prof.friends_count === null)
prof = (await as(A, `select * from public.player_profile($1)`, [B]))[0]
check('profil d’un ami : relation, statut, nombre d’amis', prof.relation === 'friend' && prof.status === 'offline' && prof.friends_count === 1)
check('jamais publié : pas de nombre de jeux inventé', prof.games_count === null && prof.playtime_minutes === null)
check('soi-même : relation self', (await as(B, `select relation from public.player_profile($1)`, [B]))[0].relation === 'self')

await as(B, `select public.publish_library($1, $2)`, [JSON.stringify(games), JSON.stringify(achievements)])
prof = (await as(A, `select * from public.player_profile($1)`, [B]))[0]
check('bibliothèque publiée : nombre de jeux', prof.games_count === 2 && prof.published_at)
check('temps de jeu : somme des temps connus', Number(prof.playtime_minutes) === 600)
check('succès : totaux', Number(prof.achievements_unlocked) === 3 && Number(prof.achievements_total) === 10)
check('jeux lisibles par un ami', (await as(A, `select * from public.player_library($1)`, [B])).length === 2)
const achB = await as(A, `select * from public.player_achievements($1)`, [B])
check('succès d’un jeu absent ignoré', achB.length === 1 && achB[0].name === 'Premier sang')
check('jeux illisibles pour un non-ami', (await as(C, `select * from public.player_library($1)`, [B])).length === 0)
check('lecture directe de la bibliothèque interdite', (await fails(A, `select * from public.library_games`, [], 'permission denied')) === true)
check('lecture directe des succès interdite', (await fails(A, `select * from public.library_achievements`, [], 'permission denied')) === true)
check('publication trop rapprochée refusée', (await fails(B, `select public.publish_library($1, '[]')`, [JSON.stringify(games)], 'too_fast')) === true)
check('écriture directe de la bibliothèque interdite', (await fails(B, `insert into public.library_games (user_id, game_key, title, platform) values ($1, 'x:1', 'X', 'steam')`, [B], 'permission denied')) === true)
await db.query(`update public.library_published set published_at = now() - interval '2 minutes' where user_id = $1`, [B])
check('visuel non HTTPS refusé', (await fails(B, `select public.publish_library($1, '[]')`, [JSON.stringify([{ ...games[0], cover_url: 'file:///C:/x.jpg' }])], 'check')) === true)
check('succès incohérents refusés', (await fails(B, `select public.publish_library($1, '[]')`, [JSON.stringify([{ ...games[0], unlocked: 11 }])], 'check')) === true)
check('publication échouée : ancienne bibliothèque intacte', (await as(B, `select count(*)::int n from public.player_library($1)`, [B]))[0].n === 2)

// Présentation
await as(B, `select public.update_profile_details('Joueur FPS', $1, '#ff8800', 'public')`, [`${B}/banner-1.webp`])
prof = (await as(C, `select * from public.player_profile($1)`, [B]))[0]
check('présentation : description, bannière, couleur', prof.bio === 'Joueur FPS' && prof.banner_path === `${B}/banner-1.webp` && prof.accent_color === '#ff8800')
check('visibilité publique : un non-ami voit la bibliothèque', prof.see_library === true && prof.games_count === 2 && (await as(C, `select * from public.player_library($1)`, [B])).length === 2)
check('visibilité publique : statut toujours réservé aux amis', prof.status === null)
check('bannière d’un autre dossier refusée', (await fails(B, `select public.update_profile_details('', $1, null, 'friends')`, [`${A}/x.webp`], 'invalid_banner')) === true)
check('couleur invalide refusée', (await fails(B, `select public.update_profile_details('', null, 'red', 'friends')`, [], 'invalid_color')) === true)
check('description trop longue refusée', (await fails(B, `select public.update_profile_details($1, null, null, 'friends')`, ['x'.repeat(301)], 'bio_too_long')) === true)
check('écriture directe du profil interdite', (await fails(B, `update public.profiles set bio = 'x' where id = $1`, [B], 'permission denied')) === true)
await as(B, `select public.update_profile_details('Joueur FPS', null, null, 'private')`)
prof = (await as(A, `select * from public.player_profile($1)`, [B]))[0]
check('privé : rien de visible, même pour un ami', prof.see_library === false && prof.games_count === null && prof.friends_count === null)
check('privé : bibliothèque publiée effacée', (await db.query(`select count(*)::int n from public.library_games where user_id = $1`, [B])).rows[0].n === 0)
check('privé : publication refusée', (await fails(B, `select public.publish_library('[]', '[]')`, [], 'library_private')) === true)
await as(B, `select public.send_friend_request($1)`, [C]).catch(() => {})
check('relation « sent » sur la fiche', (await as(B, `select relation from public.player_profile($1)`, [C]))[0].relation === 'sent')
check('relation « received » sur la fiche', (await as(C, `select relation, request_id from public.player_profile($1)`, [B]))[0].relation === 'received')

/* ---------------- Confidentialité, blocage, bibliothèque complète ---------------- */
// État : A et B amis ; B a demandé C en ami ; contenu de B « moi seul ».
const privacyOf = async (user) => (await as(user, `select * from public.my_privacy()`))[0]
let pv = await privacyOf(B)
check('réglages persistés : bibliothèque « moi seul »', pv.library === 'private' && pv.profile === 'public' && pv.friend_requests === 'everyone')
check('réglages illisibles directement', (await fails(A, `select * from public.privacy_settings`, [], 'permission denied')) === true)
check('réglage invalide refusé', (await fails(B, `select public.update_privacy('{"library":"everyone"}')`, [], 'invalid_settings')) === true)
check('profil brut d’un autre illisible', (await as(A, `select * from public.profiles where id = $1`, [B])).length === 0)
await as(B, `select public.update_privacy($1)`, [JSON.stringify({ library: 'friends', playtime: 'friends', activity: 'friends', history: 'friends', achievements: 'friends', stats: 'friends' })])
pv = await privacyOf(B)
check('mise à jour partielle : autres réglages conservés', pv.library === 'friends' && pv.bio === 'public' && pv.messages === 'friends')
check('ancienne visibilité tenue à jour', (await db.query(`select library_visibility v from public.profiles where id = $1`, [B])).rows[0].v === 'friends')

const ago = (days) => new Date(Date.now() - days * 86400000).toISOString()
const games2 = [
  { key: 'steam:730', title: 'Counter-Strike 2', platform: 'steam', cover_url: null, playtime_minutes: 600, last_played: ago(2), unlocked: 1, total: 2, installed: true, favorite: true, average_fps: 144 },
  { key: 'epic:fn', title: 'Fortnite', platform: 'epic', cover_url: null, playtime_minutes: null, last_played: null, unlocked: null, total: null, installed: false, favorite: false, average_fps: null },
]
const sessions = [
  { key: 'steam:730', started_at: ago(2), minutes: 60 },
  { key: 'steam:730', started_at: ago(60), minutes: 30 },
  { key: 'steam:999', started_at: ago(1), minutes: 5 },
]
await as(B, `select public.publish_library_v2($1, $2)`, [JSON.stringify(games2), JSON.stringify(sessions)])
await as(B, `select public.publish_achievements($1, true)`, [JSON.stringify([
  { key: 'steam:730', name: 'A1', icon_url: null, achieved: true, unlocked_at: ago(2), rarity: 2.5 },
  { key: 'steam:730', name: 'A2', icon_url: null, achieved: false, unlocked_at: ago(2), rarity: 40 },
])])
let lib = await as(A, `select * from public.player_library($1) order by game_key`, [B])
const cs = lib.find((g) => g.game_key === 'steam:730'), fn = lib.find((g) => g.game_key === 'epic:fn')
check('bibliothèque : installé, favori, FPS', cs.source === 'installed' && cs.favorite === true && Math.round(cs.average_fps) === 144 && cs.confirmed === false)
check('bibliothèque : jeu détecté non installé', fn.source === 'detected')
check('succès : seuls les débloqués par défaut', (await as(A, `select * from public.player_achievements($1)`, [B])).length === 1)
const ach730 = await as(A, `select * from public.player_achievements($1, 'steam:730') order by name`, [B])
check('succès d’un jeu : tous, rareté, pas de date si verrouillé', ach730.length === 2 && ach730[1].achieved === false && ach730[1].unlocked_at === null && Math.round(ach730[0].rarity * 10) === 25)
check('rareté invalide refusée', (await fails(B, `select public.publish_achievements($1, false)`, [JSON.stringify([{ key: 'steam:730', name: 'A3', achieved: true, unlocked_at: ago(1), rarity: 150 }])], 'check')) === true)
check('sessions : jeu absent ignoré, historique complet', (await as(A, `select * from public.player_sessions($1)`, [B])).length === 2)
check('trop de sessions refusées', (await fails(B, `select public.publish_library_v2('[]', $1)`, [JSON.stringify(Array(501).fill(sessions[0]))], 'too_many_sessions')) === true)

await as(B, `select public.update_privacy('{"history":"private"}')`)
check('historique « moi seul » : 30 derniers jours seulement', (await as(A, `select * from public.player_sessions($1)`, [B])).length === 1)
check('soi : historique complet', (await as(B, `select * from public.player_sessions($1)`, [B])).length === 2)
await as(B, `select public.update_privacy('{"playtime":"private"}')`)
check('temps de jeu « moi seul » : masqué partout', (await as(A, `select * from public.player_sessions($1)`, [B]))[0].minutes === null
  && (await as(A, `select playtime_minutes p from public.player_library($1) where game_key = 'steam:730'`, [B]))[0].p === null
  && (await as(A, `select playtime_minutes p from public.player_profile($1)`, [B]))[0].p === null)
await as(B, `select public.update_privacy('{"achievements":"private"}')`)
check('succès « moi seul » : rien', (await as(A, `select * from public.player_achievements($1)`, [B])).length === 0
  && (await as(A, `select achievements_unlocked u from public.player_library($1) where game_key = 'steam:730'`, [B]))[0].u === null)
await as(B, `select public.update_privacy('{"playtime":"friends","achievements":"friends","history":"friends"}')`)

// Jeux confirmés par le compte Steam (écrits par la fonction Edge).
await db.query(`insert into public.steam_owned values ($1, '730', 'Counter-Strike 2', 700, null), ($1, '440', 'Team Fortress 2', 90, now())`, [B])
await db.query(`insert into public.steam_library_sync (user_id, visible, games) values ($1, true, 2)`, [B])
lib = await as(A, `select * from public.player_library($1)`, [B])
check('jeu détecté confirmé par le compte Steam', lib.find((g) => g.game_key === 'steam:730').confirmed === true)
const tf2 = lib.find((g) => g.game_key === 'steam:440')
check('jeu possédé sur Steam non détecté : source « compte »', tf2?.source === 'account' && tf2.playtime_minutes === 90 && tf2.cover_url.startsWith('https://'))
check('synchronisation Steam signalée', (await as(A, `select steam_synced_at s from public.player_profile($1)`, [B]))[0].s !== null)
check('jeux Steam illisibles directement', (await fails(A, `select * from public.steam_owned`, [], 'permission denied')) === true)
check('non-ami : ni bibliothèque, ni succès, ni sessions', (await as(C, `select * from public.player_library($1)`, [B])).length === 0
  && (await as(C, `select * from public.player_achievements($1)`, [B])).length === 0
  && (await as(C, `select * from public.player_sessions($1)`, [B])).length === 0)

// Accès au profil : plafond de tout le contenu.
await as(B, `select public.update_privacy('{"library":"public","profile":"friends"}')`)
prof = (await as(C, `select * from public.player_profile($1)`, [B]))[0]
check('profil « amis » : contenu public plafonné', prof.profile_access === false && prof.see_library === false && prof.bio === '' && prof.banner_path === null
  && (await as(C, `select * from public.player_library($1)`, [B])).length === 0)
check('profil « amis » : identité toujours visible', prof.username === 'Bob_42' && prof.hub_id)
await as(B, `select public.update_privacy('{"profile":"private"}')`)
check('profil « moi seul » : rien, même pour un ami', (await as(A, `select see_library from public.player_profile($1)`, [B]))[0].see_library === false
  && (await as(A, `select * from public.player_library($1)`, [B])).length === 0)
await as(B, `select public.update_privacy('{"profile":"public","library":"friends"}')`)

// Statut et jeu en cours.
await as(B, `select public.heartbeat('online')`)
await as(B, `select public.set_activity('Counter-Strike 2', 'steam', '730')`)
await as(B, `select public.update_privacy('{"current_game":"private"}')`)
fb = (await as(A, `select * from public.my_friends()`)).find((f) => f.username === 'Bob_42')
let fp = (await as(A, `select * from public.friend_presence where user_id = $1`, [B]))[0]
check('jeu en cours « moi seul » : en ligne sans jeu', fb.status === 'online' && fb.activity_game === null && fp.status === 'online' && fp.activity_game === null)
await as(B, `select public.update_privacy('{"current_game":"friends","online_status":"private"}')`)
fb = (await as(A, `select * from public.my_friends()`)).find((f) => f.username === 'Bob_42')
fp = (await as(A, `select * from public.friend_presence where user_id = $1`, [B]))[0]
check('statut « moi seul » : hors ligne pour les amis, appliqué tout de suite', fb.status === 'offline' && fb.activity_game === null && fp.status === 'offline' && fb.last_seen === null)
check('statut « moi seul » : fiche sans statut', (await as(A, `select status from public.player_profile($1)`, [B]))[0].status === null)
await as(B, `select public.update_privacy('{"online_status":"friends"}')`)
check('statut rétabli', (await as(A, `select status from public.friend_presence where user_id = $1`, [B]))[0].status === 'online')

// Avatar « moi seul ».
await db.query(`update public.profiles set avatar_path = $2 where id = $1`, [B, `${B}/a.webp`])
await as(B, `select public.update_privacy('{"avatar":"private"}')`)
check('avatar « moi seul » : masqué dans la liste d’amis', (await as(A, `select * from public.my_friends()`)).find((f) => f.username === 'Bob_42').avatar_path === null)
check('avatar « moi seul » : visible par soi', (await as(B, `select avatar_path from public.player_profile($1)`, [B]))[0].avatar_path === `${B}/a.webp`)
await as(B, `select public.update_privacy('{"avatar":"public"}')`)

// Messages.
await as(B, `select public.update_privacy('{"messages":"nobody"}')`)
check('messages fermés : envoi refusé', (await fails(A, `select public.send_message($1, 'salut')`, [B], 'messages_closed')) === true)
check('messages fermés : signalé sur la fiche', (await as(A, `select can_message from public.player_profile($1)`, [B]))[0].can_message === false)
await as(B, `select public.update_privacy('{"messages":"friends"}')`)
check('messages rouverts', (await as(A, `select can_message from public.player_profile($1)`, [B]))[0].can_message === true)

// Demandes d'ami.
await as(C, `select public.update_privacy('{"friend_requests":"nobody"}')`)
check('demandes fermées : refusée', (await fails(A, `select public.send_friend_request($1)`, [C], 'requests_closed')) === true)
check('demandes fermées : signalé sur la fiche', (await as(A, `select can_request from public.player_profile($1)`, [C]))[0].can_request === false)
check('demande croisée toujours acceptable', (await as(C, `select public.send_friend_request($1) r`, [B]))[0].r === 'accepted')
await as(C, `select public.update_privacy('{"friend_requests":"friends_of_friends"}')`)
check('amis d’amis : demande acceptée (ami commun)', (await as(A, `select public.send_friend_request($1) r`, [C]))[0].r === 'sent')
// État : A–B, B–C amis ; A a demandé C.

// Blocage.
await as(C, `select public.block_user($1)`, [A])
check('blocage : demande supprimée', (await as(C, `select * from public.my_requests()`)).length === 0)
check('blocage : absent de la recherche (dans les deux sens)', (await as(A, `select * from public.search_players('Charlie')`)).length === 0
  && (await as(C, `select * from public.search_players('Alice')`)).length === 0)
check('blocage : profil introuvable pour le joueur bloqué', (await as(A, `select * from public.player_profile($1)`, [C])).length === 0)
check('blocage : relation « bloqué » pour celui qui bloque', (await as(C, `select relation from public.player_profile($1)`, [A]))[0].relation === 'blocked')
check('blocage : demande refusée sans révéler le blocage', (await fails(A, `select public.send_friend_request($1)`, [C], 'unknown_player')) === true)
{ const bl = await as(C, `select * from public.my_blocks()`); check('blocage : liste des bloqués', bl.length === 1 && bl[0].id === A) }
check('blocage : table illisible directement', (await fails(C, `select * from public.blocks`, [], 'permission denied')) === true)
await as(C, `select public.block_user($1)`, [B])
check('blocage d’un ami : amitié supprimée', (await as(C, `select * from public.my_friends()`)).length === 0)
check('blocage d’un ami : message refusé', (await fails(B, `select public.send_message($1, 'hé')`, [C], 'not_friends')) === true)
check('blocage : soi-même refusé', (await fails(C, `select public.block_user($1)`, [C], 'invalid_target')) === true)
await as(C, `select public.unblock_user($1)`, [A])
await as(C, `select public.unblock_user($1)`, [B])
check('déblocage : de nouveau trouvable', (await as(A, `select * from public.search_players('Charlie')`)).length === 1)

// Vitrine.
await as(B, `select public.update_showcase($1)`, [JSON.stringify([{ id: 'top_played', shown: true }, { id: 'rarest', shown: false }])])
check('vitrine : ordre et visibilité conservés', (await as(A, `select showcase from public.player_profile($1)`, [B]))[0].showcase.map((x) => x.id).join() === 'top_played,rarest')
check('vitrine : section inconnue refusée', (await fails(B, `select public.update_showcase('[{"id":"fake","shown":true}]')`, [], 'invalid_showcase')) === true)
check('vitrine : format invalide refusé', (await fails(B, `select public.update_showcase('[{"id":"rarest"}]')`, [], 'invalid_showcase')) === true)

// Succès publiés seulement juste après la bibliothèque.
await db.query(`update public.library_published set published_at = now() - interval '10 minutes' where user_id = $1`, [B])
check('succès sans publication récente refusés', (await fails(B, `select public.publish_achievements('[]', false)`, [], 'publish_library_first')) === true)
check('publication directe des sessions interdite', (await fails(B, `insert into public.library_sessions values ($1, 'steam:730', now(), 1)`, [B], 'permission denied')) === true)

// Guide de bienvenue.
check('guide : nouveau compte sans état', (await as(A, `select * from public.my_onboarding()`)).length === 0)
await as(A, `select public.save_onboarding(3, false)`)
{ const o = (await as(A, `select * from public.my_onboarding()`))[0]; check('guide : progression enregistrée', o.last_step === 3 && o.completed_at === null) }
check('guide : invisible pour les autres joueurs', (await as(B, `select * from public.my_onboarding()`)).length === 0)
check('guide : table illisible directement', (await fails(B, `select * from public.onboarding`, [], 'permission denied')) === true)
check('guide : étape invalide refusée', (await fails(A, `select public.save_onboarding(99, false)`, [], 'invalid_step')) === true)
await as(A, `select public.save_onboarding(6, true)`)
{ const o = (await as(A, `select * from public.my_onboarding()`))[0]; check('guide : terminé', o.completed_at !== null && o.skipped === false) }
await as(A, `select public.save_onboarding(1, false)`)
{ const o = (await as(A, `select * from public.my_onboarding()`))[0]; check('guide : revu sans perdre la fin', o.completed_at !== null && o.last_step === 1) }
await as(B, `select public.save_onboarding(2, true, true)`)
{ const o = (await as(B, `select * from public.my_onboarding()`))[0]; check('guide : ignoré compte comme terminé', o.completed_at !== null && o.skipped === true) }
{
  let anonError = 'no error'
  try {
    await db.transaction(async (tx) => {
      await tx.exec(`set local role anon;`)
      await tx.query(`select public.save_onboarding(1, false)`)
    })
  } catch (e) { anonError = e.message }
  check('guide : refusé sans compte', anonError.includes('permission denied'), anonError)
}

// Guide Social : indépendant du guide Gaming.
check('social : A (guide Gaming terminé) n’a pas fini le Social', (await as(A, `select completed_at from public.my_social_onboarding()`))[0].completed_at === null)
check('social : C sans ligne', (await as(C, `select * from public.my_social_onboarding()`)).length === 0)
await as(C, `select public.save_social_onboarding(2, false)`)
{ const g = (await as(C, `select * from public.my_onboarding()`))[0]; check('social : ne termine pas le guide Gaming', g.completed_at === null && g.last_step === 0) }
await as(C, `select public.save_social_onboarding(6, true)`)
{ const o = (await as(C, `select * from public.my_social_onboarding()`))[0]; check('social : terminé', o.completed_at !== null && o.last_step === 6 && o.skipped === false) }
await as(C, `select public.save_onboarding(4, false)`)
{ const o = (await as(C, `select * from public.my_social_onboarding()`))[0]; check('social : intact après une sauvegarde Gaming', o.completed_at !== null && o.last_step === 6) }
await as(C, `select public.save_social_onboarding(1, false)`)
{ const o = (await as(C, `select * from public.my_social_onboarding()`))[0]; check('social : revu sans perdre la fin', o.completed_at !== null && o.last_step === 1) }
check('social : étape invalide refusée', (await fails(C, `select public.save_social_onboarding(-1, false)`, [], 'invalid_step')) === true)

// Groupes (phase 1) : création, invitations, rôles, départ, suppression.
{
  const D = '00000000-0000-0000-0000-0000000000d1', E = '00000000-0000-0000-0000-0000000000e1'
  const F = '00000000-0000-0000-0000-0000000000f1', G = '00000000-0000-0000-0000-0000000000a7'
  const H = '00000000-0000-0000-0000-0000000000b8', J = '00000000-0000-0000-0000-0000000000c9'
  await signup(D, 'Dana'); await signup(E, 'Eli'); await signup(F, 'Fox'); await signup(G, 'Gus'); await signup(H, 'Hana'); await signup(J, 'Jade')
  const befriend = (a, b) => db.query(`insert into public.friendships (user_a, user_b) values (least($1::uuid, $2::uuid), greatest($1::uuid, $2::uuid))`, [a, b])
  await befriend(D, E); await befriend(D, F); await befriend(D, H); await befriend(E, F)
  await as(H, `select public.update_privacy('{"group_invites":"nobody"}'::jsonb)`)
  check('groupes : réglage group_invites enregistré', (await as(H, `select group_invites from public.my_privacy()`))[0].group_invites === 'nobody')
  check('groupes : réglage invalide refusé', (await fails(H, `select public.update_privacy('{"group_invites":"all"}'::jsonb)`, [], 'invalid_settings')) === true)

  check('groupes : nom vide refusé', (await fails(D, `select public.create_group('   ', '{}')`, [], 'invalid_group_name')) === true)
  check('groupes : nom trop long refusé', (await fails(D, `select public.create_group($1, '{}')`, ['x'.repeat(41)], 'invalid_group_name')) === true)
  check('groupes : caractère de contrôle refusé', (await fails(D, `select public.create_group($1, '{}')`, ['a\u0001b'], 'invalid_group_name')) === true)
  check('groupes : écriture directe interdite', (await fails(D, `insert into public.conversations (name) values ('x')`, [], 'permission denied')) === true)
  check('groupes : refusé sans compte', (await fails('', `select public.create_group('x', '{}')`, [], 'not_authenticated')) === true)

  const created = (await as(D, `select public.create_group('  Squad   Ranked ', $1::uuid[]) g`, [[E, F, G, H, D]]))[0].g
  const conv = created.id
  const outcome = Object.fromEntries(created.results.map((r) => [r.user_id, r.outcome]))
  check('groupes : amis invités, non-ami et invitations fermées écartés, soi exclu',
    outcome[E] === 'invited' && outcome[F] === 'invited' && outcome[G] === 'not_friend' && outcome[H] === 'closed' && !(D in outcome), JSON.stringify(outcome))
  const mine = await as(D, `select * from public.my_groups()`)
  check('groupes : créateur administrateur, nom nettoyé', mine.length === 1 && mine[0].name === 'Squad Ranked' && mine[0].my_role === 'admin' && mine[0].member_count === 1 && mine[0].pending_count === 2, JSON.stringify(mine))
  check('groupes : invité pas encore membre (RLS)', (await as(E, `select * from public.conversations`)).length === 0)
  check('groupes : membres illisibles par un invité', (await fails(E, `select * from public.group_members($1)`, [conv], 'not_group_member')) === true)
  check('groupes : membres illisibles par un inconnu', (await fails(G, `select * from public.group_members($1)`, [conv], 'not_group_member')) === true)
  check('groupes : invitations du groupe illisibles par un inconnu', (await as(G, `select * from public.group_invitations`)).length === 0)
  const invE = await as(E, `select * from public.my_group_invitations()`)
  check('groupes : invitation reçue avec nom et auteur', invE.length === 1 && invE[0].name === 'Squad Ranked' && invE[0].inviter_username === 'Dana' && invE[0].member_count === 1, JSON.stringify(invE))
  check('groupes : réponse d’un autre joueur refusée', (await fails(F, `select public.respond_group_invitation($1, true)`, [invE[0].id], 'unknown_invitation')) === true)
  check('groupes : réinvitation sans doublon', (await as(D, `select public.invite_to_group($1, $2::uuid[]) r`, [conv, [E]]))[0].r[0].outcome === 'already_invited')

  // Médias : image du groupe lisible par les membres et les invités.
  const media = (user, fn, path) => as(user, `select public.${fn}($1) ok`, [path]).then((rows) => rows[0].ok)
  check('médias : invité lit l’image du groupe', (await media(E, 'can_read_chat_media', `${conv}/group/a.webp`)) === true)
  check('médias : invité ne lit pas les autres médias', (await media(E, 'can_read_chat_media', `${conv}/m1/a.webp`)) === false)
  check('médias : inconnu ne lit rien', (await media(G, 'can_read_chat_media', `${conv}/group/a.webp`)) === false)
  check('médias : administrateur écrit l’image', (await media(D, 'can_write_group_avatar', `${conv}/group/a.webp`)) === true)
  check('médias : chemin détourné refusé', (await media(D, 'can_write_group_avatar', `${conv}/group/../a.webp`)) === false)
  check('médias : chemin sans groupe refusé', (await media(D, 'can_read_chat_media', `x/group/a.webp`)) === false)

  check('groupes : acceptation → identifiant du groupe', (await as(E, `select public.respond_group_invitation($1, true) c`, [invE[0].id]))[0].c === conv)
  check('groupes : membre voit le groupe', (await as(E, `select * from public.conversations`)).length === 1)
  check('médias : membre simple, écriture refusée', (await media(E, 'can_write_group_avatar', `${conv}/group/a.webp`)) === false)
  const members = await as(E, `select * from public.group_members($1)`, [conv])
  check('groupes : liste des membres, administrateur d’abord', members.length === 2 && members[0].username === 'Dana' && members[0].role === 'admin' && members[1].is_me === true, JSON.stringify(members))
  check('groupes : invitation déjà traitée', (await fails(E, `select public.respond_group_invitation($1, true)`, [invE[0].id], 'unknown_invitation')) === true)
  const pendingList = await as(E, `select * from public.group_pending_invitations($1)`, [conv])
  check('groupes : invitation en attente visible des membres', pendingList.length === 1 && pendingList[0].invitee_username === 'Fox', JSON.stringify(pendingList))

  const invF = await as(F, `select * from public.my_group_invitations()`)
  check('groupes : refus → rien', (await as(F, `select public.respond_group_invitation($1, false) c`, [invF[0].id]))[0].c === null)
  check('groupes : refus → délai avant nouvelle invitation', (await as(D, `select public.invite_to_group($1, $2::uuid[]) r`, [conv, [F]]))[0].r[0].outcome === 'cooldown')
  check('groupes : membre ne peut pas inviter', (await fails(E, `select public.invite_to_group($1, $2::uuid[])`, [conv, [F]], 'not_group_admin')) === true)
  check('groupes : membre ne peut pas renommer', (await fails(E, `select public.update_group($1, 'X', null)`, [conv], 'not_group_admin')) === true)
  check('groupes : membre ne peut pas supprimer', (await fails(E, `select public.delete_group($1)`, [conv], 'not_group_admin')) === true)
  check('groupes : trop d’invités refusé', (await fails(D, `select public.invite_to_group($1, array(select gen_random_uuid() from generate_series(1, 50)))`, [conv], 'group_full')) === true)

  await as(D, `select public.update_group($1, 'Squad Pro', $2)`, [conv, `${conv}/group/1.webp`])
  check('groupes : renommé avec image', (await as(E, `select name, avatar_path from public.conversations`))[0].name === 'Squad Pro')
  check('groupes : image hors du dossier refusée', (await fails(D, `select public.update_group($1, 'Squad', $2)`, [conv, `${D}/group/1.webp`], 'invalid_group_avatar')) === true)

  // Annulation, fermeture des invitations, blocage.
  const duo = (await as(D, `select public.create_group('Duo', $1::uuid[]) g`, [[E]]))[0].g
  const pendingE = (await as(E, `select id from public.my_group_invitations() where conversation_id = $1`, [duo.id]))[0]
  check('groupes : invitation non annulable par l’invité', (await fails(E, `select public.cancel_group_invitation($1)`, [pendingE.id], 'unknown_invitation')) === true)
  await as(D, `select public.cancel_group_invitation($1)`, [pendingE.id])
  check('groupes : invitation annulée', (await as(E, `select * from public.my_group_invitations() where conversation_id = $1`, [duo.id])).length === 0)
  await as(D, `select public.invite_to_group($1, $2::uuid[])`, [duo.id, [E]])
  await as(E, `select public.update_privacy('{"group_invites":"nobody"}'::jsonb)`)
  check('groupes : invitations fermées → attentes retirées', (await as(E, `select * from public.my_group_invitations()`)).length === 0)
  await as(E, `select public.update_privacy('{"group_invites":"friends"}'::jsonb)`)
  const fresh = (await as(D, `select public.create_group('Bloc', $1::uuid[]) g`, [[F]]))[0].g
  check('groupes : invitation à Fox envoyée', fresh.results[0]?.outcome === 'invited', JSON.stringify(fresh))
  await as(F, `select public.block_user($1)`, [D])
  check('groupes : blocage → invitation retirée', (await as(F, `select * from public.my_group_invitations()`)).length === 0)

  // Départs : un administrateur est toujours désigné ; dernier départ → supprimé.
  check('groupes : départ d’un non-membre refusé', (await fails(G, `select public.leave_group($1)`, [conv], 'not_group_member')) === true)
  check('groupes : départ de l’administrateur', (await as(D, `select public.leave_group($1) r`, [conv]))[0].r === 'left')
  check('groupes : ancien membre ne lit plus le groupe', (await as(D, `select * from public.conversations where id = $1`, [conv])).length === 0)
  check('groupes : membre restant promu administrateur', (await as(E, `select my_role from public.my_groups() where id = $1`, [conv]))[0]?.my_role === 'admin')
  check('groupes : dernier départ → groupe supprimé', (await as(E, `select public.leave_group($1) r`, [conv]))[0].r === 'deleted')
  check('groupes : suppression en cascade', (await db.query(`select count(*)::int n from public.group_invitations where conversation_id = $1`, [conv])).rows[0].n === 0)

  const trio = (await as(D, `select public.create_group('Trio', $1::uuid[]) g`, [[E]]))[0].g
  await as(E, `select public.respond_group_invitation((select id from public.my_group_invitations() where conversation_id = $1), true)`, [trio.id])
  await as(D, `select public.delete_group($1)`, [trio.id])
  check('groupes : supprimé par l’administrateur', (await as(E, `select * from public.my_groups() where id = $1`, [trio.id])).length === 0)

  for (let i = 0; i < 10; i++) await as(J, `select public.create_group($1, '{}')`, [`G${i}`])
  check('groupes : 10 créations par jour au plus', (await fails(J, `select public.create_group('G11', '{}')`, [], 'too_many_groups')) === true)
}

// Groupes (phase 2) : rôles, retraits, historique.
{
  const G0 = C
  const K = '00000000-0000-0000-0000-0000000000d2', L = '00000000-0000-0000-0000-0000000000e2'
  const M = '00000000-0000-0000-0000-0000000000f2', N = '00000000-0000-0000-0000-0000000000a2'
  await signup(K, 'Kira'); await signup(L, 'Lou'); await signup(M, 'Milo'); await signup(N, 'Nox')
  const befriend = (a, b) => db.query(`insert into public.friendships (user_a, user_b) values (least($1::uuid, $2::uuid), greatest($1::uuid, $2::uuid))`, [a, b])
  await befriend(K, L); await befriend(K, M); await befriend(K, N)
  const g = (await as(K, `select public.create_group('Raid', $1::uuid[]) g`, [[L, M, N]]))[0].g.id
  for (const user of [L, M, N]) {
    await as(user, `select public.respond_group_invitation((select id from public.my_group_invitations() where conversation_id = $1), true)`, [g])
  }
  const events = async (user) => (await as(user, `select * from public.group_messages($1)`, [g])).reverse()
  let log = await events(L)
  check('historique : création puis arrivées', log.map((m) => m.system.event).join(',') === 'created,joined,joined,joined', log.map((m) => m.system.event).join(','))
  check('historique : pseudos résolus', log[1].actor_username === 'Kira' && log[1].target_username === 'Lou' && log[0].system.name === 'Raid', JSON.stringify(log[1]))
  check('historique : illisible par un non-membre', (await fails(G0, `select * from public.group_messages($1)`, [g], 'not_group_member')) === true)
  check('historique : table illisible par un non-membre (RLS)', (await as(G0, `select * from public.chat_messages where conversation_id = $1`, [g])).length === 0)
  check('historique : écriture directe interdite', (await fails(L, `insert into public.chat_messages (conversation_id, kind, body) values ($1, 'text', 'x')`, [g], 'permission denied')) === true)
  check('historique : journal interne inaccessible', (await fails(L, `select public.log_group_event($1, 'left', $2)`, [g, L], 'permission denied')) === true)

  // Rôles
  check('rôles : un membre ne nomme personne', (await fails(L, `select public.set_member_role($1, $2, 'admin')`, [g, M], 'not_group_admin')) === true)
  check('rôles : un membre ne retire personne', (await fails(L, `select public.remove_member($1, $2)`, [g, M], 'not_group_admin')) === true)
  check('rôles : rôle invalide', (await fails(K, `select public.set_member_role($1, $2, 'owner')`, [g, L], 'invalid_role')) === true)
  check('rôles : non-membre inconnu', (await fails(K, `select public.set_member_role($1, $2, 'admin')`, [g, G0], 'unknown_member')) === true)
  check('rôles : dernier administrateur ne peut se rétrograder', (await fails(K, `select public.set_member_role($1, $2, 'member')`, [g, K], 'last_admin')) === true)
  await as(K, `select public.set_member_role($1, $2, 'admin')`, [g, L])
  check('rôles : Lou nommé administrateur', (await as(L, `select my_role from public.my_groups() where id = $1`, [g]))[0].my_role === 'admin')
  check('rôles : fondateur protégé (rétrogradation)', (await fails(L, `select public.set_member_role($1, $2, 'member')`, [g, K], 'founder_protected')) === true)
  check('rôles : fondateur protégé (retrait)', (await fails(L, `select public.remove_member($1, $2)`, [g, K], 'founder_protected')) === true)
  check('rôles : se retirer soi-même passe par « quitter »', (await fails(L, `select public.remove_member($1, $2)`, [g, L], 'invalid_target')) === true)
  await as(L, `select public.remove_member($1, $2)`, [g, M])
  check('retrait : Milo ne lit plus le groupe', (await as(M, `select * from public.chat_messages where conversation_id = $1`, [g])).length === 0)
  check('retrait : Milo n’a plus le groupe', (await as(M, `select * from public.my_groups()`)).length === 0)
  check('retrait : membre inconnu ensuite', (await fails(L, `select public.remove_member($1, $2)`, [g, M], 'unknown_member')) === true)
  await as(L, `select public.set_member_role($1, $2, 'member')`, [g, L])
  check('rôles : se retirer son rôle s’il reste un administrateur', (await as(L, `select my_role from public.my_groups() where id = $1`, [g]))[0].my_role === 'member')
  await as(K, `select public.update_group($1, 'Raid du soir', $2)`, [g, `${g}/group/1.webp`])
  await as(K, `select public.update_group($1, 'Raid du soir', null)`, [g])
  await as(K, `select public.leave_group($1)`, [g])
  log = await events(L)
  const tail = log.slice(4).map((m) => `${m.system.event}:${m.actor_username ?? '-'}>${m.target_username ?? '-'}`).join(',')
  check('historique : rôles, retrait, nom, image, départ et promotion automatique',
    tail === 'promoted:Kira>Lou,removed:Lou>Milo,demoted:Lou>Lou,renamed:Kira>-,avatar:Kira>-,avatar:Kira>-,left:Kira>-,promoted:->Lou', tail)
  check('historique : image retirée signalée', log[9].system.removed === true && log[8].system.removed === false)
  const page1 = await as(L, `select * from public.group_messages($1, null, null, 3)`, [g])
  const last = page1[page1.length - 1]
  const page2 = await as(L, `select * from public.group_messages($1, $2, $3, 100)`, [g, await cursorAt('chat_messages', last.id), last.id])
  check('historique : pages sans trou ni doublon', page1.length === 3 && page2.length === log.length - 3 && !page2.some((m) => page1.some((p) => p.id === m.id)))
  check('historique : activité récente du groupe', (await as(L, `select last_activity_at from public.my_groups() where id = $1`, [g]))[0].last_activity_at.getTime() >= new Date(log[log.length - 1].created_at).getTime() - 5)
}

// Groupes (phase 3) : messages, modification, suppression, non lus, saisie.
{
  const P = '00000000-0000-0000-0000-0000000000d3', Q = '00000000-0000-0000-0000-0000000000e3'
  const R = '00000000-0000-0000-0000-0000000000f3', S = '00000000-0000-0000-0000-0000000000a3'
  await signup(P, 'Pia'); await signup(Q, 'Quin'); await signup(R, 'Rex'); await signup(S, 'Sol')
  const befriend = (a, b) => db.query(`insert into public.friendships (user_a, user_b) values (least($1::uuid, $2::uuid), greatest($1::uuid, $2::uuid))`, [a, b])
  await befriend(P, Q); await befriend(P, R)
  const g = (await as(P, `select public.create_group('Team', $1::uuid[]) g`, [[Q, R]]))[0].g.id
  for (const user of [Q, R]) {
    await as(user, `select public.respond_group_invitation((select id from public.my_group_invitations() where conversation_id = $1), true)`, [g])
  }
  const send = (user, text, id = null) => as(user, `select * from public.send_group_message($1, $2, $3)`, [g, text, id])
  const unread = async (user) => (await as(user, `select unread_count from public.my_groups() where id = $1`, [g]))[0].unread_count

  check('messages : rien de non lu au départ (événements exclus)', (await unread(Q)) === 0)
  const cid = '22222222-2222-2222-2222-222222222222'
  const sent = (await send(P, '  Salut la team  ', cid))[0]
  check('messages : envoyé, texte nettoyé, pseudo de l’auteur', sent.body === 'Salut la team' && sent.sender_username === 'Pia' && sent.kind === 'text' && sent.id === cid, JSON.stringify(sent))
  check('messages : renvoi idempotent', (await send(P, 'Salut la team', cid))[0].id === cid && (await db.query(`select count(*)::int n from public.chat_messages where id = $1`, [cid])).rows[0].n === 1)
  check('messages : identifiant d’un autre refusé', (await fails(Q, `select * from public.send_group_message($1, 'x', $2)`, [g, cid], 'invalid_group_message')) === true)
  check('messages : vide refusé', (await fails(P, `select * from public.send_group_message($1, '   ')`, [g], 'invalid_group_message')) === true)
  check('messages : trop long refusé', (await fails(P, `select * from public.send_group_message($1, $2)`, [g, 'x'.repeat(4001)], 'invalid_group_message')) === true)
  check('messages : non-membre refusé', (await fails(S, `select * from public.send_group_message($1, 'x')`, [g], 'not_group_member')) === true)
  check('messages : non lu pour les autres', (await unread(Q)) === 1 && (await unread(R)) === 1)
  check('messages : jamais non lu pour l’auteur', (await unread(P)) === 0)
  const list = (await as(Q, `select * from public.my_groups() where id = $1`, [g]))[0]
  check('messages : aperçu du dernier message', list.last_body === 'Salut la team' && list.last_sender_username === 'Pia' && list.last_from_me === false, JSON.stringify(list))
  await as(Q, `select public.mark_group_read($1)`, [g])
  check('messages : lu', (await unread(Q)) === 0 && (await unread(R)) === 1)
  check('messages : lecture d’un groupe étranger refusée', (await fails(S, `select public.mark_group_read($1)`, [g], 'not_group_member')) === true)

  // Modification et suppression
  const mine = (await send(Q, 'Ce soir 21h ?'))[0]
  check('modification : par un autre refusée', (await fails(P, `select public.edit_group_message($1, 'hack')`, [mine.id], 'unknown_message')) === true)
  await as(Q, `select public.edit_group_message($1, 'Ce soir 21h30 ?')`, [mine.id])
  let row = (await as(P, `select * from public.group_messages($1, null, null, 1)`, [g]))[0]
  check('modification : texte et date de modification', row.body === 'Ce soir 21h30 ?' && row.edited_at !== null, JSON.stringify(row))
  check('modification : message système refusé', (await fails(Q, `select public.edit_group_message((select id from public.chat_messages where conversation_id = $1 and kind = 'system' limit 1), 'x')`, [g], 'unknown_message')) === true)
  check('suppression : par un autre refusée', (await fails(P, `select public.delete_group_message($1)`, [mine.id], 'unknown_message')) === true)
  await as(Q, `select public.delete_group_message($1)`, [mine.id])
  row = (await as(P, `select * from public.group_messages($1, null, null, 1)`, [g]))[0]
  check('suppression : texte effacé, place gardée', row.id === mine.id && row.body === null && row.deleted_at !== null)
  check('suppression : texte effacé en base', (await db.query(`select body from public.chat_messages where id = $1`, [mine.id])).rows[0].body === null)
  check('suppression : plus modifiable', (await fails(Q, `select public.edit_group_message($1, 'x')`, [mine.id], 'unknown_message')) === true)
  check('suppression : pas compté non lu ni en aperçu', (await unread(R)) === 1 && (await as(R, `select last_body from public.my_groups() where id = $1`, [g]))[0].last_body === 'Salut la team')

  // Ancien membre : plus d'envoi ni de modification
  const late = (await send(R, 'Je dois partir'))[0]
  await as(R, `select public.leave_group($1)`, [g])
  check('départ : plus d’envoi', (await fails(R, `select * from public.send_group_message($1, 'x')`, [g], 'not_group_member')) === true)
  check('départ : plus de modification', (await fails(R, `select public.edit_group_message($1, 'x')`, [late.id], 'unknown_message')) === true)

  // Anti-spam
  for (let i = 0; i < 14; i++) await send(P, `m${i}`)
  check('anti-spam : 15 messages en 10 s au plus', (await fails(P, `select * from public.send_group_message($1, 'trop')`, [g], 'too_fast')) === true)

  // Saisie : canal privé des membres
  const typing = (user, topic) => as(user, `select public.can_use_group_typing_topic($1) ok`, [topic]).then((rows) => rows[0].ok)
  check('saisie : membre autorisé', (await typing(Q, `group-typing:${g}`)) === true)
  check('saisie : ancien membre refusé', (await typing(R, `group-typing:${g}`)) === false)
  check('saisie : canal mal formé refusé', (await typing(Q, `group-typing:${g}x`)) === false)
}

// Groupes (phase 4) : images.
{
  const T = '00000000-0000-0000-0000-0000000000d4', U = '00000000-0000-0000-0000-0000000000e4', V = '00000000-0000-0000-0000-0000000000f4'
  await signup(T, 'Tao'); await signup(U, 'Uma'); await signup(V, 'Vik')
  await db.query(`insert into public.friendships (user_a, user_b) values (least($1::uuid, $2::uuid), greatest($1::uuid, $2::uuid))`, [T, U])
  const g = (await as(T, `select public.create_group('Clips', $1::uuid[]) g`, [[U]]))[0].g.id
  await as(U, `select public.respond_group_invitation((select id from public.my_group_invitations() where conversation_id = $1), true)`, [g])
  const other = (await as(T, `select public.create_group('Autre', '{}') g`))[0].g.id
  const file = (n, ext = 'webp') => `${g}/m/00000000-0000-4000-8000-${String(n).padStart(12, '0')}.${ext}`
  // Dépôt simulé (ce que fait le stockage) : propriétaire et métadonnées.
  const upload = (owner, path, mime = 'image/webp', size = 120000) =>
    db.query(`insert into storage.objects (bucket_id, name, owner_id, metadata) values ('chat-media', $1, $2, jsonb_build_object('mimetype', $3::text, 'size', $4::bigint))`, [path, owner, mime, size])
  const sendImgs = (user, body, items, id = null) => as(user, `select * from public.send_group_message($1, $2, $3, $4::jsonb)`, [g, body, id, JSON.stringify(items)])
  const media = (user, fn, ...args) => as(user, `select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) ok`, args).then((rows) => rows[0].ok)

  check('images : dépôt autorisé pour un membre', (await media(U, 'can_upload_message_media', file(1))) === true)
  check('images : dépôt refusé hors du dossier « m »', (await media(U, 'can_upload_message_media', `${g}/group/x.webp`)) === false)
  check('images : extension refusée', (await media(U, 'can_upload_message_media', file(1, 'svg'))) === false)
  check('images : dépôt refusé à un non-membre', (await media(V, 'can_upload_message_media', file(1))) === false)
  check('images : lecture par les membres', (await media(U, 'can_read_chat_media', file(1))) === true && (await media(V, 'can_read_chat_media', file(1))) === false)

  await upload(U, file(1)); await upload(U, file(2, 'gif'), 'image/gif', 800000)
  const sent = (await sendImgs(U, '', [{ path: file(1), width: 1920, height: 1080 }, { path: file(2, 'gif'), width: 480, height: 270 }]))[0]
  check('images : message avec images sans texte', sent.body === null && sent.attachments.length === 2 && sent.attachments[0].mime === 'image/webp' && sent.attachments[1].bytes === 800000, JSON.stringify(sent.attachments))
  check('images : ordre gardé', sent.attachments[0].path === file(1) && sent.attachments[1].path === file(2, 'gif'))
  const page = (await as(T, `select * from public.group_messages($1, null, null, 1)`, [g]))[0]
  check('images : relues avec le message', page.attachments.length === 2 && page.attachments[0].width === 1920)
  check('images : compteur visible dans la ligne du message', (await db.query(`select attachment_count from public.chat_messages where id = $1`, [sent.id])).rows[0].attachment_count === 2)
  const preview = (await as(T, `select last_body, last_attachment_count from public.my_groups() where id = $1`, [g]))[0]
  check('images : aperçu « image » dans la liste', preview.last_body === null && preview.last_attachment_count === 2, JSON.stringify(preview))
  check('images : métadonnées illisibles d’un non-membre', (await as(V, `select * from public.message_attachments`)).length === 0)

  check('images : message vide refusé', (await fails(U, `select * from public.send_group_message($1, '', null, '[]'::jsonb)`, [g], 'invalid_group_message')) === true)
  check('images : fichier absent refusé', (await fails(U, `select * from public.send_group_message($1, '', null, $2::jsonb)`, [g, JSON.stringify([{ path: file(9), width: 10, height: 10 }])], 'invalid_attachment')) === true)
  await upload(T, file(3))
  check('images : fichier déposé par un autre refusé', (await fails(U, `select * from public.send_group_message($1, '', null, $2::jsonb)`, [g, JSON.stringify([{ path: file(3), width: 10, height: 10 }])], 'invalid_attachment')) === true)
  check('images : réutilisation d’un fichier refusée', (await fails(U, `select * from public.send_group_message($1, '', null, $2::jsonb)`, [g, JSON.stringify([{ path: file(1), width: 10, height: 10 }])], 'invalid_attachment')) === true)
  await upload(U, file(4), 'image/svg+xml')
  check('images : type non autorisé refusé', (await fails(U, `select * from public.send_group_message($1, '', null, $2::jsonb)`, [g, JSON.stringify([{ path: file(4), width: 10, height: 10 }])], 'invalid_attachment')) === true)
  await upload(U, file(5), 'image/png', 6000000)
  check('images : fichier trop lourd refusé', (await fails(U, `select * from public.send_group_message($1, '', null, $2::jsonb)`, [g, JSON.stringify([{ path: file(5), width: 10, height: 10 }])], 'invalid_attachment')) === true)
  await upload(U, file(6))
  check('images : dimensions invalides refusées', (await fails(U, `select * from public.send_group_message($1, '', null, $2::jsonb)`, [g, JSON.stringify([{ path: file(6), width: 0, height: 10 }])], 'invalid_attachment')) === true)
  check('images : chemin d’un autre groupe refusé', (await fails(T, `select * from public.send_group_message($1, '', null, $2::jsonb)`, [other, JSON.stringify([{ path: file(3), width: 10, height: 10 }])], 'invalid_attachment')) === true)
  check('images : 4 au plus', (await fails(U, `select * from public.send_group_message($1, 'x', null, $2::jsonb)`, [g, JSON.stringify([1, 2, 3, 4, 5].map((n) => ({ path: file(n), width: 1, height: 1 })))], 'too_many_attachments')) === true)
  check('images : refus sans trace (message annulé)', (await db.query(`select count(*)::int n from public.message_attachments where storage_path = $1`, [file(6)])).rows[0].n === 0)
  const withText = (await sendImgs(U, 'GG', [{ path: file(6), width: 640, height: 480 }]))[0]
  check('images : texte et image ensemble', withText.body === 'GG' && withText.attachments.length === 1)

  // Effacement : auteur ou administrateur
  check('effacement : auteur autorisé', (await media(U, 'can_delete_message_media', file(1), U)) === true)
  check('effacement : administrateur autorisé', (await media(T, 'can_delete_message_media', file(1), U)) === true)
  check('effacement : non-membre refusé', (await media(V, 'can_delete_message_media', file(1), V)) === false)
  const paths = (await as(U, `select public.delete_group_message($1) p`, [sent.id]))[0].p
  check('suppression : chemins des images renvoyés', paths.length === 2 && paths.includes(file(1)), JSON.stringify(paths))
  check('suppression : métadonnées retirées', (await db.query(`select count(*)::int n from public.message_attachments where message_id = $1`, [sent.id])).rows[0].n === 0)
  check('suppression : plus d’images dans le fil', (await as(T, `select attachments from public.group_messages($1) where id = $2`, [g, sent.id]))[0].attachments.length === 0)

  // Limite de débit
  for (let n = 10; n < 31; n++) await upload(T, file(n))
  let flood = 'no error'
  try {
    for (let n = 10; n < 31; n++) {
      await as(T, `select * from public.send_group_message($1, '', null, $2::jsonb)`, [g, JSON.stringify([{ path: file(n), width: 1, height: 1 }])])
      await db.query(`update public.chat_messages set created_at = created_at - interval '20 seconds' where sender = $1`, [T])
    }
  } catch (e) { flood = e.message }
  check('images : 20 par minute au plus', flood.includes('too_many_images'), flood)
}

// Groupes (phase 5) : GIF.
{
  const T = '00000000-0000-0000-0000-0000000000d5', U = '00000000-0000-0000-0000-0000000000e5', V = '00000000-0000-0000-0000-0000000000f5'
  await signup(T, 'Teo'); await signup(U, 'Ugo'); await signup(V, 'Val')
  await db.query(`insert into public.friendships (user_a, user_b) values (least($1::uuid, $2::uuid), greatest($1::uuid, $2::uuid))`, [T, U])
  const g = (await as(T, `select public.create_group('Memes', $1::uuid[]) g`, [[U]]))[0].g.id
  await as(U, `select public.respond_group_invitation((select id from public.my_group_invitations() where conversation_id = $1), true)`, [g])
  const sendGif = (user, gif, body = '', id = null, conv = g) => as(user, `select * from public.send_group_message($1, $2, $3, '[]'::jsonb, $4::jsonb)`, [conv, body, id, JSON.stringify(gif)])
  const gifFails = (user, gif, body = '', code = 'invalid_gif') => fails(user, `select * from public.send_group_message($1, $2, null, '[]'::jsonb, $3::jsonb)`, [g, body, JSON.stringify(gif)], code)
  const good = { id: 'l0MYt5jPR6QX5pnqM', width: 480, height: 270, title: '  GG\u0007 WP  ' }

  const sent = (await sendGif(U, good))[0]
  check('gif : envoyé seul', sent.body === null && sent.gif?.id === good.id && sent.gif.width === 480 && sent.attachments.length === 0, JSON.stringify(sent.gif))
  check('gif : titre nettoyé', sent.gif.title === 'GG WP', JSON.stringify(sent.gif.title))
  check('gif : relu dans le fil', (await as(T, `select gif from public.group_messages($1) where id = $2`, [g, sent.id]))[0].gif.id === good.id)
  const preview = (await as(T, `select last_body, last_gif from public.my_groups() where id = $1`, [g]))[0]
  check('gif : aperçu « GIF » dans la liste', preview.last_body === null && preview.last_gif === true, JSON.stringify(preview))
  check('gif : sans titre accepté', (await sendGif(U, { id: 'abcd1234', width: 200, height: 200 }))[0].gif.title === '')
  check('gif : idempotent', (await sendGif(U, good, '', sent.id))[0].id === sent.id)

  check('gif : identifiant douteux refusé', (await gifFails(U, { ...good, id: '../../evil' })) === true)
  check('gif : adresse refusée', (await gifFails(U, { ...good, url: 'https://evil.example/x.gif' })) === true)
  check('gif : dimensions invalides refusées', (await gifFails(U, { ...good, width: 0 })) === true && (await gifFails(U, { ...good, height: '200' })) === true)
  check('gif : titre trop long coupé', (await sendGif(U, { ...good, title: 'x'.repeat(300) }))[0].gif.title.length === 120)
  check('gif : avec du texte refusé', (await gifFails(U, good, 'lol')) === true)
  check('gif : avec des images refusé', (await fails(U, `select * from public.send_group_message($1, '', null, $2::jsonb, $3::jsonb)`, [g, JSON.stringify([{ path: 'x', width: 1, height: 1 }]), JSON.stringify(good)], 'invalid_gif')) === true)
  check('gif : non-membre refusé', (await fails(V, `select * from public.send_group_message($1, '', null, '[]'::jsonb, $2::jsonb)`, [g, JSON.stringify(good)], 'not_group_member')) === true)
  check('gif : valeur null = message normal', (await as(U, `select * from public.send_group_message($1, 'ok', null, '[]'::jsonb, 'null'::jsonb)`, [g]))[0].body === 'ok')
  check('gif : insertion directe refusée', await db.query(`insert into public.chat_messages (conversation_id, sender, kind, body, gif) values ($1, $2, 'text', 'x', $3::jsonb)`, [g, U, JSON.stringify(good)]).then(() => false, (e) => /gif_check/.test(e.message)))

  check('gif : non modifiable', (await fails(U, `select public.edit_group_message($1, 'texte')`, [sent.id], 'unknown_message')) === true)
  check('gif : suppression par un autre refusée', (await fails(T, `select public.delete_group_message($1)`, [sent.id], 'unknown_message')) === true)
  await as(U, `select public.delete_group_message($1)`, [sent.id])
  check('gif : référence effacée à la suppression', (await db.query(`select gif, deleted_at from public.chat_messages where id = $1`, [sent.id])).rows[0].gif === null)
  check('gif : plus de GIF dans le fil', (await as(T, `select gif from public.group_messages($1) where id = $2`, [g, sent.id]))[0].gif === null)
  check('texte : toujours modifiable', await as(U, `select public.edit_group_message((select id from public.chat_messages where body = 'ok' and sender = $1), 'ok2')`, [U]).then(() => true, () => false))
}

// Groupes (phase 6) : stickers.
{
  const T = '00000000-0000-0000-0000-0000000000d6', U = '00000000-0000-0000-0000-0000000000e6', V = '00000000-0000-0000-0000-0000000000f6'
  await signup(T, 'Tim'); await signup(U, 'Una'); await signup(V, 'Vic')
  await db.query(`insert into public.friendships (user_a, user_b) values (least($1::uuid, $2::uuid), greatest($1::uuid, $2::uuid))`, [T, U])
  const g = (await as(T, `select public.create_group('Stick', $1::uuid[]) g`, [[U]]))[0].g.id
  await as(U, `select public.respond_group_invitation((select id from public.my_group_invitations() where conversation_id = $1), true)`, [g])
  const sendSticker = (user, sticker, body = '', gif = null, conv = g) => as(user, `select * from public.send_group_message($1, $2, null, '[]'::jsonb, $3::jsonb, $4)`, [conv, body, gif && JSON.stringify(gif), sticker])
  const stickerFails = (user, sticker, code, body = '', gif = null) => fails(user, `select * from public.send_group_message($1, $2, null, '[]'::jsonb, $3::jsonb, $4)`, [g, body, gif && JSON.stringify(gif), sticker], code)

  const catalog = await as(U, `select id, pack, label from public.stickers order by pack, position`)
  const local = [...STICKERS].sort((a, b) => a.pack.localeCompare(b.pack) || STICKERS.indexOf(a) - STICKERS.indexOf(b))
  check('stickers : catalogue identique au launcher', JSON.stringify(catalog.map((s) => [s.id, s.pack, s.label])) === JSON.stringify(local.map((s) => [s.id, s.pack, s.label])), String(catalog.length))
  check('stickers : catalogue non modifiable', (await fails(U, `insert into public.stickers (id, pack, label) values ('pirate', 'partie', 'x')`, [], 'permission denied')) === true)

  const sent = (await sendSticker(U, 'gg'))[0]
  check('sticker : envoyé seul', sent.sticker === 'gg' && sent.body === null && sent.gif === null)
  check('sticker : relu dans le fil', (await as(T, `select sticker from public.group_messages($1) where id = $2`, [g, sent.id]))[0].sticker === 'gg')
  check('sticker : aperçu dans la liste', (await as(T, `select last_sticker from public.my_groups() where id = $1`, [g]))[0].last_sticker === 'gg')
  check('sticker : inconnu refusé', (await stickerFails(U, 'pirate', 'unknown_sticker')) === true)
  check('sticker : avec du texte refusé', (await stickerFails(U, 'gg', 'invalid_sticker', 'yo')) === true)
  check('sticker : avec un GIF refusé', (await stickerFails(U, 'gg', 'invalid_sticker', '', { id: 'abcd1234', width: 1, height: 1, title: '' })) === true)
  check('sticker : non-membre refusé', (await fails(V, `select * from public.send_group_message($1, '', null, '[]'::jsonb, null, 'gg')`, [g], 'not_group_member')) === true)
  check('sticker : vide = message normal', (await as(U, `select * from public.send_group_message($1, 'salut', null, '[]'::jsonb, null, '')`, [g]))[0].body === 'salut')
  check('sticker : GIF toujours accepté', (await as(U, `select * from public.send_group_message($1, '', null, '[]'::jsonb, $2::jsonb, null)`, [g, JSON.stringify({ id: 'abcd1234', width: 2, height: 2, title: '' })]))[0].gif.id === 'abcd1234')
  check('sticker : insertion directe avec texte bloquée', await db.query(`insert into public.chat_messages (conversation_id, sender, kind, body, sticker) values ($1, $2, 'text', 'x', 'gg')`, [g, U]).then(() => false, (e) => /sticker_check/.test(e.message)))
  check('sticker : non modifiable', (await fails(U, `select public.edit_group_message($1, 'texte')`, [sent.id], 'unknown_message')) === true)
  await db.query(`update public.stickers set active = false where id = 'lag'`)
  check('sticker retiré : plus envoyable', (await stickerFails(U, 'lag', 'unknown_sticker')) === true)
  check('sticker retiré : toujours lisible', (await as(T, `select sticker from public.group_messages($1) where id = $2`, [g, sent.id]))[0].sticker === 'gg')
  await as(U, `select public.delete_group_message($1)`, [sent.id])
  check('sticker : effacé à la suppression', (await db.query(`select sticker from public.chat_messages where id = $1`, [sent.id])).rows[0].sticker === null)

  // Favoris
  const fav = (user, id, on) => as(user, `select public.set_sticker_favorite($1, $2) f`, [id, on]).then((rows) => rows[0].f)
  check('favoris : ajout', JSON.stringify(await fav(U, 'gg', true)) === '["gg"]')
  await db.query(`update public.sticker_favorites set created_at = created_at - interval '1 minute' where user_id = $1`, [U])
  check('favoris : plus récent d’abord', JSON.stringify(await fav(U, 'rage', true)) === '["rage","gg"]')
  check('favoris : ajout répété sans doublon', (await fav(U, 'rage', true)).length === 2)
  check('favoris : retrait', JSON.stringify(await fav(U, 'gg', false)) === '["rage"]')
  check('favoris : sticker inconnu refusé', (await fails(U, `select public.set_sticker_favorite('pirate', true)`, [], 'unknown_sticker')) === true)
  check('favoris : sticker retiré refusé', (await fails(U, `select public.set_sticker_favorite('lag', true)`, [], 'unknown_sticker')) === true)
  check('favoris : privés', (await as(T, `select * from public.sticker_favorites`)).length === 0 && (await as(T, `select public.my_sticker_favorites() f`))[0].f.length === 0)
  check('favoris : écriture directe refusée', (await fails(U, `insert into public.sticker_favorites (user_id, sticker_id) values ($1, 'gg')`, [U], 'permission denied')) === true)
  for (let i = 0; i < 40; i++) await db.query(`insert into public.stickers (id, pack, label) values ($1, 'partie', 'x')`, [`test-${i}`])
  let full = 'no error'
  try { for (let i = 0; i < 40; i++) await fav(U, `test-${i}`, true) } catch (e) { full = e.message }
  check('favoris : 40 au plus', full.includes('too_many_favorites'), full)
  await db.query(`delete from public.sticker_favorites where sticker_id like 'test-%'`)
  await db.query(`delete from public.stickers where id like 'test-%'`)
  await db.query(`update public.stickers set active = true where id = 'lag'`)
}

// Groupes (phase 7) : réactions et réponses.
{
  const T = '00000000-0000-0000-0000-0000000000d7', U = '00000000-0000-0000-0000-0000000000e7', V = '00000000-0000-0000-0000-0000000000f7'
  await signup(T, 'Tom'); await signup(U, 'Uli'); await signup(V, 'Vera')
  await db.query(`insert into public.friendships (user_a, user_b) values (least($1::uuid, $2::uuid), greatest($1::uuid, $2::uuid))`, [T, U])
  const g = (await as(T, `select public.create_group('Réac', $1::uuid[]) g`, [[U]]))[0].g.id
  await as(U, `select public.respond_group_invitation((select id from public.my_group_invitations() where conversation_id = $1), true)`, [g])
  const other = (await as(T, `select public.create_group('Ailleurs', '{}') g`))[0].g.id
  const say = (user, body, reply = null, conv = g) => as(user, `select * from public.send_group_message($1, $2, null, '[]'::jsonb, null, null, $3)`, [conv, body, reply]).then((r) => r[0])
  const react = (user, message, emoji) => as(user, `select public.toggle_group_reaction($1, $2) r`, [message, emoji]).then((r) => r[0].r)

  const m1 = await say(T, 'Qui joue ce soir ?')
  check('réactions : vides au départ', Array.isArray(m1.reactions) && m1.reactions.length === 0)
  let summary = await react(U, m1.id, '🔥')
  check('réactions : ajout', summary.length === 1 && summary[0].emoji === '🔥' && summary[0].count === 1 && summary[0].mine === true && summary[0].users[0] === 'Uli', JSON.stringify(summary))
  summary = await react(T, m1.id, '🔥')
  check('réactions : compteur partagé', summary[0].count === 2 && summary[0].mine === true)
  await react(T, m1.id, '👍')
  const seenByU = (await as(U, `select reactions from public.group_messages($1) where id = $2`, [g, m1.id]))[0].reactions
  check('réactions : relues avec le message (« mine » par joueur)', seenByU.length === 2 && seenByU[0].emoji === '🔥' && seenByU[0].mine === true && seenByU[1].mine === false, JSON.stringify(seenByU))
  summary = await react(U, m1.id, '🔥')
  check('réactions : retrait', summary[0].count === 1 && summary[0].mine === false && summary[0].users.join() === 'Tom', JSON.stringify(summary))
  check('réactions : emoji composé accepté', (await react(U, m1.id, '❤️‍🔥')).some((r) => r.emoji === '❤️‍🔥'))
  for (const bad of ['', 'gg', '<b>', '😀 😀', 'x'.repeat(20), '1', '\u0007'])
    check(`réactions : refus de ${JSON.stringify(bad)}`, (await fails(U, `select public.toggle_group_reaction($1, $2)`, [m1.id, bad], 'invalid_reaction')) === true)
  check('réactions : non-membre refusé', (await fails(V, `select public.toggle_group_reaction($1, '🔥')`, [m1.id], 'unknown_message')) === true)
  check('réactions : lecture directe des non-membres vide', (await as(V, `select * from public.message_reactions`)).length === 0)
  check('réactions : écriture directe refusée', (await fails(U, `insert into public.message_reactions (message_id, conversation_id, user_id, emoji) values ($1, $2, $3, '🔥')`, [m1.id, g, U], 'permission denied')) === true)
  const sys = (await as(T, `select id from public.group_messages($1) where kind = 'system' limit 1`, [g]))[0].id
  check('réactions : pas sur un événement', (await fails(U, `select public.toggle_group_reaction($1, '🔥')`, [sys], 'unknown_message')) === true)
  const many = ['😀', '😃', '😄', '😁', '😆', '😅', '🤣', '😂', '🙂', '😉'] // + ❤️‍🔥 = 11
  let limit = 'no error'
  try { for (const e of many) await react(U, m1.id, e) } catch (e) { limit = e.message }
  check('réactions : 10 par joueur et par message', limit.includes('too_many_reactions'), limit)
  const batch = (await as(U, `select * from public.group_message_reactions($1, $2::uuid[])`, [g, [m1.id]]))
  check('réactions : relecture ciblée', batch.length === 1 && batch[0].reactions.length >= 3)
  check('réactions : relecture ciblée refusée aux non-membres', (await fails(V, `select * from public.group_message_reactions($1, $2::uuid[])`, [g, [m1.id]], 'not_group_member')) === true)
  check('réactions : relecture limitée au groupe', (await as(T, `select * from public.group_message_reactions($1, $2::uuid[])`, [other, [m1.id]])).length === 0)

  // Débit : 60 changements par minute
  const m2 = await say(T, 'spam test')
  let flood = 'no error'
  try { for (let i = 0; i < 70; i++) await react(T, m2.id, '👍') } catch (e) { flood = e.message }
  check('réactions : 60 changements par minute au plus', flood.includes('too_fast'), flood)
  await db.query(`delete from public.reaction_events`)

  // Réponses
  const r1 = await say(U, 'Moi !', m1.id)
  check('réponse : extrait du message cité', r1.reply?.id === m1.id && r1.reply.sender_username === 'Tom' && r1.reply.body === 'Qui joue ce soir ?' && r1.reply.deleted === false, JSON.stringify(r1.reply))
  check('réponse : relue dans le fil', (await as(T, `select reply from public.group_messages($1) where id = $2`, [g, r1.id]))[0].reply.id === m1.id)
  const sticker = (await as(U, `select * from public.send_group_message($1, '', null, '[]'::jsonb, null, 'gg', $2)`, [g, m1.id]))[0]
  check('réponse : avec un sticker', sticker.sticker === 'gg' && sticker.reply.id === m1.id)
  const r2 = await say(T, 'ok', sticker.id)
  check('réponse : à un sticker (extrait « sticker »)', r2.reply.sticker === 'gg' && r2.reply.body === null)
  await as(T, `select public.edit_group_message($1, 'Qui joue demain ?')`, [m1.id])
  check('réponse : extrait suit la modification', (await as(U, `select reply from public.group_messages($1) where id = $2`, [g, r1.id]))[0].reply.body === 'Qui joue demain ?')
  check('réponse : message d’un autre groupe refusé', (await fails(T, `select * from public.send_group_message($1, 'x', null, '[]'::jsonb, null, null, $2)`, [other, m1.id], 'invalid_reply')) === true)
  check('réponse : message inconnu refusé', (await fails(T, `select * from public.send_group_message($1, 'x', null, '[]'::jsonb, null, null, gen_random_uuid())`, [g], 'invalid_reply')) === true)
  check('réponse : événement refusé', (await fails(T, `select * from public.send_group_message($1, 'x', null, '[]'::jsonb, null, null, $2)`, [g, sys], 'invalid_reply')) === true)
  check('réponse : texte long coupé dans l’extrait', (await say(U, 'y', (await say(T, 'z'.repeat(400))).id)).reply.body.length === 140)

  await as(T, `select public.delete_group_message($1)`, [m1.id])
  const after = (await as(U, `select reply from public.group_messages($1) where id = $2`, [g, r1.id]))[0].reply
  check('réponse : message cité supprimé', after.deleted === true && after.body === null, JSON.stringify(after))
  check('suppression : réactions retirées', (await db.query(`select count(*)::int n from public.message_reactions where message_id = $1`, [m1.id])).rows[0].n === 0)
  check('suppression : plus de réaction possible', (await fails(U, `select public.toggle_group_reaction($1, '🔥')`, [m1.id], 'unknown_message')) === true)
  check('suppression : pas de réactions lues', (await as(U, `select reactions from public.group_messages($1) where id = $2`, [g, m1.id]))[0].reactions.length === 0)
}

// Groupes (phase 8) : notifications, épinglage, archives, recherche.
{
  const T = '00000000-0000-0000-0000-0000000000d8', U = '00000000-0000-0000-0000-0000000000e8', V = '00000000-0000-0000-0000-0000000000f8'
  await signup(T, 'Tess'); await signup(U, 'Ugo8'); await signup(V, 'Vlad')
  await db.query(`insert into public.friendships (user_a, user_b) values (least($1::uuid, $2::uuid), greatest($1::uuid, $2::uuid))`, [T, U])
  const g = (await as(T, `select public.create_group('Orga', $1::uuid[]) g`, [[U]]))[0].g.id
  await as(U, `select public.respond_group_invitation((select id from public.my_group_invitations() where conversation_id = $1), true)`, [g])
  const say = (user, body) => as(user, `select * from public.send_group_message($1, $2)`, [g, body]).then((r) => r[0])
  const prefs = (user) => as(user, `select muted_until, pinned_at, archived_at from public.my_groups() where id = $1`, [g]).then((r) => r[0])

  // Notifications coupées
  const until = (await as(U, `select public.mute_group($1, 60) t`, [g]))[0].t
  check('sourdine : 1 h', Math.abs(new Date(until).getTime() - Date.now() - 3600_000) < 120_000, String(until))
  check('sourdine : visible dans la liste', (await prefs(U)).muted_until !== null)
  check('sourdine : propre au joueur', (await prefs(T)).muted_until === null)
  await as(U, `select public.mute_group($1, -1)`, [g])
  check('sourdine : jusqu’à réactivation', String((await prefs(U)).muted_until) === 'Infinity' || (await prefs(U)).muted_until > new Date('9000-01-01'), String((await prefs(U)).muted_until))
  await as(U, `select public.mute_group($1, 0)`, [g])
  check('sourdine : réactivation', (await prefs(U)).muted_until === null)
  for (const bad of [-5, 10081, null])
    check(`sourdine : durée ${bad} refusée`, (await fails(U, `select public.mute_group($1, $2)`, [g, bad], 'invalid_mute')) === true)
  check('sourdine : non-membre refusé', (await fails(V, `select public.mute_group($1, 60)`, [g], 'not_group_member')) === true)
  await db.query(`update public.conversation_prefs set muted_until = now() - interval '1 minute' where user_id = $1`, [U])
  check('sourdine : expirée = réactivée', (await prefs(U)).muted_until === null)

  // Réglages privés
  await as(U, `select public.mute_group($1, 60)`, [g])
  check('réglages : invisibles des autres membres', (await as(T, `select * from public.conversation_prefs`)).length === 0)
  check('réglages : lisibles par leur propriétaire', (await as(U, `select * from public.conversation_prefs`)).length === 1)
  check('réglages : écriture directe refusée', (await fails(U, `update public.conversation_prefs set muted_until = null`, [], 'permission denied')) === true)
  await as(U, `select public.mute_group($1, 0)`, [g])

  // Épinglage
  await as(U, `select public.pin_group($1, true)`, [g])
  check('épinglage : ajouté', (await prefs(U)).pinned_at !== null)
  await as(U, `select public.pin_group($1, true)`, [g])
  check('épinglage : répété sans erreur', (await prefs(U)).pinned_at !== null)
  const extra = []
  for (let i = 0; i < 5; i++) extra.push((await as(U, `select public.create_group($1, '{}') g`, [`Pin ${i}`]))[0].g.id)
  for (let i = 0; i < 4; i++) await as(U, `select public.pin_group($1, true)`, [extra[i]])
  check('épinglage : 5 au plus', (await fails(U, `select public.pin_group($1, true)`, [extra[4]], 'too_many_pinned')) === true)
  await as(U, `select public.pin_group($1, false)`, [extra[0]])
  check('épinglage : retrait libère une place', await as(U, `select public.pin_group($1, true)`, [extra[4]]).then(() => true, () => false))

  // Archives
  await as(U, `select public.archive_group($1, true)`, [g])
  let p = await prefs(U)
  check('archives : rangé et désépinglé', p.archived_at !== null && p.pinned_at === null)
  await say(U, 'moi-même')
  check('archives : mon propre message ne le ressort pas', (await prefs(U)).archived_at !== null)
  await say(T, 'coucou')
  check('archives : un message d’un autre le ressort', (await prefs(U)).archived_at === null)
  await as(U, `select public.archive_group($1, true)`, [g])
  await as(U, `select public.mute_group($1, -1)`, [g])
  await say(T, 'encore')
  check('archives : reste rangé si les notifications sont coupées', (await prefs(U)).archived_at !== null)
  await as(U, `select public.pin_group($1, false)`, [extra[1]])
  await as(U, `select public.pin_group($1, true)`, [g])
  p = await prefs(U)
  check('archives : épingler sort des archives', p.archived_at === null && p.pinned_at !== null)
  await as(U, `select public.archive_group($1, false)`, [g])
  check('archives : sortie manuelle sans erreur', (await prefs(U)).archived_at === null)

  // Départ : réglages effacés
  await as(U, `select public.leave_group($1)`, [extra[2]])
  check('départ : réglages effacés', (await db.query(`select count(*)::int n from public.conversation_prefs where conversation_id = $1`, [extra[2]])).rows[0].n === 0)

  // Recherche
  await say(T, 'On lance une partie de Rocket League ce soir ?')
  await say(U, 'rocket ok')
  await say(T, '100% partant_ok')
  const del = await say(T, 'rocket supprimé')
  await as(T, `select public.delete_group_message($1)`, [del.id])
  const found = await as(U, `select * from public.search_group_messages($1, 'ROCKET')`, [g])
  check('recherche : sans casse, plus récents d’abord', found.length === 2 && found[0].body === 'rocket ok' && found[1].sender_username === 'Tess', JSON.stringify(found.map((r) => r.body)))
  check('recherche : messages supprimés exclus', !found.some((r) => r.body?.includes('supprimé')))
  check('recherche : % et _ pris littéralement', (await as(U, `select * from public.search_group_messages($1, '0% p')`, [g])).length === 1 && (await as(U, `select * from public.search_group_messages($1, '_o')`, [g])).length === 1)
  check('recherche : 2 caractères au moins', (await fails(U, `select * from public.search_group_messages($1, 'a')`, [g], 'invalid_search')) === true)
  check('recherche : non-membre refusé', (await fails(V, `select * from public.search_group_messages($1, 'rocket')`, [g], 'not_group_member')) === true)
  const older = await as(U, `select * from public.search_group_messages($1, 'rocket', $2, $3)`, [g, await cursorAt('chat_messages', found[0].id), found[0].id])
  check('recherche : page suivante', older.length === 1 && older[0].id === found[1].id)
}

// Phase 9 : vérifications globales de sécurité, sur tout le schéma public.
{
  const rows = async (sql) => (await db.query(sql)).rows
  const anonExec = await rows(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef and has_function_privilege('anon', p.oid, 'execute') order by 1`)
  check('sécurité : anon n’exécute aucune fonction privilégiée hormis username_available', anonExec.length === 1 && anonExec[0].proname === 'username_available', anonExec.map((r) => r.proname).join(', '))
  const writes = await rows(`select c.relname, r.role from pg_class c join pg_namespace n on n.oid = c.relnamespace
    cross join (values ('anon'), ('authenticated')) r(role)
    where n.nspname = 'public' and c.relkind = 'r'
      and (has_table_privilege(r.role, c.oid, 'insert') or has_table_privilege(r.role, c.oid, 'update') or has_table_privilege(r.role, c.oid, 'delete') or has_table_privilege(r.role, c.oid, 'truncate'))`)
  check('sécurité : aucune écriture directe dans les tables (tout passe par les fonctions)', writes.length === 0, writes.map((r) => `${r.role}:${r.relname}`).join(', '))
  const noRls = await rows(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`)
  check('sécurité : RLS active sur toutes les tables', noRls.length === 0, noRls.map((r) => r.relname).join(', '))
  const noPath = await rows(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef and not exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%')`)
  check('sécurité : toutes les fonctions SECURITY DEFINER fixent search_path', noPath.length === 0, noPath.map((r) => r.proname).join(', '))
  const noPk = await rows(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and not exists (select 1 from pg_constraint k where k.conrelid = c.oid and k.contype = 'p')`)
  check('performances : chaque table a une clé primaire', noPk.length === 0, noPk.map((r) => r.relname).join(', '))
  const unindexed = await rows(`select c.conrelid::regclass::text t, a.attname from pg_constraint c
    join pg_namespace n on n.oid = c.connamespace
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where n.nspname = 'public' and c.contype = 'f'
      and not exists (select 1 from pg_index i where i.indrelid = c.conrelid and i.indkey[0] = c.conkey[1])`)
  check('performances : chaque clé étrangère est indexée', unindexed.length === 0, unindexed.map((r) => `${r.t}.${r.attname}`).join(', '))
  const perRow = await rows(`select tablename, policyname from pg_policies where schemaname = 'public'
    and qual ~ 'auth\\.uid\\(\\)' and qual !~* 'select auth\\.uid\\(\\)'`)
  check('performances : politiques sans auth.uid() par ligne', perRow.length === 0, perRow.map((r) => r.tablename).join(', '))
  // Un joueur ne peut pas lire les réglages ni les favoris d’un autre.
  const otherPrefs = await as(C, `select count(*)::int n from public.conversation_prefs where user_id <> $1`, [C])
  const otherFavs = await as(C, `select count(*)::int n from public.sticker_favorites where user_id <> $1`, [C])
  check('sécurité : réglages et favoris des autres invisibles', otherPrefs[0].n === 0 && otherFavs[0].n === 0)
}

// Phase 10 : conversations privées dans le modèle commun.
{
  const W = '00000000-0000-0000-0000-0000000010d0', X = '00000000-0000-0000-0000-0000000010e0'
  const Y = '00000000-0000-0000-0000-0000000010f0', Z = '00000000-0000-0000-0000-0000000010a0'
  await signup(W, 'Wren'); await signup(X, 'Xena'); await signup(Y, 'Yuri'); await signup(Z, 'Zoe')
  const befriend = (a, b) => db.query(`insert into public.friendships (user_a, user_b) values (least($1::uuid, $2::uuid), greatest($1::uuid, $2::uuid))`, [a, b])
  await befriend(W, X); await befriend(W, Y); await befriend(W, Z)
  const open = async (me, friend) => (await as(me, `select public.open_direct($1) id`, [friend]))[0].id
  const chats = (me) => as(me, `select * from public.my_chats()`)
  const say = async (me, conv, body, extra = {}) =>
    (await as(me, `select * from public.send_group_message($1, $2, null, '[]'::jsonb, $3::jsonb, $4, $5)`, [conv, body, extra.gif ? JSON.stringify(extra.gif) : null, extra.sticker ?? null, extra.reply ?? null]))[0]

  // Ouverture
  check('privé : non-ami refusé', (await fails(X, `select public.open_direct($1)`, [Y], 'not_friends')) === true)
  check('privé : soi-même refusé', (await fails(W, `select public.open_direct($1)`, [W], 'invalid_target')) === true)
  const d = await open(W, X)
  check('privé : une seule conversation par paire', (await open(W, X)) === d && (await open(X, W)) === d)
  check('privé : deux membres, sans rôle d’administrateur', (await db.query(`select count(*)::int n, bool_and(role = 'member') m from public.conversation_members where conversation_id = $1`, [d])).rows[0].n === 2)
  let w = (await chats(W)).find((c) => c.id === d)
  check('privé : vide, visible de celui qui l’a ouverte', w?.kind === 'direct' && w.name === null && w.partner_username === 'Xena' && w.partner_is_friend === true)
  check('privé : vide, listée chez l’ami sans dernier message', (await chats(X)).find((c) => c.id === d)?.last_message_id === null)
  check('privé : absente de my_groups (anciennes versions)', !(await as(W, `select id from public.my_groups()`)).some((c) => c.id === d))

  // Messages : texte, GIF, sticker, réponse, réactions
  const hello = await say(W, d, 'Salut Xena')
  check('privé : message envoyé', hello.body === 'Salut Xena' && hello.sender_username === 'Wren')
  let x = (await chats(X)).find((c) => c.id === d)
  check('privé : visible de l’ami avec 1 non lu', x?.unread_count === 1 && x.partner_username === 'Wren' && x.last_body === 'Salut Xena')
  await say(X, d, '', { gif: { id: 'abcDEF123', width: 200, height: 150, title: 'gg' } })
  await say(X, d, '', { sticker: 'gg' })
  const answer = await say(X, d, 'oui ?', { reply: hello.id })
  check('privé : réponse', answer.reply?.id === hello.id)
  const reacted = (await as(W, `select public.toggle_group_reaction($1, '🔥') r`, [answer.id]))[0].r
  check('privé : réaction', reacted[0]?.emoji === '🔥' && reacted[0].count === 1)
  check('privé : recherche', (await as(W, `select * from public.search_group_messages($1, 'xena')`, [d])).length === 1)
  await as(W, `select public.mark_group_read($1)`, [d])
  x = (await chats(X)).find((c) => c.id === d)
  check('privé : accusé de lecture (partner_read_at)', x.partner_read_at !== null && new Date(x.partner_read_at) >= new Date(answer.created_at))
  check('privé : un tiers ne lit rien', (await as(Y, `select * from public.chat_messages where conversation_id = $1`, [d])).length === 0 &&
    (await fails(Y, `select * from public.group_messages($1)`, [d], 'not_group_member')) === true)
  check('privé : saisie réservée aux deux', (await as(W, `select public.can_use_group_typing_topic($1) ok`, [`group-typing:${d}`]))[0].ok && !(await as(Y, `select public.can_use_group_typing_topic($1) ok`, [`group-typing:${d}`]))[0].ok)

  // Anciennes versions : mêmes messages
  const legacy = await as(X, `select * from public.conversation_messages($1)`, [W])
  check('anciennes versions : historique commun, GIF et sticker décrits', legacy.length === 4 && legacy.some((m) => m.body === 'GIF') && legacy.some((m) => m.body === 'Sticker'))
  const sent = (await as(X, `select * from public.send_message($1, 'depuis une ancienne version')`, [W]))[0]
  check('anciennes versions : envoi visible dans le nouveau fil', (await as(W, `select * from public.group_messages($1)`, [d])).some((m) => m.id === sent.id))
  check('anciennes versions : lu par l’ami', (await as(W, `select * from public.conversation_messages($1)`, [X])).find((m) => m.id === hello.id).read_at !== null)

  // Pas d'actions de groupe
  check('privé : on ne la quitte pas', (await fails(W, `select public.leave_group($1)`, [d], 'not_a_group')) === true)
  check('privé : ni invitation', (await fails(W, `select public.invite_to_group($1, $2)`, [d, [Y]], 'not_group_admin')) === true)
  check('privé : ni nom', (await fails(W, `select public.update_group($1, 'Nom', null)`, [d], 'not_group_admin')) === true)
  check('privé : ni suppression', (await fails(W, `select public.delete_group($1)`, [d], 'not_group_admin')) === true)
  check('privé : ni retrait', (await fails(W, `select public.remove_member($1, $2)`, [d, X], 'not_group_admin')) === true)

  // Organisation
  await as(W, `select public.pin_group($1, true)`, [d])
  await as(W, `select public.mute_group($1, 60)`, [d])
  w = (await chats(W)).find((c) => c.id === d)
  check('privé : épinglée et en sourdine', w.pinned_at !== null && w.muted_until !== null)

  // Confidentialité, blocage, amitié retirée
  const dy = await open(W, Y)
  await say(W, dy, 'coucou Yuri')
  await as(Y, `select public.update_privacy('{"messages":"nobody"}')`)
  check('privé : messages fermés par l’ami', (await fails(W, `select * from public.send_group_message($1, 'encore')`, [dy], 'messages_closed')) === true)
  check('privé : image refusée aussi', (await as(W, `select public.can_upload_message_media($1) ok`, [`${dy}/m/${crypto.randomUUID()}.webp`]))[0].ok === false)
  check('privé : l’ami peut toujours répondre', (await say(Y, dy, 'je réponds')).body === 'je réponds')
  await as(Y, `select public.update_privacy('{"messages":"friends"}')`)
  await as(Y, `select public.remove_friend($1)`, [W])
  check('privé : ancien ami, envoi refusé', (await fails(W, `select * from public.send_group_message($1, 'là ?')`, [dy], 'not_friends')) === true)
  check('privé : ancien ami, réaction refusée', (await fails(W, `select public.toggle_group_reaction((select id from public.chat_messages where conversation_id = $1 limit 1), '👍')`, [dy], 'not_friends')) === true)
  check('privé : ancien ami, historique lisible', (await as(W, `select * from public.group_messages($1)`, [dy])).length === 2)
  const yRow = (await chats(W)).find((c) => c.id === dy)
  check('privé : ancien ami signalé, statut masqué', yRow.partner_is_friend === false && yRow.partner_status === 'offline')
  check('anciennes versions : ancien ami refusé', (await fails(W, `select public.send_message($1, 'x')`, [Y], 'not_friends')) === true)
  const dz = await open(W, Z)
  await say(W, dz, 'salut Zoe')
  await as(Z, `select public.block_user($1)`, [W])
  check('privé : bloqué, envoi refusé', (await fails(W, `select * from public.send_group_message($1, 'hé')`, [dz], 'not_friends')) === true)

  // Compte supprimé : la conversation disparaît
  await db.query(`delete from public.profiles where id = $1`, [X])
  check('privé : compte supprimé, conversation effacée', (await db.query(`select count(*)::int n from public.conversations where id = $1`, [d])).rows[0].n === 0)
}

// Phase 10 : reprise des anciens messages privés (base séparée, migration appliquée sur des données).
{
  const old = new PGlite({ extensions: { citext } })
  await old.exec(STUBS)
  for (const migration of migrations.slice(0, -1)) await old.exec(migration)
  const P = '00000000-0000-0000-0000-000000000101', Q = '00000000-0000-0000-0000-000000000102', R = '00000000-0000-0000-0000-000000000103'
  for (const [id, name] of [[P, 'Pat'], [Q, 'Quentin'], [R, 'Rita']]) await old.query(`insert into auth.users values ($1, jsonb_build_object('username', $2::text))`, [id, name])
  const put = (id, from, to, body, minutes, read) =>
    old.query(`insert into public.messages (id, sender, receiver, body, created_at, read_at) values ($1, $2, $3, $4, now() - make_interval(mins => $5), $6)`, [id, from, to, body, minutes, read ? new Date().toISOString() : null])
  const ids = Array.from({ length: 5 }, (_, i) => `00000000-0000-0000-0000-0000000002${String(i).padStart(2, '0')}`)
  await put(ids[0], P, Q, 'premier', 50, true)
  await put(ids[1], Q, P, 'réponse', 40, true)
  await put(ids[2], P, Q, 'non lu 1', 30, false)
  await put(ids[3], P, Q, 'non lu 2', 20, false)
  await put(ids[4], R, P, 'autre paire', 10, false)
  await old.exec(migrations[migrations.length - 1])
  const asOld = (user, sql, params = []) => old.transaction(async (tx) => {
    await tx.exec(`set local role authenticated; select set_config('request.jwt.claim.sub', '${user}', true);`)
    return (await tx.query(sql, params)).rows
  })
  const conversations = (await old.query(`select * from public.conversations where kind = 'direct'`)).rows
  check('reprise : une conversation par paire', conversations.length === 2)
  const copied = (await old.query(`select id, body, created_at from public.chat_messages order by created_at`)).rows
  check('reprise : messages copiés (identifiants et dates)', copied.length === 5 && copied.map((m) => m.id).join() === ids.join())
  const q = (await asOld(Q, `select * from public.my_chats()`))
  check('reprise : non lus conservés (Quentin : 2)', q.length === 1 && q[0].unread_count === 2 && q[0].partner_username === 'Pat' && q[0].last_body === 'non lu 2')
  const p = (await asOld(P, `select * from public.my_chats() order by last_activity_at desc`))
  check('reprise : Pat voit ses 2 conversations, 1 non lu de Rita, 0 de Quentin', p.length === 2 && p[0].unread_count === 1 && p[1].unread_count === 0)
  check('reprise : accusé « Lu » jusqu’au premier non lu', new Date(p[1].partner_read_at) < new Date(copied[2].created_at) && new Date(p[1].partner_read_at) >= new Date(copied[1].created_at))
  const legacy = await asOld(Q, `select * from public.my_conversations()`)
  check('reprise : anciennes versions, même liste', legacy.length === 1 && legacy[0].unread === 2 && legacy[0].last_body === 'non lu 2')
  check('reprise : marquer lu', (await asOld(Q, `select public.mark_conversation_read($1) n`, [P]))[0].n === 2 && (await asOld(Q, `select unread_count from public.my_chats()`))[0].unread_count === 0)
  await old.close()
}

console.log(failures ? `\n${failures} échec(s)` : '\nTous les tests passent.')
process.exit(failures ? 1 : 0)
