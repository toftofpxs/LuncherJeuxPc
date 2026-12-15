import { useEffect, useState } from 'react'
import { useFriends } from '../../hooks/useFriends'
import { countedUnread, groupActions, groupImage, livePartner, previewText, useGroups } from '../../hooks/useGroups'
import type { FriendEntry } from '../../services/friendsService'
import { isGroupMuted, type ChatGroup, type GroupInvitation } from '../../services/groupService'
import { Button } from '../Controls'
import { MoreIcon, PlusIcon, SearchIcon } from '../Icons'
import { PlayerAvatar } from './PlayerAvatar'
import { shortWhen } from './chatDates'
import { GroupAvatar } from './groups/GroupAvatar'
import { CreateGroupDialog } from './groups/GroupDialogs'
import { fold, membersLabel } from './groups/groupFormat'
import { GroupInvitations, GroupView } from './groups/GroupView'
import { GroupOptions } from './groups/GroupOptions'

/* ------------------------------------------------------------------ */
/* Liste des conversations                                             */
/* ------------------------------------------------------------------ */

type Filter = 'all' | 'direct' | 'groups' | 'archived'
const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'Tous' },
  { id: 'direct', label: 'Privés' },
  { id: 'groups', label: 'Groupes' },
  { id: 'archived', label: 'Archivés' },
]

/** Épinglées d’abord (ordre d’épinglage), puis par activité récente. */
const byPinThenActivity = (a: ChatGroup, b: ChatGroup) =>
  a.pinnedAt && b.pinnedAt ? a.pinnedAt.localeCompare(b.pinnedAt) : a.pinnedAt ? -1 : b.pinnedAt ? 1 : b.lastActivityAt.localeCompare(a.lastActivityAt)

/**
 * Conversations privées et groupes, triés ensemble par activité ; épinglés
 * en tête. Une conversation privée encore vide n'apparaît que si elle est
 * ouverte ; les amis sans conversation sont listés à part.
 */
function ConversationList({
  friends,
  invitations,
  onOpenFriend,
  onCreateGroup,
  onNotice,
}: {
  friends: FriendEntry[]
  invitations: GroupInvitation[]
  onOpenFriend: (id: string) => void
  onCreateGroup: () => void
  onNotice?: (text: string) => void
}) {
  const groupsState = useGroups()
  const all = groupsState.groups
  const activeId = groupsState.activeId
  const groupsUnread = all.reduce((sum, group) => sum + (group.kind === 'group' ? countedUnread(group) : 0), 0)
  const archived = all.filter((group) => group.archivedAt)
  const archivedUnread = archived.reduce((sum, group) => sum + (isGroupMuted(group) ? 0 : group.unread), 0)
  const [chosen, setFilter] = useState<Filter>('all')
  // Plus rien d'archivé : retour à « Tous ».
  const filter: Filter = chosen === 'archived' && archived.length === 0 ? 'all' : chosen
  const [menu, setMenu] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const needle = fold(query.trim())
  const matches = (name: string) => !needle || fold(name).includes(needle)

  const shown = all
    .filter((group) => {
      if (group.kind === 'direct' && !group.last && group.id !== activeId) return false
      if (Boolean(group.archivedAt) !== (filter === 'archived')) return false
      if (filter === 'direct' && group.kind !== 'direct') return false
      if (filter === 'groups' && group.kind !== 'group') return false
      return matches(group.name)
    })
    .sort(byPinThenActivity)
  // Amis sans conversation (ou dont la conversation est encore vide).
  const talking = new Set(all.filter((group) => group.kind === 'direct' && (group.last || group.id === activeId)).map((group) => group.partner?.id))
  const others = filter === 'all' || filter === 'direct' ? friends.filter((friend) => !talking.has(friend.id) && matches(friend.username)) : []

  const row = (group: ChatGroup) => {
    const active = group.id === activeId
    const last = group.last
    const muted = isGroupMuted(group)
    const partner = livePartner(group, friends)
    return (
      <li key={group.id} className="chat-conv__item">
        <button
          type="button"
          className={`chat-conv ${active ? 'is-active' : ''} ${group.unread > 0 && !muted ? 'is-unread' : ''} ${muted ? 'is-muted' : ''}`}
          aria-current={active ? 'true' : undefined}
          onClick={() => groupActions.open(group.id)}
        >
          {partner ? (
            <PlayerAvatar url={partner.avatarUrl} name={partner.username} status={partner.isFriend ? partner.status : undefined} />
          ) : (
            <GroupAvatar id={group.id} name={group.name} url={groupImage(groupsState, group.avatarPath)} />
          )}
          <span className="chat-conv__text">
            <span className="chat-conv__top">
              <strong>
                {group.name}
                {group.pinnedAt && (
                  <span className="group-flag" aria-label="Épinglé" title="Épinglé">
                    📌
                  </span>
                )}
                {muted && (
                  <span className="group-flag" aria-label="Notifications coupées" title="Notifications coupées">
                    🔕
                  </span>
                )}
              </strong>
              {(last || !partner) && <time dateTime={last?.at ?? group.lastActivityAt}>{shortWhen(last?.at ?? group.lastActivityAt)}</time>}
            </span>
            <span className="chat-conv__preview">
              {last ? (
                <>
                  {partner ? (
                    last.fromMe && <span className="is-muted">Vous : </span>
                  ) : (
                    <span className="is-muted">{last.fromMe ? 'Vous' : (last.senderName ?? 'Joueur supprimé')} : </span>
                  )}
                  {previewText(last)}
                </>
              ) : partner ? (
                <span className="is-muted">Démarrer la conversation</span>
              ) : (
                <>
                  <span className="chat-conv__kind">Groupe</span> {membersLabel(group.memberCount)}
                  {group.myRole === 'admin' && group.pendingCount > 0 && ` · ${group.pendingCount} en attente`}
                </>
              )}
            </span>
          </span>
          {group.unread > 0 && (
            <span className={`friends__badge ${muted ? 'is-quiet' : ''}`} aria-label={`${group.unread} non lu${group.unread > 1 ? 's' : ''}`}>
              {group.unread > 99 ? '99+' : group.unread}
            </span>
          )}
        </button>
        <button
          type="button"
          className={`chat-conv__more ${menu === group.id ? 'is-open' : ''}`}
          data-group-options
          onClick={() => setMenu((current) => (current === group.id ? null : group.id))}
          aria-expanded={menu === group.id}
          aria-label={`Options de ${group.name}`}
          title="Épingler, archiver, notifications"
        >
          <MoreIcon />
        </button>
        {menu === group.id && <GroupOptions group={group} onClose={() => setMenu(null)} onNotice={onNotice} />}
      </li>
    )
  }

  const friendRow = (friend: FriendEntry) => (
    <li key={friend.id}>
      <button type="button" className="chat-conv" onClick={() => onOpenFriend(friend.id)}>
        <PlayerAvatar url={friend.avatarUrl} name={friend.username} status={friend.status} />
        <span className="chat-conv__text">
          <span className="chat-conv__top">
            <strong>{friend.username}</strong>
          </span>
          <span className="chat-conv__preview">
            <span className="is-muted">Démarrer la conversation</span>
          </span>
        </span>
      </button>
    </li>
  )

  const empty = shown.length === 0 && others.length === 0
  return (
    <nav className="chat-list" aria-label="Conversations">
      <div className="chat-list__tools">
        <div className="group-picker__search chat-list__search">
          <SearchIcon />
          <input
            type="search"
            className="group-picker__input"
            placeholder="Rechercher une conversation"
            aria-label="Rechercher une conversation"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <button type="button" className="chat-list__create" onClick={onCreateGroup} title="Créer un groupe" aria-label="Créer un groupe">
          <PlusIcon />
        </button>
      </div>
      <div className="chat-list__filters" role="tablist" aria-label="Type de conversation">
        {FILTERS.filter((item) => item.id !== 'archived' || archived.length > 0).map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={filter === item.id}
            className={`chat-filter ${filter === item.id ? 'is-active' : ''}`}
            onClick={() => setFilter(item.id)}
          >
            {item.label}
            {item.id === 'groups' && invitations.length + groupsUnread > 0 && (
              <span className="friends__badge">{invitations.length + groupsUnread > 99 ? '99+' : invitations.length + groupsUnread}</span>
            )}
            {item.id === 'archived' && archivedUnread > 0 && <span className="friends__badge is-quiet">{archivedUnread > 99 ? '99+' : archivedUnread}</span>}
          </button>
        ))}
      </div>

      {(filter === 'all' || filter === 'groups') && !needle && <GroupInvitations invitations={invitations} onNotice={onNotice} />}
      {filter === 'archived' && <p className="is-muted chat-list__hint">Une conversation archivée revient dans la liste dès qu’on y écrit, sauf si ses notifications sont coupées.</p>}

      {shown.length > 0 && <ul>{shown.map(row)}</ul>}
      {others.length > 0 && (
        <>
          <h3 className="chat-list__title">Amis sans conversation</h3>
          <ul>{others.map(friendRow)}</ul>
        </>
      )}
      {empty &&
        (needle ? (
          <p className="is-muted chat-list__empty">Aucune conversation ne correspond à « {query.trim()} ».</p>
        ) : filter === 'groups' ? (
          <div className="chat-list__empty">
            <p className="is-muted">Aucun groupe pour le moment.</p>
            <Button variant="primary" onClick={onCreateGroup}>
              Créer un groupe
            </Button>
          </div>
        ) : (
          <p className="is-muted chat-list__empty">Ajoutez des amis pour leur écrire.</p>
        ))}
    </nav>
  )
}

/* ------------------------------------------------------------------ */
/* Section Messages                                                    */
/* ------------------------------------------------------------------ */

export function ChatPanel({ onOpenProfile, onNotice }: { onOpenProfile?: (id: string) => void; onNotice?: (text: string) => void } = {}) {
  const friends = useFriends()
  const groups = useGroups()
  const [creating, setCreating] = useState(false)
  const active = groups.activeId ? groups.groups.find((group) => group.id === groups.activeId) : undefined

  // Première ouverture : la conversation la plus récente (aucune n'est créée d'office).
  useEffect(() => {
    if (groups.activeId || !groups.loaded) return
    const latest = groups.groups.filter((group) => group.last && !group.archivedAt).sort(byPinThenActivity)[0]
    if (latest) groupActions.open(latest.id)
  }, [groups.activeId, groups.loaded, groups.groups])

  if (!friends.me) return null
  return (
    <div className="chat">
      <ConversationList
        friends={friends.friends}
        invitations={groups.invitations}
        onOpenFriend={(id) => void groupActions.openDirect(id)}
        onCreateGroup={() => setCreating(true)}
        onNotice={onNotice}
      />
      {active ? (
        <GroupView key={active.id} group={active} onOpenProfile={onOpenProfile} onNotice={onNotice} />
      ) : (
        <section className="chat-view chat-view--empty">
          <p className="is-muted">{groups.loaded ? 'Choisissez une conversation, ou un ami à qui écrire.' : 'Chargement des conversations…'}</p>
          {groups.error && <p className="settings__note is-error">{groups.error}</p>}
        </section>
      )}
      {creating && <CreateGroupDialog onClose={() => setCreating(false)} onNotice={onNotice} />}
    </div>
  )
}
