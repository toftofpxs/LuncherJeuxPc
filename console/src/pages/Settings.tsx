import { useEffect, useState } from 'react'
import { rpc } from '../api'
import { dateTime, num } from '../format'
import { Badge, Button, ConfirmAction, Empty, ErrorLine, Field, Loading, Modal, PageHead, Panel, Status, Tabs, useCan, useRpc, useToast } from '../ui'

type Conf = { value: Record<string, unknown>; updated_at: string; updated_by: string | null }
type Announcement = { id: string; title: string; body: string; level: string; starts_at: string; ends_at: string | null; active: boolean; created_by: string | null }
type Campaign = {
  id: string; kind: string; name: string; description: string; icon: string; coins: number; metric: string | null; threshold: number
  unit: string; community_target: number | null; reward_item: string | null; starts_at: string; ends_at: string; active: boolean; claimed: number; sort: number
}
type Data = {
  config: Record<string, Conf>; announcements: Announcement[]; campaigns: Campaign[]
  challenges: { id: string; name: string; difficulty: string; xp: number; coins: number; active: boolean }[]
  versions: { version: string; users: number; active_7d: number }[]
}

const FEATURES: Record<string, string> = {
  store: 'Gaming Hub Store', groups: 'Groupes', messaging: 'Messagerie', trophies: 'Trophées et défis', wrapped: 'Gaming Wrapped', gifs: 'GIF dans les discussions', leaderboard: 'Classements',
}
const toLocal = (s: string | null | undefined) => (s ? new Date(s).toISOString().slice(0, 16) : '')
const fromLocal = (s: string) => (s ? new Date(s).toISOString() : null)

export function Settings() {
  const can = useCan()
  const d = useRpc<Data>('settings_get')
  const [tab, setTab] = useState<'platform' | 'announcements' | 'events' | 'versions'>('platform')
  return (
    <>
      <PageHead title="Settings" sub="Configuration lue par l’application desktop au démarrage et toutes les 5 minutes (hub_status)." />
      <Tabs value={tab} onChange={setTab} items={[['platform', 'Fonctionnalités et maintenance'], ['announcements', 'Annonces'], ['events', 'Événements et récompenses'], ['versions', 'Versions']]} />
      <ErrorLine error={d.error} />
      {!d.data ? <Loading /> : (
        <>
          {tab === 'platform' && <Platform data={d.data} editable={can('settings.manage')} reload={d.reload} />}
          {tab === 'announcements' && <Announcements data={d.data} editable={can('settings.manage')} reload={d.reload} />}
          {tab === 'events' && <Events data={d.data} editable={can('settings.manage')} reload={d.reload} />}
          {tab === 'versions' && <Versions data={d.data} editable={can('settings.manage')} reload={d.reload} />}
        </>
      )}
    </>
  )
}

function SaveConfig({ k, value, onClose, title }: { k: string; value: unknown; onClose: () => void; title: string }) {
  return <ConfirmAction title={title} description="Appliqué à tous les launchers dans les 5 minutes." confirmLabel="Enregistrer" onClose={onClose} onConfirm={(reason) => rpc('settings_save', { key: k, value, reason })} />
}

function Platform({ data, editable, reload }: { data: Data; editable: boolean; reload: () => void }) {
  const [features, setFeatures] = useState(data.config.features?.value as Record<string, boolean>)
  const m = data.config.maintenance?.value as { active: boolean; message: string; starts_at: string | null; ends_at: string | null; scheduled: boolean }
  const [maint, setMaint] = useState(m)
  const [saving, setSaving] = useState<null | 'features' | 'maintenance'>(null)
  useEffect(() => setFeatures(data.config.features?.value as Record<string, boolean>), [data])
  return (
    <div className="grid-2">
      <Panel title="Fonctionnalités" actions={editable && <Button small kind="primary" onClick={() => setSaving('features')}>Enregistrer</Button>}>
        <p className="muted small">Une fonctionnalité désactivée est masquée dans le launcher (les données sont conservées).</p>
        {Object.entries(FEATURES).map(([k, l]) => (
          <label key={k} className="switch-row">
            <input type="checkbox" disabled={!editable} checked={features?.[k] !== false} onChange={(e) => setFeatures({ ...features, [k]: e.target.checked })} />
            <span>{l}</span>
            {features?.[k] === false ? <Status tone="warning" label="Désactivée" /> : <Status tone="good" label="Active" />}
          </label>
        ))}
        <p className="muted tiny">Modifié {dateTime(data.config.features?.updated_at)} {data.config.features?.updated_by && `par ${data.config.features.updated_by}`}</p>
      </Panel>
      <Panel title="Maintenance" actions={editable && <Button small kind={maint.active ? 'danger' : 'primary'} onClick={() => setSaving('maintenance')}>Enregistrer</Button>}>
        <label className="switch-row">
          <input type="checkbox" disabled={!editable} checked={maint.active} onChange={(e) => setMaint({ ...maint, active: e.target.checked })} />
          <span>Mode maintenance actif</span>
          {maint.active ? <Status tone="critical" label="Activé" /> : <Status tone="neutral" label="Désactivé" />}
        </label>
        <Field label="Message affiché dans le launcher"><textarea rows={3} maxLength={500} disabled={!editable} value={maint.message} onChange={(e) => setMaint({ ...maint, message: e.target.value })} /></Field>
        <div className="row">
          <Field label="Début prévu"><input type="datetime-local" disabled={!editable} value={toLocal(maint.starts_at)} onChange={(e) => setMaint({ ...maint, starts_at: fromLocal(e.target.value) })} /></Field>
          <Field label="Fin prévue"><input type="datetime-local" disabled={!editable} value={toLocal(maint.ends_at)} onChange={(e) => setMaint({ ...maint, ends_at: fromLocal(e.target.value) })} /></Field>
        </div>
        <label className="check"><input type="checkbox" disabled={!editable} checked={!!maint.scheduled} onChange={(e) => setMaint({ ...maint, scheduled: e.target.checked })} /> Annoncer à l’avance (bandeau avant le début)</label>
        <p className="muted small">Pendant la maintenance, le launcher affiche le message ; la bibliothèque locale reste utilisable.</p>
      </Panel>
      {saving === 'features' && <SaveConfig k="features" value={features} title="Enregistrer les fonctionnalités" onClose={() => { setSaving(null); reload() }} />}
      {saving === 'maintenance' && <SaveConfig k="maintenance" value={maint} title={maint.active ? 'Activer la maintenance' : 'Enregistrer la maintenance'} onClose={() => { setSaving(null); reload() }} />}
    </div>
  )
}

function Announcements({ data, editable, reload }: { data: Data; editable: boolean; reload: () => void }) {
  const [editing, setEditing] = useState<Partial<Announcement> | null>(null)
  const [deleting, setDeleting] = useState<Announcement | null>(null)
  const now = Date.now()
  return (
    <Panel title="Annonces globales" actions={editable && <Button small kind="primary" onClick={() => setEditing({ level: 'info', active: true })}>Nouvelle annonce</Button>} flush>
      {data.announcements.length === 0 ? <Empty>Aucune annonce.</Empty> : (
        <table className="table">
          <thead><tr><th>Titre</th><th>Niveau</th><th>Période</th><th>État</th><th>Auteur</th><th /></tr></thead>
          <tbody>{data.announcements.map((a) => {
            const live = a.active && new Date(a.starts_at).getTime() <= now && (!a.ends_at || new Date(a.ends_at).getTime() > now)
            return (
              <tr key={a.id}>
                <td><strong>{a.title}</strong><div className="muted small">{a.body}</div></td>
                <td><Badge tone={a.level === 'critical' ? 'critical' : a.level === 'warning' ? 'warning' : 'accent'}>{a.level}</Badge></td>
                <td className="small">{dateTime(a.starts_at)} → {a.ends_at ? dateTime(a.ends_at) : '∞'}</td>
                <td>{live ? <Status tone="good" label="Affichée" /> : !a.active ? <Status tone="neutral" label="Désactivée" /> : <Status tone="warning" label="Hors période" />}</td>
                <td className="muted small">{a.created_by}</td>
                <td className="row-actions">{editable && <><Button small kind="ghost" onClick={() => setEditing(a)}>Modifier</Button><Button small kind="ghost" onClick={() => setDeleting(a)}>Supprimer</Button></>}</td>
              </tr>
            )
          })}</tbody>
        </table>
      )}
      {editing && <AnnouncementEditor a={editing} onClose={() => { setEditing(null); reload() }} />}
      {deleting && <ConfirmAction title={`Supprimer « ${deleting.title} »`} description="L’annonce disparaît des launchers." confirmLabel="Supprimer" danger requireReason={false} onClose={() => { setDeleting(null); reload() }} onConfirm={() => rpc('announcement_delete', { id: deleting.id })} />}
    </Panel>
  )
}

function AnnouncementEditor({ a, onClose }: { a: Partial<Announcement>; onClose: () => void }) {
  const [x, setX] = useState(a)
  const [error, setError] = useState<unknown>(null)
  const toast = useToast()
  return (
    <Modal title={a.id ? 'Modifier l’annonce' : 'Nouvelle annonce'} onClose={onClose}>
      <form onSubmit={async (e) => { e.preventDefault(); try { await rpc('announcement_save', { announcement: x }); toast('Annonce enregistrée.'); onClose() } catch (err) { setError(err) } }}>
        <Field label="Titre"><input value={x.title ?? ''} onChange={(e) => setX({ ...x, title: e.target.value })} maxLength={80} required /></Field>
        <Field label="Texte"><textarea rows={4} value={x.body ?? ''} onChange={(e) => setX({ ...x, body: e.target.value })} maxLength={600} required /></Field>
        <div className="row">
          <Field label="Niveau"><select value={x.level} onChange={(e) => setX({ ...x, level: e.target.value })}><option value="info">Information</option><option value="event">Événement</option><option value="warning">Avertissement</option><option value="critical">Critique</option></select></Field>
          <Field label="Début"><input type="datetime-local" value={toLocal(x.starts_at)} onChange={(e) => setX({ ...x, starts_at: fromLocal(e.target.value) ?? undefined })} /></Field>
          <Field label="Fin (vide : sans fin)"><input type="datetime-local" value={toLocal(x.ends_at)} onChange={(e) => setX({ ...x, ends_at: fromLocal(e.target.value) })} /></Field>
        </div>
        <label className="check"><input type="checkbox" checked={x.active !== false} onChange={(e) => setX({ ...x, active: e.target.checked })} /> Active</label>
        <ErrorLine error={error} />
        <div className="modal__actions"><Button kind="ghost" onClick={onClose}>Annuler</Button><Button type="submit" kind="primary">Enregistrer</Button></div>
      </form>
    </Modal>
  )
}

const CAMPAIGN_KIND: Record<string, string> = { season: 'Défi saisonnier', event: 'Événement', community: 'Objectif communautaire', special: 'Récompense spéciale' }

function Events({ data, editable, reload }: { data: Data; editable: boolean; reload: () => void }) {
  const [editing, setEditing] = useState<Partial<Campaign> | null>(null)
  const [toggling, setToggling] = useState<{ id: string; name: string; active: boolean } | null>(null)
  return (
    <>
      <Panel title="Événements communautaires et récompenses (GH Coins)" actions={editable && <Button small kind="primary" onClick={() => setEditing({ kind: 'event', icon: 'calendar', coins: 100, threshold: 1, unit: 'count', metric: 'launches', active: true, sort: 100 })}>Nouvel événement</Button>} flush>
        {data.campaigns.length === 0 ? <Empty>Aucun événement.</Empty> : (
          <table className="table">
            <thead><tr><th>Événement</th><th>Type</th><th>Condition</th><th className="num">Coins</th><th>Période</th><th className="num">Versés</th><th>État</th><th /></tr></thead>
            <tbody>{data.campaigns.map((c) => (
              <tr key={c.id}>
                <td><strong>{c.name}</strong><div className="muted small">{c.description}</div></td>
                <td>{CAMPAIGN_KIND[c.kind] ?? c.kind}</td>
                <td className="mono small">{c.metric ? `${c.metric} ≥ ${c.threshold}${c.community_target ? ` · total ${num(c.community_target)}` : ''}` : 'compte actif'}</td>
                <td className="num">{num(c.coins)}</td>
                <td className="small">{dateTime(c.starts_at)} → {dateTime(c.ends_at)}</td>
                <td className="num">{num(c.claimed)}</td>
                <td>{c.active ? <Status tone="good" label="Actif" /> : <Status tone="neutral" label="Désactivé" />}</td>
                <td>{editable && <Button small kind="ghost" onClick={() => setEditing(c)}>Modifier</Button>}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </Panel>
      <Panel title="Défis hebdomadaires (catalogue)" flush>
        <table className="table table--compact"><tbody>{data.challenges.map((c) => (
          <tr key={c.id}><td>{c.name}</td><td>{c.difficulty}</td><td className="num">{c.xp} XP · {c.coins} coins</td>
            <td>{c.active ? <Status tone="good" label="Actif" /> : <Status tone="neutral" label="Désactivé" />}</td>
            <td>{editable && <Button small kind="ghost" onClick={() => setToggling({ id: c.id, name: c.name, active: !c.active })}>{c.active ? 'Désactiver' : 'Activer'}</Button>}</td></tr>
        ))}</tbody></table>
      </Panel>
      {editing && <CampaignEditor c={editing} onClose={() => { setEditing(null); reload() }} />}
      {toggling && <ConfirmAction title={`${toggling.active ? 'Activer' : 'Désactiver'} « ${toggling.name} »`} description="Pris en compte au prochain tirage des défis de la semaine." confirmLabel="Confirmer" onClose={() => { setToggling(null); reload() }} onConfirm={(reason) => rpc('challenge_toggle', { id: toggling.id, active: toggling.active, reason })} />}
    </>
  )
}

function CampaignEditor({ c, onClose }: { c: Partial<Campaign>; onClose: () => void }) {
  const [x, setX] = useState(c)
  const [error, setError] = useState<unknown>(null)
  const isNew = !c.name
  return (
    <Modal title={isNew ? 'Nouvel événement' : `Modifier « ${c.name} »`} onClose={onClose} wide>
      <form onSubmit={async (e) => { e.preventDefault(); try { await rpc('campaign_save', { campaign: x }); onClose() } catch (err) { setError(err) } }}>
        <div className="row">
          <Field label="Identifiant"><input value={x.id ?? ''} onChange={(e) => setX({ ...x, id: e.target.value })} disabled={!isNew} pattern="[a-z0-9_]{2,40}" required /></Field>
          <Field label="Type"><select value={x.kind} onChange={(e) => setX({ ...x, kind: e.target.value })}>{Object.entries(CAMPAIGN_KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <Field label="Nom"><input value={x.name ?? ''} onChange={(e) => setX({ ...x, name: e.target.value })} maxLength={60} required /></Field>
        </div>
        <Field label="Description"><input value={x.description ?? ''} onChange={(e) => setX({ ...x, description: e.target.value })} maxLength={200} required /></Field>
        <div className="row">
          <Field label="GH Coins"><input type="number" min={1} max={5000} value={x.coins ?? 100} onChange={(e) => setX({ ...x, coins: Number(e.target.value) })} /></Field>
          {x.kind !== 'special' && <Field label="Mesure"><input value={x.metric ?? ''} onChange={(e) => setX({ ...x, metric: e.target.value })} className="mono" /></Field>}
          {x.kind !== 'special' && <Field label="Seuil par joueur"><input type="number" min={1} value={x.threshold ?? 1} onChange={(e) => setX({ ...x, threshold: Number(e.target.value) })} /></Field>}
          {x.kind === 'community' && <Field label="Objectif collectif"><input type="number" min={1} value={x.community_target ?? 1000} onChange={(e) => setX({ ...x, community_target: Number(e.target.value) })} /></Field>}
        </div>
        <div className="row">
          <Field label="Début"><input type="datetime-local" value={toLocal(x.starts_at)} onChange={(e) => setX({ ...x, starts_at: fromLocal(e.target.value) ?? '' })} required /></Field>
          <Field label="Fin"><input type="datetime-local" value={toLocal(x.ends_at)} onChange={(e) => setX({ ...x, ends_at: fromLocal(e.target.value) ?? '' })} required /></Field>
          <Field label="Objet offert (identifiant, facultatif)"><input value={x.reward_item ?? ''} onChange={(e) => setX({ ...x, reward_item: e.target.value })} className="mono" /></Field>
        </div>
        <label className="check"><input type="checkbox" checked={x.active !== false} onChange={(e) => setX({ ...x, active: e.target.checked })} /> Actif</label>
        <p className="muted small">Évalué par le serveur à chaque synchronisation des joueurs (sync_trophies) ; versé une seule fois par compte.</p>
        <ErrorLine error={error} />
        <div className="modal__actions"><Button kind="ghost" onClick={onClose}>Annuler</Button><Button type="submit" kind="primary">Enregistrer</Button></div>
      </form>
    </Modal>
  )
}

function Versions({ data, editable, reload }: { data: Data; editable: boolean; reload: () => void }) {
  const v = data.config.versions?.value as { minimum: string | null; recommended: string | null }
  const [x, setX] = useState(v)
  const [saving, setSaving] = useState(false)
  const [latest, setLatest] = useState<string | null>(null)
  useEffect(() => {
    fetch('https://api.github.com/repos/toftofpxs/LuncherJeuxPc/releases/latest').then((r) => r.json()).then((j) => setLatest(String(j.tag_name ?? '').replace(/^v/, '') || null)).catch(() => {})
  }, [])
  return (
    <div className="grid-2">
      <Panel title="Utilisateurs par version du Hub" flush>
        {data.versions.length === 0 ? <Empty>Aucune version relevée (les launchers à partir de 0.2.51 la transmettent).</Empty> : (
          <table className="table"><thead><tr><th>Version</th><th className="num">Comptes</th><th className="num">Actifs 7 j</th></tr></thead>
            <tbody>{data.versions.map((r) => <tr key={r.version}><td className="mono">{r.version} {r.version === latest && <Badge tone="good">dernière</Badge>}</td><td className="num">{num(r.users)}</td><td className="num">{num(r.active_7d)}</td></tr>)}</tbody></table>
        )}
      </Panel>
      <Panel title="Mises à jour" actions={editable && <Button small kind="primary" onClick={() => setSaving(true)}>Enregistrer</Button>}>
        <dl className="facts"><dt>Dernière release publiée</dt><dd className="mono">{latest ?? 'inconnue (GitHub injoignable)'}</dd></dl>
        <div className="row">
          <Field label="Version recommandée" hint="bandeau « mise à jour conseillée » en dessous"><input value={x.recommended ?? ''} onChange={(e) => setX({ ...x, recommended: e.target.value || null })} placeholder="0.2.51" className="mono" disabled={!editable} /></Field>
          <Field label="Version minimale" hint="en dessous : mise à jour exigée"><input value={x.minimum ?? ''} onChange={(e) => setX({ ...x, minimum: e.target.value || null })} placeholder="0.2.40" className="mono" disabled={!editable} /></Field>
        </div>
      </Panel>
      {saving && <SaveConfig k="versions" value={x} title="Enregistrer les versions" onClose={() => { setSaving(false); reload() }} />}
    </div>
  )
}
