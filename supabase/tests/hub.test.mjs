// npm run test:db — teste les migrations Gaming Hub (amis, messagerie, activité, profils) sur un PostgreSQL réel (PGlite), avec des
// substituts minimaux des schémas Supabase (auth, storage, rôles, publication).
import { PGlite } from '@electric-sql/pglite'
import { citext } from '@electric-sql/pglite/contrib/citext'
import { readFileSync } from 'node:fs'

const migrations = ['20261213000000_friends.sql', '20261214000000_messages.sql', '20261215000000_activity.sql', '20261216000000_profiles.sql'].map((name) =>
  readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8'),
)
const db = new PGlite({ extensions: { citext } })

await db.exec(`
  create schema extensions;
  create role anon nologin; create role authenticated nologin;
  create schema auth;
  create table auth.users (id uuid primary key, raw_user_meta_data jsonb);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated;
  grant execute on function auth.uid() to anon, authenticated;
  create schema storage;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (bucket_id text, name text);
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
check('nouvel essai (même client_id) : un seul message', (await db.query(`select count(*)::int n from public.messages where id = $1`, [cid])).rows[0].n === 1)
check('client_id d’un autre joueur refusé', (await fails(C, `select public.send_message($1, 'vol', $2)`, [A, cid], 'invalid_message')) === true)
check('B ne lit pas la conversation A–C (RLS)', (await as(B, `select * from public.messages`)).length === 0)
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
await db.query(`update public.messages set created_at = now() - interval '1 hour' where id = $1`, [m1.id])
for (let i = 0; i < 3; i++) await as(C, `select public.send_message($1, $2)`, [A, `réponse ${i}`])
const page1 = await as(A, `select * from public.conversation_messages($1, null, null, 2)`, [C])
const last = page1[page1.length - 1]
const page2 = await as(A, `select * from public.conversation_messages($1, $2, $3, 10)`, [C, last.created_at, last.id])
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
check('visibilité par défaut : amis', prof.library_visibility === 'friends' && prof.can_view_library === false && prof.friends_count === null)
prof = (await as(A, `select * from public.player_profile($1)`, [B]))[0]
check('profil d’un ami : relation, statut, nombre d’amis', prof.relation === 'friend' && prof.status === 'offline' && prof.friends_count === 1)
check('jamais publié : pas de nombre de jeux inventé', prof.games_count === null && prof.playtime_minutes === null)
check('soi-même : relation self', (await as(B, `select relation from public.player_profile($1)`, [B]))[0].relation === 'self')

await as(B, `select public.publish_library($1, $2)`, [JSON.stringify(games), JSON.stringify(achievements)])
prof = (await as(A, `select * from public.player_profile($1)`, [B]))[0]
check('bibliothèque publiée : nombre de jeux', prof.games_count === 2 && prof.published_at)
check('temps de jeu : somme des temps connus', Number(prof.playtime_minutes) === 600)
check('succès : totaux', Number(prof.achievements_unlocked) === 3 && Number(prof.achievements_total) === 10)
check('jeux lisibles par un ami', (await as(A, `select * from public.library_games where user_id = $1`, [B])).length === 2)
const achB = await as(A, `select * from public.library_achievements where user_id = $1`, [B])
check('succès d’un jeu absent ignoré', achB.length === 1 && achB[0].name === 'Premier sang')
check('jeux illisibles pour un non-ami', (await as(C, `select * from public.library_games where user_id = $1`, [B])).length === 0)
check('publication trop rapprochée refusée', (await fails(B, `select public.publish_library($1, '[]')`, [JSON.stringify(games)], 'too_fast')) === true)
check('écriture directe de la bibliothèque interdite', (await fails(B, `insert into public.library_games (user_id, game_key, title, platform) values ($1, 'x:1', 'X', 'steam')`, [B], 'permission denied')) === true)
await db.query(`update public.library_published set published_at = now() - interval '2 minutes' where user_id = $1`, [B])
check('visuel non HTTPS refusé', (await fails(B, `select public.publish_library($1, '[]')`, [JSON.stringify([{ ...games[0], cover_url: 'file:///C:/x.jpg' }])], 'check')) === true)
check('succès incohérents refusés', (await fails(B, `select public.publish_library($1, '[]')`, [JSON.stringify([{ ...games[0], unlocked: 11 }])], 'check')) === true)
check('publication échouée : ancienne bibliothèque intacte', (await as(B, `select count(*)::int n from public.library_games where user_id = $1`, [B]))[0].n === 2)

// Présentation
await as(B, `select public.update_profile_details('Joueur FPS', $1, '#ff8800', 'public')`, [`${B}/banner-1.webp`])
prof = (await as(C, `select * from public.player_profile($1)`, [B]))[0]
check('présentation : description, bannière, couleur', prof.bio === 'Joueur FPS' && prof.banner_path === `${B}/banner-1.webp` && prof.accent_color === '#ff8800')
check('visibilité publique : un non-ami voit la bibliothèque', prof.can_view_library === true && prof.games_count === 2 && (await as(C, `select * from public.library_games where user_id = $1`, [B])).length === 2)
check('visibilité publique : statut toujours réservé aux amis', prof.status === null)
check('bannière d’un autre dossier refusée', (await fails(B, `select public.update_profile_details('', $1, null, 'friends')`, [`${A}/x.webp`], 'invalid_banner')) === true)
check('couleur invalide refusée', (await fails(B, `select public.update_profile_details('', null, 'red', 'friends')`, [], 'invalid_color')) === true)
check('description trop longue refusée', (await fails(B, `select public.update_profile_details($1, null, null, 'friends')`, ['x'.repeat(301)], 'bio_too_long')) === true)
check('écriture directe du profil interdite', (await fails(B, `update public.profiles set bio = 'x' where id = $1`, [B], 'permission denied')) === true)
await as(B, `select public.update_profile_details('Joueur FPS', null, null, 'private')`)
prof = (await as(A, `select * from public.player_profile($1)`, [B]))[0]
check('privé : rien de visible, même pour un ami', prof.can_view_library === false && prof.games_count === null && prof.friends_count === null)
check('privé : bibliothèque publiée effacée', (await db.query(`select count(*)::int n from public.library_games where user_id = $1`, [B])).rows[0].n === 0)
check('privé : publication refusée', (await fails(B, `select public.publish_library('[]', '[]')`, [], 'library_private')) === true)
await as(B, `select public.send_friend_request($1)`, [C]).catch(() => {})
check('relation « sent » sur la fiche', (await as(B, `select relation from public.player_profile($1)`, [C]))[0].relation === 'sent')
check('relation « received » sur la fiche', (await as(C, `select relation, request_id from public.player_profile($1)`, [B]))[0].relation === 'received')

console.log(failures ? `\n${failures} échec(s)` : '\nTous les tests passent.')
process.exit(failures ? 1 : 0)
