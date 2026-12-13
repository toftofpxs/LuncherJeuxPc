// Fonction Edge « steam-presence » : lit la présence Steam publique du
// joueur connecté avec la Steam Web API officielle (ISteamUser /
// GetPlayerSummaries) et enregistre, s'il y en a un, le salon ou le serveur
// que ses amis peuvent rejoindre (`presence.steam_join`).
//
// - La clé Steam Web API reste ici (secret STEAM_WEB_API_KEY), jamais dans
//   l'application.
// - Le joueur ne choisit pas ce qui est publié : le SteamID vient de son lien
//   (`steam_links`) et le salon de la réponse de Steam. Rien n'est inventé :
//   sans salon ni serveur rejoignable, `steam_join` est vidé.
// - Appelée par le launcher toutes les 60 s environ pendant un jeu Steam.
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

/** Une interrogation de Steam par joueur toutes les 45 s au plus. */
const MIN_INTERVAL_MS = 45_000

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

  const [{ data: link }, { data: presence }] = await Promise.all([
    admin.from('steam_links').select('steam_id').eq('user_id', user.id).maybeSingle(),
    admin
      .from('presence')
      .select('activity_platform, activity_platform_id, steam_join, steam_join_at')
      .eq('user_id', user.id)
      .maybeSingle(),
  ])
  if (!link) return json({ linked: false })
  if (!presence || presence.activity_platform !== 'steam' || !presence.activity_platform_id) {
    return json({ linked: true, inGame: false, joinable: false })
  }
  if (presence.steam_join_at && Date.now() - Date.parse(presence.steam_join_at) < MIN_INTERVAL_MS) {
    return json({ linked: true, cached: true, joinable: presence.steam_join !== null })
  }

  const url = new URL('https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/')
  url.searchParams.set('key', steamKey)
  url.searchParams.set('steamids', link.steam_id)
  let player: Record<string, unknown> | undefined
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(8000) })
    if (!response.ok) return json({ error: 'steam_unreachable', status: response.status }, 502)
    player = (await response.json())?.response?.players?.[0]
  } catch {
    return json({ error: 'steam_unreachable' }, 502)
  }

  // Profil privé : Steam ne dit rien du jeu en cours.
  const visible = player?.communityvisibilitystate === 3
  const gameId = typeof player?.gameid === 'string' ? player.gameid : null
  const lobby = typeof player?.lobbysteamid === 'string' && /^[0-9]{15,20}$/.test(player.lobbysteamid) ? player.lobbysteamid : null
  const serverText = typeof player?.gameserverip === 'string' ? player.gameserverip : ''
  const server =
    /^([0-9]{1,3}\.){3}[0-9]{1,3}:[0-9]{1,5}$/.test(serverText) && !serverText.startsWith('0.0.0.0') ? serverText : null

  // Seulement pour le jeu que le launcher a détecté (même appid).
  const join =
    gameId && gameId === presence.activity_platform_id && (lobby || server)
      ? { appid: gameId, lobby, server, steam_id: link.steam_id }
      : null

  await admin
    .from('presence')
    .update({ steam_join: join, steam_join_at: new Date().toISOString() })
    .eq('user_id', user.id)

  return json({ linked: true, visible, inGame: gameId !== null, sameGame: gameId === presence.activity_platform_id, joinable: join !== null })
})
