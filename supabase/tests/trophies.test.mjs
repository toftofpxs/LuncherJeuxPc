// npm run test:db — teste la migration des trophées (XP, niveaux, défis, récompenses, classements) sur un
// PostgreSQL réel (PGlite), après toutes les migrations précédentes, avec les mêmes substituts de Supabase que hub.test.mjs.
import { PGlite } from '@electric-sql/pglite'
import { citext } from '@electric-sql/pglite/contrib/citext'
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
const signup = (id, username) => db.query(`insert into auth.users values ($1, jsonb_build_object('username', $2::text))`, [id, username])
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
/** Évaluation complète (le délai anti-rafale de 3 s est levé entre deux appels). */
async function sync(user) {
  await db.query(`update public.player_progress set synced_at = synced_at - interval '1 minute' where user_id = $1`, [user])
  return (await as(user, `select public.sync_trophies() r`))[0].r
}
const ids = (list) => list.map((item) => item.id)
const xp = async (user) => Number((await db.query(`select public.xp_total($1) x`, [user])).rows[0].x)
/** Fin du délai d'une déclaration par minute. */
const unthrottle = (user) => db.query(`delete from public.trophy_reports where user_id = $1`, [user])

await signup(A, 'Alice')
await signup(B, 'Bob_42')
await signup(C, 'Charlie')
// Comptes créés il y a 30 jours (sessions plus anciennes que le compte refusées).
await db.exec(`update public.profiles set created_at = now() - interval '30 days'`)

/* ---------- Niveaux ---------- */
const levels = (await db.query(`select public.level_of(0) a, public.level_of(99) b, public.level_of(100) c, public.level_of(2700) d, public.level_floor(50) e, public.level_of(10000000) f`)).rows[0]
check('niveaux : 0 → 1, 99 → 1, 100 → 2, 2700 → 10', levels.a === 1 && levels.b === 1 && levels.c === 2 && levels.d === 10, JSON.stringify(levels))
check('niveau 50 à 63 700 XP, plafond 99', levels.e === 63700 && levels.f === 99, JSON.stringify(levels))

/* ---------- Accès ---------- */
check('table des XP illisible directement', (await fails(A, `select * from public.xp_ledger`, [], 'permission denied')) === true)
check('trophées débloqués illisibles directement', (await fails(A, `select * from public.player_trophies`, [], 'permission denied')) === true)
check('catalogue brut illisible (trophées secrets)', (await fails(A, `select * from public.trophy_definitions`, [], 'permission denied')) === true)
check('grant_xp réservé au serveur', (await fails(A, `select public.grant_xp($1, 'x:1', 5000, 'daily', 'triche')`, [A], 'permission denied')) === true)
check('trophy_metric réservé au serveur', (await fails(A, `select public.trophy_metric($1, 'messages')`, [B], 'permission denied')) === true)
check('écriture directe interdite', (await fails(A, `insert into public.player_trophies (user_id, trophy_id) values ($1, 'legend')`, [A], 'permission denied')) === true)
let anonError = ''
try {
  await db.transaction(async (tx) => {
    await tx.exec('set local role anon')
    await tx.query('select public.sync_trophies()')
  })
} catch (error) {
  anonError = error.message
}
check('visiteur refusé', anonError.includes('permission denied'), anonError)

/* ---------- Tirage des défis ---------- */
let week = await as(A, `select * from public.my_challenges()`)
const families = new Set((await db.query(`select d.family from public.weekly_challenges w join public.challenge_definitions d on d.id = w.challenge_id where w.week_start = $1`, [week[0].week_start])).rows.map((row) => row.family))
check('5 défis : 2 faciles, 2 moyens, 1 difficile, familles distinctes', week.length === 5 && families.size === 5 &&
  week.filter((c) => c.difficulty === 'easy').length === 2 && week.filter((c) => c.difficulty === 'hard').length === 1, JSON.stringify(week.map((c) => c.challenge_id)))
check('fin de semaine : lundi suivant 00:00 UTC', new Date(week[0].ends_at).getUTCDay() === 1 && new Date(week[0].ends_at).getUTCHours() === 0 && new Date(week[0].ends_at) > new Date())
check('même tirage pour tous', (await as(B, `select challenge_id from public.my_challenges()`)).map((c) => c.challenge_id).join() === week.map((c) => c.challenge_id).join())
const weekStart = week[0].week_start
// Pour la suite : un seul défi, hors d'atteinte, à la place du tirage.
await db.query(`delete from public.weekly_challenges where week_start = $1`, [weekStart])
await db.query(`insert into public.weekly_challenges values ($1, 'play_12h', 1)`, [weekStart])

/* ---------- Premier passage ---------- */
let r = await sync(A)
check('Bienvenue débloqué au premier passage', ids(r.unlocked).includes('welcome'), JSON.stringify(ids(r.unlocked)))
check('XP : trophée + connexion du jour', r.xp_gained === 25 && (await xp(A)) === 25, String(r.xp_gained))
check('objets offerts (titre Recrue) sans notification ; badge du trophée annoncé', ids(r.rewards).join() === 'badge_pioneer' && (await db.query(`select 1 from public.player_cosmetics where user_id = $1 and item_id = 'title_rookie'`, [A])).rows.length === 1, JSON.stringify(r.rewards))
let again = (await as(A, `select public.sync_trophies() r`))[0].r
check('deuxième appel immédiat : limité', again.throttled === true)
r = await sync(A)
check('rien de nouveau ensuite', r.unlocked.length === 0 && r.xp_gained === 0, JSON.stringify(r))
check('une seule ligne d’XP par trophée', (await db.query(`select count(*)::int n from public.xp_ledger where user_id = $1 and source = 'trophy:welcome'`, [A])).rows[0].n === 1)

/* ---------- Social ---------- */
await as(A, `select public.send_friend_request($1)`, [B])
const request = (await as(B, `select * from public.my_requests()`))[0]
await as(B, `select public.respond_friend_request($1, true)`, [request.id])
r = await sync(A)
check('Premier contact après une amitié', ids(r.unlocked).includes('first_contact'), JSON.stringify(ids(r.unlocked)))
check('XP d’activité sociale du jour (ami ajouté)', (await db.query(`select 1 from public.xp_ledger where user_id = $1 and source like 'daily:social:%'`, [A])).rows.length === 1)

// Messages : 60 par jour au plus.
await as(A, `select public.send_message($1, 'salut')`, [B])
const direct = (await db.query(`select conversation_id from public.chat_messages where sender = $1 limit 1`, [A])).rows[0].conversation_id
await db.query(
  `insert into public.chat_messages (conversation_id, sender, kind, body, created_at)
   select $1, $2, 'text', 'm' || g, now() - interval '1 hour' + g * interval '1 second' from generate_series(1, 120) g`,
  [direct, A],
)
let metric = (await db.query(`select public.trophy_metric($1, 'messages') n`, [A])).rows[0].n
check('messages : 60 comptés par jour au plus', metric === 60, String(metric))
await db.query(
  `insert into public.chat_messages (conversation_id, sender, kind, body, created_at)
   select $1, $2, 'text', 'n' || g, now() - interval '2 days' + g * interval '1 second' from generate_series(1, 45) g`,
  [direct, A],
)
r = await sync(A)
check('Messager à 100 messages répartis sur plusieurs jours', ids(r.unlocked).includes('messenger'), JSON.stringify(ids(r.unlocked)))

// Groupe seul : messages non comptés.
const solo = (await as(C, `select public.create_group('Seul', '{}') g`))[0].g.id
await db.query(
  `insert into public.chat_messages (conversation_id, sender, kind, body) select $1, $2, 'text', 'x' || g from generate_series(1, 30) g`,
  [solo, C],
)
metric = (await db.query(`select public.trophy_metric($1, 'messages') n`, [C])).rows[0].n
check('messages dans un groupe sans autre membre : non comptés', metric === 0, String(metric))
r = await sync(C)
check('Créateur et Sociable pour un groupe créé', ids(r.unlocked).includes('founder') && ids(r.unlocked).includes('sociable'), JSON.stringify(ids(r.unlocked)))

/* ---------- Jeux ---------- */
check('lancement : clé de jeu invalide refusée', (await fails(A, `select public.track_game_launch('n''importe quoi')`, [], 'invalid_game')) === true)
await as(A, `select public.track_game_launch('steam:730')`)
await as(A, `select public.track_game_launch('steam:730')`)
check('relance du même jeu dans la minute ignorée', (await db.query(`select count(*)::int n from public.game_launches where user_id = $1`, [A])).rows[0].n === 1)
r = await sync(A)
check('Premier lancement', ids(r.unlocked).includes('first_launch'), JSON.stringify(ids(r.unlocked)))

const hoursAgo = (h) => new Date(Date.now() - h * 3600_000).toISOString()
const sessions = [
  { key: 'steam:730', started_at: hoursAgo(10), minutes: 120 }, // acceptée
  { key: 'steam:570', started_at: hoursAgo(9), minutes: 30 }, // chevauche la précédente
  { key: 'steam:570', started_at: hoursAgo(5), minutes: 600 }, // se terminerait dans le futur
  { key: 'steam:570', started_at: hoursAgo(24 * 40), minutes: 60 }, // avant la création du compte
  { key: 'epic:fortnite', started_at: hoursAgo(30), minutes: 0 }, // durée nulle
  { key: 'epic:fortnite', started_at: hoursAgo(50), minutes: 2000 }, // plus de 24 h
  { key: 'bad', started_at: hoursAgo(60), minutes: 30 }, // clé invalide
  { key: 'epic:fortnite', started_at: hoursAgo(72), minutes: 250 }, // acceptée
]
const library = ['steam:730', 'steam:570', 'epic:fortnite', 'xbox:forza', 'ubisoft:siege', 'steam:730', 'invalide']
let accepted = (await as(A, `select public.report_play($1, $2) n`, [JSON.stringify(library), JSON.stringify(sessions)]))[0].n
check('sessions : seules les plausibles sont acceptées', accepted === 2, String(accepted))
check('déclaration limitée à une par minute', (await fails(A, `select public.report_play(null, '[]')`, [], 'too_fast')) === true)
check('bibliothèque : 5 jeux valides, doublons et clés invalides écartés', (await db.query(`select count(*)::int n from public.trophy_library where user_id = $1`, [A])).rows[0].n === 5)
await unthrottle(A)
accepted = (await as(A, `select public.report_play(null, $1) n`, [JSON.stringify([{ key: 'steam:730', started_at: sessions[0].started_at, minutes: 120 }])]))[0].n
check('session renvoyée à l’identique : pas de doublon', accepted === 0 && (await db.query(`select count(*)::int n from public.play_sessions where user_id = $1`, [A])).rows[0].n === 2)
await unthrottle(A)
accepted = (await as(A, `select public.report_play(null, $1) n`, [JSON.stringify([{ key: 'steam:730', started_at: sessions[0].started_at, minutes: 180 }])]))[0].n
check('session en cours qui s’allonge : mise à jour', accepted === 1 && (await db.query(`select minutes from public.play_sessions where user_id = $1 and game_key = 'steam:730'`, [A])).rows[0].minutes === 180)
await unthrottle(A)
accepted = (await as(A, `select public.report_play(null, $1) n`, [JSON.stringify([{ key: 'steam:570', started_at: sessions[0].started_at, minutes: 300 }])]))[0].n
check('même début, autre jeu : refusé', accepted === 0)
r = await sync(A)
check('Collectionneur (5 jeux) et Marathon (4 h d’affilée, secret)', ids(r.unlocked).includes('collector') && ids(r.unlocked).includes('marathon'), JSON.stringify(ids(r.unlocked)))
check('XP de session de jeu du jour', (await db.query(`select count(*)::int n from public.xp_ledger where user_id = $1 and source like 'daily:play:%'`, [A])).rows[0].n === 2)
check('trophée de 50 h non débloqué', !ids(r.unlocked).includes('no_life'))
check('rapport trop long refusé', (await fails(A, `select public.report_play($1, null)`, [JSON.stringify(Array.from({ length: 2001 }, (_, i) => `steam:${i}`))], 'too_many_games')) === true)

/* ---------- Découvertes ---------- */
check('section inconnue refusée', (await fails(A, `select public.track_discovery('admin')`, [], 'invalid_section')) === true)
let fresh = (await as(A, `select public.track_discovery('store') n`))[0].n
let twice = (await as(A, `select public.track_discovery('store') n`))[0].n
check('découverte : XP une seule fois', fresh === true && twice === false && (await db.query(`select count(*)::int n from public.xp_ledger where user_id = $1 and kind = 'discovery'`, [A])).rows[0].n === 1)
for (const section of ['home', 'friends', 'clips', 'performance', 'mods', 'updates', 'settings', 'profile', 'trophies']) await as(A, `select public.track_discovery($1)`, [section])
r = await sync(A)
check('Explorateur après les 10 sections', ids(r.unlocked).includes('explorer'), JSON.stringify(ids(r.unlocked)))

/* ---------- Catalogue ---------- */
const catalog = await as(B, `select * from public.trophy_catalog()`)
const marathon = catalog.find((item) => item.id === 'marathon')
check('trophée secret masqué tant qu’il est verrouillé', marathon.name === 'Trophée secret' && marathon.icon === 'secret' && marathon.progress === 0)
const mineCatalog = await as(A, `select * from public.trophy_catalog()`)
check('trophée secret révélé une fois obtenu', mineCatalog.find((item) => item.id === 'marathon').name === 'Marathon')
const welcome = catalog.find((item) => item.id === 'welcome')
check('part des joueurs : 2 sur 3 ont Bienvenue', Math.abs(welcome.owners_percent - 66.7) < 0.05, String(welcome.owners_percent))
const messenger = catalog.find((item) => item.id === 'messenger')
check('progression d’un trophée verrouillé', messenger.unlocked_at === null && messenger.progress === 0 && messenger.threshold === 100)

/* ---------- Défis ---------- */
await db.query(`delete from public.challenge_progress where week_start = $1`, [weekStart])
await db.query(`delete from public.weekly_challenges where week_start = $1`, [weekStart])
await db.query(`insert into public.weekly_challenges values ($1, 'messages_15', 1), ($1, 'play_5h', 2), ($1, 'friends_2', 3)`, [weekStart])
week = await as(A, `select * from public.my_challenges()`)
const live = week.find((c) => c.challenge_id === 'messages_15')
check('progression en temps réel, plafonnée à l’objectif', live.progress === 15 && live.completed_at === null, JSON.stringify(live))
r = await sync(A)
check('défi réussi et trophée « Défi relevé » dans la même évaluation', ids(r.challenges).includes('messages_15') && ids(r.unlocked).includes('first_challenge'), JSON.stringify(r))
check('défi : XP une seule fois', (await db.query(`select count(*)::int n from public.xp_ledger where user_id = $1 and source like 'challenge:%messages_15'`, [A])).rows[0].n === 1)
r = await sync(A)
check('défi déjà réussi : rien de plus', !ids(r.challenges).includes('messages_15'))
const playing = (await as(A, `select * from public.my_challenges()`)).find((c) => c.challenge_id === 'play_5h')
check('défi de temps de jeu en minutes', playing.unit === 'minutes' && playing.progress > 0 && playing.progress <= 300, JSON.stringify(playing))
// Semaine passée : historique.
await db.query(`insert into public.weekly_challenges values ($1::date - 7, 'days_2', 1)`, [weekStart])
await db.query(`insert into public.challenge_progress (user_id, week_start, challenge_id, progress, completed_at) values ($1, $2::date - 7, 'days_2', 2, now() - interval '8 days')`, [A, weekStart])
const history = await as(A, `select * from public.challenge_history()`)
check('historique des défis passés seulement', history.length === 1 && history[0].challenge_id === 'days_2')
check('historique d’un autre joueur invisible', (await as(B, `select * from public.challenge_history()`)).length === 0)

/* ---------- Récompenses ---------- */
const before = await as(A, `select public.trophy_profile($1) p`, [A])
check('crédits égaux aux XP au départ', before[0].p.credits === before[0].p.xp)
check('crédits insuffisants', (await fails(B, `select public.buy_cosmetic('badge_star')`, [], 'level_too_low')) === true || (await fails(B, `select public.buy_cosmetic('badge_star')`, [], 'not_enough_credits')) === true)
check('objet non vendu', (await fails(A, `select public.buy_cosmetic('frame_gold')`, [], 'not_for_sale')) === true)
check('niveau trop bas', (await fails(A, `select public.buy_cosmetic('frame_neon')`, [], 'level_too_low')) === true)
check('objet inconnu', (await fails(A, `select public.buy_cosmetic('nope')`, [], 'unknown_item')) === true)
const levelBefore = before[0].p.level
const balance = Number((await as(A, `select public.buy_cosmetic('badge_pad') b`))[0].b)
check('achat : solde diminué du prix', balance === before[0].p.credits - 300, String(balance))
check('achat en double refusé', (await fails(A, `select public.buy_cosmetic('badge_pad')`, [], 'already_owned')) === true)
const after = (await as(A, `select public.trophy_profile($1) p`, [A]))[0].p
check('dépenser ne fait pas perdre de niveau', after.level === levelBefore && after.xp === before[0].p.xp)
check('porter un objet non possédé refusé', (await fails(A, `select public.equip_cosmetic('frame', 'frame_neon')`, [], 'not_owned')) === true)
check('emplacement inconnu refusé', (await fails(A, `select public.equip_cosmetic('hat', 'badge_pad')`, [], 'invalid_slot')) === true)
check('objet dans le mauvais emplacement refusé', (await fails(A, `select public.equip_cosmetic('title', 'badge_pad')`, [], 'not_owned')) === true)
await as(A, `select public.equip_cosmetic('badge', 'badge_pad')`)
r = await sync(A)
check('Signature après avoir porté un objet', ids(r.unlocked).includes('stylish'), JSON.stringify(ids(r.unlocked)))
let shop = await as(A, `select * from public.cosmetic_catalog()`)
check('catalogue : possédé et porté', shop.find((i) => i.id === 'badge_pad').owned && shop.find((i) => i.id === 'badge_pad').equipped && !shop.find((i) => i.id === 'badge_star').equipped)
await as(A, `select public.equip_cosmetic('badge', null)`)
shop = await as(A, `select * from public.cosmetic_catalog()`)
check('objet retiré', !shop.find((i) => i.id === 'badge_pad').equipped)
// Niveau atteint : récompense de niveau gagnée et annoncée.
await db.query(`insert into public.xp_ledger (user_id, source, kind, amount, reason) values ($1, 'test:bonus', 'daily', 2000, 'test')`, [A])
r = await sync(A)
check('récompense de niveau annoncée (Pourpre, niveau 5)', ids(r.rewards).includes('color_violet'), JSON.stringify(r.rewards))
check('montée de niveau signalée (XP gagnées hors évaluation comprises)', r.level > r.level_before, JSON.stringify([r.level_before, r.level]))

/* ---------- Confidentialité ---------- */
let seen = (await as(B, `select public.trophy_profile($1) p`, [A]))[0].p
check('ami : trophées visibles (par défaut)', seen.visible === true && seen.trophies > 0 && seen.credits === null && seen.unlocked.length === seen.trophies)
seen = (await as(C, `select public.trophy_profile($1) p`, [A]))[0].p
check('non-ami : trophées masqués (par défaut)', seen.visible === false && seen.xp === undefined)
let flair = await as(C, `select * from public.player_flair($1)`, [[A, B]])
check('niveau et badge masqués aux non-amis', flair.length === 0)
await as(A, `select public.update_trophy_settings('public', true)`)
seen = (await as(C, `select public.trophy_profile($1) p`, [A]))[0].p
check('public : visibles de tous', seen.visible === true)
flair = await as(C, `select * from public.player_flair($1)`, [[A]])
check('niveau visible de tous une fois public', flair.length === 1 && flair[0].level === r.level)
await db.query(`update public.privacy_settings set profile = 'friends' where user_id = $1`, [A])
seen = (await as(C, `select public.trophy_profile($1) p`, [A]))[0].p
check('accès au profil réservé aux amis : plafonne les trophées', seen.visible === false)
await db.query(`update public.privacy_settings set profile = 'public' where user_id = $1`, [A])
await as(A, `select public.update_trophy_settings('private', true)`)
seen = (await as(B, `select public.trophy_profile($1) p`, [A]))[0].p
check('moi seul : même les amis ne voient rien', seen.visible === false)
check('moi seul : retiré du classement général', (await as(A, `select * from public.my_trophy_settings()`))[0].global_leaderboard === false)
await as(A, `select public.update_trophy_settings('friends', false)`)
await as(A, `select public.block_user($1)`, [C])
check('bloqué : profil trophées introuvable', (await as(C, `select public.trophy_profile($1) p`, [A]))[0].p === null)
check('réglage invalide refusé', (await fails(A, `select public.update_trophy_settings('tous', false)`, [], 'invalid_visibility')) === true)

/* ---------- Classements ---------- */
await sync(B)
let board = await as(A, `select * from public.trophy_leaderboard('friends', 'all')`)
check('classement des amis : soi et ses amis', board.length === 2 && board[0].username === 'Alice' && board[0].is_me && board[1].username === 'Bob_42', JSON.stringify(board.map((row) => row.username)))
check('classement : rang par XP', Number(board[0].xp) >= Number(board[1].xp))
board = await as(B, `select * from public.trophy_leaderboard('friends', 'week')`)
check('XP de la semaine', board.every((row) => Number(row.period_xp) <= Number(row.xp)))
await as(C, `select public.update_trophy_settings('public', true)`)
board = await as(B, `select * from public.trophy_leaderboard('global', 'month')`)
check('classement général : inscrits seulement (et soi)', board.map((row) => row.username).sort().join() === 'Bob_42,Charlie', JSON.stringify(board.map((row) => row.username)))
board = await as(A, `select * from public.trophy_leaderboard('global', 'all')`)
check('classement général : joueur bloqué absent', !board.some((row) => row.username === 'Charlie'))
check('période invalide refusée', (await fails(A, `select * from public.trophy_leaderboard('friends', 'year')`, [], 'invalid_period')) === true)

/* ---------- Évolutivité ---------- */
await db.query(`insert into public.trophy_definitions (id, category, rarity, name, description, icon, xp, metric, threshold, sort) values ('new_one', 'social', 'bronze', 'Nouveau', 'Ajouté plus tard.', 'sparkle', 10, 'friends', 1, 999)`)
r = await sync(B)
check('trophée ajouté sans nouvelle fonction : débloqué', ids(r.unlocked).includes('new_one'), JSON.stringify(ids(r.unlocked)))
await db.query(`insert into public.trophy_definitions (id, category, rarity, name, description, icon, xp, metric, threshold, sort) values ('unknown_metric', 'social', 'bronze', 'Inconnu', 'Mesure inconnue.', 'x', 10, 'does_not_exist', 1, 1000)`)
r = await sync(B)
check('mesure inconnue : jamais débloqué, pas d’erreur', !ids(r.unlocked).includes('unknown_metric'))
await db.query(`update public.trophy_definitions set active = false where id in ('new_one', 'unknown_metric')`)
check('trophée retiré : absent du catalogue', !(await as(B, `select id from public.trophy_catalog()`)).some((row) => row.id === 'new_one'))

console.log(failures ? `\n${failures} échec(s)` : '\nTous les tests des trophées passent.')
process.exit(failures ? 1 : 0)
