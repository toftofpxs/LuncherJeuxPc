import { useState } from 'react'
import { rpc } from '../api'
import { ago, PERMISSION_LABEL } from '../format'
import { Badge, Button, ConfirmAction, CopyText, Empty, ErrorLine, Field, Loading, Modal, PageHead, Panel, Status, useCan, useMe, useRpc, useToast } from '../ui'

type Role = { id: string; name: string; description: string; permissions: string[]; system: boolean; accounts: number; updated_at: string }
type Admin = {
  id: string; email: string; name: string; role: string; disabled: boolean; mfa: boolean; must_change_password: boolean
  locked_until: string | null; created_at: string; last_login_at: string | null; is_me: boolean; active_sessions: number
}

export function Roles() {
  const can = useCan()
  const me = useMe()
  const roles = useRpc<{ catalog: string[]; roles: Role[] }>('roles_list')
  const admins = useRpc<Admin[]>(can('admins.manage') ? 'admins_list' : null)
  const [editing, setEditing] = useState<Role | null>(null)
  const [deleting, setDeleting] = useState<Role | null>(null)
  const [creating, setCreating] = useState(false)
  const [adminAction, setAdminAction] = useState<{ admin: Admin; action: string } | null>(null)
  const [newRole, setNewRole] = useState('')
  const [temp, setTemp] = useState<{ email: string; password: string } | null>(null)
  const mine = new Set(me.super ? roles.data?.catalog ?? [] : me.permissions)
  const adminRows = admins.data

  return (
    <>
      <PageHead title="Roles & Permissions" sub="Vérifiées par la base de données à chaque requête. Personne ne peut accorder une permission qu’il n’a pas lui-même." />
      <ErrorLine error={roles.error} />
      {!roles.data ? <Loading /> : (
        <>
          <Panel title="Rôles" actions={can('roles.manage') && <Button kind="primary" small onClick={() => setEditing({ id: '', name: '', description: '', permissions: [], system: false, accounts: 0, updated_at: '' })}>Nouveau rôle</Button>} flush>
            <div className="table-wrap">
              <table className="table matrix">
                <thead>
                  <tr>
                    <th>Permission</th>
                    {roles.data.roles.map((r) => (
                      <th key={r.id} className="center">
                        <div>{r.name}</div>
                        <div className="muted tiny">{r.accounts} compte(s)</div>
                        {can('roles.manage') && !r.system && (
                          <div className="matrix__actions">
                            <button type="button" className="link-btn" onClick={() => setEditing(r)}>Modifier</button>
                            <button type="button" className="link-btn danger" onClick={() => setDeleting(r)}>Supprimer</button>
                          </div>
                        )}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {roles.data.catalog.map((p) => (
                    <tr key={p}>
                      <td><span className="mono small">{p}</span> <span className="muted small">{PERMISSION_LABEL[p]}</span></td>
                      {roles.data!.roles.map((r) => {
                        const has = r.permissions.includes('*') || r.permissions.includes(p)
                        return <td key={r.id} className="center" aria-label={has ? 'oui' : 'non'}>{has ? <span className="yes">✓</span> : <span className="no">·</span>}</td>
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>

          {adminRows && (
            <Panel title="Comptes de la console" actions={<Button kind="primary" small onClick={() => setCreating(true)}>Nouveau compte</Button>} flush>
              <ErrorLine error={admins.error} />
              {adminRows.length === 0 ? <Empty>Aucun compte.</Empty> : (
                <table className="table">
                  <thead><tr><th>Nom</th><th>Adresse</th><th>Rôle</th><th>2FA</th><th>État</th><th>Dernière connexion</th><th>Sessions</th><th /></tr></thead>
                  <tbody>
                    {adminRows.map((a) => (
                      <tr key={a.id}>
                        <td>{a.name}{a.is_me && <Badge tone="accent">vous</Badge>}</td>
                        <td className="mono small">{a.email}</td>
                        <td>{roles.data!.roles.find((r) => r.id === a.role)?.name ?? a.role}</td>
                        <td>{a.mfa ? <Status tone="good" label="Activée" /> : <Status tone="warning" label="À configurer" />}</td>
                        <td>{a.disabled ? <Status tone="critical" label="Désactivé" /> : a.locked_until && new Date(a.locked_until) > new Date() ? <Status tone="warning" label="Verrouillé" /> : a.must_change_password ? <Status tone="neutral" label="Mot de passe à changer" /> : <Status tone="good" label="Actif" />}</td>
                        <td>{a.last_login_at ? ago(a.last_login_at) : 'jamais'}</td>
                        <td className="num">{a.active_sessions}</td>
                        <td className="row-actions">
                          {!a.is_me && (
                            <select value="" aria-label={`Actions pour ${a.name}`} onChange={(e) => { if (e.target.value) { setNewRole(a.role); setAdminAction({ admin: a, action: e.target.value }) } }}>
                              <option value="">Actions…</option>
                              <option value="role">Changer de rôle</option>
                              <option value="revoke_sessions">Fermer ses sessions</option>
                              <option value="reset_password">Réinitialiser le mot de passe</option>
                              <option value="reset_mfa">Réinitialiser la 2FA</option>
                              <option value={a.disabled ? 'enable' : 'disable'}>{a.disabled ? 'Réactiver' : 'Désactiver'}</option>
                            </select>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <p className="muted small pad">Créé le premier Super Admin : uniquement depuis le SQL Editor de Supabase (voir console/README.md). Personne ne peut s’attribuer ce rôle depuis la console.</p>
            </Panel>
          )}
        </>
      )}

      {editing && roles.data && <RoleEditor role={editing} catalog={roles.data.catalog} mine={mine} onClose={() => { setEditing(null); roles.reload() }} />}
      {deleting && (
        <ConfirmAction title={`Supprimer le rôle « ${deleting.name} »`} description={deleting.accounts ? 'Ce rôle est attribué : réattribuez d’abord les comptes.' : 'Le rôle est supprimé définitivement.'}
          confirmLabel="Supprimer" danger onClose={() => { setDeleting(null); roles.reload() }} onConfirm={(reason) => rpc('role_delete', { id: deleting.id, reason })} />
      )}
      {creating && roles.data && <AdminCreate roles={roles.data.roles} onClose={() => { setCreating(false); admins.reload() }} onCreated={(email, password) => setTemp({ email, password })} />}
      {adminAction && roles.data && (
        <ConfirmAction
          title={`${{ role: 'Changer le rôle de', revoke_sessions: 'Fermer les sessions de', reset_password: 'Réinitialiser le mot de passe de', reset_mfa: 'Réinitialiser la 2FA de', disable: 'Désactiver', enable: 'Réactiver' }[adminAction.action]} ${adminAction.admin.name}`}
          description={adminAction.action === 'reset_password' ? 'Un mot de passe temporaire est généré et affiché une seule fois ; il devra être changé à la connexion.' : adminAction.action === 'reset_mfa' ? 'La 2FA devra être reconfigurée à la prochaine connexion.' : 'Action journalisée dans l’audit.'}
          danger={adminAction.action === 'disable'}
          confirmLabel="Confirmer"
          onClose={() => { setAdminAction(null); admins.reload() }}
          onConfirm={async (reason) => {
            const r = await rpc<{ temporary_password?: string }>('admin_update', { id: adminAction.admin.id, action: adminAction.action, role: newRole, reason })
            if (r.temporary_password) setTemp({ email: adminAction.admin.email, password: r.temporary_password })
          }}
        >
          {adminAction.action === 'role' && (
            <Field label="Nouveau rôle">
              <select value={newRole} onChange={(e) => setNewRole(e.target.value)}>
                {roles.data.roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </Field>
          )}
        </ConfirmAction>
      )}
      {temp && (
        <Modal title="Mot de passe temporaire" onClose={() => setTemp(null)}>
          <p>Transmettez-le à <strong>{temp.email}</strong> par un canal sûr. Il ne sera plus jamais affiché ; il devra être changé, puis la 2FA configurée, à la première connexion.</p>
          <CopyText value={temp.password} />
          <div className="modal__actions"><Button kind="primary" onClick={() => setTemp(null)}>J’ai noté le mot de passe</Button></div>
        </Modal>
      )}
    </>
  )
}

function RoleEditor({ role, catalog, mine, onClose }: { role: Role; catalog: string[]; mine: Set<string>; onClose: () => void }) {
  const [id, setId] = useState(role.id)
  const [name, setName] = useState(role.name)
  const [description, setDescription] = useState(role.description)
  const [perms, setPerms] = useState(new Set(role.permissions))
  const [error, setError] = useState<unknown>(null)
  const toast = useToast()
  const groups = [...new Set(catalog.map((p) => p.split('.')[0]))]
  return (
    <Modal title={role.id ? `Modifier « ${role.name} »` : 'Nouveau rôle'} onClose={onClose} wide>
      <form onSubmit={async (e) => {
        e.preventDefault()
        try {
          await rpc('role_save', { id, name, description, permissions: [...perms] })
          toast('Rôle enregistré.')
          onClose()
        } catch (err) {
          setError(err)
        }
      }}>
        <div className="row">
          <Field label="Identifiant" hint="minuscules, chiffres, _"><input value={id} onChange={(e) => setId(e.target.value)} disabled={!!role.id} pattern="[a-z0-9_]{2,40}" required /></Field>
          <Field label="Nom"><input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required /></Field>
        </div>
        <Field label="Description"><input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={200} /></Field>
        <div className="perm-grid">
          {groups.map((g) => (
            <fieldset key={g}>
              <legend>{g}</legend>
              {catalog.filter((p) => p.startsWith(g + '.')).map((p) => (
                <label key={p} className="check" title={mine.has(p) ? '' : 'Vous n’avez pas cette permission'}>
                  <input type="checkbox" disabled={!mine.has(p)} checked={perms.has(p)} onChange={(e) => {
                    const next = new Set(perms)
                    if (e.target.checked) next.add(p); else next.delete(p)
                    setPerms(next)
                  }} />
                  {PERMISSION_LABEL[p] ?? p}
                </label>
              ))}
            </fieldset>
          ))}
        </div>
        <ErrorLine error={error} />
        <div className="modal__actions"><Button kind="ghost" onClick={onClose}>Annuler</Button><Button type="submit" kind="primary">Enregistrer</Button></div>
      </form>
    </Modal>
  )
}

function AdminCreate({ roles, onClose, onCreated }: { roles: Role[]; onClose: () => void; onCreated: (email: string, password: string) => void }) {
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [role, setRole] = useState(roles.find((r) => r.id === 'support')?.id ?? roles[0]?.id)
  const [error, setError] = useState<unknown>(null)
  return (
    <Modal title="Nouveau compte de la console" onClose={onClose}>
      <form onSubmit={async (e) => {
        e.preventDefault()
        try {
          const r = await rpc<{ temporary_password: string }>('admin_create', { email, name, role })
          onClose()
          onCreated(email, r.temporary_password)
        } catch (err) {
          setError(err)
        }
      }}>
        <p className="muted">Compte indépendant des comptes joueurs. Un mot de passe temporaire est généré ; la 2FA sera exigée à la première connexion.</p>
        <Field label="Adresse e-mail"><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
        <Field label="Nom affiché"><input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required /></Field>
        <Field label="Rôle"><select value={role} onChange={(e) => setRole(e.target.value)}>{roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></Field>
        <ErrorLine error={error} />
        <div className="modal__actions"><Button kind="ghost" onClick={onClose}>Annuler</Button><Button type="submit" kind="primary">Créer</Button></div>
      </form>
    </Modal>
  )
}

