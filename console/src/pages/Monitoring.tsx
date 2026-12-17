import { Fragment, useCallback, useEffect, useState } from 'react'
import { rpc } from '../api'
import { TimeChart } from '../charts'
import { ago, bytes, num } from '../format'
import { Button, ErrorLine, Loading, PageHead, Panel, Status, useRpc } from '../ui'

type Check = { service: string; ok: boolean; latency_ms: number; detail: string | null }
type Probe = {
  at: string; checks: Check[]
  /** Fonctions facultatives non déployées (404) : ni panne ni alerte. */
  absent?: string[]
  db: { query_ms: number; database_bytes: number; connections: number; server_version: string; tables: { table: string; rows: number }[]; storage: { bucket: string; files: number; bytes: number }[]; alerts: { service: string; event: string; count: number }[] }
}

const LABEL: Record<string, string> = {
  database: 'Base de données (PostgreSQL)', auth: 'Authentification (Supabase Auth)', rest: 'API REST (PostgREST)', storage: 'Stockage', realtime: 'Temps réel (présence, messagerie)',
  'auth-email': 'Fonction : e-mails de compte', 'gif-search': 'Fonction : recherche de GIF', 'steam-presence': 'Fonction : présence Steam', 'steam-library': 'Fonction : bibliothèque Steam',
}

export function Monitoring() {
  const [probe, setProbe] = useState<Probe | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const history = useRpc<Record<string, [string, boolean, number | null][]>>('health_history', { hours: 24 }, [probe?.at])
  const [service, setService] = useState('database')

  const run = useCallback(async () => {
    setBusy(true)
    try {
      setProbe(await rpc<Probe>('monitoring_probe', { _passive: true }))
      setError(null)
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }, [])
  useEffect(() => {
    void run()
    const t = setInterval(run, 60000)
    return () => clearInterval(t)
  }, [run])

  const points = (history.data?.[service] ?? []).map(([at, , ms]) => [at, ms ?? 0] as [string, number])
  const down = probe?.checks.filter((c) => !c.ok) ?? []
  return (
    <>
      <PageHead title="Monitoring" sub="Sondes réelles des services Supabase et des fonctions Edge, toutes les minutes tant que cette page est ouverte."
        actions={<>{probe && <span className="muted">Dernière vérification {ago(probe.at)}</span>}<Button onClick={run} disabled={busy}>{busy ? 'Vérification…' : 'Vérifier maintenant'}</Button></>} />
      <ErrorLine error={error} />
      {!probe ? <Loading label="Sondes en cours…" /> : (
        <>
          <div className={`notice ${down.length ? 'notice--critical' : 'notice--good'}`}>
            {down.length ? <Status tone="critical" label={`${down.length} service(s) indisponible(s) : ${down.map((d) => d.service).join(', ')}`} /> : <Status tone="good" label="Tous les services répondent." />}
          </div>
          <Panel title="État des services" flush>
            <table className="table">
              <thead><tr><th>Service</th><th>État</th><th className="num">Temps de réponse</th><th>Détail</th></tr></thead>
              <tbody>{probe.checks.map((c) => (
                <tr key={c.service} onClick={() => setService(c.service)} className={service === c.service ? 'is-selected' : ''}>
                  <td>{LABEL[c.service] ?? c.service} <span className="mono tiny muted">{c.service}</span></td>
                  <td><Status tone={c.ok ? (c.latency_ms > 1500 ? 'warning' : 'good') : 'critical'} label={c.ok ? (c.latency_ms > 1500 ? 'Lent' : 'Opérationnel') : 'Indisponible'} /></td>
                  <td className="num">{num(c.latency_ms)} ms</td>
                  <td className="muted small">{c.detail ?? ''}</td>
                </tr>
              ))}
              {(probe.absent ?? []).map((name) => (
                <tr key={name}>
                  <td>{LABEL[name] ?? name} <span className="mono tiny muted">{name}</span></td>
                  <td><Status tone="neutral" label="Non déployé" /></td>
                  <td className="num muted">—</td>
                  <td className="muted small">Fonction facultative absente du projet : aucune alerte.</td>
                </tr>
              ))}</tbody>
            </table>
          </Panel>
          <Panel title={`Temps de réponse sur 24 h — ${LABEL[service] ?? service}`}>
            {points.length ? <TimeChart points={points} step="hour" unit=" ms" /> : <p className="muted">Pas encore d’historique (une mesure par minute pendant que la console est ouverte).</p>}
          </Panel>
          <div className="grid-2">
            <Panel title="Base de données">
              <dl className="facts">
                <dt>Requête de contrôle</dt><dd>{probe.db.query_ms} ms</dd>
                <dt>Taille</dt><dd>{bytes(probe.db.database_bytes)}</dd>
                <dt>Connexions</dt><dd>{num(probe.db.connections)}</dd>
                <dt>Version</dt><dd>PostgreSQL {probe.db.server_version}</dd>
                {probe.db.storage.map((s) => <Fragment key={s.bucket}><dt>Stockage {s.bucket}</dt><dd>{num(s.files)} fichiers · {bytes(s.bytes)}</dd></Fragment>)}
              </dl>
            </Panel>
            <Panel title="Tables principales (lignes estimées)" flush>
              <table className="table table--compact"><tbody>{probe.db.tables.slice(0, 15).map((t) => <tr key={t.table}><td className="mono small">{t.table}</td><td className="num">{num(t.rows)}</td></tr>)}</tbody></table>
            </Panel>
          </div>
        </>
      )}
    </>
  )
}
