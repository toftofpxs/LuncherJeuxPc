import { Fragment, useState } from 'react'
import { HBars, Heatmap, TimeChart } from '../charts'
import { ago, bytes, num } from '../format'
import { ErrorLine, Loading, PageHead, Panel, Status, Tabs, useRpc } from '../ui'
import { Downloads } from './Downloads'

type OverviewData = {
  accounts: number; signups_24h: number; online: number; open_sessions: number; active_today: number
  games_running: number; groups: number; console_sessions: number; errors_24h: number; warnings_24h: number
  reports_open: number; coins_in_circulation: number
  services: { service: string; ok: boolean; latency_ms: number | null; at: string }[]
  alerts: { service: string; event: string; count: number; level: string }[]
}
type Series = { points: [string, number][]; step: 'hour' | 'day' }

const METRICS: [string, string][] = [
  ['signups', 'Inscriptions'], ['logins', 'Connexions'], ['active', 'Utilisateurs actifs'], ['concurrent', 'Simultanés'],
  ['messages', 'Messages'], ['launches', 'Jeux lancés'], ['purchases', 'Achats'], ['trophies', 'Trophées'], ['errors', 'Erreurs'],
]

export function Overview() {
  const ov = useRpc<OverviewData>('overview', {}, [], 15000)
  const d = ov.data
  return (
    <>
      <PageHead title="Overview" sub="État de Gaming Hub, données réelles, actualisé toutes les 15 s." />
      <ErrorLine error={ov.error} />
      {!d ? <Loading /> : (
        <>
          <div className="kpis">
            <Kpi label="Comptes inscrits" value={num(d.accounts)} sub={`+${num(d.signups_24h)} sur 24 h`} href="#/users" />
            <Kpi label="Connectés maintenant" value={num(d.online)} sub={`${num(d.open_sessions)} session(s) launcher`} href="#/live" />
            <Kpi label="Actifs aujourd’hui" value={num(d.active_today)} sub="depuis 00:00 UTC" />
            <Kpi label="Jeux lancés" value={num(d.games_running)} sub="en cours" href="#/live" />
            <Kpi label="Groupes" value={num(d.groups)} sub="créés au total" />
            <Kpi label="Erreurs 24 h" value={num(d.errors_24h)} sub={`${num(d.warnings_24h)} avertissement(s)`} tone={d.errors_24h ? 'critical' : undefined} href="#/logs" />
            <Kpi label="Signalements" value={num(d.reports_open)} sub="à traiter" tone={d.reports_open ? 'warning' : undefined} href="#/reports" />
            <Kpi label="GH Coins en circulation" value={num(d.coins_in_circulation)} href="#/economy" />
          </div>
          <div className="grid-2">
            <Panel title="Services" actions={<a href="#/monitoring" className="link-btn">Monitoring</a>}>
              {d.services.length === 0 ? (
                <p className="muted">Aucune sonde depuis une heure : ouvrez Monitoring pour lancer une vérification.</p>
              ) : (
                <ul className="service-list">
                  {d.services.map((s) => (
                    <li key={s.service}>
                      <span className="mono">{s.service}</span>
                      <Status tone={s.ok ? 'good' : 'critical'} label={s.ok ? 'Opérationnel' : 'Indisponible'} />
                      <span className="muted num">{s.latency_ms !== null ? `${s.latency_ms} ms` : ''} · {ago(s.at)}</span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="muted small">{num(d.console_sessions)} session(s) console active(s).</p>
            </Panel>
            <Panel title="Alertes">
              {d.alerts.length === 0 ? <p className="muted">Aucune erreur répétée sur les 15 dernières minutes.</p> : (
                <ul className="alert-list">
                  {d.alerts.map((a) => (
                    <li key={a.service + a.event}>
                      <Status tone={a.level === 'critical' ? 'critical' : 'serious'} label={`${a.service} · ${a.event}`} />
                      <span className="num">{a.count} en 15 min</span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>
          <Trends />
          <div className="grid-2">
            <Panel title="Activité hebdomadaire"><HeatmapPanel /></Panel>
            <Panel title="Utilisation des fonctionnalités (30 jours)"><Features /></Panel>
          </div>
          <Platforms />
          <Downloads />
          <Messaging />
        </>
      )}
    </>
  )
}

function Kpi({ label, value, sub, tone, href }: { label: string; value: string; sub?: string; tone?: 'critical' | 'warning'; href?: string }) {
  const body = (
    <>
      <span className="kpi__label">{label}</span>
      <span className="kpi__value">{tone && <span aria-hidden="true" className={`kpi__dot kpi__dot--${tone}`}>{tone === 'critical' ? '✕' : '▲'}</span>}{value}</span>
      {sub && <span className="kpi__sub">{sub}</span>}
    </>
  )
  return href ? <a className="kpi" href={href}>{body}</a> : <div className="kpi">{body}</div>
}

function Trends() {
  const [metric, setMetric] = useState('signups')
  const [days, setDays] = useState(30)
  const s = useRpc<Series>('timeseries', { metric, days }, [], 60000)
  return (
    <Panel
      title="Évolution"
      actions={
        <div className="filters">
          <select value={metric} onChange={(e) => setMetric(e.target.value)} aria-label="Mesure">
            {METRICS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <Tabs value={String(days)} onChange={(v) => setDays(Number(v))} items={[['2', '48 h'], ['7', '7 j'], ['30', '30 j'], ['90', '90 j']]} />
        </div>
      }
    >
      <ErrorLine error={s.error} />
      {s.data ? <TimeChart points={s.data.points} step={s.data.step} /> : <Loading />}
      {metric === 'concurrent' && <p className="muted small">Simultanés : comptes connectés au moins une fois dans l’intervalle (sessions de présence relevées depuis l’installation de la console).</p>}
      {metric === 'active' && <p className="muted small">Actifs : sessions de présence et connexions quotidiennes enregistrées par la progression (historique complet).</p>}
    </Panel>
  )
}

function HeatmapPanel() {
  const h = useRpc<[number, number, number][]>('activity_heatmap')
  return h.data ? <Heatmap cells={h.data} /> : <Loading />
}

function Features() {
  const f = useRpc<{ features: { key: string; label: string; count: number; users: number | null }[]; sections: { section: string; users: number }[] }>('feature_usage', { days: 30 })
  if (!f.data) return <Loading />
  return (
    <>
      <HBars rows={f.data.features.map((x) => ({ label: x.label, value: Number(x.count), extra: x.users !== null ? `${num(x.users)} joueur(s)` : undefined }))} valueLabel="Nombre" />
      <h3 className="subhead">Sections du Hub ouvertes (joueurs, depuis toujours)</h3>
      <HBars rows={f.data.sections.map((x) => ({ label: x.section, value: Number(x.users) }))} valueLabel="Joueurs" />
    </>
  )
}

function Platforms() {
  const p = useRpc<Record<string, { label: string; users?: number; games?: number }[]>>('platforms')
  if (!p.data) return null
  return (
    <div className="grid-3">
      <Panel title="Systèmes (30 jours)"><HBars rows={p.data.os.map((r) => ({ label: r.label, value: Number(r.users) }))} valueLabel="Joueurs" /></Panel>
      <Panel title="Versions du Hub (30 jours)"><HBars rows={p.data.versions.map((r) => ({ label: r.label, value: Number(r.users) }))} valueLabel="Joueurs" /></Panel>
      <Panel title="Plateformes de jeux (bibliothèques)"><HBars rows={p.data.game_platforms.map((r) => ({ label: r.label, value: Number(r.games), extra: `${num(r.users)} joueur(s)` }))} valueLabel="Jeux" /></Panel>
    </div>
  )
}

function Messaging() {
  const m = useRpc<Record<string, unknown>>('messaging_stats')
  const d = m.data as null | {
    messages_total: number; messages_24h: number; messages_7d: number; groups: number; direct_conversations: number
    avg_group_members: number | null; images_total: number; images_7d: number; images_bytes: number; errors_7d: number
    storage: { bucket: string; files: number; bytes: number }[]; group_sizes: { members: number; groups: number }[]
  }
  return (
    <Panel title="Messagerie — métadonnées uniquement" actions={<span className="badge badge--neutral" title="Garanti par les privilèges PostgreSQL du rôle de la console">Contenu inaccessible</span>}>
      {!d ? <Loading /> : (
        <div className="grid-2">
          <dl className="facts">
            <dt>Messages envoyés</dt><dd>{num(d.messages_total)} <span className="muted">· {num(d.messages_24h)} sur 24 h · {num(d.messages_7d)} sur 7 j</span></dd>
            <dt>Groupes</dt><dd>{num(d.groups)} <span className="muted">· {d.avg_group_members ?? '—'} membres en moyenne</span></dd>
            <dt>Conversations privées</dt><dd>{num(d.direct_conversations)}</dd>
            <dt>Images partagées</dt><dd>{num(d.images_total)} <span className="muted">· {num(d.images_7d)} sur 7 j · {bytes(d.images_bytes)}</span></dd>
            <dt>Erreurs messagerie (7 j)</dt><dd>{num(d.errors_7d)}</dd>
            {d.storage.map((s) => <Fragment key={s.bucket}><dt>Stockage « {s.bucket} »</dt><dd>{num(s.files)} fichiers · {bytes(s.bytes)}</dd></Fragment>)}
          </dl>
          <div>
            <h3 className="subhead">Membres par groupe</h3>
            <HBars rows={d.group_sizes.map((g) => ({ label: `${g.members} membre(s)`, value: Number(g.groups) }))} valueLabel="Groupes" />
          </div>
        </div>
      )}
    </Panel>
  )
}
