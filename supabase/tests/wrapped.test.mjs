// npm run test:db — teste la migration de Gaming Wrapped (bilans mensuels par compte et par PC) sur un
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
const PC1 = '11111111-1111-4111-8111-111111111111'
const PC2 = '22222222-2222-4222-8222-222222222222'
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
const report = (period, minutes, extra = {}) => ({ period, data: { v: 1, minutes, games: { 'steam:1': { t: 'Jeu', m: minutes } }, ...extra } })
const save = (user, device, reports) => as(user, `select public.save_wrapped($1, $2::jsonb) n`, [device, JSON.stringify(reports)])

await signup(A, 'Alice')
await signup(B, 'Bob_42')

/* ---------- Dépôt ---------- */
check('dépôt de deux mois', (await save(A, PC1, [report('2026-11', 600), report('2026-12', 120)]))[0].n === 2)
check('un second PC', (await save(A, PC2, [report('2026-12', 45)]))[0].n === 1)
await save(A, PC1, [report('2026-12', 180)])
const mine = await as(A, `select device, period, (data->>'minutes')::int m from public.my_wrapped()`)
check('trois bilans, mois remplacé', mine.length === 3 && mine.find((r) => r.device === PC1 && r.period === '2026-12')?.m === 180, JSON.stringify(mine))
check('les bilans d’un autre compte restent invisibles', (await as(B, `select * from public.my_wrapped()`)).length === 0)

/* ---------- Bornes ---------- */
check('mois invalide refusé', (await fails(A, `select public.save_wrapped($1, $2::jsonb)`, [PC1, JSON.stringify([report('2026-13', 10)])], 'invalid_period')) === true)
check('mois futur refusé', (await fails(A, `select public.save_wrapped($1, $2::jsonb)`, [PC1, JSON.stringify([report('2099-01', 10)])], 'invalid_period')) === true)
check('version inconnue refusée', (await fails(A, `select public.save_wrapped($1, $2::jsonb)`, [PC1, JSON.stringify([{ period: '2026-10', data: { v: 2, minutes: 1, games: {} } }])], 'invalid_wrapped')) === true)
check('plus que la durée d’un mois refusé', (await fails(A, `select public.save_wrapped($1, $2::jsonb)`, [PC1, JSON.stringify([report('2026-10', 50000)])], 'invalid_wrapped')) === true)
check('minutes négatives refusées', (await fails(A, `select public.save_wrapped($1, $2::jsonb)`, [PC1, JSON.stringify([report('2026-10', -5)])], 'invalid_wrapped')) === true)
check('pas un tableau : refusé', (await fails(A, `select public.save_wrapped($1, $2::jsonb)`, [PC1, '{"period":"2026-10"}'], 'invalid_wrapped')) === true)
check('trop gros : refusé', (await fails(A, `select public.save_wrapped($1, $2::jsonb)`, [PC1, JSON.stringify([report('2026-10', 1, { pad: 'x'.repeat(200000) })])], 'invalid_wrapped')) === true)
const many = Array.from({ length: 37 }, (_, i) => report(`20${23 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`, 1))
check('plus de 36 mois d’un coup : refusé', (await fails(A, `select public.save_wrapped($1, $2::jsonb)`, [PC1, JSON.stringify(many)], 'too_many_wrapped')) === true)
for (let index = 0; index < 7; index++) await save(B, `33333333-3333-4333-8333-00000000000${index}`, [report('2026-12', 1)])
check('8 PC au plus', (await save(B, '44444444-4444-4444-8444-444444444444', [report('2026-12', 1)]))[0].n === 1)
check('9e PC refusé', (await fails(B, `select public.save_wrapped($1, $2::jsonb)`, ['55555555-5555-4555-8555-555555555555', JSON.stringify([report('2026-12', 1)])], 'too_many_devices')) === true)
check('sans compte : refusé', (await fails('', `select public.save_wrapped($1, $2::jsonb)`, [PC1, '[]'], 'not_authenticated')) === true)

/* ---------- Confidentialité ---------- */
check('table illisible directement', (await fails(A, `select * from public.wrapped_reports`, [], 'permission denied')) === true)
check('table non modifiable directement', (await fails(A, `insert into public.wrapped_reports (user_id, device, period, data) values ($1, $2, '2026-12', '{}')`, [A, PC1], 'permission denied')) === true)

/* ---------- Effacement ---------- */
check('effacement d’un PC', (await as(A, `select public.clear_wrapped($1) n`, [PC2]))[0].n === 1)
check('effacement complet', (await as(A, `select public.clear_wrapped() n`))[0].n === 2)
check('plus rien', (await as(A, `select * from public.my_wrapped()`)).length === 0)
check('les bilans de Bob sont intacts', (await as(B, `select * from public.my_wrapped()`)).length === 8)

if (failures) {
  console.log(`\n${failures} test(s) en échec.`)
  process.exit(1)
}
console.log('\nTous les tests de Gaming Wrapped passent.')
