import { useState } from 'react'
import { rpc } from '../api'
import { dateTime, REPORT_CATEGORY, REPORT_STATUS } from '../format'
import { Badge, Button, ConfirmAction, Empty, ErrorLine, Field, Loading, Modal, PageHead, Panel, Status, Tabs, UserCell, useCan, useRpc, type UserCard } from '../ui'
import { stateStatus } from './Users'

type Row = {
  id: string; created_at: string; category: string; context: string; status: string; priority: string; has_evidence: boolean
  assigned: string | null; reporter: UserCard; target: UserCard; target_reports: number
}
type Detail = {
  report: Row & { description: string; resolution: string | null; evidence_count: number | null; evidence_expires_at: string | null }
  target_state: string
  target_sanctions: { kind: string; created_at: string; reason: string; lifted_at: string | null }[]
  other_reports: { id: string; category: string; status: string; created_at: string }[]
  history: { at: string; action: string; actor: string; reason: string | null; details: Record<string, unknown> }[]
}

const statusTone = (s: string) => (s === 'open' ? 'warning' : s === 'in_review' ? 'serious' : s === 'resolved' ? 'good' : 'neutral') as 'warning' | 'serious' | 'good' | 'neutral'

export function Reports() {
  const [status, setStatus] = useState('pending')
  const [category, setCategory] = useState('')
  const list = useRpc<{ counts: Record<string, number> | null; rows: Row[] }>('reports_list', { status: status === 'all' ? '' : status, category })
  const [open, setOpen] = useState<string | null>(null)
  const c = list.data?.counts ?? {}
  return (
    <>
      <PageHead title="Reports" sub="Signalements envoyés par les joueurs depuis le launcher. Aucune lecture des conversations : seuls les messages joints volontairement par le joueur qui signale, en copie, via une procédure tracée." />
      <div className="toolbar">
        <Tabs value={status} onChange={setStatus} items={[['pending', `À traiter (${(c.open ?? 0) + (c.in_review ?? 0)})`], ['resolved', `Résolus (${c.resolved ?? 0})`], ['dismissed', `Classés (${c.dismissed ?? 0})`], ['all', 'Tous']]} />
        <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Type">
          <option value="">Tous les types</option>
          {Object.entries(REPORT_CATEGORY).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </div>
      <ErrorLine error={list.error} />
      <Panel flush>
        {!list.data ? <Loading /> : list.data.rows.length === 0 ? <Empty>Aucun signalement.</Empty> : (
          <div className="table-wrap">
            <table className="table table--hover">
              <thead><tr><th>Date</th><th>Type</th><th>Joueur signalé</th><th>Signalé par</th><th>Pièces</th><th>Priorité</th><th>Statut</th><th>Modérateur</th></tr></thead>
              <tbody>
                {list.data.rows.map((r) => (
                  <tr key={r.id} onClick={() => setOpen(r.id)}>
                    <td>{dateTime(r.created_at)}</td>
                    <td>{REPORT_CATEGORY[r.category] ?? r.category} <span className="muted small">· {r.context}</span></td>
                    <td><UserCell user={r.target} link={false} />{r.target_reports > 1 && <Badge tone="warning">{r.target_reports} signalements</Badge>}</td>
                    <td><UserCell user={r.reporter} link={false} /></td>
                    <td>{r.has_evidence ? <Badge>messages joints</Badge> : '—'}</td>
                    <td>{r.priority === 'high' ? <Status tone="critical" label="Haute" /> : r.priority === 'low' ? 'Basse' : 'Normale'}</td>
                    <td><Status tone={statusTone(r.status)} label={REPORT_STATUS[r.status]} /></td>
                    <td className="muted small">{r.assigned ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      {open && <ReportDetail id={open} onClose={() => { setOpen(null); list.reload() }} />}
    </>
  )
}

function ReportDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const can = useCan()
  const d = useRpc<Detail>('report_detail', { id })
  const [decision, setDecision] = useState<null | 'resolved' | 'dismissed' | 'in_review'>(null)
  const [priority, setPriority] = useState('')
  const [evidenceOpen, setEvidenceOpen] = useState(false)
  const [evidence, setEvidence] = useState<{ items: { id: string; sent_at: string; text: string; gif: boolean; sticker: boolean; images: number }[] } | null>(null)
  const r = d.data?.report
  return (
    <Modal title="Signalement" onClose={onClose} wide>
      <ErrorLine error={d.error} />
      {!d.data || !r ? <Loading /> : (
        <>
          <dl className="facts">
            <dt>Statut</dt><dd><Status tone={statusTone(r.status)} label={REPORT_STATUS[r.status]} /> {r.assigned && <span className="muted">· {r.assigned}</span>}</dd>
            <dt>Type</dt><dd>{REPORT_CATEGORY[r.category]} · contexte : {r.context}</dd>
            <dt>Joueur signalé</dt><dd><UserCell user={r.target} /> {stateStatus(d.data.target_state)}</dd>
            <dt>Signalé par</dt><dd><UserCell user={r.reporter} /></dd>
            <dt>Date</dt><dd>{dateTime(r.created_at)}</dd>
            <dt>Description du joueur</dt><dd className="prewrap">{r.description || <span className="muted">(aucune)</span>}</dd>
            {r.resolution && <><dt>Décision</dt><dd className="prewrap">{r.resolution}</dd></>}
          </dl>

          {r.has_evidence && (
            <Panel title={`Messages joints par le joueur (${r.evidence_count ?? 0})`}>
              {evidence ? (
                <ol className="evidence">
                  {evidence.items.map((m) => (
                    <li key={m.id}><time className="muted mono">{dateTime(m.sent_at)}</time> <span className="prewrap">{m.text}</span>
                      {(m.gif || m.sticker || m.images > 0) && <span className="muted"> [{[m.gif && 'GIF', m.sticker && 'sticker', m.images > 0 && `${m.images} image(s)`].filter(Boolean).join(', ')} : non transmis]</span>}</li>
                  ))}
                </ol>
              ) : (
                <>
                  <p className="muted">Ces messages ont été sélectionnés et transmis volontairement par le joueur qui signale (copie figée, supprimée le {dateTime(r.evidence_expires_at)}). Leur consultation est exceptionnelle : elle exige une justification et est enregistrée dans l’audit, avec votre nom.</p>
                  {can('reports.evidence') && (r.status === 'open' || r.status === 'in_review')
                    ? <Button onClick={() => setEvidenceOpen(true)}>Demander l’accès exceptionnel…</Button>
                    : <p className="muted small">Accès réservé à la permission « Signalements : accès exceptionnel », signalement en cours.</p>}
                </>
              )}
            </Panel>
          )}

          <div className="grid-2">
            <div>
              <h3 className="subhead">Sanctions du joueur signalé</h3>
              {d.data.target_sanctions.length === 0 ? <p className="muted">Aucune.</p> : <ul className="plain">{d.data.target_sanctions.map((s, i) => <li key={i}>{dateTime(s.created_at)} · {s.kind} · {s.reason}{s.lifted_at && ' (levée)'}</li>)}</ul>}
              <h3 className="subhead">Autres signalements le concernant</h3>
              {d.data.other_reports.length === 0 ? <p className="muted">Aucun.</p> : <ul className="plain">{d.data.other_reports.map((o) => <li key={o.id}>{dateTime(o.created_at)} · {REPORT_CATEGORY[o.category]} · {REPORT_STATUS[o.status]}</li>)}</ul>}
            </div>
            <div>
              <h3 className="subhead">Historique des décisions</h3>
              {d.data.history.length === 0 ? <p className="muted">Aucune action.</p> : (
                <ul className="plain">{d.data.history.map((h, i) => <li key={i}><span className="muted">{dateTime(h.at)}</span> · {h.actor} · <span className="mono small">{h.action}</span>{h.reason && ` — ${h.reason}`}</li>)}</ul>
              )}
            </div>
          </div>

          {can('reports.manage') && (
            <div className="modal__actions">
              <select value={priority} onChange={async (e) => { setPriority(e.target.value); await rpc('report_update', { id, priority: e.target.value }); d.reload() }} aria-label="Priorité">
                <option value="">Priorité…</option><option value="low">Basse</option><option value="normal">Normale</option><option value="high">Haute</option>
              </select>
              {r.target && <a className="btn btn--ghost" href={`#/users/${r.target.id}`} onClick={onClose}>Fiche du joueur (sanctions)</a>}
              <Button onClick={async () => { await rpc('report_update', { id, status: 'in_review', assign_me: true }); d.reload() }}>Prendre en charge</Button>
              <Button onClick={() => setDecision('dismissed')}>Classer sans suite</Button>
              <Button kind="primary" onClick={() => setDecision('resolved')}>Marquer résolu</Button>
            </div>
          )}
        </>
      )}
      {decision && (
        <ConfirmAction title={decision === 'resolved' ? 'Résoudre le signalement' : 'Classer sans suite'} description="La décision est enregistrée dans l’historique et l’audit." confirmLabel="Enregistrer" reasonLabel="Décision / motif"
          onClose={() => { setDecision(null); d.reload() }} onConfirm={(note) => rpc('report_update', { id, status: decision, note })} />
      )}
      {evidenceOpen && (
        <ConfirmAction title="Accès exceptionnel aux messages joints" danger confirmLabel="Consulter (journalisé)" reasonLabel="Justification (15 caractères au moins, journalisée)"
          description="Vous allez lire les messages que le joueur qui signale a choisi de transmettre. Rien d’autre de la conversation n’est accessible. Cette consultation est enregistrée dans l’audit, avec votre nom et votre justification."
          onClose={() => setEvidenceOpen(false)}
          onConfirm={async (justification) => setEvidence(await rpc('report_evidence', { id, justification }))}>
          <Field label="Signalement"><input value={id} readOnly className="mono" /></Field>
        </ConfirmAction>
      )}
    </Modal>
  )
}
