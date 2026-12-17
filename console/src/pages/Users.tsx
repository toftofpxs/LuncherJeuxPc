import { useState } from 'react'
import { rpc } from '../api'
import { ago, date, dateTime, hubId, levelOfXp, MAX_LEVEL, num, RARITY_LABEL, STATE_LABEL, xpForLevel } from '../format'
import {
  Avatar, Badge, Button, ConfirmAction, Empty, ErrorLine, Field, Loading, PageHead, Pager, Panel, Status, Tabs, useCan, useRpc,
} from '../ui'

type Row = {
  id: string; username: string; hub_id: string; avatar_path: string | null; created_at: string; email: string | null
  last_seen: string | null; online: boolean; level: number; coins: number; trophies: number; state: string
}

export function stateStatus(state: string) {
  return <Status tone={state === 'active' ? 'good' : state === 'suspended' ? 'warning' : 'critical'} label={STATE_LABEL[state] ?? state} />
}

export function Users() {
  const [q, setQ] = useState('')
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [sort, setSort] = useState('joined_desc')
  const [page, setPage] = useState(1)
  const list = useRpc<{ total: number; page: number; size: number; rows: Row[] }>('users_list', {
    q: query, status, joined_from: from ? `${from}T00:00:00Z` : '', joined_to: to ? `${to}T23:59:59Z` : '', sort, page, size: 50,
  })
  return (
    <>
      <PageHead title="Users" sub="Comptes Gaming Hub (base réelle). Recherche par pseudo, identifiant GH, UUID ou adresse e-mail." />
      <form className="toolbar" onSubmit={(e) => { e.preventDefault(); setPage(1); setQuery(q.trim()) }}>
        <input type="search" placeholder="Pseudo, GH-1234-5678, UUID, adresse…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Recherche" className="grow" />
        <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1) }} aria-label="Statut">
          <option value="">Tous les statuts</option>
          <option value="online">Connectés</option>
          <option value="active">Actifs</option>
          <option value="suspended">Suspendus</option>
          <option value="banned">Bannis</option>
        </select>
        <label className="inline">Inscrit du <input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1) }} /></label>
        <label className="inline">au <input type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1) }} /></label>
        <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Tri">
          <option value="joined_desc">Plus récents</option>
          <option value="joined_asc">Plus anciens</option>
          <option value="seen_desc">Dernière activité</option>
          <option value="level_desc">Niveau</option>
          <option value="coins_desc">GH Coins</option>
          <option value="name_asc">Pseudo A→Z</option>
        </select>
        <Button type="submit" kind="primary">Rechercher</Button>
      </form>
      <ErrorLine error={list.error} />
      <Panel flush>
        {!list.data ? <Loading /> : list.data.rows.length === 0 ? <Empty>Aucun compte ne correspond.</Empty> : (
          <div className="table-wrap">
            <table className="table table--hover">
              <thead><tr><th>Joueur</th><th>Identifiant</th><th>Adresse</th><th>Inscription</th><th>Dernière activité</th><th className="num">Niveau</th><th className="num">Coins</th><th className="num">Trophées</th><th>Statut</th></tr></thead>
              <tbody>
                {list.data.rows.map((u) => (
                  <tr key={u.id} onClick={() => (window.location.hash = `#/users/${u.id}`)}>
                    <td><a className="user-cell" href={`#/users/${u.id}`}><Avatar path={u.avatar_path} name={u.username} /><span className="user-cell__name">{u.username}</span>{u.online && <Badge tone="good">en ligne</Badge>}</a></td>
                    <td className="mono">{hubId(u.hub_id)}</td>
                    <td className="mono small">{u.email ?? '—'}</td>
                    <td>{date(u.created_at)}</td>
                    <td>{ago(u.last_seen)}</td>
                    <td className="num">{u.level}</td>
                    <td className="num">{num(u.coins)}</td>
                    <td className="num">{u.trophies}</td>
                    <td>{stateStatus(u.state)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {list.data && <Pager page={list.data.page} size={list.data.size} total={list.data.total} onPage={setPage} />}
      </Panel>
    </>
  )
}

type Detail = {
  profile: { id: string; username: string; hub_id: string; avatar_path: string | null; banner_path: string | null; has_bio: boolean; created_at: string }
  account: { email: string | null; email_confirmed_at: string | null; last_sign_in_at: string | null; state: string }
  presence: { status: string; last_seen: string | null; online: boolean; game: string | null } | null
  client: { app_version: string | null; os: string | null; updated_at: string } | null
  progress: { xp: number; level: number; trophies: number; challenges: number }
  wallet: { balance: number; earned: number; spent: number; adjusted: number } | null
  trophies: { id: string; name: string; rarity: string; unlocked_at: string }[]
  revoked_trophies: { id: string; revoked_at: string }[]
  items: { id: string; name: string; kind: string; rarity: string; paid: number; acquired_at: string }[]
  rewards: { id: number; at: string; kind: string; amount: number; reason: string; balance_after: number; admin: string | null }[]
  xp_history: { at: string; kind: string; amount: number; reason: string }[]
  sanctions: { id: string; kind: string; reason: string; created_at: string; ends_at: string | null; lifted_at: string | null; created_email: string | null; lift_reason: string | null }[]
  sessions: { started_at: string; last_seen: string; ended_at: string | null; version: string | null; os: string | null }[]
  social: { friends: number; groups: number; messages_30d: number }
  reports: { received: number; sent: number; open: number }
  audit: { at: string; action: string; actor: string; reason: string | null }[]
}

type Action = null | 'warning' | 'suspension' | 'ban' | 'lift' | 'logout' | 'reset' | 'coins' | 'xp' | 'trophy' | 'revoke_trophy' | 'item' | 'revoke_item'

export function UserDetail({ id }: { id: string }) {
  const can = useCan()
  const d = useRpc<Detail>('user_detail', { id }, [id])
  const [tab, setTab] = useState<'overview' | 'rewards' | 'sanctions' | 'sessions' | 'audit'>('overview')
  const [action, setAction] = useState<Action>(null)
  const [hours, setHours] = useState(24)
  const [resetWhat, setResetWhat] = useState('avatar')
  const [target, setTarget] = useState('')
  const [coinMode, setCoinMode] = useState('add')
  const [coinAmount, setCoinAmount] = useState(100)
  const [reverseCoins, setReverseCoins] = useState(true)
  const [xpMode, setXpMode] = useState<'set_level' | 'add' | 'remove' | 'set_xp'>('set_level')
  const [xpAmount, setXpAmount] = useState(MAX_LEVEL)
  const trophies = useRpc<{ trophies: { id: string; name: string }[] }>('trophies_list', {}, [], 0)
  const items = useRpc<{ items: { id: string; name: string; kind: string }[] }>('items_list', {}, [], 0)

  if (d.error) return <ErrorLine error={d.error} />
  if (!d.data) return <Loading />
  const u = d.data
  const active = u.sanctions.find((s) => !s.lifted_at && s.kind !== 'warning' && (!s.ends_at || new Date(s.ends_at) > new Date()))
  const close = () => { setAction(null); d.reload() }
  const name = u.profile.username

  return (
    <>
      <PageHead
        title={name}
        sub={<><a href="#/users" className="link-btn">← Utilisateurs</a> · <span className="mono">{hubId(u.profile.hub_id)}</span> · <span className="mono muted">{u.profile.id}</span></>}
        actions={
          <div className="filters">
            {can('users.sessions') && <Button onClick={() => setAction('logout')}>Forcer la déconnexion</Button>}
            {can('users.reset') && <Button onClick={() => setAction('reset')}>Réinitialiser…</Button>}
            {can('users.sanction') && (active
              ? <Button kind="primary" onClick={() => setAction('lift')}>Réactiver le compte</Button>
              : <>
                  <Button onClick={() => setAction('warning')}>Avertir</Button>
                  <Button kind="danger" onClick={() => setAction('suspension')}>Suspendre</Button>
                  <Button kind="danger" onClick={() => setAction('ban')}>Bannir</Button>
                </>)}
          </div>
        }
      />
      <div className="profile-strip">
        <Avatar path={u.profile.avatar_path} name={name} size={56} />
        <dl className="facts facts--inline">
          <dt>Statut</dt><dd>{stateStatus(u.account.state)}</dd>
          <dt>Adresse</dt><dd className="mono">{u.account.email ?? '—'} {u.account.email_confirmed_at ? <Badge tone="good">vérifiée</Badge> : <Badge tone="warning">non vérifiée</Badge>}</dd>
          <dt>Inscription</dt><dd>{dateTime(u.profile.created_at)}</dd>
          <dt>Dernière connexion</dt><dd>{dateTime(u.account.last_sign_in_at)}</dd>
          <dt>Présence</dt><dd>{u.presence?.online ? <Status tone="good" label="En ligne" /> : <span className="muted">Hors ligne · {ago(u.presence?.last_seen)}</span>}{u.presence?.game ? ` · ${u.presence.game}` : ''}</dd>
          <dt>Launcher</dt><dd>{u.client ? `Hub ${u.client.app_version ?? '?'} · ${u.client.os ?? '?'}` : '—'}</dd>
          <dt>Niveau</dt><dd>{u.progress.level} <span className="muted">· {num(u.progress.xp)} XP</span></dd>
          <dt>GH Coins</dt><dd>{num(u.wallet?.balance ?? 0)} <span className="muted">· gagnés {num(u.wallet?.earned ?? 0)} · dépensés {num(u.wallet?.spent ?? 0)} · ajustés {num(u.wallet?.adjusted ?? 0)}</span></dd>
          <dt>Social</dt><dd>{u.social.friends} ami(s) · {u.social.groups} groupe(s) · {num(u.social.messages_30d)} message(s) sur 30 j <span className="muted">(nombre seulement)</span></dd>
          <dt>Signalements</dt><dd>{u.reports.received} reçu(s) ({u.reports.open} ouvert(s)) · {u.reports.sent} envoyé(s)</dd>
        </dl>
      </div>
      {active && <div className="notice notice--warning">Compte {active.kind === 'ban' ? 'banni' : `suspendu jusqu’au ${dateTime(active.ends_at)}`} : {active.reason}</div>}

      <Tabs value={tab} onChange={setTab} items={[['overview', 'Récompenses'], ['rewards', 'Historique coins & XP'], ['sanctions', `Sanctions (${u.sanctions.length})`], ['sessions', 'Sessions'], ['audit', 'Audit']]} />

      {tab === 'overview' && (
        <div className="grid-2">
          <Panel title={`Trophées (${u.trophies.length})`} actions={can('trophies.grant') && <><Button small onClick={() => { setTarget(''); setAction('trophy') }}>Attribuer</Button><Button small onClick={() => { setTarget(u.trophies[0]?.id ?? ''); setAction('revoke_trophy') }} disabled={!u.trophies.length}>Retirer</Button></>} flush>
            {u.trophies.length === 0 ? <Empty>Aucun trophée.</Empty> : (
              <table className="table table--compact"><tbody>{u.trophies.map((t) => <tr key={t.id}><td>{t.name}</td><td><Badge>{RARITY_LABEL[t.rarity] ?? t.rarity}</Badge></td><td className="muted">{date(t.unlocked_at)}</td></tr>)}</tbody></table>
            )}
            {u.revoked_trophies.length > 0 && <p className="muted small pad">Retirés par la console : {u.revoked_trophies.map((r) => r.id).join(', ')}</p>}
          </Panel>
          <Panel title={`Inventaire et badges (${u.items.length})`} actions={(can('badges.manage') || can('store.manage')) && <><Button small onClick={() => { setTarget(''); setAction('item') }}>Attribuer</Button><Button small onClick={() => { setTarget(u.items[0]?.id ?? ''); setAction('revoke_item') }} disabled={!u.items.length}>Retirer</Button></>} flush>
            {u.items.length === 0 ? <Empty>Aucun objet.</Empty> : (
              <table className="table table--compact"><tbody>{u.items.map((i) => <tr key={i.id}><td>{i.name}</td><td className="muted">{i.kind}</td><td><Badge>{RARITY_LABEL[i.rarity] ?? i.rarity}</Badge></td><td className="num">{i.paid ? `${num(i.paid)} coins` : 'offert'}</td></tr>)}</tbody></table>
            )}
          </Panel>
        </div>
      )}

      {tab === 'rewards' && (
        <div className="grid-2">
          <Panel title="GH Coins (50 dernières opérations)" actions={can('economy.adjust') && <Button small kind="primary" onClick={() => setAction('coins')}>Ajuster le solde</Button>} flush>
            <table className="table table--compact">
              <thead><tr><th>Date</th><th>Origine</th><th className="num">Montant</th><th className="num">Solde</th></tr></thead>
              <tbody>{u.rewards.map((r) => <tr key={r.id}><td>{dateTime(r.at)}</td><td>{r.reason}{r.admin && <span className="muted"> · par {r.admin}</span>}</td><td className={`num ${r.amount < 0 ? 'neg' : 'pos'}`}>{r.amount > 0 ? '+' : ''}{num(r.amount)}</td><td className="num">{num(r.balance_after)}</td></tr>)}</tbody>
            </table>
            <p className="pad"><a href={`#/economy`} className="link-btn">Registre complet dans Economy</a></p>
          </Panel>
          <Panel title={`XP — niveau ${u.progress.level} · ${num(u.progress.xp)} XP (30 dernières)`} actions={can('progress.adjust') && <Button small kind="primary" onClick={() => { setXpMode('set_level'); setXpAmount(MAX_LEVEL); setAction('xp') }}>Modifier l’XP / le niveau</Button>} flush>
            <table className="table table--compact"><tbody>{u.xp_history.map((x, i) => <tr key={i}><td>{dateTime(x.at)}</td><td>{x.reason}{x.kind === 'admin' && <Badge tone="accent">console</Badge>}</td><td className={`num ${x.amount < 0 ? 'neg' : 'pos'}`}>{x.amount > 0 ? '+' : ''}{num(x.amount)}</td></tr>)}</tbody></table>
          </Panel>
        </div>
      )}

      {tab === 'sanctions' && (
        <Panel flush>
          {u.sanctions.length === 0 ? <Empty>Aucune sanction.</Empty> : (
            <table className="table">
              <thead><tr><th>Date</th><th>Type</th><th>Motif</th><th>Fin</th><th>Par</th><th>Levée</th></tr></thead>
              <tbody>{u.sanctions.map((s) => <tr key={s.id}><td>{dateTime(s.created_at)}</td><td>{{ warning: 'Avertissement', suspension: 'Suspension', ban: 'Bannissement' }[s.kind]}</td><td>{s.reason}</td><td>{s.ends_at ? dateTime(s.ends_at) : s.kind === 'ban' ? 'définitif' : '—'}</td><td className="muted">{s.created_email}</td><td>{s.lifted_at ? <>{dateTime(s.lifted_at)} <span className="muted">· {s.lift_reason}</span></> : '—'}</td></tr>)}</tbody>
            </table>
          )}
        </Panel>
      )}

      {tab === 'sessions' && (
        <Panel title="Sessions du launcher (20 dernières)" flush>
          <table className="table">
            <thead><tr><th>Début</th><th>Dernier signe</th><th>Fin</th><th>Version</th><th>Système</th></tr></thead>
            <tbody>{u.sessions.map((s, i) => <tr key={i}><td>{dateTime(s.started_at)}</td><td>{dateTime(s.last_seen)}</td><td>{s.ended_at ? dateTime(s.ended_at) : <Status tone="good" label="ouverte" />}</td><td>{s.version ?? '—'}</td><td>{s.os ?? '—'}</td></tr>)}</tbody>
          </table>
        </Panel>
      )}

      {tab === 'audit' && (
        <Panel title="Actions administratives sur ce compte" flush>
          {u.audit.length === 0 ? <Empty>Aucune action.</Empty> : (
            <table className="table"><tbody>{u.audit.map((a, i) => <tr key={i}><td>{dateTime(a.at)}</td><td className="mono">{a.action}</td><td>{a.actor}</td><td>{a.reason}</td></tr>)}</tbody></table>
          )}
        </Panel>
      )}

      {(action === 'warning' || action === 'suspension' || action === 'ban') && (
        <ConfirmAction
          title={{ warning: 'Avertir', suspension: 'Suspendre', ban: 'Bannir' }[action] + ` ${name}`}
          danger={action !== 'warning'}
          description={action === 'warning' ? 'L’avertissement est enregistré sur le compte (aucun effet sur l’accès).'
            : action === 'suspension' ? 'Le joueur est déconnecté dans la minute et ne peut plus se connecter jusqu’à la fin de la suspension. Le motif lui est affiché dans le Hub.'
              : 'Bannissement définitif : déconnexion immédiate, connexion refusée. Le motif est affiché au joueur dans le Hub. Réversible avec « Réactiver ».'}
          typeToConfirm={action === 'ban' ? name : undefined}
          confirmLabel="Confirmer"
          onClose={close}
          onConfirm={(reason) => rpc('user_sanction', { user: id, kind: action, hours, reason })}
        >
          {action === 'suspension' && (
            <Field label="Durée">
              <select value={hours} onChange={(e) => setHours(Number(e.target.value))}>
                {[[1, '1 heure'], [24, '24 heures'], [72, '3 jours'], [168, '7 jours'], [720, '30 jours'], [2160, '90 jours']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </Field>
          )}
        </ConfirmAction>
      )}
      {action === 'lift' && active && (
        <ConfirmAction title={`Réactiver ${name}`} description={`Lève la ${active.kind === 'ban' ? 'bannissement' : 'suspension'} en cours ; le joueur peut se reconnecter.`} confirmLabel="Réactiver" onClose={close}
          onConfirm={(reason) => rpc('sanction_lift', { id: active.id, reason })} />
      )}
      {action === 'logout' && (
        <ConfirmAction title="Forcer la déconnexion" description="Ferme toutes les sessions du joueur sur tous ses PC (sans sanction) : il devra se reconnecter." confirmLabel="Déconnecter" danger onClose={close}
          onConfirm={(reason) => rpc('user_revoke_sessions', { user: id, reason })} />
      )}
      {action === 'reset' && (
        <ConfirmAction title="Réinitialiser un paramètre" description="Remet un élément du compte à son état par défaut. Aucun contenu de conversation n’est concerné." confirmLabel="Réinitialiser" danger onClose={close}
          onConfirm={(reason) => rpc('user_reset', { user: id, what: resetWhat, reason })}>
          <Field label="Élément">
            <select value={resetWhat} onChange={(e) => setResetWhat(e.target.value)}>
              <option value="avatar">Avatar</option>
              <option value="banner">Bannière</option>
              <option value="bio">Description du profil</option>
              <option value="loadout">Cosmétiques équipés</option>
              <option value="privacy">Réglages de confidentialité (par défaut)</option>
              <option value="trophy_settings">Visibilité des trophées et classement</option>
              <option value="onboarding">Guide de bienvenue</option>
            </select>
          </Field>
        </ConfirmAction>
      )}
      {action === 'coins' && (
        <ConfirmAction title="Ajuster les GH Coins" description={<>Solde actuel : <strong>{num(u.wallet?.balance ?? 0)}</strong>. Chaque ajustement crée une ligne du registre (ancien et nouveau solde, auteur, motif).</>}
          confirmLabel="Enregistrer" onClose={close} onConfirm={(reason) => rpc('coins_adjust', { user: id, mode: coinMode, amount: coinAmount, reason })}>
          <div className="row">
            <Field label="Opération">
              <select value={coinMode} onChange={(e) => setCoinMode(e.target.value)}>
                <option value="add">Ajouter</option><option value="remove">Retirer</option><option value="set">Définir le solde (exceptionnel)</option>
              </select>
            </Field>
            <Field label="Montant"><input type="number" min={0} max={1000000} value={coinAmount} onChange={(e) => setCoinAmount(Number(e.target.value))} /></Field>
          </div>
        </ConfirmAction>
      )}
      {action === 'xp' && (() => {
        const current = Number(u.progress.xp)
        const target = xpMode === 'set_level' ? xpForLevel(xpAmount) : xpMode === 'set_xp' ? xpAmount : xpMode === 'add' ? current + xpAmount : current - xpAmount
        const delta = target - current
        return (
          <ConfirmAction title="Modifier l’XP / le niveau"
            description={<>Actuellement : niveau <strong>{u.progress.level}</strong>, <strong>{num(current)}</strong> XP. L’opération crée une ligne dans l’historique d’XP du joueur (« Ajustement de l’équipe Gaming Hub ») ; votre motif reste dans l’audit. Les récompenses de niveau sont débloquées à la prochaine synchronisation de son Hub.</>}
            confirmLabel="Enregistrer" danger={delta < 0} onClose={close}
            onConfirm={(reason) => rpc('xp_adjust', { user: id, mode: xpMode, amount: xpAmount, reason })}>
            <div className="row">
              <Field label="Opération">
                <select value={xpMode} onChange={(e) => { const m = e.target.value as typeof xpMode; setXpMode(m); setXpAmount(m === 'set_level' ? MAX_LEVEL : m === 'set_xp' ? current : 100) }}>
                  <option value="set_level">Fixer le niveau</option>
                  <option value="add">Ajouter de l’XP</option>
                  <option value="remove">Retirer de l’XP</option>
                  <option value="set_xp">Fixer le total d’XP</option>
                </select>
              </Field>
              {xpMode === 'set_level' ? (
                <Field label={`Niveau (1 à ${MAX_LEVEL})`}>
                  <div className="toolbar">
                    <input type="number" min={1} max={MAX_LEVEL} value={xpAmount} onChange={(e) => setXpAmount(Number(e.target.value))} />
                    <Button small kind="ghost" onClick={() => setXpAmount(MAX_LEVEL)}>Max</Button>
                    <Button small kind="ghost" onClick={() => setXpAmount(1)}>1</Button>
                  </div>
                </Field>
              ) : (
                <Field label="XP"><input type="number" min={0} max={2000000} value={xpAmount} onChange={(e) => setXpAmount(Number(e.target.value))} /></Field>
              )}
            </div>
            <p className={target < 0 ? 'error-line' : 'muted small'}>
              {target < 0 ? 'Le total d’XP ne peut pas devenir négatif.'
                : <>Résultat : niveau <strong>{levelOfXp(target)}</strong>, <strong>{num(target)}</strong> XP ({delta >= 0 ? '+' : ''}{num(delta)}).{levelOfXp(target) < MAX_LEVEL && <> Niveau suivant à {num(xpForLevel(levelOfXp(target) + 1))} XP.</>}</>}
            </p>
          </ConfirmAction>
        )
      })()}
      {action === 'trophy' && (
        <ConfirmAction title="Attribuer un trophée" description="Le trophée, son XP et ses GH Coins (une seule fois) sont attribués." confirmLabel="Attribuer" onClose={close}
          onConfirm={(reason) => rpc('trophy_grant', { user: id, trophy: target, reason })}>
          <Field label="Trophée">
            <select value={target} onChange={(e) => setTarget(e.target.value)} required>
              <option value="">Choisir…</option>
              {(trophies.data?.trophies ?? []).filter((t) => !u.trophies.some((o) => o.id === t.id)).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </Field>
        </ConfirmAction>
      )}
      {action === 'revoke_trophy' && (
        <ConfirmAction title="Retirer un trophée" description="Erreur ou fraude : le trophée et son XP sont retirés ; il ne se redébloquera pas automatiquement." confirmLabel="Retirer" danger onClose={close}
          onConfirm={(reason) => rpc('trophy_revoke', { user: id, trophy: target, reason, reverse_coins: reverseCoins })}>
          <Field label="Trophée">
            <select value={target} onChange={(e) => setTarget(e.target.value)}>{u.trophies.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
          </Field>
          <label className="check"><input type="checkbox" checked={reverseCoins} onChange={(e) => setReverseCoins(e.target.checked)} /> Reprendre aussi ses GH Coins (dans la limite du solde)</label>
        </ConfirmAction>
      )}
      {action === 'item' && (
        <ConfirmAction title="Attribuer un objet ou un badge" description="L’objet est ajouté à l’inventaire du joueur (offert)." confirmLabel="Attribuer" onClose={close}
          onConfirm={(reason) => rpc('item_grant', { user: id, item: target, reason })}>
          <Field label="Objet">
            <select value={target} onChange={(e) => setTarget(e.target.value)} required>
              <option value="">Choisir…</option>
              {(items.data?.items ?? []).filter((i) => !u.items.some((o) => o.id === i.id)).map((i) => <option key={i.id} value={i.id}>{i.kind} · {i.name}</option>)}
            </select>
          </Field>
        </ConfirmAction>
      )}
      {action === 'revoke_item' && (
        <ConfirmAction title="Retirer un objet" description="L’objet est retiré de l’inventaire et déséquipé. Les GH Coins éventuellement payés ne sont pas rendus automatiquement (correction dans Economy)." confirmLabel="Retirer" danger onClose={close}
          onConfirm={(reason) => rpc('item_revoke', { user: id, item: target, reason })}>
          <Field label="Objet">
            <select value={target} onChange={(e) => setTarget(e.target.value)}>{u.items.map((i) => <option key={i.id} value={i.id}>{i.kind} · {i.name}</option>)}</select>
          </Field>
        </ConfirmAction>
      )}
    </>
  )
}
