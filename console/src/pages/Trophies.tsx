import { useMemo, useState } from 'react'
import { rpc } from '../api'
import { GLYPHS } from '../glyphs'
import { date, num, RARITY_LABEL } from '../format'
import { Badge, Button, Empty, ErrorLine, Field, Loading, Modal, PageHead, Panel, Status, UserCell, useCan, useRpc, useToast, type UserCard } from '../ui'

export type Trophy = {
  id: string; category: string; rarity: string; name: string; description: string; icon: string; xp: number
  coins: number | null; default_coins: number; metric: string; threshold: number; hidden: boolean; sort: number; active: boolean
  holders: number; holders_7d: number; rate: number; revoked: number; updated_at: string
}

export function Glyph({ name, size = 18, color = 'currentColor' }: { name: string; size?: number; color?: string }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke={color} strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={GLYPHS[name] ?? GLYPHS.trophy} />
    </svg>
  )
}

const CATEGORY: Record<string, string> = { discovery: 'Découverte', social: 'Social', gaming: 'Jeu', progression: 'Progression' }

export function Trophies() {
  const can = useCan()
  const list = useRpc<{ players: number; metrics: string[]; trophies: Trophy[] }>('trophies_list')
  const [editing, setEditing] = useState<Partial<Trophy> | null>(null)
  const [holders, setHolders] = useState<Trophy | null>(null)
  const [q, setQ] = useState('')
  const [cat, setCat] = useState('')
  const rows = useMemo(() => (list.data?.trophies ?? []).filter((t) =>
    (!cat || t.category === cat) && (!q || `${t.id} ${t.name} ${t.description}`.toLowerCase().includes(q.toLowerCase()))), [list.data, q, cat])

  return (
    <>
      <PageHead title="Trophies" sub={list.data ? `${list.data.trophies.length} trophées · taux de déblocage sur ${num(list.data.players)} comptes` : undefined}
        actions={can('trophies.manage') && <Button kind="primary" onClick={() => setEditing({ category: 'progression', rarity: 'bronze', icon: 'trophy', xp: 20, metric: 'launches', threshold: 1, hidden: false, sort: 1000, active: true })}>Nouveau trophée</Button>} />
      <div className="toolbar">
        <input type="search" placeholder="Rechercher…" value={q} onChange={(e) => setQ(e.target.value)} className="grow" aria-label="Recherche" />
        <select value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Catégorie">
          <option value="">Toutes catégories</option>
          {Object.entries(CATEGORY).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </div>
      <ErrorLine error={list.error} />
      <Panel flush>
        {!list.data ? <Loading /> : rows.length === 0 ? <Empty>Aucun trophée.</Empty> : (
          <div className="table-wrap">
            <table className="table table--hover">
              <thead><tr><th /><th>Trophée</th><th>Catégorie</th><th>Rareté</th><th>Condition</th><th className="num">XP</th><th className="num">Coins</th><th className="num">Débloqué</th><th className="num">7 j</th><th>État</th><th /></tr></thead>
              <tbody>
                {rows.map((t) => (
                  <tr key={t.id}>
                    <td><span className={`medal medal--${t.rarity}`}><Glyph name={t.icon} /></span></td>
                    <td><strong>{t.name}</strong>{t.hidden && <Badge>secret</Badge>}<div className="muted small">{t.description}</div><div className="mono tiny muted">{t.id}</div></td>
                    <td>{CATEGORY[t.category] ?? t.category}</td>
                    <td>{RARITY_LABEL[t.rarity] ?? t.rarity}</td>
                    <td className="mono small">{t.metric} ≥ {num(t.threshold)}</td>
                    <td className="num">{t.xp}</td>
                    <td className="num">{num(t.coins ?? t.default_coins)}{t.coins === null && <span className="muted tiny"> (rareté)</span>}</td>
                    <td className="num"><button type="button" className="link-btn" onClick={() => setHolders(t)}>{num(t.holders)}</button> <span className="muted">· {t.rate} %</span></td>
                    <td className="num">{num(t.holders_7d)}</td>
                    <td>{t.active ? <Status tone="good" label="Actif" /> : <Status tone="neutral" label="Désactivé" />}</td>
                    <td>{can('trophies.manage') && <Button small kind="ghost" onClick={() => setEditing(t)}>Modifier</Button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      {editing && list.data && <TrophyEditor trophy={editing} metrics={list.data.metrics} onClose={() => { setEditing(null); list.reload() }} />}
      {holders && <Holders trophy={holders} onClose={() => setHolders(null)} />}
    </>
  )
}

function TrophyEditor({ trophy, metrics, onClose }: { trophy: Partial<Trophy>; metrics: string[]; onClose: () => void }) {
  const isNew = !trophy.id
  const [t, setT] = useState<Partial<Trophy>>(trophy)
  const [reason, setReason] = useState('')
  const [error, setError] = useState<unknown>(null)
  const toast = useToast()
  const set = <K extends keyof Trophy>(k: K, v: Trophy[K]) => setT((x) => ({ ...x, [k]: v }))
  return (
    <Modal title={isNew ? 'Nouveau trophée' : `Modifier « ${trophy.name} »`} onClose={onClose} wide>
      <form onSubmit={async (e) => {
        e.preventDefault()
        try {
          await rpc('trophy_save', { trophy: { ...t, coins: t.coins ?? '' }, reason })
          toast('Trophée enregistré.')
          onClose()
        } catch (err) {
          setError(err)
        }
      }}>
        <div className="row">
          <Field label="Identifiant" hint="définitif : a-z, 0-9, _"><input value={t.id ?? ''} onChange={(e) => set('id', e.target.value)} disabled={!isNew} pattern="[a-z0-9_]{2,40}" required /></Field>
          <Field label="Nom"><input value={t.name ?? ''} onChange={(e) => set('name', e.target.value)} maxLength={60} required /></Field>
        </div>
        <Field label="Description"><input value={t.description ?? ''} onChange={(e) => set('description', e.target.value)} maxLength={200} required /></Field>
        <div className="row">
          <Field label="Catégorie"><select value={t.category} onChange={(e) => set('category', e.target.value)}>{Object.entries(CATEGORY).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <Field label="Rareté"><select value={t.rarity} onChange={(e) => set('rarity', e.target.value)}>{['bronze', 'silver', 'gold', 'platinum', 'legendary'].map((r) => <option key={r} value={r}>{RARITY_LABEL[r]}</option>)}</select></Field>
          <Field label="XP"><input type="number" min={0} max={5000} value={t.xp ?? 0} onChange={(e) => set('xp', Number(e.target.value))} /></Field>
          <Field label="GH Coins" hint="vide : selon la rareté"><input type="number" min={0} max={5000} value={t.coins ?? ''} onChange={(e) => set('coins', e.target.value === '' ? null : Number(e.target.value))} /></Field>
        </div>
        <div className="row">
          <Field label="Mesure (évaluée par le serveur)"><select value={t.metric} onChange={(e) => set('metric', e.target.value)}>{metrics.map((m) => <option key={m} value={m}>{m}</option>)}</select></Field>
          <Field label="Seuil"><input type="number" min={1} value={t.threshold ?? 1} onChange={(e) => set('threshold', Number(e.target.value))} /></Field>
          <Field label="Ordre"><input type="number" value={t.sort ?? 0} onChange={(e) => set('sort', Number(e.target.value))} /></Field>
        </div>
        <Field label="Icône (glyphe du launcher)">
          <div className="glyph-picker">
            {Object.keys(GLYPHS).map((g) => (
              <button type="button" key={g} className={`glyph-btn ${t.icon === g ? 'is-active' : ''}`} onClick={() => set('icon', g)} title={g} aria-pressed={t.icon === g}><Glyph name={g} /></button>
            ))}
          </div>
        </Field>
        <div className="row">
          <label className="check"><input type="checkbox" checked={!!t.hidden} onChange={(e) => set('hidden', e.target.checked)} /> Secret (masqué tant qu’il n’est pas débloqué)</label>
          <label className="check"><input type="checkbox" checked={t.active !== false} onChange={(e) => set('active', e.target.checked)} /> Actif (désactivé : plus aucun déblocage, déjà obtenus conservés)</label>
        </div>
        <Field label="Motif (audit, facultatif)"><input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} /></Field>
        <ErrorLine error={error} />
        <div className="modal__actions"><Button kind="ghost" onClick={onClose}>Annuler</Button><Button type="submit" kind="primary">Enregistrer</Button></div>
      </form>
    </Modal>
  )
}

function Holders({ trophy, onClose }: { trophy: Trophy; onClose: () => void }) {
  const h = useRpc<{ user: UserCard; unlocked_at: string }[]>('trophy_holders', { trophy: trophy.id })
  return (
    <Modal title={`${trophy.name} — ${num(trophy.holders)} joueur(s)`} onClose={onClose}>
      {!h.data ? <Loading /> : h.data.length === 0 ? <Empty>Personne pour l’instant.</Empty> : (
        <table className="table table--compact"><tbody>{h.data.map((r) => <tr key={r.user?.id}><td><UserCell user={r.user} /></td><td className="muted">{date(r.unlocked_at)}</td></tr>)}</tbody></table>
      )}
      <p className="muted small">Attribuer ou retirer : depuis la fiche du joueur (Users).</p>
    </Modal>
  )
}
