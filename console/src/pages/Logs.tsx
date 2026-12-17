import { useState } from 'react'
import { rpc } from '../api'
import { dateTime, num } from '../format'
import { Button, Empty, ErrorLine, Loading, Modal, PageHead, Panel, Status, useCan, useRpc, useToast } from '../ui'

type Log = { id: number; at: string; level: string; service: string; event: string; message: string; request_id: string | null; user_id: string | null; meta: Record<string, unknown> }
const LEVELS = ['info', 'success', 'warning', 'error', 'critical']
const TONE: Record<string, 'neutral' | 'good' | 'warning' | 'serious' | 'critical'> = { info: 'neutral', success: 'good', warning: 'warning', error: 'serious', critical: 'critical' }

export function Logs() {
  const can = useCan()
  const toast = useToast()
  const [q, setQ] = useState('')
  const [levels, setLevels] = useState<string[]>([])
  const [services, setServices] = useState<string[]>([])
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [live, setLive] = useState(true)
  const [applied, setApplied] = useState({ q: '', from: '', to: '' })
  const filters = { q: applied.q, levels, services, from: applied.from ? new Date(applied.from).toISOString() : '', to: applied.to ? new Date(applied.to).toISOString() : '' }
  const logs = useRpc<{ rows: Log[]; services: string[]; counts_24h: Record<string, number> }>('logs_search', { ...filters, limit: 200 }, [], live ? 10000 : 0)
  const alerts = useRpc<{ service: string; event: string; count: number; level: string; last: string }[]>('alerts', {}, [], 20000)
  const [open, setOpen] = useState<Log | null>(null)
  const toggle = (list: string[], v: string, set: (x: string[]) => void) => set(list.includes(v) ? list.filter((x) => x !== v) : [...list, v])

  async function exportLogs(format: 'json' | 'csv') {
    try {
      const rows = await rpc<Log[]>('logs_export', filters)
      const blob = format === 'json'
        ? new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' })
        : new Blob([['id,at,level,service,event,request_id,message', ...rows.map((r) => [r.id, r.at, r.level, r.service, r.event, r.request_id ?? '', `"${r.message.replace(/"/g, '""')}"`].join(','))].join('\n')], { type: 'text/csv' })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `gaming-hub-logs-${new Date().toISOString().slice(0, 19)}.${format}`
      a.click()
      URL.revokeObjectURL(a.href)
      toast(`${rows.length} lignes exportées (export journalisé).`)
    } catch (e) {
      toast(String((e as { code?: string }).code ?? 'Erreur'), 'error')
    }
  }

  const counts = logs.data?.counts_24h ?? {}
  return (
    <>
      <PageHead title="Logs" sub="Journaux techniques des services (fonctions Edge, launcher, console, sondes). Mots de passe, jetons, clés et adresses sont masqués à l’écriture, côté serveur."
        actions={can('logs.export') && <><Button onClick={() => exportLogs('csv')}>Exporter CSV</Button><Button onClick={() => exportLogs('json')}>Exporter JSON</Button></>} />
      {alerts.data && alerts.data.length > 0 && (
        <div className="notice notice--critical">
          <strong>Erreurs répétées :</strong> {alerts.data.map((a) => `${a.service} · ${a.event} (${a.count} en 15 min)`).join(' — ')}
        </div>
      )}
      <form className="toolbar" onSubmit={(e) => { e.preventDefault(); setApplied({ q, from, to }) }}>
        <input type="search" placeholder="Message, événement ou identifiant de requête…" value={q} onChange={(e) => setQ(e.target.value)} className="grow" aria-label="Recherche" />
        <label className="inline">Du <input type="datetime-local" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="inline">au <input type="datetime-local" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <Button type="submit" kind="primary">Filtrer</Button>
        <label className="check"><input type="checkbox" checked={live} onChange={(e) => setLive(e.target.checked)} /> Actualisation auto</label>
      </form>
      <div className="chips">
        {LEVELS.map((l) => (
          <button key={l} type="button" className={`chip ${levels.includes(l) ? 'is-active' : ''}`} onClick={() => toggle(levels, l, setLevels)} aria-pressed={levels.includes(l)}>
            <Status tone={TONE[l]} label={l.toUpperCase()} /> <span className="muted">{num(counts[l] ?? 0)} / 24 h</span>
          </button>
        ))}
        <span className="chips__sep" />
        {(logs.data?.services ?? []).map((s) => (
          <button key={s} type="button" className={`chip ${services.includes(s) ? 'is-active' : ''}`} onClick={() => toggle(services, s, setServices)} aria-pressed={services.includes(s)}>{s}</button>
        ))}
      </div>
      <ErrorLine error={logs.error} />
      <Panel flush>
        {!logs.data ? <Loading /> : logs.data.rows.length === 0 ? <Empty>Aucun journal pour ces filtres.</Empty> : (
          <div className="table-wrap">
            <table className="table table--hover table--logs">
              <thead><tr><th>Date</th><th>Niveau</th><th>Service</th><th>Événement</th><th>Message</th><th>Requête</th></tr></thead>
              <tbody>
                {logs.data.rows.map((l) => (
                  <tr key={l.id} onClick={() => setOpen(l)} className={`log--${l.level}`}>
                    <td className="mono small nowrap">{dateTime(l.at)}</td>
                    <td><Status tone={TONE[l.level]} label={l.level.toUpperCase()} /></td>
                    <td className="mono small">{l.service}</td>
                    <td className="mono small">{l.event}</td>
                    <td className="ellipsis">{l.message}</td>
                    <td className="mono tiny muted">{l.request_id ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      {open && (
        <Modal title={`Journal #${open.id}`} onClose={() => setOpen(null)} wide>
          <dl className="facts">
            <dt>Date</dt><dd>{dateTime(open.at)}</dd>
            <dt>Niveau</dt><dd><Status tone={TONE[open.level]} label={open.level.toUpperCase()} /></dd>
            <dt>Service</dt><dd className="mono">{open.service}</dd>
            <dt>Événement</dt><dd className="mono">{open.event}</dd>
            <dt>Requête</dt><dd className="mono">{open.request_id ?? '—'}</dd>
            <dt>Compte</dt><dd>{open.user_id ? <a href={`#/users/${open.user_id}`} className="mono">{open.user_id}</a> : '—'}</dd>
            <dt>Message</dt><dd className="prewrap">{open.message}</dd>
          </dl>
          <pre className="code">{JSON.stringify(open.meta, null, 2)}</pre>
        </Modal>
      )}
    </>
  )
}
