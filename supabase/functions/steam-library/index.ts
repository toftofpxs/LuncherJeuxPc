// Fonction Edge « steam-library » : relève les jeux possédés sur le compte
// Steam lié du joueur connecté avec la Steam Web API officielle
// (IPlayerService / GetOwnedGames) et les enregistre dans `steam_owned`.
//
// - La clé Steam Web API reste ici (secret STEAM_WEB_API_KEY), jamais dans
//   l'application.
// - Le SteamID vient du lien du joueur (`steam_links`) ; la liste vient de
//   Steam. Rien n'est inventé : si les détails des jeux du profil Steam ne
//   sont pas publics, Steam ne renvoie rien et la liste est vidée
//   (`visible: false`).
// - Une interrogation par joueur et par heure au plus.
//
// Déploiement : voir supabase/README.md.
import { createClient } from 'npm:@supabase/supabase-js@2'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

const MIN_INTERVAL_MS = 60 * 60_000
const MAX_GAMES = 10_000

type OwnedGame = { appid?: unknown; name?: unknown; playtime_forever?: unknown; rtime_last_played?: unknown }

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)

  const steamKey = Deno.env.get('STEAM_WEB_API_KEY')
  if (!steamKey) return json({ error: 'steam_not_configured' }, 503)

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  })
  const token = (request.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
  const { data: auth } = await admin.auth.getUser(token)
  const user = auth?.user
  if (!user) return json({ error: 'not_authenticated' }, 401)

  const [{ data: link }, { data: sync }] = await Promise.all([
    admin.from('steam_links').select('steam_id').eq('user_id', user.id).maybeSingle(),
    admin.from('steam_library_sync').select('synced_at, visible, games').eq('user_id', user.id).maybeSingle(),
  ])
  if (!link) {
    // Compte délié : plus rien ne doit rester affiché comme « possédé ».
    await admin.from('steam_owned').delete().eq('user_id', user.id)
    await admin.from('steam_library_sync').delete().eq('user_id', user.id)
    return json({ linked: false })
  }
  if (sync && Date.now() - Date.parse(sync.synced_at) < MIN_INTERVAL_MS) {
    return json({ linked: true, cached: true, visible: sync.visible, games: sync.games, syncedAt: sync.synced_at })
  }

  const url = new URL('https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/')
  url.searchParams.set('key', steamKey)
  url.searchParams.set('steamid', link.steam_id)
  url.searchParams.set('include_appinfo', '1')
  url.searchParams.set('include_played_free_games', '1')
  let list: OwnedGame[] | null
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(15000) })
    if (!response.ok) return json({ error: 'steam_unreachable', status: response.status }, 502)
    const games = (await response.json())?.response?.games
    // Détails des jeux privés : Steam renvoie une réponse vide.
    list = Array.isArray(games) ? games : null
  } catch {
    return json({ error: 'steam_unreachable' }, 502)
  }

  const rows = (list ?? [])
    .slice(0, MAX_GAMES)
    .map((game) => {
      const appid = typeof game.appid === 'number' && Number.isInteger(game.appid) && game.appid > 0 ? String(game.appid) : null
      const name = typeof game.name === 'string' ? game.name.trim().slice(0, 200) : ''
      if (!appid || !name) return null
      const minutes = typeof game.playtime_forever === 'number' && game.playtime_forever >= 0 ? Math.round(game.playtime_forever) : null
      const last = typeof game.rtime_last_played === 'number' && game.rtime_last_played > 0 ? new Date(game.rtime_last_played * 1000).toISOString() : null
      return { user_id: user.id, appid, name, playtime_minutes: minutes, last_played: last }
    })
    .filter((row) => row !== null)

  const { error: clearError } = await admin.from('steam_owned').delete().eq('user_id', user.id)
  if (clearError) return json({ error: 'save_failed' }, 500)
  for (let i = 0; i < rows.length; i += 1000) {
    const { error } = await admin.from('steam_owned').insert(rows.slice(i, i + 1000))
    if (error) return json({ error: 'save_failed' }, 500)
  }
  const syncedAt = new Date().toISOString()
  await admin
    .from('steam_library_sync')
    .upsert({ user_id: user.id, synced_at: syncedAt, visible: list !== null, games: rows.length })

  return json({ linked: true, visible: list !== null, games: rows.length, syncedAt })
})
