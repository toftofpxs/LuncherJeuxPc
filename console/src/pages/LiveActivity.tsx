import { useEffect, useMemo, useState } from 'react'
import { openStream, rpc } from '../api'
import { ago, duration, EVENT_LABEL, num, time } from '../format'
import { Badge, Empty, PageHead, Panel, Status, UserCell, type UserCard } from '../ui'

type Event = { id: number; at: string; kind: string; user: UserCard; data: Record<string, unknown> }
type Online = {
  user: UserCard; status: string; connected_at: string | null; last_seen: string; game: string | null
  game_platform: string | null; game_started: string | null; version: string | null; os: string | null
}

const PLATFORM: Record<string, string> = { steam: 'Steam', epic: 'Epic', ubisoft: 'Ubisoft', ea: 'EA', xbox: 'Xbox', rockstar: 'Rockstar', other: 'Autre', custom: 'Ajouté' }

function describe(e: Event): string {
  const d = e.data
  switch (e.kind) {
    case 'login': return d.version ? `Hub ${d.version}${d.os ? ` · ${d.os}` : ''}` : ''
    case 'logout': return d.timeout ? 'Sans signe de vie (délai dépassé)' : 'Fermeture du launcher'
    case 'trophy_unlocked': return String(d.name ?? d.trophy ?? '')
    case 'coins': return `${d.amount ?? ''} GH Coins · ${d.reason ?? d.kind ?? ''}`
    case 'purchase': return `${d.item} · ${d.amount} GH Coins`
    case 'profile_updated': return Array.isArray(d.fields) ? `Champs : ${d.fields.join(', ')}` : ''
    case 'game_started': return `${d.game}${d.platform ? ` (${PLATFORM[String(d.platform)] ?? d.platform})` : ''}`
    case 'error': return `${d.service} · ${d.event}`
    case 'report': return String(d.category ?? '')
    default: return ''
  }
}

const TONE: Record<string, 'good' | 'neutral' | 'accent' | 'critical' | 'warning'> = {
  signup: 'good', login: 'accent', logout: 'neutral', error: 'critical', report: 'warning',
}

export function LiveActivity() {
  const [events, setEvents] = useState<Event[]>([])
  const [online, setOnline] = useState<Online[]>([])
  const [state, setState] = useState<'live' | 'reconnecting' | 'stopped'>('reconnecting')
  const [filter, setFilter] = useState<string>('all')
  const [paused, setPaused] = useState(false)
  const [, setNow] = useState(Date.now())

  useEffect(() => {
    let stop = () => {}
    let alive = true
    Promise.all([rpc<{ events: Event[]; last_id: number }>('activity_feed', { limit: 150 }), rpc<Online[]>('live_online')]).then(([feed, on]) => {
      if (!alive) return
      setEvents(feed.events)
      setOnline(on)
      stop = openStream(feed.last_id, {
        onState: setState,
        onEvent: (event, data) => {
          if (event === 'events') setEvents((prev) => [...(data as Event[]), ...prev].slice(0, 500))
          if (event === 'online') setOnline(data as Online[])
        },
      })
    }).catch(() => setState('stopped'))
    const t = setInterval(() => setNow(Date.now()), 5000)
    return () => {
      alive = false
      stop()
      clearInterval(t)
    }
  }, [])

  const [frozen, setFrozen] = useState<Event[] | null>(null)
  useEffect(() => setFrozen(paused ? events : null), [paused]) // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useMemo(() => (frozen ?? events).filter((e) => filter === 'all' || e.kind === filter), [frozen, events, filter])
  const counts = useMemo(() => {
    const c: Record<string, number> = {}
    for (const e of events) c[e.kind] = (c[e.kind] ?? 0) + 1
    return c
  }, [events])

  return (
    <>
      <PageHead
        title="Live Activity"
        sub="Événements issus des vraies actions des joueurs, en continu."
        actions={<Status tone={state === 'live' ? 'good' : state === 'reconnecting' ? 'warning' : 'critical'} label={state === 'live' ? 'En direct' : state === 'reconnecting' ? 'Reconnexion…' : 'Flux arrêté'} />}
      />
      <div className="grid-live">
        <Panel
          title={`Flux d’activité`}
          flush
          actions={
            <div className="filters">
              <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Type d’événement">
                <option value="all">Tous ({events.length})</option>
                {Object.entries(EVENT_LABEL).map(([k, l]) => <option key={k} value={k}>{l} ({counts[k] ?? 0})</option>)}
              </select>
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => setPaused((p) => !p)}>{paused ? 'Reprendre' : 'Pause'}</button>
            </div>
          }
        >
          {shown.length === 0 ? <Empty>Aucun événement pour l’instant.</Empty> : (
            <ol className="feed">
              {shown.map((e) => (
                <li key={e.id} className={`feed__item feed__item--${e.kind}`}>
                  <time className="mono muted" dateTime={e.at} title={e.at}>{time(e.at)}</time>
                  <Badge tone={TONE[e.kind] ?? 'neutral'}>{EVENT_LABEL[e.kind] ?? e.kind}</Badge>
                  <UserCell user={e.user} />
                  <span className="feed__detail">{describe(e)}</span>
                </li>
              ))}
            </ol>
          )}
        </Panel>
        <Panel title={`Connectés (${num(online.length)})`} flush>
          {online.length === 0 ? <Empty>Personne n’est connecté.</Empty> : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Joueur</th><th>Statut</th><th>Connecté</th><th>Dernière activité</th><th>Jeu</th><th>Plateforme</th></tr></thead>
                <tbody>
                  {online.map((o) => (
                    <tr key={o.user?.id}>
                      <td><UserCell user={o.user} /><div className="mono muted tiny">{o.user?.id}</div></td>
                      <td><Status tone={o.status === 'online' ? 'good' : o.status === 'away' ? 'warning' : 'neutral'}
                        label={{ online: 'En ligne', away: 'Absent', busy: 'Occupé', invisible: 'Invisible' }[o.status] ?? o.status} /></td>
                      <td title={o.connected_at ?? ''}>{o.connected_at ? <>{time(o.connected_at)} <span className="muted">· {duration(o.connected_at)}</span></> : '—'}</td>
                      <td>{ago(o.last_seen)}</td>
                      <td>{o.game ? <>{o.game} <span className="muted">· {PLATFORM[o.game_platform ?? ''] ?? o.game_platform} · {duration(o.game_started)}</span></> : <span className="muted">—</span>}</td>
                      <td>{o.os ?? '—'}{o.version ? <span className="muted"> · Hub {o.version}</span> : null}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </div>
      <p className="muted small">« Mise à jour d’un jeu » n’apparaît pas : les mises à jour de jeux restent sur le PC du joueur et ne sont pas transmises au serveur. Le statut « Invisible » est un choix du joueur vis-à-vis de ses amis ; la console voit sa connexion réelle.</p>
    </>
  )
}
