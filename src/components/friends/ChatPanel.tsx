import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { chatActions, useChat, type Thread } from '../../hooks/useChat'
import { useFriends } from '../../hooks/useFriends'
import { chatService, MESSAGE_MAX, type ChatMessage, type Conversation } from '../../services/chatService'
import { STATUS_TEXT, type FriendEntry, type OnlineStatus, type PlayerProfile } from '../../services/friendsService'
import { groupActions, groupImage, useGroups } from '../../hooks/useGroups'
import type { ChatGroup, GroupInvitation } from '../../services/groupService'
import { Button } from '../Controls'
import { PlusIcon, SearchIcon, SendIcon } from '../Icons'
import { PlayerAvatar } from './PlayerAvatar'
import { dayLabel, fullWhen, sameDay, shortWhen, time } from './chatDates'
import { GroupAvatar } from './groups/GroupAvatar'
import { CreateGroupDialog } from './groups/GroupDialogs'
import { fold, membersLabel } from './groups/groupFormat'
import { GroupInvitations, GroupView } from './groups/GroupView'

/* ------------------------------------------------------------------ */
/* Liste des conversations                                             */
/* ------------------------------------------------------------------ */

type Entry = { friend: PlayerProfile; status: OnlineStatus; conversation: Conversation | null }

type Filter = 'all' | 'direct' | 'groups'
const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'Tous' },
  { id: 'direct', label: 'Privés' },
  { id: 'groups', label: 'Groupes' },
]

/** Ligne de la liste : conversation privée ou groupe, triées ensemble par activité. */
type Row = { kind: 'direct'; at: string; entry: Entry } | { kind: 'group'; at: string; group: ChatGroup }

function ConversationList({
  entries,
  groups,
  invitations,
  activeId,
  activeGroupId,
  onOpen,
  onOpenGroup,
  onCreateGroup,
  onNotice,
}: {
  entries: Entry[]
  groups: ChatGroup[]
  invitations: GroupInvitation[]
  activeId: string | null
  activeGroupId: string | null
  onOpen: (id: string) => void
  onOpenGroup: (id: string) => void
  onCreateGroup: () => void
  onNotice?: (text: string) => void
}) {
  const groupsState = useGroups()
  const groupsUnread = groups.reduce((sum, group) => sum + group.unread, 0)
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const needle = fold(query.trim())
  const matches = (name: string) => !needle || fold(name).includes(needle)

  const rows: Row[] = []
  {
    const list = rows
    if (filter !== 'groups') {
      for (const entry of entries) {
        if (entry.conversation?.last && matches(entry.friend.username)) list.push({ kind: 'direct', at: entry.conversation.last.createdAt, entry })
      }
    }
    if (filter !== 'direct') {
      for (const group of groups) if (matches(group.name)) list.push({ kind: 'group', at: group.lastActivityAt, group })
    }
    list.sort((a, b) => b.at.localeCompare(a.at))
  }
  const others = filter === 'groups' ? [] : entries.filter((entry) => !entry.conversation?.last && matches(entry.friend.username))

  const directRow = ({ friend, status, conversation }: Entry) => {
    const last = conversation?.last
    const unread = conversation?.unread ?? 0
    const active = friend.id === activeId && !activeGroupId
    return (
      <li key={friend.id}>
        <button
          type="button"
          className={`chat-conv ${active ? 'is-active' : ''} ${unread > 0 ? 'is-unread' : ''}`}
          aria-current={active ? 'true' : undefined}
          onClick={() => onOpen(friend.id)}
        >
          <PlayerAvatar url={friend.avatarUrl} name={friend.username} status={status} />
          <span className="chat-conv__text">
            <span className="chat-conv__top">
              <strong>{friend.username}</strong>
              {last && <time dateTime={last.createdAt}>{shortWhen(last.createdAt)}</time>}
            </span>
            <span className="chat-conv__preview">
              {last ? (
                <>
                  {last.outgoing && <span className="is-muted">Vous : </span>}
                  {last.body}
                </>
              ) : (
                <span className="is-muted">Démarrer la conversation</span>
              )}
            </span>
          </span>
          {unread > 0 && (
            <span className="friends__badge" aria-label={`${unread} non lu${unread > 1 ? 's' : ''}`}>
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </button>
      </li>
    )
  }

  const groupRow = (group: ChatGroup) => {
    const active = group.id === activeGroupId
    const last = group.last
    return (
      <li key={group.id}>
        <button
          type="button"
          className={`chat-conv ${active ? 'is-active' : ''} ${group.unread > 0 ? 'is-unread' : ''}`}
          aria-current={active ? 'true' : undefined}
          onClick={() => onOpenGroup(group.id)}
        >
          <GroupAvatar id={group.id} name={group.name} url={groupImage(groupsState, group.avatarPath)} />
          <span className="chat-conv__text">
            <span className="chat-conv__top">
              <strong>{group.name}</strong>
              <time dateTime={group.lastActivityAt}>{shortWhen(group.lastActivityAt)}</time>
            </span>
            <span className="chat-conv__preview">
              {last ? (
                <>
                  <span className="is-muted">{last.fromMe ? 'Vous' : (last.senderName ?? 'Joueur supprimé')} : </span>
                  {last.body || (last.images > 1 ? `📷 ${last.images} images` : last.images === 1 ? '📷 Image' : '')}
                </>
              ) : (
                <>
                  <span className="chat-conv__kind">Groupe</span> {membersLabel(group.memberCount)}
                  {group.myRole === 'admin' && group.pendingCount > 0 && ` · ${group.pendingCount} en attente`}
                </>
              )}
            </span>
          </span>
          {group.unread > 0 && (
            <span className="friends__badge" aria-label={`${group.unread} non lu${group.unread > 1 ? 's' : ''}`}>
              {group.unread > 99 ? '99+' : group.unread}
            </span>
          )}
        </button>
      </li>
    )
  }

  const empty = rows.length === 0 && others.length === 0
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
        {FILTERS.map((item) => (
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
          </button>
        ))}
      </div>

      {filter !== 'direct' && !needle && <GroupInvitations invitations={invitations} onNotice={onNotice} />}

      {rows.length > 0 && <ul>{rows.map((row) => (row.kind === 'direct' ? directRow(row.entry) : groupRow(row.group)))}</ul>}
      {others.length > 0 && (
        <>
          <h3 className="chat-list__title">Amis sans conversation</h3>
          <ul>{others.map(directRow)}</ul>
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
/* Fil de discussion                                                   */
/* ------------------------------------------------------------------ */

type Group = { key: string; senderId: string; day: string | null; messages: ChatMessage[] }

/** Messages regroupés par auteur (moins de 7 min d'écart), avec les séparateurs de jour. */
function groupMessages(messages: ChatMessage[]): Group[] {
  const groups: Group[] = []
  for (const message of messages) {
    const date = new Date(message.createdAt)
    const previous = groups[groups.length - 1]
    const previousMessage = previous?.messages[previous.messages.length - 1]
    const newDay = !previousMessage || !sameDay(new Date(previousMessage.createdAt), date)
    if (previous && !newDay && previous.senderId === message.senderId && date.getTime() - new Date(previousMessage.createdAt).getTime() < 7 * 60_000) {
      previous.messages.push(message)
    } else {
      groups.push({ key: message.id, senderId: message.senderId, day: newDay ? dayLabel(date) : null, messages: [message] })
    }
  }
  return groups
}

/** Indicateur de saisie dans les deux sens (canal privé de la paire). */
function useTyping(userId: string, friendId: string, enabled: boolean) {
  const [friendTyping, setFriendTyping] = useState(false)
  const channel = useRef<ReturnType<typeof chatService.typing> | null>(null)
  const lastSent = useRef(0)
  useEffect(() => {
    if (!enabled) return
    let expiry: ReturnType<typeof setTimeout> | undefined
    const typing = chatService.typing(userId, friendId, (value) => {
      clearTimeout(expiry)
      setFriendTyping(value)
      // Plus de nouvelles (fenêtre fermée, réseau coupé) : l'indicateur s'éteint.
      if (value) expiry = setTimeout(() => setFriendTyping(false), 6000)
    })
    channel.current = typing
    return () => {
      clearTimeout(expiry)
      typing.stop()
      channel.current = null
      setFriendTyping(false)
    }
  }, [userId, friendId, enabled])
  return {
    friendTyping,
    /** À chaque frappe : un signal toutes les 2,5 s au plus. */
    typed(hasText: boolean) {
      const now = Date.now()
      if (!hasText) {
        if (lastSent.current) channel.current?.send(false)
        lastSent.current = 0
      } else if (now - lastSent.current > 2500) {
        channel.current?.send(true)
        lastSent.current = now
      }
    },
  }
}

function MessageLine({ message, friendId, onRetry, onDiscard }: { message: ChatMessage; friendId: string; onRetry: () => void; onDiscard: () => void }) {
  const date = new Date(message.createdAt)
  return (
    <li className={`chat-msg ${message.pending ? 'is-pending' : ''} ${message.failed ? 'is-failed' : ''}`} data-sender={message.senderId === friendId ? 'friend' : 'me'}>
      <time className="chat-msg__time" dateTime={message.createdAt} title={fullWhen(message.createdAt)}>
        {time(date)}
      </time>
      <p className="chat-msg__body">{message.body}</p>
      {message.failed && (
        <span className="chat-msg__error">
          {message.failed.reason}{' '}
          <button type="button" className="chat-link" onClick={onRetry}>
            Réessayer
          </button>
          {' · '}
          <button type="button" className="chat-link" onClick={onDiscard}>
            Supprimer
          </button>
        </span>
      )}
    </li>
  )
}

function ChatView({
  me,
  friend,
  status,
  isFriend,
  thread,
  onOpenProfile,
}: {
  me: { id: string; username: string; avatarUrl: string | null }
  friend: PlayerProfile
  status: OnlineStatus
  isFriend: boolean
  thread: Thread | undefined
  onOpenProfile?: (id: string) => void
}) {
  const chat = useChat()
  const [draft, setDraft] = useState('')
  const scroller = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const stick = useRef(true)
  const anchor = useRef<{ height: number; top: number } | null>(null)
  const { friendTyping, typed } = useTyping(me.id, friend.id, isFriend)
  const messages = useMemo(() => thread?.messages ?? [], [thread])
  const groups = useMemo(() => groupMessages(messages), [messages])

  // Dernier message envoyé : « Envoi… », « Envoyé » ou « Lu ».
  const lastMine = [...messages].reverse().find((m) => m.senderId === me.id && !m.failed)
  const lastIsMine = messages[messages.length - 1]?.id === lastMine?.id

  // Défilement : en bas à l'ouverture et à chaque nouveau message si on y
  // était ; position conservée quand des messages plus anciens s'ajoutent.
  useLayoutEffect(() => {
    const element = scroller.current
    if (!element) return
    if (anchor.current) {
      element.scrollTop = element.scrollHeight - anchor.current.height + anchor.current.top
      anchor.current = null
    } else if (stick.current) {
      element.scrollTop = element.scrollHeight
    }
  }, [messages, friendTyping])

  // Une vue par ami (clé) : le champ prend le focus à l'ouverture.
  useEffect(() => {
    input.current?.focus({ preventScroll: true })
  }, [])

  const loadOlder = () => {
    const element = scroller.current
    if (!element || !thread?.hasMore || thread.loading) return
    anchor.current = { height: element.scrollHeight, top: element.scrollTop }
    void chatActions.loadOlder(friend.id)
  }

  const onScroll = () => {
    const element = scroller.current
    if (!element) return
    stick.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80
    if (element.scrollTop < 60) loadOlder()
  }

  const send = () => {
    if (!draft.trim() || draft.length > MESSAGE_MAX || !isFriend) return
    chatActions.send(friend.id, draft)
    stick.current = true
    setDraft('')
    typed(false)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Entrée envoie, Maj + Entrée passe à la ligne.
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      send()
    }
  }

  const statusLine = friendTyping ? null : isFriend ? STATUS_TEXT[status] : 'Ancien ami · lecture seule'

  return (
    <section className="chat-view" aria-label={`Conversation avec ${friend.username}`}>
      <header className="chat-view__head">
        <PlayerAvatar url={friend.avatarUrl} name={friend.username} status={isFriend ? status : undefined} />
        <span className="perf-row__text">
          <strong>{friend.username}</strong>
          <small className={friendTyping ? 'chat-typing-text' : undefined}>{friendTyping ? 'écrit…' : statusLine}</small>
        </span>
        {chat.connection === 'offline' && <span className="chat-view__offline">Reconnexion…</span>}
        {onOpenProfile && <Button onClick={() => onOpenProfile(friend.id)}>Voir le profil</Button>}
      </header>

      <div className="chat-view__scroll" ref={scroller} onScroll={onScroll}>
        {thread?.hasMore && (
          <div className="chat-view__older">
            <Button disabled={thread.loading} onClick={loadOlder}>
              {thread.loading ? 'Chargement…' : 'Messages plus anciens'}
            </Button>
          </div>
        )}
        {!thread || (thread.loading && messages.length === 0) ? (
          <p className="is-muted chat-view__hint">Chargement de la conversation…</p>
        ) : messages.length === 0 ? (
          <p className="is-muted chat-view__hint">
            Début de votre conversation avec <strong>{friend.username}</strong>. Seuls vous deux pouvez lire ces messages.
          </p>
        ) : (
          groups.map((group) => {
            const mine = group.senderId === me.id
            const author = mine ? me : friend
            const first = new Date(group.messages[0].createdAt)
            return (
              <div key={group.key}>
                {group.day && (
                  <div className="chat-day" role="separator">
                    <span>{group.day}</span>
                  </div>
                )}
                <article className={`chat-group ${mine ? 'is-mine' : ''}`}>
                  <PlayerAvatar url={author.avatarUrl} name={author.username} />
                  <div className="chat-group__body">
                    <header>
                      <strong>{author.username}</strong>
                      <time dateTime={group.messages[0].createdAt} title={fullWhen(group.messages[0].createdAt)}>
                        {time(first)}
                      </time>
                    </header>
                    <ul>
                      {group.messages.map((message) => (
                        <MessageLine
                          key={message.id}
                          message={message}
                          friendId={friend.id}
                          onRetry={() => chatActions.retry(friend.id, message.id)}
                          onDiscard={() => chatActions.discard(friend.id, message.id)}
                        />
                      ))}
                    </ul>
                  </div>
                </article>
              </div>
            )
          })
        )}
        {lastMine && lastIsMine && (
          <p className="chat-receipt">{lastMine.pending ? 'Envoi…' : lastMine.readAt ? `Lu à ${time(new Date(lastMine.readAt))}` : 'Envoyé'}</p>
        )}
        {thread?.error && <p className="settings__note is-error">{thread.error}</p>}
      </div>

      <div className="chat-typing" aria-live="polite">
        {friendTyping && (
          <>
            <span className="chat-typing__dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            <strong>{friend.username}</strong> est en train d’écrire…
          </>
        )}
      </div>

      {isFriend ? (
        <div className="chat-compose">
          <textarea
            ref={input}
            className="chat-compose__input"
            rows={1}
            maxLength={MESSAGE_MAX}
            placeholder={`Écrire à ${friend.username}`}
            aria-label={`Message à ${friend.username}`}
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value)
              typed(event.target.value.trim().length > 0)
            }}
            onKeyDown={onKeyDown}
            onBlur={() => typed(false)}
          />
          {draft.length > MESSAGE_MAX - 200 && (
            <span className="chat-compose__count">
              {draft.length} / {MESSAGE_MAX}
            </span>
          )}
          <button type="button" className="chat-compose__send" aria-label="Envoyer" disabled={!draft.trim()} onClick={send}>
            <SendIcon />
          </button>
        </div>
      ) : (
        <p className="settings__note perf__notice chat-readonly">
          Vous n’êtes plus amis avec {friend.username} : l’historique reste consultable, mais plus aucun message ne peut être envoyé.
        </p>
      )}
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* Section Messages                                                    */
/* ------------------------------------------------------------------ */

export function ChatPanel({ onOpenProfile, onNotice }: { onOpenProfile?: (id: string) => void; onNotice?: (text: string) => void } = {}) {
  const chat = useChat()
  const friends = useFriends()
  const groups = useGroups()
  const [creating, setCreating] = useState(false)

  // Conversations (les plus récentes d'abord), puis les amis sans message.
  const entries = useMemo<Entry[]>(() => {
    const byFriend = new Map<string, FriendEntry>(friends.friends.map((friend) => [friend.id, friend]))
    const list: Entry[] = chat.conversations.map((conversation) => ({
      friend: conversation.friend,
      status: byFriend.get(conversation.friend.id)?.status ?? conversation.status,
      conversation: { ...conversation, isFriend: byFriend.has(conversation.friend.id) || conversation.isFriend },
    }))
    const known = new Set(list.map((entry) => entry.friend.id))
    for (const friend of friends.friends) {
      if (!known.has(friend.id)) list.push({ friend, status: friend.status, conversation: null })
    }
    return list
  }, [chat.conversations, friends.friends])

  const activeId = chat.activeId ?? null
  const active = entries.find((entry) => entry.friend.id === activeId)
  const activeGroup = groups.activeId ? groups.groups.find((group) => group.id === groups.activeId) : undefined

  // Première ouverture : la conversation privée la plus récente (sauf groupe ouvert).
  useEffect(() => {
    if (!chat.activeId && !groups.activeId && chat.loaded && entries[0]) chatActions.open(entries[0].friend.id)
  }, [chat.activeId, groups.activeId, chat.loaded, entries])

  if (!friends.me) return null
  return (
    <div className="chat">
      <ConversationList
        entries={entries}
        groups={groups.groups}
        invitations={groups.invitations}
        activeId={activeId}
        activeGroupId={activeGroup?.id ?? null}
        onOpen={(id) => {
          groupActions.open(null)
          chatActions.open(id)
        }}
        onOpenGroup={(id) => groupActions.open(id)}
        onCreateGroup={() => setCreating(true)}
        onNotice={onNotice}
      />
      {activeGroup ? (
        <GroupView key={activeGroup.id} group={activeGroup} onOpenProfile={onOpenProfile} onNotice={onNotice} />
      ) : active ? (
        <ChatView
          key={active.friend.id}
          me={friends.me}
          friend={active.friend}
          status={active.status}
          isFriend={friends.friends.some((friend) => friend.id === active.friend.id)}
          thread={chat.threads[active.friend.id]}
          onOpenProfile={onOpenProfile}
        />
      ) : (
        <section className="chat-view chat-view--empty">
          <p className="is-muted">{chat.loaded ? 'Choisissez une conversation, ou un ami à qui écrire.' : 'Chargement des conversations…'}</p>
          {chat.error && <p className="settings__note is-error">{chat.error}</p>}
          {groups.error && <p className="settings__note is-error">{groups.error}</p>}
        </section>
      )}
      {creating && <CreateGroupDialog onClose={() => setCreating(false)} onNotice={onNotice} />}
    </div>
  )
}
