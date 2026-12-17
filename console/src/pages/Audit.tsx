import { useState } from 'react'
import { rpc } from '../api'
import { dateTime } from '../format'
import { Button, Empty, ErrorLine, Loading, Modal, PageHead, Panel, Status, UserCell, useRpc, type UserCard } from '../ui'

type Row = {
  id: number; at: string; actor_email: string | null; action: string; target_type: string | null; target_id: string | null
  reason: string | null; details: Record<string, unknown>; ip: string | null; hash: string; target_user: UserCard
}

export function Audit() {
  const [q, setQ] = useState('')
  const [action, setAction] = useState('')
  const [actor, setActor] = useState('')
  const [applied, setApplied] = useState({ q: '', actor: '' })
  const [before, setBefore] = useState<number | null>(null)
  const list = useRpc<{ rows: Row[]; actions: string[] }>('audit_search', { q: applied.q, action, actor: applied.actor, before: before ?? '', limit: 100 })
  const [verify, setVerify] = useState<{ ok: boolean; checked: number; broken_at?: number } | null>(null)
  const [open, setOpen] = useState<Row | null>(null)
  return (
    <>
      <PageHead title="Audit" sub="Qui a fait quoi, quand et pourquoi. Journal inaltérable : toute modification ou suppression est refusée, et la chaîne d’empreintes SHA-256 détecte une falsification."
        actions={<Button onClick={async () => setVerify(await rpc('audit_verify'))}>Vérifier l’intégrité</Button>} />
      {verify && (
        <div className={`notice ${verify.ok ? 'notice--good' : 'notice--critical'}`}>
          {verify.ok ? <Status tone="good" label={`Chaîne intacte : ${verify.checked} entrées vérifiées.`} /> : <Status tone="critical" label={`Chaîne rompue à l’entrée #${verify.broken_at} (${verify.checked} entrées valides avant).`} />}
        </div>
      )}
      <form className="toolbar" onSubmit={(e) => { e.preventDefault(); setBefore(null); setApplied({ q, actor }) }}>
        <input type="search" placeholder="Motif, action, détail…" value={q} onChange={(e) => setQ(e.target.value)} className="grow" aria-label="Recherche" />
        <input placeholder="Administrateur (adresse)" value={actor} onChange={(e) => setActor(e.target.value)} aria-label="Administrateur" />
        <select value={action} onChange={(e) => { setAction(e.target.value); setBefore(null) }} aria-label="Action">
          <option value="">Toutes les actions</option>
          {(list.data?.actions ?? []).map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
        <Button type="submit" kind="primary">Filtrer</Button>
      </form>
      <ErrorLine error={list.error} />
      <Panel flush>
        {!list.data ? <Loading /> : list.data.rows.length === 0 ? <Empty>Aucune entrée.</Empty> : (
          <div className="table-wrap">
            <table className="table table--hover">
              <thead><tr><th>#</th><th>Date</th><th>Administrateur</th><th>Action</th><th>Cible</th><th>Motif</th><th>IP</th></tr></thead>
              <tbody>{list.data.rows.map((r) => (
                <tr key={r.id} onClick={() => setOpen(r)}>
                  <td className="mono muted">{r.id}</td>
                  <td className="nowrap">{dateTime(r.at)}</td>
                  <td className="small">{r.actor_email ?? '—'}</td>
                  <td className="mono small">{r.action}</td>
                  <td>{r.target_user ? <UserCell user={r.target_user} link={false} /> : <span className="mono small">{r.target_type}{r.target_id ? ` · ${r.target_id}` : ''}</span>}</td>
                  <td className="ellipsis">{r.reason ?? ''}</td>
                  <td className="mono tiny muted">{r.ip ?? ''}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
        {list.data && list.data.rows.length === 100 && <div className="pager"><Button small kind="ghost" onClick={() => setBefore(list.data!.rows[list.data!.rows.length - 1].id)}>Plus ancien</Button></div>}
      </Panel>
      {open && (
        <Modal title={`Audit #${open.id} · ${open.action}`} onClose={() => setOpen(null)} wide>
          <dl className="facts">
            <dt>Date</dt><dd>{dateTime(open.at)}</dd>
            <dt>Administrateur</dt><dd>{open.actor_email}</dd>
            <dt>Cible</dt><dd className="mono">{open.target_type} {open.target_id}</dd>
            <dt>Motif</dt><dd className="prewrap">{open.reason ?? '—'}</dd>
            <dt>IP</dt><dd className="mono">{open.ip ?? '—'}</dd>
            <dt>Empreinte</dt><dd className="mono tiny">{open.hash}</dd>
          </dl>
          <pre className="code">{JSON.stringify(open.details, null, 2)}</pre>
        </Modal>
      )}
    </>
  )
}
