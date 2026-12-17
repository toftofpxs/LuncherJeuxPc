import { useState } from 'react'
import { rpc } from '../api'
import { HBars } from '../charts'
import { dateTime, num } from '../format'
import { Button, ConfirmAction, Empty, ErrorLine, Loading, PageHead, Panel, UserCell, useCan, useRpc, type UserCard } from '../ui'

type Entry = {
  id: number; at: string; user: UserCard; kind: string; source: string; amount: number; balance_before: number; balance_after: number
  reason: string; item: string | null; admin: string | null; reverses: number | null; reversed_by: number | null
}
const KIND: Record<string, string> = {
  trophy: 'Trophée', challenge: 'Défi', season: 'Saison', event: 'Événement', community: 'Communauté', special: 'Spéciale', purchase: 'Achat', admin: 'Administration',
}

export function Economy() {
  const can = useCan()
  const ov = useRpc<{
    circulation: number; earned: number; spent: number; adjusted: number; wallets: number
    by_kind_30d: { kind: string; amount: number; count: number }[]
    top_holders: { user: UserCard; balance: number }[]
    top_items_30d: { item: string; name: string; count: number; coins: number }[]
  }>('economy_overview')
  const [kind, setKind] = useState('')
  const [user, setUser] = useState('')
  const [before, setBefore] = useState<number | null>(null)
  const ledger = useRpc<Entry[]>('ledger', { kind, user: user.trim(), before: before ?? '', limit: 100 })
  const [reversing, setReversing] = useState<Entry | null>(null)

  return (
    <>
      <PageHead title="Economy" sub="GH Coins : soldes, registre complet, corrections. Aucun solde n’est modifié sans une ligne de registre traçable." />
      <ErrorLine error={ov.error} />
      {ov.data && (
        <>
          <div className="kpis kpis--4">
            <div className="kpi"><span className="kpi__label">En circulation</span><span className="kpi__value">{num(ov.data.circulation)}</span><span className="kpi__sub">{num(ov.data.wallets)} portefeuilles</span></div>
            <div className="kpi"><span className="kpi__label">Gagnés au total</span><span className="kpi__value">{num(ov.data.earned)}</span></div>
            <div className="kpi"><span className="kpi__label">Dépensés en boutique</span><span className="kpi__value">{num(ov.data.spent)}</span></div>
            <div className="kpi"><span className="kpi__label">Ajustements administratifs</span><span className="kpi__value">{num(ov.data.adjusted)}</span></div>
          </div>
          <div className="grid-3">
            <Panel title="Mouvements par origine (30 j)"><HBars rows={ov.data.by_kind_30d.map((k) => ({ label: KIND[k.kind] ?? k.kind, value: Math.abs(Number(k.amount)), extra: `${num(k.count)} op.` }))} valueLabel="GH Coins" /></Panel>
            <Panel title="Objets les plus achetés (30 j)"><HBars rows={ov.data.top_items_30d.map((i) => ({ label: i.name, value: Number(i.coins), extra: `${num(i.count)} achat(s)` }))} valueLabel="GH Coins" /></Panel>
            <Panel title="Plus gros soldes" flush>
              <table className="table table--compact"><tbody>{ov.data.top_holders.map((h) => <tr key={h.user?.id}><td><UserCell user={h.user} /></td><td className="num">{num(h.balance)}</td></tr>)}</tbody></table>
            </Panel>
          </div>
        </>
      )}
      <Panel
        title="Registre des transactions"
        flush
        actions={
          <div className="filters">
            <input placeholder="UUID du joueur" value={user} onChange={(e) => { setUser(e.target.value); setBefore(null) }} aria-label="Joueur" className="mono" size={38} />
            <select value={kind} onChange={(e) => { setKind(e.target.value); setBefore(null) }} aria-label="Origine">
              <option value="">Toutes origines</option>
              {Object.entries(KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </div>
        }
      >
        <ErrorLine error={ledger.error} />
        {!ledger.data ? <Loading /> : ledger.data.length === 0 ? <Empty>Aucune opération.</Empty> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>#</th><th>Date</th><th>Joueur</th><th>Origine</th><th>Motif</th><th className="num">Montant</th><th className="num">Avant</th><th className="num">Après</th><th>Administrateur</th><th /></tr></thead>
              <tbody>
                {ledger.data.map((e) => (
                  <tr key={e.id}>
                    <td className="mono muted">{e.id}</td>
                    <td>{dateTime(e.at)}</td>
                    <td><UserCell user={e.user} /></td>
                    <td>{KIND[e.kind] ?? e.kind}{e.item && <span className="muted mono small"> · {e.item}</span>}</td>
                    <td>{e.reason}{e.reverses && <span className="muted"> (corrige #{e.reverses})</span>}{e.reversed_by && <span className="muted"> (corrigé par #{e.reversed_by})</span>}</td>
                    <td className={`num ${e.amount < 0 ? 'neg' : 'pos'}`}>{e.amount > 0 ? '+' : ''}{num(e.amount)}</td>
                    <td className="num muted">{num(e.balance_before)}</td>
                    <td className="num">{num(e.balance_after)}</td>
                    <td className="muted small">{e.admin ?? '—'}</td>
                    <td>{can('economy.adjust') && !e.reverses && !e.reversed_by && <Button small kind="ghost" onClick={() => setReversing(e)}>Corriger</Button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {ledger.data && ledger.data.length === 100 && <div className="pager"><Button small kind="ghost" onClick={() => setBefore(ledger.data![ledger.data!.length - 1].id)}>Plus ancien</Button></div>}
      </Panel>
      {reversing && (
        <ConfirmAction
          title={`Corriger l’opération #${reversing.id}`}
          description={<>Une écriture inverse de <strong>{reversing.amount > 0 ? '−' : '+'}{num(Math.abs(reversing.amount))}</strong> GH Coins est ajoutée au registre, liée à l’originale (qui reste visible). {reversing.kind === 'purchase' && 'L’objet acheté reste dans l’inventaire : retirez-le depuis la fiche du joueur si nécessaire.'}</>}
          confirmLabel="Corriger"
          onClose={() => { setReversing(null); ledger.reload(); ov.reload() }}
          onConfirm={(reason) => rpc('coins_reverse', { entry: reversing.id, reason })}
        />
      )}
    </>
  )
}
