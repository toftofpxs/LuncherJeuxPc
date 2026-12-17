import { useEffect, useState } from 'react'
import { HBars } from '../charts'
import { date, num } from '../format'
import { Button, ErrorLine, Loading, Panel } from '../ui'

/**
 * Téléchargements du Hub, comptés par GitHub sur les fichiers des releases
 * (API publique, aucune clé). GitHub compte des téléchargements, pas des
 * personnes : un même joueur peut en faire plusieurs.
 */
const REPO = 'toftofpxs/LuncherJeuxPc'
const CACHE_KEY = 'gh-console-downloads'
const CACHE_MS = 10 * 60_000

type Asset = { name: string; download_count: number }
type Release = { tag_name: string; published_at: string | null; draft: boolean; assets: Asset[] }
type Row = { version: string; published: string | null; installs: number; updates: number; checks: number }

/** Installateur au nom fixe (lien du site) ; installateur versionné (mises à jour) ; latest.json (vérifications). */
function classify(name: string): keyof Omit<Row, 'version' | 'published'> | null {
  if (name.endsWith('.sig')) return null
  if (name === 'latest.json') return 'checks'
  if (!/\.(exe|msi)$/i.test(name)) return null
  return /\d+\.\d+\.\d+/.test(name) ? 'updates' : 'installs'
}

async function loadReleases(): Promise<Row[]> {
  const cached = sessionStorage.getItem(CACHE_KEY)
  if (cached) {
    const { at, rows } = JSON.parse(cached) as { at: number; rows: Row[] }
    if (Date.now() - at < CACHE_MS) return rows
  }
  const releases: Release[] = []
  for (let page = 1; page <= 5; page++) {
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=100&page=${page}`, { headers: { Accept: 'application/vnd.github+json' } })
    if (!res.ok) throw new Error(res.status === 403 ? 'Limite de requêtes GitHub atteinte : réessayez dans une heure.' : `GitHub a répondu ${res.status}.`)
    const batch = (await res.json()) as Release[]
    releases.push(...batch)
    if (batch.length < 100) break
  }
  const rows = releases
    .filter((r) => !r.draft)
    .map((r) => {
      const row: Row = { version: r.tag_name.replace(/^v/, ''), published: r.published_at, installs: 0, updates: 0, checks: 0 }
      for (const a of r.assets) {
        const kind = classify(a.name)
        if (kind) row[kind] += a.download_count
      }
      return row
    })
  sessionStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), rows }))
  return rows
}

export function Downloads() {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [tick, setTick] = useState(0)
  const [all, setAll] = useState(false)

  useEffect(() => {
    let alive = true
    loadReleases()
      .then((r) => alive && (setRows(r), setError(null)))
      .catch((e) => alive && setError(e))
    return () => {
      alive = false
    }
  }, [tick])

  const refresh = () => {
    sessionStorage.removeItem(CACHE_KEY)
    setRows(null)
    setTick((t) => t + 1)
  }

  const total = (key: 'installs' | 'updates' | 'checks') => (rows ?? []).reduce((sum, r) => sum + r[key], 0)
  const latest = rows?.[0]
  const shown = all ? rows ?? [] : (rows ?? []).slice(0, 10)

  return (
    <Panel
      title="Téléchargements du Hub (GitHub)"
      actions={<>
        <span className="muted tiny">Compte des téléchargements, pas des personnes</span>
        <Button small kind="ghost" onClick={refresh}>Actualiser</Button>
      </>}
    >
      <ErrorLine error={error} />
      {!rows && !error && <Loading />}
      {rows && (
        <>
          <div className="kpis kpis--4">
            <div className="kpi" title="Installateur au nom fixe (GamingHub-Setup.exe), celui du lien de téléchargement : le plus proche des nouvelles installations.">
              <span className="kpi__label">Installations (lien de téléchargement)</span>
              <span className="kpi__value">{num(total('installs'))}</span>
              <span className="kpi__sub">{latest ? `${num(latest.installs)} sur la v${latest.version}` : '—'}</span>
            </div>
            <div className="kpi" title="Installateurs versionnés, téléchargés surtout par la mise à jour automatique des Hubs déjà installés.">
              <span className="kpi__label">Mises à jour téléchargées</span>
              <span className="kpi__value">{num(total('updates'))}</span>
              <span className="kpi__sub">{latest ? `${num(latest.updates)} sur la v${latest.version}` : '—'}</span>
            </div>
            <div className="kpi" title="latest.json : chaque Hub le lit pour savoir si une mise à jour existe. Ce ne sont pas des téléchargements du Hub.">
              <span className="kpi__label">Vérifications de mise à jour</span>
              <span className="kpi__value">{num(total('checks'))}</span>
              <span className="kpi__sub">{latest ? `${num(latest.checks)} sur la v${latest.version}` : '—'}</span>
            </div>
            <div className="kpi">
              <span className="kpi__label">Releases publiées</span>
              <span className="kpi__value">{num(rows.length)}</span>
              <span className="kpi__sub">{latest ? `dernière : v${latest.version}, ${date(latest.published)}` : '—'}</span>
            </div>
          </div>

          <div className="grid-2" style={{ marginTop: 14 }}>
            <div>
              <h3 className="subhead">Installations par version (lien de téléchargement)</h3>
              <HBars rows={(rows ?? []).slice(0, 12).map((r) => ({ label: `v${r.version}`, value: r.installs }))} valueLabel="Installations" />
            </div>
            <div className="table-wrap">
              <table className="table table--compact">
                <thead><tr><th>Version</th><th>Publiée</th><th className="num">Installations</th><th className="num">Mises à jour</th><th className="num">Vérifications</th></tr></thead>
                <tbody>
                  {shown.map((r) => (
                    <tr key={r.version}>
                      <td className="mono">v{r.version}</td>
                      <td className="muted">{date(r.published)}</td>
                      <td className="num">{num(r.installs)}</td>
                      <td className="num">{num(r.updates)}</td>
                      <td className="num">{num(r.checks)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {rows.length > 10 && (
                <div className="pager"><Button small kind="ghost" onClick={() => setAll(!all)}>{all ? 'Afficher les 10 dernières' : `Afficher les ${rows.length} versions`}</Button></div>
              )}
            </div>
          </div>
          <p className="muted tiny" style={{ marginBottom: 0 }}>
            Un joueur qui installe le Hub sans créer de compte n’apparaît que dans ces compteurs. Les comptes créés et les versions réellement utilisées
            sont dans les indicateurs ci-dessus et dans « Versions du Hub ».
          </p>
        </>
      )}
    </Panel>
  )
}
