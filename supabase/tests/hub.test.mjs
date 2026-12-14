// npm run test:db — teste les migrations Gaming Hub (amis, messagerie, activité, profils, guide de bienvenue, groupes) sur un PostgreSQL réel (PGlite), avec des
// substituts minimaux des schémas Supabase (auth, storage, rôles, publication).
import { PGlite } from '@electric-sql/pglite'
import { citext } from '@electric-sql/pglite/contrib/citext'
import { readFileSync } from 'node:fs'

const migrations = ['20261213000000_friends.sql', '20261214000000_messages.sql', '20261215000000_activity.sql', '20261216000000_profiles.sql', '20261217000000_privacy.sql', '20261218000000_email_tokens.sql', '20261219000000_email_tokens_fk.sql', '20261220000000_onboarding.sql', '20261221000000_social_onboarding.sql', '20261222000000_groups.sql', '20261223000000_group_roles.sql', '20261224000000_group_messaging.sql', '20261225000000_group_images.sql'].map((name) =>
  readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8'),
)
const db = new PGlite({ extensions: { citext } })

await db.exec(`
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
  const page2 = await as(L, `select * from public.group_messages($1, $2, $3, 100)`, [g, last.created_at, last.id])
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

console.log(failures ? `\n${failures} échec(s)` : '\nTous les tests passent.')
process.exit(failures ? 1 : 0)
