import { useEffect, useMemo, useRef, useState } from 'react'
import { useFriends } from '../../../hooks/useFriends'
import { groupActions, groupImage, livePartner, useGroups } from '../../../hooks/useGroups'
import { friendlyError, STATUS_TEXT } from '../../../services/friendsService'
import { GROUP_MEMBERS_MAX, GROUP_NAME_MAX, isGroupMuted, type ChatGroup, type GroupInvitation, type GroupMember } from '../../../services/groupService'
import { ConfirmDialog, type Confirmation } from '../../ConfirmDialog'
import { Button } from '../../Controls'
import { InfoIcon, MoreIcon, PlusIcon, SearchIcon } from '../../Icons'
import { PlayerAvatar } from '../PlayerAvatar'
import { GroupAvatar } from './GroupAvatar'
import './groups.css'
import { ImagePicker, InviteDialog } from './GroupDialogs'
import { GroupFeed } from './GroupFeed'
import { GroupOptions } from './GroupOptions'
import { GroupSearch } from './GroupSearch'
import { membersLabel, muteLabel } from './groupFormat'

const longDate = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })

/* ------------------------------------------------------------------ */
/* Invitations reçues (colonne des conversations)                      */
/* ------------------------------------------------------------------ */

export function GroupInvitations({ invitations, onNotice }: { invitations: GroupInvitation[]; onNotice?: (text: string) => void }) {
  const groups = useGroups()
  const [busy, setBusy] = useState<string | null>(null)
  if (invitations.length === 0) return null
  const answer = async (invitation: GroupInvitation, accept: boolean) => {
    setBusy(invitation.id)
    try {
      await groupActions.respond(invitation.id, accept)
      onNotice?.(accept ? `Vous avez rejoint « ${invitation.name} ».` : `Invitation à « ${invitation.name} » refusée.`)
    } catch (error) {
      onNotice?.(friendlyError(error))
    } finally {
      setBusy(null)
    }
  }
  return (
    <section className="group-invites" aria-label="Invitations de groupe">
      <h3 className="chat-list__title">Invitations de groupe</h3>
      <ul>
        {invitations.map((invitation) => (
          <li key={invitation.id} className="group-invite">
            <GroupAvatar id={invitation.groupId} name={invitation.name} url={groupImage(groups, invitation.avatarPath)} size="small" />
            <span className="group-invite__text">
              <strong>{invitation.name}</strong>
              <small>
                {invitation.inviter.username} vous invite · {membersLabel(invitation.memberCount)}
              </small>
            </span>
            <span className="group-invite__actions">
              <button type="button" className="button button--primary" disabled={busy === invitation.id} onClick={() => void answer(invitation, true)}>
                Rejoindre
              </button>
              <button type="button" className="button button--secondary" disabled={busy === invitation.id} onClick={() => void answer(invitation, false)}>
                Refuser
              </button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* Panneau d'informations (droite)                                     */
/* ------------------------------------------------------------------ */

function EditGroup({ group, image, onDone }: { group: ChatGroup; image: string | null; onDone: (notice?: string) => void }) {
  const [name, setName] = useState(group.name)
  // `undefined` : image inchangée ; `null` : retirée ; fichier : remplacée.
  const [avatar, setAvatar] = useState<File | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const trimmed = name.trim().replace(/\s+/g, ' ')
  const save = async () => {
    if (!trimmed || busy) return
    setBusy(true)
    setError(null)
    try {
      await groupActions.update(group.id, trimmed, avatar)
      onDone('Groupe mis à jour.')
    } catch (problem) {
      setError(friendlyError(problem))
      setBusy(false)
    }
  }
  return (
    <div className="group-info__edit">
      <ImagePicker
        id={group.id}
        name={trimmed}
        current={avatar === undefined ? image : null}
        file={avatar ?? null}
        onFile={setAvatar}
        onRemove={() => setAvatar(null)}
      />
      <label className="friends-auth__field">
        <span>Nom du groupe</span>
        <input className="field" type="text" maxLength={GROUP_NAME_MAX} value={name} onChange={(event) => setName(event.target.value)} autoFocus />
      </label>
      {error && <p className="settings__note is-error">{error}</p>}
      <span className="group-info__row-actions">
        <Button onClick={() => onDone()} disabled={busy}>
          Annuler
        </Button>
        <Button variant="primary" onClick={() => void save()} disabled={!trimmed || busy}>
          {busy ? 'Enregistrement…' : 'Enregistrer'}
        </Button>
      </span>
    </div>
  )
}

/** Actions d'un administrateur sur un membre (rôle, retrait), dans un petit menu. */
function MemberMenu({
  group,
  member,
  adminCount,
  run,
  confirm,
}: {
  group: ChatGroup
  member: GroupMember
  adminCount: number
  run: (action: () => Promise<unknown>, done: string) => Promise<void>
  confirm: (confirmation: Confirmation) => void
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopImmediatePropagation()
        setOpen(false)
      }
    }
    document.addEventListener('pointerdown', onPointer)
    window.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  // Fondateur administrateur : protégé des autres administrateurs.
  const founderProtected = member.id === group.createdBy && member.role === 'admin' && !member.isMe
  const actions: { label: string; danger?: boolean; act: () => void }[] = []
  if (member.isMe) {
    if (member.role === 'admin' && adminCount > 1) {
      actions.push({
        label: 'Ne plus être administrateur',
        act: () => void run(() => groupActions.setRole(group.id, member.id, 'member'), 'Vous n’êtes plus administrateur du groupe.'),
      })
    }
  } else if (!founderProtected) {
    actions.push(
      member.role === 'admin'
        ? {
            label: 'Retirer le rôle d’administrateur',
            act: () => void run(() => groupActions.setRole(group.id, member.id, 'member'), `${member.username} n’est plus administrateur.`),
          }
        : {
            label: 'Nommer administrateur',
            act: () => void run(() => groupActions.setRole(group.id, member.id, 'admin'), `${member.username} est maintenant administrateur.`),
          },
      {
        label: 'Retirer du groupe',
        danger: true,
        act: () =>
          confirm({
            title: `Retirer ${member.username} du groupe ?`,
            message: `${member.username} ne verra plus « ${group.name} ». Pour revenir, il lui faudra une nouvelle invitation.`,
            confirmLabel: 'Retirer',
            action: () => run(() => groupActions.removeMember(group.id, member.id), `${member.username} a été retiré du groupe.`),
          }),
      },
    )
  }
  if (actions.length === 0) return null

  return (
    <div className="member-menu" ref={root}>
      <button
        type="button"
        className="member-menu__toggle"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Actions pour ${member.username}`}
        onClick={() => setOpen((value) => !value)}
      >
        <MoreIcon />
      </button>
      {open && (
        <ul className="member-menu__list" role="menu">
          {actions.map((action) => (
            <li key={action.label} role="none">
              <button
                type="button"
                role="menuitem"
                className={action.danger ? 'is-danger' : undefined}
                onClick={() => {
                  setOpen(false)
                  action.act()
                }}
              >
                {action.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function GroupInfo({
  group,
  image,
  onInvite,
  onOpenProfile,
  onNotice,
  confirm,
}: {
  group: ChatGroup
  image: string | null
  onInvite: () => void
  onOpenProfile?: (id: string) => void
  onNotice?: (text: string) => void
  confirm: (confirmation: Confirmation) => void
}) {
  const groups = useGroups()
  const friends = useFriends()
  const details = groups.details[group.id]
  const [editing, setEditing] = useState(false)
  const isAdmin = group.myRole === 'admin'
  const me = friends.userId

  const run = async (action: () => Promise<unknown>, done: string) => {
    try {
      await action()
      onNotice?.(done)
    } catch (error) {
      onNotice?.(friendlyError(error))
    }
  }

  return (
    <aside className="group-info" aria-label="Informations du groupe">
      {editing ? (
        <EditGroup
          group={group}
          image={image}
          onDone={(notice) => {
            setEditing(false)
            if (notice) onNotice?.(notice)
          }}
        />
      ) : (
        <div className="group-info__identity">
          <GroupAvatar id={group.id} name={group.name} url={image} size="large" />
          <strong>{group.name}</strong>
          <small className="is-muted">
            {membersLabel(group.memberCount)} · créé le {longDate(group.createdAt)}
          </small>
          {isAdmin && (
            <button type="button" className="chat-link" onClick={() => setEditing(true)}>
              Modifier le nom ou l’image
            </button>
          )}
        </div>
      )}

      <section>
        <h3 className="group-info__title">
          Membres
          <small>
            {group.memberCount} / {GROUP_MEMBERS_MAX}
          </small>
        </h3>
        {details?.error && <p className="settings__note is-error">{details.error}</p>}
        {!details || (details.loading && details.members.length === 0) ? (
          <p className="is-muted">Chargement…</p>
        ) : (
          <ul className="group-info__list">
            {details.members.map((member) => (
              <li key={member.id} className="group-member-row">
                <button
                  type="button"
                  className="group-member"
                  disabled={member.isMe || !onOpenProfile}
                  onClick={() => onOpenProfile?.(member.id)}
                  title={member.isMe ? undefined : `Voir le profil de ${member.username}`}
                >
                  <PlayerAvatar url={member.avatarUrl} name={member.username} size="small" />
                  <span className="perf-row__text">
                    <strong>
                      {member.username}
                      {member.isMe && <span className="is-muted"> (vous)</span>}
                    </strong>
                    <small>Membre depuis le {longDate(member.joinedAt)}</small>
                  </span>
                  {member.id === group.createdBy && <span className="group-role group-role--founder">Fondateur</span>}
                  {member.role === 'admin' && <span className="group-role">Admin</span>}
                </button>
                {isAdmin && (
                  <MemberMenu
                    group={group}
                    member={member}
                    adminCount={details.members.filter((item) => item.role === 'admin').length}
                    run={run}
                    confirm={confirm}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
        {isAdmin && (
          <button type="button" className="group-info__invite" onClick={onInvite}>
            <PlusIcon /> Inviter des amis
          </button>
        )}
      </section>

      {details && details.pending.length > 0 && (
        <section>
          <h3 className="group-info__title">
            Invitations en attente
            <small>{details.pending.length}</small>
          </h3>
          <ul className="group-info__list">
            {details.pending.map((pending) => (
              <li key={pending.id} className="group-member group-member--pending">
                <PlayerAvatar url={pending.invitee.avatarUrl} name={pending.invitee.username} size="small" />
                <span className="perf-row__text">
                  <strong>{pending.invitee.username}</strong>
                  <small>Invité par {pending.inviterId === me ? 'vous' : pending.inviterUsername}</small>
                </span>
                {(isAdmin || pending.inviterId === me) && (
                  <button
                    type="button"
                    className="chat-link"
                    onClick={() => void run(() => groupActions.cancelInvitation(group.id, pending.id), `Invitation de ${pending.invitee.username} annulée.`)}
                  >
                    Annuler
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="group-info__danger">
        <Button
          variant="danger"
          onClick={() =>
            confirm({
              title: `Quitter « ${group.name} » ?`,
              message:
                group.memberCount <= 1
                  ? 'Vous êtes le dernier membre : le groupe sera supprimé.'
                  : isAdmin && details?.members.filter((member) => member.role === 'admin').length === 1
                    ? 'Vous êtes le seul administrateur : le membre le plus ancien le deviendra. Pour revenir, il faudra une nouvelle invitation.'
                    : 'Pour revenir, il faudra une nouvelle invitation.',
              confirmLabel: 'Quitter',
              action: () => run(() => groupActions.leave(group.id), `Vous avez quitté « ${group.name} ».`),
            })
          }
        >
          Quitter le groupe
        </Button>
        {isAdmin && (
          <Button
            variant="danger"
            onClick={() =>
              confirm({
                title: `Supprimer « ${group.name} » ?`,
                message: 'Le groupe, ses membres et ses invitations seront supprimés pour tout le monde. Cette action est définitive.',
                confirmLabel: 'Supprimer',
                action: () => run(() => groupActions.remove(group.id), `Groupe « ${group.name} » supprimé.`),
              })
            }
          >
            Supprimer le groupe
          </Button>
        )}
      </section>
    </aside>
  )
}

/* ------------------------------------------------------------------ */
/* Vue du groupe                                                       */
/* ------------------------------------------------------------------ */

export function GroupView({ group, onOpenProfile, onNotice }: { group: ChatGroup; onOpenProfile?: (id: string) => void; onNotice?: (text: string) => void }) {
  const groups = useGroups()
  const friends = useFriends()
  /** Conversation privée : l'ami (pas de panneau d'informations, d'invitation ni de rôles). */
  const partner = livePartner(group, friends.friends)
  const [panel, setPanel] = useState<'info' | 'search' | null>(group.kind === 'direct' ? null : 'info')
  const [options, setOptions] = useState(false)
  /** Aller à un message trouvé par la recherche (le compteur relance le même). */
  const [jump, setJump] = useState<{ id: string; nonce: number } | null>(null)
  const [inviting, setInviting] = useState(false)
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)
  const image = groupImage(groups, group.avatarPath)
  const details = groups.details[group.id]
  const isAdmin = group.myRole === 'admin'

  // Amis déjà membres ou invités : visibles dans le choix, non cochables.
  const unavailable = useMemo(() => {
    const map = new Map<string, string>()
    for (const member of details?.members ?? []) map.set(member.id, 'Déjà membre')
    for (const pending of details?.pending ?? []) map.set(pending.invitee.id, 'Déjà invité')
    return map
  }, [details])
  const capacity = Math.max(0, GROUP_MEMBERS_MAX - group.memberCount - group.pendingCount)

  const flags = (
    <>
      {group.pinnedAt && (
        <span className="group-flag" title="Épinglé" aria-label="Épinglé">
          📌
        </span>
      )}
      {isGroupMuted(group) && (
        <span className="group-flag" title={`Notifications coupées ${muteLabel(group)}`} aria-label="Notifications coupées">
          🔕
        </span>
      )}
    </>
  )
  const searchButton = (label: string, closed: 'info' | null) => (
    <button
      type="button"
      className={`group-tool ${panel === 'search' ? 'is-active' : ''}`}
      onClick={() => setPanel((value) => (value === 'search' ? closed : 'search'))}
      aria-pressed={panel === 'search'}
      aria-label={label}
      title={label}
    >
      <SearchIcon />
    </button>
  )
  const optionsButton = (
    <span className="group-options__anchor">
      <button
        type="button"
        className={`group-tool ${options ? 'is-active' : ''}`}
        data-group-options
        onClick={() => setOptions((value) => !value)}
        aria-expanded={options}
        aria-label={partner ? 'Options de la conversation' : 'Options du groupe'}
        title="Épingler, archiver, notifications"
      >
        <MoreIcon />
      </button>
      {options && <GroupOptions group={group} onClose={() => setOptions(false)} onNotice={onNotice} />}
    </span>
  )

  if (partner) {
    return (
      <section className="chat-view group-view" aria-label={`Conversation avec ${partner.username}`}>
        <header className="chat-view__head">
          <PlayerAvatar url={partner.avatarUrl} name={partner.username} status={partner.isFriend ? partner.status : undefined} />
          <span className="perf-row__text">
            <strong>
              {partner.username}
              {flags}
            </strong>
            <small>{partner.isFriend ? STATUS_TEXT[partner.status] : 'Ancien ami · lecture seule'}</small>
          </span>
          {groups.connection === 'offline' && <span className="chat-view__offline">Reconnexion…</span>}
          <span className="group-view__tools">
            {onOpenProfile && <Button onClick={() => onOpenProfile(partner.id)}>Voir le profil</Button>}
            {searchButton('Rechercher dans la conversation', null)}
            {optionsButton}
          </span>
        </header>
        <div className="group-view__body">
          <div className="group-view__main">
            <GroupFeed group={group} image={null} confirm={setConfirmation} onOpenProfile={onOpenProfile} onNotice={onNotice} jump={jump} />
          </div>
          {panel === 'search' && (
            <GroupSearch
              key={group.id}
              groupId={group.id}
              onJump={(id) => setJump((current) => ({ id, nonce: (current?.nonce ?? 0) + 1 }))}
              onClose={() => setPanel(null)}
            />
          )}
        </div>
        {confirmation && <ConfirmDialog confirmation={confirmation} onClose={() => setConfirmation(null)} />}
      </section>
    )
  }

  return (
    <section className="chat-view group-view" aria-label={`Groupe ${group.name}`}>
      <header className="chat-view__head">
        <GroupAvatar id={group.id} name={group.name} url={image} />
        <span className="perf-row__text">
          <strong>
            {group.name}
            {flags}
          </strong>
          <small>
            {membersLabel(group.memberCount)}
            {group.pendingCount > 0 && ` · ${group.pendingCount} invitation${group.pendingCount > 1 ? 's' : ''} en attente`}
          </small>
        </span>
        <span className="group-view__tools">
          {isAdmin && (
            <button type="button" className="group-tool" onClick={() => setInviting(true)} aria-label="Inviter des amis" title="Inviter des amis">
              <PlusIcon />
            </button>
          )}
          {searchButton('Rechercher dans le groupe', 'info')}
          <button
            type="button"
            className={`group-tool ${panel === 'info' ? 'is-active' : ''}`}
            onClick={() => setPanel((value) => (value === 'info' ? null : 'info'))}
            aria-pressed={panel === 'info'}
            aria-label="Informations du groupe"
            title="Informations du groupe"
          >
            <InfoIcon />
          </button>
          {optionsButton}
        </span>
      </header>

      <div className="group-view__body">
        <div className="group-view__main">
          <GroupFeed group={group} image={image} confirm={setConfirmation} onOpenProfile={onOpenProfile} onNotice={onNotice} jump={jump} />
        </div>
        {panel === 'search' && (
          <GroupSearch
            key={group.id}
            groupId={group.id}
            onJump={(id) => setJump((current) => ({ id, nonce: (current?.nonce ?? 0) + 1 }))}
            onClose={() => setPanel('info')}
          />
        )}
        {panel === 'info' && (
          <GroupInfo
            group={group}
            image={image}
            onInvite={() => setInviting(true)}
            onOpenProfile={onOpenProfile}
            onNotice={onNotice}
            confirm={setConfirmation}
          />
        )}
      </div>

      {inviting && (
        <InviteDialog
          groupId={group.id}
          groupName={group.name}
          unavailable={unavailable}
          capacity={capacity}
          onClose={() => setInviting(false)}
          onNotice={onNotice}
        />
      )}
      {confirmation && <ConfirmDialog confirmation={confirmation} onClose={() => setConfirmation(null)} />}
    </section>
  )
}
