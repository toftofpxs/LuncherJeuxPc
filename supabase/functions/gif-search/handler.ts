// Logique de la fonction Edge « gif-search » (testée par
// supabase/tests/gif-search.test.mjs) : recherche et tendances GIPHY pour le
// sélecteur de GIF des discussions.
//
// - La clé GIPHY n'est connue que du serveur ; l'application reçoit une liste
//   réduite (identifiant, titre, dimensions, aperçu) et jamais la clé.
// - Réservé aux joueurs connectés ; 40 requêtes par minute et par joueur.
// - Classement « pg-13 », pas de clips (vidéos avec son).
// - Seules des adresses https de media*.giphy.com sont renvoyées.

export type GifItem = {
  id: string
  title: string
  width: number
  height: number
  preview: { url: string; width: number; height: number }
}

export type GifPage = { items: GifItem[]; next: number | null }

type Deps = {
  apiKey: string
  /** Identifiant du joueur connecté (jeton vérifié), ou null. */
  userOf: (token: string) => Promise<string | null>
  fetch: typeof fetch
  now?: () => number
}

export const PAGE_SIZE = 24
export const QUERY_MAX = 50
export const OFFSET_MAX = 499
export const RATE_PER_MINUTE = 40

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

const ID = /^[A-Za-z0-9]{4,40}$/
const MEDIA_URL = /^https:\/\/media[0-9]?\.giphy\.com\/media\/[A-Za-z0-9/._-]+$/

/** Caractères de contrôle remplacés (titres, recherche). */
const withoutControls = (text: string, by = '') => [...text].map((char) => (char < ' ' || char === '\u007f' ? by : char)).join('')

const dimension = (value: unknown) => {
  const n = Number(value)
  return Number.isInteger(n) && n >= 1 && n <= 4000 ? n : null
}

/** Adresse GIPHY sûre (https, media*.giphy.com), sans paramètres de suivi. */
export function cleanMediaUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }
  const bare = `${url.protocol}//${url.host}${url.pathname}`
  return MEDIA_URL.test(bare) ? bare : null
}

/** Réponse GIPHY → éléments affichables (les entrées incomplètes sont ignorées). */
export function toItems(data: unknown): GifItem[] {
  if (!Array.isArray(data)) return []
  const out: GifItem[] = []
  for (const raw of data) {
    const gif = raw as Record<string, any>
    if (typeof gif?.id !== 'string' || !ID.test(gif.id)) continue
    const original = gif.images?.original
    const small = gif.images?.fixed_width ?? gif.images?.fixed_width_downsampled
    const width = dimension(original?.width)
    const height = dimension(original?.height)
    const previewUrl = cleanMediaUrl(small?.webp) ?? cleanMediaUrl(small?.url)
    const previewWidth = dimension(small?.width)
    const previewHeight = dimension(small?.height)
    if (!width || !height || !previewUrl || !previewWidth || !previewHeight) continue
    const title = typeof gif.title === 'string' ? withoutControls(gif.title).trim().slice(0, 120) : ''
    out.push({ id: gif.id, title, width, height, preview: { url: previewUrl, width: previewWidth, height: previewHeight } })
  }
  return out
}

export function createHandler(deps: Deps) {
  const now = deps.now ?? Date.now
  const hits = new Map<string, number[]>()

  const limited = (user: string) => {
    const t = now()
    const recent = (hits.get(user) ?? []).filter((at) => t - at < 60_000)
    if (recent.length >= RATE_PER_MINUTE) {
      hits.set(user, recent)
      return true
    }
    recent.push(t)
    hits.set(user, recent)
    // Mémoire bornée : les joueurs inactifs sont oubliés.
    if (hits.size > 5000) for (const [key, list] of hits) if (list.every((at) => t - at >= 60_000)) hits.delete(key)
    return false
  }

  return async (request: Request): Promise<Response> => {
    if (request.method === 'OPTIONS') return new Response('ok', { headers: CORS })
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)
    if (!deps.apiKey) return json({ error: 'gif_not_configured' }, 503)

    const token = (request.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
    const user = token ? await deps.userOf(token).catch(() => null) : null
    if (!user) return json({ error: 'not_authenticated' }, 401)
    if (limited(user)) return json({ error: 'too_fast' }, 429)

    let body: Record<string, unknown> = {}
    try {
      body = (await request.json()) ?? {}
    } catch {
      return json({ error: 'invalid_request' }, 400)
    }
    const query = typeof body.query === 'string' ? withoutControls(body.query, ' ').trim().slice(0, QUERY_MAX) : ''
    const offset = Number.isInteger(body.offset) ? Math.min(Math.max(Number(body.offset), 0), OFFSET_MAX) : 0

    const url = new URL(query ? 'https://api.giphy.com/v1/gifs/search' : 'https://api.giphy.com/v1/gifs/trending')
    url.searchParams.set('api_key', deps.apiKey)
    url.searchParams.set('limit', String(PAGE_SIZE))
    url.searchParams.set('offset', String(offset))
    url.searchParams.set('rating', 'pg-13')
    url.searchParams.set('bundle', 'messaging_non_clips')
    if (query) {
      url.searchParams.set('q', query)
      url.searchParams.set('lang', 'fr')
    }

    let payload: Record<string, any>
    try {
      const response = await deps.fetch(url, { signal: AbortSignal.timeout(8000) })
      if (response.status === 429) return json({ error: 'gif_busy' }, 503)
      if (!response.ok) return json({ error: 'gif_unreachable' }, 502)
      payload = await response.json()
    } catch {
      return json({ error: 'gif_unreachable' }, 502)
    }

    const items = toItems(payload?.data)
    const count = Number(payload?.pagination?.count) || 0
    const total = Number(payload?.pagination?.total_count) || 0
    const following = offset + count
    const next = count > 0 && following <= OFFSET_MAX && (total === 0 || following < total) ? following : null
    return json({ items, next } satisfies GifPage)
  }
}
