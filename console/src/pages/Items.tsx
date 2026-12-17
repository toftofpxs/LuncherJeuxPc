import { useMemo, useState } from 'react'
import { rpc } from '../api'
import { GLYPHS } from '../glyphs'
import { date, dateTime, num, RARITY_LABEL } from '../format'
import { Badge, Button, ConfirmAction, Empty, ErrorLine, Field, Loading, Modal, PageHead, Panel, Status, UserCell, useCan, useRpc, useToast, type UserCard } from '../ui'
import { Glyph } from './Trophies'

type Item = {
  id: string; kind: string; name: string; description: string; rarity: string; unlock: string; level_required: number
  trophy_required: string | null; cost: number; sort: number; active: boolean; collection: string | null
  available_from: string | null; available_until: string | null; released_at: string | null; featured: boolean
  art: { glyph: string; color: string } | null
  owners: number; purchases: number; revenue: number; equipped: number; on_sale: boolean
}
type Collection = { id: string; name: string; tagline: string; description: string; accent: string; starts_at: string | null; ends_at: string | null; sort: number; active: boolean }

const KINDS: Record<string, string> = {
  frame: 'Cadre', badge: 'Badge', background: 'Fond', color: 'Couleur', title: 'Titre', icon: 'Icône', effect: 'Effet', banner: 'Bannière', avatar: 'Avatar', theme: 'Thème',
}
const UNLOCK: Record<string, string> = { default: 'Offert à tous', level: 'Niveau', trophy: 'Trophée', shop: 'Boutique', event: 'Attribution / événement' }
// Couleurs des badges d'origine (launcher : src/components/trophies/trophies.css).
const BADGE_GLYPH: Record<string, string> = {
  badge_pioneer: 'flag', badge_social: 'chorus', badge_collector: 'vault', badge_marathon: 'runner', badge_pad: 'pad', badge_star: 'star',
  badge_bolt: 'bolt', badge_chip: 'chip', badge_planet: 'planet', badge_flag: 'flag', badge_snowflake: 'snowflake', badge_bat: 'bat', badge_gem: 'diamond',
}

function BadgeArt({ item, size = 22 }: { item: Pick<Item, 'id' | 'art'>; size?: number }) {
  const glyph = item.art?.glyph ?? BADGE_GLYPH[item.id] ?? 'star'
  const color = item.art?.color ?? '#9cc3ff'
  return <span className="badge-art" style={{ borderColor: color, width: size + 10, height: size + 10 }}><Glyph name={glyph} size={size} color={color} /></span>
}

export function Items({ mode }: { mode: 'badges' | 'store' }) {
  const can = useCan()
  const list = useRpc<{ collections: Collection[]; trophies: { id: string; name: string }[]; items: Item[] }>('items_list', mode === 'badges' ? { kind: 'badge' } : {}, [mode])
  const stats = useRpc<{ purchases_30d: number; coins_spent_30d: number; buyers_30d: number; recent: { at: string; user: UserCard; item: string; coins: number }[] }>(mode === 'store' && (can('store.view') || can('store.manage')) ? 'store_stats' : null)
  const [kind, setKind] = useState('')
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<Partial<Item> | null>(null)
  const [holders, setHolders] = useState<Item | null>(null)
  const [deleting, setDeleting] = useState<Item | null>(null)
  const [collection, setCollection] = useState<Partial<Collection> | null>(null)
  const canEdit = (k: string) => (k === 'badge' ? can('badges.manage') || can('store.manage') : can('store.manage'))
  const rows = useMemo(() => (list.data?.items ?? []).filter((i) => (!kind || i.kind === kind) && (!q || `${i.id} ${i.name}`.toLowerCase().includes(q.toLowerCase()))), [list.data, kind, q])
  const s = mode === 'store' && stats.data && 'purchases_30d' in stats.data ? stats.data : null

  return (
    <>
      <PageHead
        title={mode === 'badges' ? 'Badges' : 'Store'}
        sub={mode === 'badges' ? 'Badges affichés à côté du pseudo. Les badges créés ici portent leur visuel (glyphe + couleur), publié au launcher.' : 'Objets cosmétiques, prix, périodes de vente, collections.'}
        actions={canEdit(mode === 'badges' ? 'badge' : 'frame') && <Button kind="primary" onClick={() => setEditing({ kind: mode === 'badges' ? 'badge' : 'frame', rarity: 'common', unlock: mode === 'badges' ? 'event' : 'shop', cost: mode === 'badges' ? 0 : 200, level_required: 1, sort: 1000, active: true, featured: false, art: mode === 'badges' ? { glyph: 'star', color: '#5b9cff' } : null })}>{mode === 'badges' ? 'Nouveau badge' : 'Nouvel objet'}</Button>}
      />
      {s && (
        <div className="kpis kpis--4">
          <div className="kpi"><span className="kpi__label">Achats (30 j)</span><span className="kpi__value">{num(s.purchases_30d)}</span></div>
          <div className="kpi"><span className="kpi__label">GH Coins dépensés (30 j)</span><span className="kpi__value">{num(s.coins_spent_30d)}</span></div>
          <div className="kpi"><span className="kpi__label">Acheteurs (30 j)</span><span className="kpi__value">{num(s.buyers_30d)}</span></div>
          <div className="kpi"><span className="kpi__label">Objets</span><span className="kpi__value">{num(list.data?.items.length)}</span></div>
        </div>
      )}
      <div className="toolbar">
        <input type="search" placeholder="Rechercher…" value={q} onChange={(e) => setQ(e.target.value)} className="grow" aria-label="Recherche" />
        {mode === 'store' && (
          <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Type">
            <option value="">Tous les types</option>
            {Object.entries(KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        )}
      </div>
      <ErrorLine error={list.error} />
      <Panel flush>
        {!list.data ? <Loading /> : rows.length === 0 ? <Empty>Aucun objet.</Empty> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Objet</th>{mode === 'store' && <th>Type</th>}<th>Rareté</th><th>Obtention</th><th>Collection</th><th className="num">Possédé</th><th className="num">Porté</th>{mode === 'store' && <th className="num">Ventes</th>}<th>État</th><th /></tr></thead>
              <tbody>
                {rows.map((i) => (
                  <tr key={i.id}>
                    <td><div className="item-cell">{i.kind === 'badge' && <BadgeArt item={i} />}<div><strong>{i.name}</strong><div className="muted small">{i.description}</div><div className="mono tiny muted">{i.id}</div></div></div></td>
                    {mode === 'store' && <td>{KINDS[i.kind] ?? i.kind}</td>}
                    <td>{RARITY_LABEL[i.rarity] ?? i.rarity}</td>
                    <td>{UNLOCK[i.unlock]}{i.unlock === 'shop' && <> · <strong>{num(i.cost)}</strong> coins</>}{i.unlock === 'level' && ` ${i.level_required}`}{i.unlock === 'trophy' && <span className="mono small"> {i.trophy_required}</span>}
                      {(i.available_from || i.available_until) && <div className="muted tiny">{date(i.available_from)} → {date(i.available_until)}</div>}</td>
                    <td>{list.data!.collections.find((c) => c.id === i.collection)?.name ?? '—'}</td>
                    <td className="num"><button type="button" className="link-btn" onClick={() => setHolders(i)}>{num(i.owners)}</button></td>
                    <td className="num">{num(i.equipped)}</td>
                    {mode === 'store' && <td className="num">{num(i.purchases)} <span className="muted">· {num(i.revenue)} c</span></td>}
                    <td>{!i.active ? <Status tone="neutral" label="Désactivé" /> : i.unlock === 'shop' ? (i.on_sale ? <Status tone="good" label="En vente" /> : <Status tone="warning" label="Hors période" />) : <Status tone="good" label="Actif" />}{i.featured && <Badge tone="accent">vedette</Badge>}</td>
                    <td className="row-actions">{canEdit(i.kind) && <><Button small kind="ghost" onClick={() => setEditing(i)}>Modifier</Button>{i.owners === 0 && i.purchases === 0 && <Button small kind="ghost" onClick={() => setDeleting(i)}>Supprimer</Button>}</>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {mode === 'store' && list.data && (
        <div className="grid-2">
          <Panel title="Collections" actions={can('store.manage') && <Button small onClick={() => setCollection({ accent: '#5b9cff', sort: 100, active: true })}>Nouvelle collection</Button>} flush>
            <table className="table table--compact">
              <tbody>{list.data.collections.map((c) => (
                <tr key={c.id}>
                  <td><span className="swatch" style={{ background: c.accent }} /> <strong>{c.name}</strong> <span className="muted">{c.tagline}</span></td>
                  <td className="muted small">{c.starts_at || c.ends_at ? `${date(c.starts_at)} → ${date(c.ends_at)}` : 'permanente'}</td>
                  <td>{c.active ? '' : <Status tone="neutral" label="Désactivée" />}</td>
                  <td>{can('store.manage') && <Button small kind="ghost" onClick={() => setCollection(c)}>Modifier</Button>}</td>
                </tr>
              ))}</tbody>
            </table>
          </Panel>
          <Panel title="Derniers achats" flush>
            {!s || s.recent.length === 0 ? <Empty>Aucun achat.</Empty> : (
              <table className="table table--compact"><tbody>{s.recent.map((r, idx) => <tr key={idx}><td>{dateTime(r.at)}</td><td><UserCell user={r.user} /></td><td className="mono small">{r.item}</td><td className="num">{num(r.coins)}</td></tr>)}</tbody></table>
            )}
          </Panel>
        </div>
      )}

      {editing && list.data && <ItemEditor item={editing} collections={list.data.collections} trophies={list.data.trophies} lockKind={mode === 'badges'} onClose={() => { setEditing(null); list.reload() }} />}
      {holders && <ItemHolders item={holders} onClose={() => setHolders(null)} />}
      {deleting && <ConfirmAction title={`Supprimer « ${deleting.name} »`} description="Possible seulement pour un objet que personne ne possède et jamais vendu." confirmLabel="Supprimer" danger onClose={() => { setDeleting(null); list.reload() }} onConfirm={(reason) => rpc('item_delete', { id: deleting.id, reason })} />}
      {collection && <CollectionEditor collection={collection} onClose={() => { setCollection(null); list.reload() }} />}
    </>
  )
}

const toLocal = (s: string | null | undefined) => (s ? new Date(s).toISOString().slice(0, 16) : '')
const fromLocal = (s: string) => (s ? new Date(s).toISOString() : '')

function ItemEditor({ item, collections, trophies, lockKind, onClose }: { item: Partial<Item>; collections: Collection[]; trophies: { id: string; name: string }[]; lockKind: boolean; onClose: () => void }) {
  const isNew = !item.id
  const [t, setT] = useState<Partial<Item>>(item)
  const [reason, setReason] = useState('')
  const [error, setError] = useState<unknown>(null)
  const toast = useToast()
  const set = <K extends keyof Item>(k: K, v: Item[K]) => setT((x) => ({ ...x, [k]: v }))
  return (
    <Modal title={isNew ? 'Nouvel objet' : `Modifier « ${item.name} »`} onClose={onClose} wide>
      <form onSubmit={async (e) => {
        e.preventDefault()
        try {
          await rpc('item_save', { item: { ...t, cost: t.unlock === 'shop' ? t.cost : 0, trophy_required: t.unlock === 'trophy' ? t.trophy_required : '' }, reason })
          toast('Objet enregistré.')
          onClose()
        } catch (err) {
          setError(err)
        }
      }}>
        <div className="row">
          <Field label="Identifiant" hint="définitif : a-z, 0-9, _"><input value={t.id ?? ''} onChange={(e) => set('id', e.target.value)} disabled={!isNew} pattern="[a-z0-9_]{2,40}" required /></Field>
          <Field label="Type"><select value={t.kind} onChange={(e) => set('kind', e.target.value)} disabled={!isNew || lockKind}>{Object.entries(KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <Field label="Nom"><input value={t.name ?? ''} onChange={(e) => set('name', e.target.value)} maxLength={40} required /></Field>
        </div>
        <Field label="Description"><input value={t.description ?? ''} onChange={(e) => set('description', e.target.value)} maxLength={160} required /></Field>
        <div className="row">
          <Field label="Rareté"><select value={t.rarity} onChange={(e) => set('rarity', e.target.value)}>{['common', 'rare', 'epic', 'legendary'].map((r) => <option key={r} value={r}>{RARITY_LABEL[r]}</option>)}</select></Field>
          <Field label="Obtention"><select value={t.unlock} onChange={(e) => set('unlock', e.target.value)}>{Object.entries(UNLOCK).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          {t.unlock === 'shop' && <Field label="Prix (GH Coins)"><input type="number" min={1} max={100000} value={t.cost ?? 0} onChange={(e) => set('cost', Number(e.target.value))} /></Field>}
          {(t.unlock === 'level' || t.unlock === 'shop') && <Field label="Niveau minimal"><input type="number" min={1} max={99} value={t.level_required ?? 1} onChange={(e) => set('level_required', Number(e.target.value))} /></Field>}
          {t.unlock === 'trophy' && <Field label="Trophée requis"><select value={t.trophy_required ?? ''} onChange={(e) => set('trophy_required', e.target.value)} required><option value="">Choisir…</option>{trophies.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>}
        </div>
        <div className="row">
          <Field label="Collection"><select value={t.collection ?? ''} onChange={(e) => set('collection', e.target.value || null)}><option value="">Aucune</option>{collections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
          <Field label="En vente à partir du"><input type="datetime-local" value={toLocal(t.available_from)} onChange={(e) => set('available_from', fromLocal(e.target.value))} /></Field>
          <Field label="Jusqu’au"><input type="datetime-local" value={toLocal(t.available_until)} onChange={(e) => set('available_until', fromLocal(e.target.value))} /></Field>
          <Field label="Ordre"><input type="number" value={t.sort ?? 0} onChange={(e) => set('sort', Number(e.target.value))} /></Field>
        </div>
        {t.kind === 'badge' && (
          <Field label="Visuel du badge">
            <div className="art-editor">
              <BadgeArt item={{ id: t.id ?? '', art: t.art ?? { glyph: 'star', color: '#5b9cff' } }} size={26} />
              <input type="color" value={t.art?.color ?? '#5b9cff'} onChange={(e) => set('art', { glyph: t.art?.glyph ?? 'star', color: e.target.value })} aria-label="Couleur" />
              <div className="glyph-picker">
                {Object.keys(GLYPHS).map((g) => (
                  <button type="button" key={g} className={`glyph-btn ${t.art?.glyph === g ? 'is-active' : ''}`} onClick={() => set('art', { glyph: g, color: t.art?.color ?? '#5b9cff' })} title={g} aria-pressed={t.art?.glyph === g}><Glyph name={g} /></button>
                ))}
              </div>
            </div>
          </Field>
        )}
        {t.kind !== 'badge' && isNew && <p className="muted small">Un nouvel objet d’un autre type s’affiche dans le launcher avec un aperçu neutre tant qu’aucun visuel dédié n’y est ajouté.</p>}
        <div className="row">
          <label className="check"><input type="checkbox" checked={t.active !== false} onChange={(e) => set('active', e.target.checked)} /> Actif (désactivé : retiré de la vente, conservé par ses possesseurs)</label>
          <label className="check"><input type="checkbox" checked={!!t.featured} onChange={(e) => set('featured', e.target.checked)} /> Mis en avant</label>
        </div>
        <Field label="Motif (audit, facultatif)"><input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} /></Field>
        <ErrorLine error={error} />
        <div className="modal__actions"><Button kind="ghost" onClick={onClose}>Annuler</Button><Button type="submit" kind="primary">Enregistrer</Button></div>
      </form>
    </Modal>
  )
}

function ItemHolders({ item, onClose }: { item: Item; onClose: () => void }) {
  const h = useRpc<{ user: UserCard; paid: number; acquired_at: string }[]>('item_holders', { item: item.id })
  return (
    <Modal title={`${item.name} — ${num(item.owners)} possesseur(s)`} onClose={onClose}>
      {!h.data ? <Loading /> : h.data.length === 0 ? <Empty>Personne pour l’instant.</Empty> : (
        <table className="table table--compact"><tbody>{h.data.map((r) => <tr key={r.user?.id}><td><UserCell user={r.user} /></td><td className="num">{r.paid ? `${num(r.paid)} coins` : 'offert'}</td><td className="muted">{date(r.acquired_at)}</td></tr>)}</tbody></table>
      )}
      <p className="muted small">Attribuer ou retirer : depuis la fiche du joueur (Users).</p>
    </Modal>
  )
}

function CollectionEditor({ collection, onClose }: { collection: Partial<Collection>; onClose: () => void }) {
  const isNew = !collection.id
  const [c, setC] = useState<Partial<Collection>>(collection)
  const [error, setError] = useState<unknown>(null)
  const set = <K extends keyof Collection>(k: K, v: Collection[K]) => setC((x) => ({ ...x, [k]: v }))
  return (
    <Modal title={isNew ? 'Nouvelle collection' : `Modifier « ${collection.name} »`} onClose={onClose}>
      <form onSubmit={async (e) => {
        e.preventDefault()
        try {
          await rpc('collection_save', { collection: c })
          onClose()
        } catch (err) {
          setError(err)
        }
      }}>
        <div className="row">
          <Field label="Identifiant"><input value={c.id ?? ''} onChange={(e) => set('id', e.target.value)} disabled={!isNew} pattern="[a-z0-9_]{2,40}" required /></Field>
          <Field label="Nom"><input value={c.name ?? ''} onChange={(e) => set('name', e.target.value)} maxLength={40} required /></Field>
          <Field label="Couleur"><input type="color" value={c.accent ?? '#5b9cff'} onChange={(e) => set('accent', e.target.value)} /></Field>
        </div>
        <Field label="Accroche"><input value={c.tagline ?? ''} onChange={(e) => set('tagline', e.target.value)} maxLength={80} required /></Field>
        <Field label="Description"><textarea value={c.description ?? ''} onChange={(e) => set('description', e.target.value)} maxLength={240} required rows={3} /></Field>
        <div className="row">
          <Field label="Début (vide : permanente)"><input type="datetime-local" value={toLocal(c.starts_at)} onChange={(e) => set('starts_at', fromLocal(e.target.value) || null)} /></Field>
          <Field label="Fin"><input type="datetime-local" value={toLocal(c.ends_at)} onChange={(e) => set('ends_at', fromLocal(e.target.value) || null)} /></Field>
        </div>
        <label className="check"><input type="checkbox" checked={c.active !== false} onChange={(e) => set('active', e.target.checked)} /> Active</label>
        <ErrorLine error={error} />
        <div className="modal__actions"><Button kind="ghost" onClick={onClose}>Annuler</Button><Button type="submit" kind="primary">Enregistrer</Button></div>
      </form>
    </Modal>
  )
}
