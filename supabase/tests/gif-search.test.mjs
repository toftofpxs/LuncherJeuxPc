// node supabase/tests/gif-search.test.mjs — teste la fonction Edge
// « gif-search » sans réseau : GIPHY et la vérification du jeton sont
// remplacés par des substituts qui enregistrent les appels.
import { cleanMediaUrl, createHandler, OFFSET_MAX, RATE_PER_MINUTE, toItems } from '../functions/gif-search/handler.ts'

let failures = 0
const check = (name, ok, detail = '') => {
  if (ok) console.log(`ok   ${name}`)
  else {
    failures++
    console.log(`FAIL ${name} ${detail}`)
  }
}

const gif = (id, extra = {}) => ({
  id,
  title: 'Victory\u0007 dance  ',
  images: {
    original: { width: '480', height: '270', url: `https://media2.giphy.com/media/${id}/giphy.gif?cid=abc&rid=giphy.gif` },
    fixed_width: { width: '200', height: '113', url: `https://media2.giphy.com/media/${id}/200w.gif?cid=abc`, webp: `https://media2.giphy.com/media/${id}/200w.webp?cid=abc` },
  },
  ...extra,
})

const calls = []
let reply = { status: 200, body: { data: [gif('abcd1234'), gif('efgh5678')], pagination: { count: 2, total_count: 100, offset: 0 } } }
const fakeFetch = async (url) => {
  calls.push(new URL(url))
  if (reply.throws) throw new Error('network')
  return new Response(JSON.stringify(reply.body), { status: reply.status })
}
let clock = 0
const handler = createHandler({
  apiKey: 'SECRET-KEY',
  userOf: async (token) => (token === 'good' ? 'user-1' : token === 'other' ? 'user-2' : null),
  fetch: fakeFetch,
  now: () => clock,
})
const call = (body, token = 'good', method = 'POST') =>
  handler(
    new Request('https://x/functions/v1/gif-search', {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
    }),
  )

// Accès
check('non configuré : 503', (await createHandler({ apiKey: '', userOf: async () => 'u', fetch: fakeFetch })(new Request('https://x', { method: 'POST', body: '{}' }))).status === 503)
check('sans jeton : 401', (await call({}, null)).status === 401)
check('jeton refusé : 401', (await call({}, 'bad')).status === 401)
check('méthode GET refusée', (await call(null, 'good', 'GET')).status === 405)
check('corps invalide : 400', (await call('{nope', 'good')).status === 400)
check('aucun appel GIPHY sans joueur connecté', calls.length === 0)

// Tendances et recherche
let response = await call({})
let page = await response.json()
check('tendances par défaut', calls.at(-1).pathname === '/v1/gifs/trending' && response.status === 200)
check('clé envoyée à GIPHY seulement', calls.at(-1).searchParams.get('api_key') === 'SECRET-KEY' && !JSON.stringify(page).includes('SECRET'))
check('classement pg-13, sans clips', calls.at(-1).searchParams.get('rating') === 'pg-13' && calls.at(-1).searchParams.get('bundle') === 'messaging_non_clips')
check('éléments réduits', page.items.length === 2 && Object.keys(page.items[0]).sort().join() === 'height,id,preview,title,width', JSON.stringify(page.items[0]))
check('aperçu WebP sans paramètres de suivi', page.items[0].preview.url === 'https://media2.giphy.com/media/abcd1234/200w.webp')
check('titre nettoyé', page.items[0].title === 'Victory dance')
check('page suivante', page.next === 2)

await call({ query: '  gg\n wp  ', offset: 48 })
check('recherche : texte nettoyé', calls.at(-1).pathname === '/v1/gifs/search' && calls.at(-1).searchParams.get('q') === 'gg  wp' && calls.at(-1).searchParams.get('offset') === '48')
await call({ query: 'x'.repeat(200), offset: 99999 })
check('recherche : longueur et décalage bornés', calls.at(-1).searchParams.get('q').length === 50 && calls.at(-1).searchParams.get('offset') === String(OFFSET_MAX))
await call({ offset: -5 })
check('décalage négatif ramené à 0', calls.at(-1).searchParams.get('offset') === '0')

// Filtrage de la réponse
const filtered = toItems([
  gif('../evil'),
  gif('okay1234', { images: { original: { width: 480, height: 270 }, fixed_width: { width: 200, height: 113, url: 'https://evil.example/media/x.gif' } } }),
  gif('noimg123', { images: {} }),
  gif('good9999'),
  'junk',
  null,
])
check('entrées douteuses ignorées', filtered.length === 1 && filtered[0].id === 'good9999', JSON.stringify(filtered))
check('adresse http refusée', cleanMediaUrl('http://media.giphy.com/media/a/200w.webp') === null)
check('autre domaine refusé', cleanMediaUrl('https://media.giphy.com.evil.example/media/a/200w.webp') === null)
check('adresse GIPHY acceptée', cleanMediaUrl('https://media.giphy.com/media/abc/200w.webp?cid=1') === 'https://media.giphy.com/media/abc/200w.webp')
check('réponse vide tolérée', toItems(undefined).length === 0)

// Erreurs GIPHY
reply = { status: 500, body: {} }
check('GIPHY en panne : 502', (await call({})).status === 502)
reply = { status: 429, body: {} }
check('GIPHY saturé : 503', (await call({})).status === 503)
reply = { throws: true }
check('réseau coupé : 502', (await call({})).status === 502)
reply = { status: 200, body: { data: [], pagination: { count: 0, total_count: 0 } } }
check('fin des résultats', (await (await call({ query: 'zzz' })).json()).next === null)

// Limite par joueur
clock = 1_000_000
let last = 200
for (let i = 0; i < RATE_PER_MINUTE + 1; i++) last = (await call({})).status
check('40 requêtes par minute au plus', last === 429)
check('limite par joueur (un autre passe)', (await call({}, 'other')).status === 200)
clock += 61_000
check('limite levée après une minute', (await call({})).status === 200)

console.log(failures ? `\n${failures} échec(s)` : '\nTous les tests passent.')
process.exit(failures ? 1 : 0)
