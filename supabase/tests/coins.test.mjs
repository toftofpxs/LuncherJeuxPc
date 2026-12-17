// npm run test:db — teste les GH Coins (gains, achats, inventaire, équipement, événements, confidentialité) sur
// un PostgreSQL réel (PGlite), après toutes les migrations, avec les mêmes substituts de Supabase que hub.test.mjs.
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
async function sync(user) {
  await db.query(`update public.player_progress set synced_at = synced_at - interval '1 minute' where user_id = $1`, [user])
  return (await as(user, `select public.sync_trophies() r`))[0].r
}
const wallet = async (user) => (await as(user, `select public.my_wallet() w`))[0].w
const balance = async (user) => Number((await wallet(user)).balance)
const ledger = async (user) => (await db.query(`select * from public.coin_ledger where user_id = $1 order by id`, [user])).rows
const owns = async (user, item) => (await db.query(`select 1 from public.player_cosmetics where user_id = $1 and item_id = $2`, [user, item])).rows.length === 1
const catalogOf = async (user) => await as(user, `select * from public.store_catalog()`)
const give = (user, source, amount) => db.query(`select public.grant_coins($1, $2, $3, 'special', 'Test')`, [user, source, amount])

await signup(A, 'Alice')
await signup(B, 'Bob_42')
await signup(C, 'Charlie')
await db.exec(`update public.profiles set created_at = now() - interval '30 days'`)
// Campagnes livrées désactivées : les tests créent les leurs, datées par rapport à maintenant.
await db.exec(`update public.reward_campaigns set active = false`)
// Défi de la semaine hors d'atteinte (pas de gain parasite).
const weekStart = (await as(A, `select week_start from public.my_challenges() limit 1`))[0].week_start
await db.query(`delete from public.weekly_challenges where week_start = $1`, [weekStart])
await db.query(`insert into public.weekly_challenges values ($1, 'play_12h', 1)`, [weekStart])

/* ---------- Sécurité : aucune écriture ni lecture directe ---------- */
check('portefeuilles illisibles directement', (await fails(A, `select * from public.coin_wallets`, [], 'permission denied')) === true)
check('registre illisible directement', (await fails(A, `select * from public.coin_ledger`, [], 'permission denied')) === true)
check('solde non modifiable par le client', (await fails(A, `update public.coin_wallets set balance = 999999`, [], 'permission denied')) === true)
check('registre non modifiable par le client', (await fails(A, `insert into public.coin_ledger (user_id, source, kind, amount, balance_after, reason) values ($1, 'x:1', 'special', 5000, 5000, 'triche')`, [A], 'permission denied')) === true)
check('grant_coins réservé au serveur', (await fails(A, `select public.grant_coins($1, 'x:2', 5000, 'special', 'triche')`, [A], 'permission denied')) === true)
check('inventaire non modifiable par le client', (await fails(A, `insert into public.player_cosmetics (user_id, item_id) values ($1, 'title_mythic')`, [A], 'permission denied')) === true)
check('équipement non modifiable directement', (await fails(A, `update public.cosmetic_loadout set banner = 'banner_pantheon'`, [], 'permission denied')) === true)
check('ancienne fonction des crédits supprimée', (await db.query(`select 1 from pg_proc where proname = 'credits_of'`)).rows.length === 0)
let negative = ''
try {
  await db.query(`insert into public.coin_wallets (user_id, balance, earned, spent) values ($1, -1, 0, 1)`, [C])
} catch (error) {
  negative = error.message
}
check('solde négatif impossible, même côté serveur', negative.includes('check'), negative)

/* ---------- Trophées ---------- */
const amounts = (await db.query(`select public.trophy_coins('bronze') b, public.trophy_coins('silver') s, public.trophy_coins('gold') g, public.trophy_coins('platinum') p, public.trophy_coins('legendary') l`)).rows[0]
check('barème : 10 / 25 / 50 / 100 / 250', amounts.b === 10 && amounts.s === 25 && amounts.g === 50 && amounts.p === 100 && amounts.l === 250, JSON.stringify(amounts))
let r = await sync(A)
const welcome = r.unlocked.find((item) => item.id === 'welcome')
check('trophée bronze : +10 GH Coins annoncés', welcome?.coins === 10 && r.coins_gained === 10 && r.coins_balance === 10, JSON.stringify(r.coins))
check('solde égal au registre', (await balance(A)) === 10 && (await ledger(A)).length === 1 && Number((await ledger(A))[0].balance_after) === 10)
check('XP inchangée par les GH Coins (25 XP)', r.xp_gained === 25)
r = await sync(A)
check('récompense de trophée versée une seule fois', r.coins_gained === 0 && (await balance(A)) === 10 && (await ledger(A)).length === 1)

// Trophée obtenu avant les GH Coins : rattrapé une fois.
await db.query(`insert into public.player_trophies (user_id, trophy_id) values ($1, 'explorer')`, [A])
r = await sync(A)
check('rattrapage d’un trophée argent obtenu avant les GH Coins (+25)', r.coins.some((item) => item.retro && item.amount === 25) && (await balance(A)) === 35, JSON.stringify(r.coins))
r = await sync(A)
check('rattrapage non répété', r.coins_gained === 0 && (await balance(A)) === 35)

// Trophée légendaire.
await db.query(`insert into public.xp_ledger (user_id, source, kind, amount, reason) select $1, 'test:legend:' || g, 'daily', 5000, 'test' from generate_series(1, 30) g`, [A])
r = await sync(A)
const legend = r.unlocked.find((item) => item.id === 'living_legend')
check('trophée légendaire : +250 GH Coins', legend?.rarity === 'legendary' && legend?.coins === 250, JSON.stringify(legend))
const platinum = r.unlocked.find((item) => item.rarity === 'platinum')
check('trophée platine : +100 GH Coins', !platinum || platinum.coins === 100, JSON.stringify(platinum))
const profile = (await as(A, `select public.trophy_profile($1) p`, [A]))[0].p
check('profil : solde et trophées légendaires comptés', profile.coins === (await balance(A)) && profile.by_rarity.legendary === 1, JSON.stringify(profile.by_rarity))
check('Platine Gaming Hub ne demande pas les trophées légendaires', (await db.query(`select public.trophy_metric($1, 'hub_completion') v`, [B])).rows[0].v === 0)

/* ---------- Défis hebdomadaires ---------- */
await as(A, `select public.send_friend_request($1)`, [B])
await as(B, `select public.respond_friend_request($1, true)`, [(await as(B, `select * from public.my_requests()`))[0].id])
await db.query(`delete from public.weekly_challenges where week_start = $1`, [weekStart])
await db.query(`insert into public.weekly_challenges values ($1, 'messages_15', 1)`, [weekStart])
await as(A, `select public.send_message($1, 'salut')`, [B])
const direct = (await db.query(`select conversation_id from public.chat_messages where sender = $1 limit 1`, [A])).rows[0].conversation_id
await db.query(`insert into public.chat_messages (conversation_id, sender, kind, body) select $1, $2, 'text', 'm' || g from generate_series(1, 20) g`, [direct, A])
const before = await balance(A)
r = await sync(A)
const challenge = r.challenges.find((item) => item.id === 'messages_15')
check('défi facile réussi : +15 GH Coins', challenge?.coins === 15 && r.coins.some((item) => item.kind === 'challenge' && item.amount === 15), JSON.stringify(r.challenges))
const week = (await as(A, `select * from public.my_challenges()`))[0]
check('défis de la semaine : GH Coins affichés', week.coins === 15, JSON.stringify(week))
r = await sync(A)
check('défi : GH Coins une seule fois', r.coins.every((item) => item.kind !== 'challenge') && (await ledger(A)).filter((row) => row.kind === 'challenge').length === 1)
check('trophées du même passage aussi payés', (await balance(A)) > before + 15)
// Défi d'une semaine passée (avant les GH Coins) : rattrapé.
await db.query(`insert into public.weekly_challenges values ($1::date - 7, 'play_5h', 1)`, [weekStart])
await db.query(`insert into public.challenge_progress (user_id, week_start, challenge_id, progress, completed_at) values ($1, $2::date - 7, 'play_5h', 300, now() - interval '8 days')`, [A, weekStart])
r = await sync(A)
check('défi passé rattrapé (+35)', r.coins.some((item) => item.kind === 'challenge' && item.amount === 35 && item.retro), JSON.stringify(r.coins))

/* ---------- Saisons, événements, communauté, spéciales ---------- */
await db.exec(`
  insert into public.reward_campaigns (id, kind, name, description, icon, coins, metric, threshold, unit, community_target, reward_item, starts_at, ends_at) values
    ('t_special',  'special',   'Cadeau test',      'Test.', 'sparkle',  100, null,           1, 'count',   null, null,            now() - interval '1 day',  now() + interval '1 day'),
    ('t_event',    'event',     'Événement test',   'Test.', 'calendar', 80,  'launches',     1, 'count',   null, 'title_festive', now() - interval '1 day',  now() + interval '1 day'),
    ('t_season',   'season',    'Saison test',      'Test.', 'hourglass',60,  'launches',     3, 'count',   null, null,            now() - interval '1 day',  now() + interval '9 days'),
    ('t_commu',    'community', 'Communauté test',  'Test.', 'crowd',    70,  'launches',     1, 'count',   3,    null,            now() - interval '1 day',  now() + interval '1 day'),
    ('t_future',   'special',   'Bientôt',          'Test.', 'sparkle',  500, null,           1, 'count',   null, null,            now() + interval '2 days', now() + interval '9 days'),
    ('t_over',     'event',     'Terminé',          'Test.', 'sparkle',  500, 'account',      1, 'count',   null, null,            now() - interval '40 days', now() - interval '20 days');
`)
await as(A, `select public.track_game_launch('steam:730')`)
r = await sync(A)
const kinds = r.coins.map((item) => item.kind).filter((kind) => kind !== 'trophy').sort().join()
check('spéciale et événement versés ; saison (3 lancements) et communauté (3 au total) pas encore', kinds === 'event,special', kinds)
check('récompense d’événement : objet ajouté à l’inventaire et annoncé', (await owns(A, 'title_festive')) && r.rewards.some((item) => item.id === 'title_festive'))
check('campagne à venir ou terminée depuis plus de 14 jours : rien', !r.coins.some((item) => item.amount === 500))
await as(B, `select public.track_game_launch('steam:570')`)
await as(C, `select public.track_game_launch('epic:fortnite')`)
r = await sync(B)
check('objectif communautaire atteint : contributeur récompensé', r.coins.some((item) => item.kind === 'community' && item.amount === 70), JSON.stringify(r.coins))
r = await sync(A)
check('objectif communautaire : chacun une fois', r.coins.filter((item) => item.kind === 'community').length === 1)
r = await sync(A)
check('campagnes versées une seule fois', r.coins_gained === 0, JSON.stringify(r.coins))
let campaigns = await as(A, `select * from public.coin_campaigns()`)
const season = campaigns.find((item) => item.id === 't_season')
check('progression d’une saison', season.progress === 1 && season.threshold === 3 && season.claimed_at === null, JSON.stringify(season))
check('objectif communautaire : progression collective', Number(campaigns.find((item) => item.id === 't_commu').community_progress) === 3)
check('campagnes : réclamées datées, à venir listées, anciennes masquées', !!campaigns.find((item) => item.id === 't_special').claimed_at && campaigns.some((item) => item.id === 't_future') && !campaigns.some((item) => item.id === 't_over'))

/* ---------- Achats ---------- */
await give(A, 'test:grant', 4000)
let coins = await balance(A)
const xpBefore = Number((await db.query(`select public.xp_total($1) x`, [A])).rows[0].x)
const left = Number((await as(A, `select public.buy_cosmetic('banner_nebula') b`))[0].b)
check('achat : solde débité du prix (900)', left === coins - 900 && (await balance(A)) === left, `${coins} → ${left}`)
const purchase = (await ledger(A)).at(-1)
check('achat inscrit au registre (montant négatif, solde après)', purchase.kind === 'purchase' && purchase.amount === -900 && Number(purchase.balance_after) === left && purchase.item_id === 'banner_nebula')
check('achat : objet dans l’inventaire, daté', (await catalogOf(A)).some((item) => item.id === 'banner_nebula' && item.owned && item.acquired_at && item.paid === 900))
check('achat : XP et niveau inchangés', Number((await db.query(`select public.xp_total($1) x`, [A])).rows[0].x) === xpBefore)
check('double achat refusé', (await fails(A, `select public.buy_cosmetic('banner_nebula')`, [], 'already_owned')) === true && (await balance(A)) === left)
check('solde insuffisant refusé', (await fails(B, `select public.buy_cosmetic('theme_neon')`, [], 'not_enough_coins')) === true)
check('solde insuffisant : rien acheté, rien débité', !(await owns(B, 'theme_neon')) && (await ledger(B)).every((row) => row.kind !== 'purchase'))
check('objet d’événement non vendu', (await fails(A, `select public.buy_cosmetic('title_festive')`, [], 'not_for_sale')) === true)
check('objet de collection à venir non vendu', (await fails(A, `select public.buy_cosmetic('badge_bat')`, [], 'not_available')) === true)
check('niveau insuffisant pour un objet légendaire', (await fails(B, `select public.buy_cosmetic('title_mythic')`, [], 'level_too_low')) === true)
// Atomicité : une écriture qui échoue en fin d'achat annule tout.
await db.query(`insert into public.coin_ledger (user_id, source, kind, amount, balance_after, reason) values ($1, 'purchase:badge_star', 'special', 1, 1, 'collision')`, [A])
coins = await balance(A)
const collision = await fails(A, `select public.buy_cosmetic('badge_star')`, [], 'duplicate key')
check('achat interrompu : ni objet ni débit', collision === true && !(await owns(A, 'badge_star')) && (await balance(A)) === coins, String(collision))
await db.query(`delete from public.coin_ledger where user_id = $1 and source = 'purchase:badge_star'`, [A])
r = await sync(A)
check('trophée « Première emplette » après un achat', r.unlocked.some((item) => item.id === 'first_purchase'), JSON.stringify(r.unlocked.map((item) => item.id)))

// Fenêtre de vente terminée et objet retiré : conservé par son propriétaire.
await as(A, `select public.buy_cosmetic('frame_frost')`)
await db.query(`update public.cosmetic_items set available_from = now() - interval '60 days', available_until = now() - interval '1 day' where id = 'frame_frost'`)
check('fin de vente : plus achetable', (await fails(B, `select public.buy_cosmetic('frame_frost')`, [], 'not_available')) === true)
await db.query(`update public.cosmetic_items set active = false where id = 'frame_frost'`)
const retired = (await catalogOf(A)).find((item) => item.id === 'frame_frost')
check('objet retiré : toujours dans l’inventaire de son propriétaire', retired?.owned === true && retired.on_sale === false)
check('objet retiré : absent du catalogue des autres', !(await catalogOf(B)).some((item) => item.id === 'frame_frost'))
await as(A, `select public.equip_cosmetic('frame', 'frame_frost')`)
check('objet retiré : toujours portable', (await catalogOf(A)).find((item) => item.id === 'frame_frost').equipped)
let deleteError = ''
try {
  await db.query(`delete from public.cosmetic_items where id = 'frame_frost'`)
} catch (error) {
  deleteError = error.message
}
check('suppression d’un objet possédé impossible', deleteError.includes('foreign key'), deleteError)

/* ---------- Équipement ---------- */
await as(A, `select public.buy_cosmetic('avatar_astronaut')`)
await as(A, `select public.buy_cosmetic('theme_deep_space')`)
const trophies = (await db.query(`select trophy_id from public.player_trophies where user_id = $1 order by trophy_id limit 3`, [A])).rows.map((row) => row.trophy_id)
let saved = (await as(A, `select public.save_loadout($1) l`, [JSON.stringify({ banner: 'banner_nebula', avatar: 'avatar_astronaut', theme: 'theme_deep_space', featured: trophies })]))[0].l
check('personnalisation enregistrée en une fois', saved.banner === 'banner_nebula' && saved.avatar === 'avatar_astronaut' && saved.theme === 'theme_deep_space' && saved.featured.join() === trophies.join(), JSON.stringify(saved))
check('objet non possédé : tout est refusé', (await fails(A, `select public.save_loadout($1)`, [JSON.stringify({ banner: null, theme: 'theme_neon' })], 'not_owned')) === true)
check('… et rien n’a changé', (await as(A, `select public.save_loadout('{}') l`))[0].l.banner === 'banner_nebula')
check('objet dans le mauvais emplacement refusé', (await fails(A, `select public.save_loadout($1)`, [JSON.stringify({ banner: 'avatar_astronaut' })], 'not_owned')) === true)
check('emplacement inconnu refusé', (await fails(A, `select public.save_loadout($1)`, [JSON.stringify({ hat: null })], 'invalid_slot')) === true)
check('4 trophées mis en avant : refusé', (await fails(A, `select public.save_loadout($1)`, [JSON.stringify({ featured: ['welcome', 'explorer', 'living_legend', 'first_purchase'] })], 'too_many_featured')) === true)
check('trophée non obtenu mis en avant : refusé', (await fails(A, `select public.save_loadout($1)`, [JSON.stringify({ featured: ['timeless'] })], 'trophy_not_owned')) === true)
saved = (await as(A, `select public.save_loadout($1) l`, [JSON.stringify({ banner: null, featured: ['welcome', 'welcome'] })]))[0].l
check('retirer un objet ; doublons de trophées ignorés', saved.banner === null && saved.avatar === 'avatar_astronaut' && saved.featured.join() === 'welcome', JSON.stringify(saved))
await as(A, `select public.equip_cosmetic('banner', 'banner_nebula')`)
check('nouvel emplacement via equip_cosmetic', (await catalogOf(A)).find((item) => item.id === 'banner_nebula').equipped)

/* ---------- Plusieurs sessions ---------- */
// Deux sessions du même compte lisent le même état serveur.
const [first, second] = await Promise.all([wallet(A), wallet(A)])
const rows = await ledger(A)
check('solde identique d’une session à l’autre, égal au registre', first.balance === second.balance && Number(first.balance) === rows.reduce((sum, row) => sum + row.amount, 0))
check('dernier solde du registre = solde du portefeuille', Number(rows.at(-1).balance_after) === Number(first.balance))
let chained = true
for (let i = 1; i < rows.length; i++) if (Number(rows[i].balance_after) !== Number(rows[i - 1].balance_after) + rows[i].amount) chained = false
check('chaque ligne : solde après = solde précédent + montant', chained)
check('gagné − dépensé = solde', Number(first.earned) - Number(first.spent) === Number(first.balance))

/* ---------- Historique ---------- */
const page1 = await as(A, `select * from public.coin_history(null, 3)`)
const page2 = await as(A, `select * from public.coin_history($1, 3)`, [page1.at(-1).id])
check('historique paginé, du plus récent au plus ancien', page1.length === 3 && page2.length === 3 && page1[0].id > page1[2].id && page2[0].id < page1[2].id)
check('historique : motif, montant, solde après', page1.every((row) => row.reason && row.amount !== 0 && row.balance_after !== null))
check('historique d’un autre joueur invisible', (await as(C, `select count(*)::int n from public.coin_history()`))[0].n === (await ledger(C)).length)

/* ---------- Confidentialité ---------- */
let seen = (await as(B, `select public.trophy_profile($1) p`, [A]))[0].p
check('ami : personnalisation visible, solde masqué', seen.visible && seen.loadout.avatar === 'avatar_astronaut' && seen.loadout.theme === 'theme_deep_space' && seen.coins === null)
let flair = await as(B, `select * from public.player_flair($1)`, [[A]])
check('ami : bannière, thème et trophées mis en avant visibles', flair.length === 1 && flair[0].loadout.banner === 'banner_nebula' && flair[0].loadout.featured.join() === 'welcome')
flair = await as(C, `select * from public.player_flair($1)`, [[A]])
check('non-ami : personnalisation masquée (trophées « amis » par défaut)', flair.length === 0)
await as(A, `select public.update_trophy_settings('public', false)`)
flair = await as(C, `select * from public.player_flair($1)`, [[A]])
check('profil public : personnalisation visible de tous', flair.length === 1 && flair[0].loadout.avatar === 'avatar_astronaut')
await as(A, `select public.update_trophy_settings('private', false)`)
flair = await as(B, `select * from public.player_flair($1)`, [[A]])
check('« moi seul » : même les amis ne voient rien', flair.length === 0)
check('inventaire : propre à chaque compte', !(await catalogOf(B)).some((item) => item.id === 'banner_nebula' && item.owned))

/* ---------- Collections ---------- */
const collections = await as(A, `select * from public.store_collections()`)
const space = collections.find((item) => item.id === 'space')
check('collections : objets et objets possédés', space.items > 3 && space.owned >= 3, JSON.stringify(space))
check('collection temporaire datée', !!collections.find((item) => item.id === 'winter').ends_at)

/* ---------- Anonyme ---------- */
let anonError = ''
try {
  await db.transaction(async (tx) => {
    await tx.exec('set local role anon')
    await tx.query('select public.buy_cosmetic($1)', ['badge_pad'])
  })
} catch (error) {
  anonError = error.message
}
check('visiteur refusé', anonError.includes('permission denied'), anonError)

console.log(failures ? `\n${failures} échec(s)` : '\nTous les tests des GH Coins passent.')
process.exit(failures ? 1 : 0)
