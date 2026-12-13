import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { chatActions, unreadTotal, useChat } from '../../hooks/useChat'
import { friendsActions, useFriends } from '../../hooks/useFriends'
import { usePolling } from '../../hooks/usePolling'
import { formatDateTime } from '../../lib/gamePresentation'
import { formatHubId, friendlyError, friendsService, STATUS_TEXT, type FriendEntry } from '../../services/friendsService'
import { systemService } from '../../services/libraryService'
import { quickMenuService } from '../../services/quickMenuService'
import { useJoinContext } from '../../social/useJoinContext'
import { JoinControl } from '../friends/FriendActivity'
import { activityText } from '../../social/joinAdapters'
import { PlayerAvatar } from '../friends/PlayerAvatar'
import { BellIcon, ChatIcon, UserIcon, UsersIcon } from './QuickMenuIcons'
import { ActionButton, Card, Empty, type SectionProps } from './QuickMenuParts'

/** Réponses en un appui (pratique à la manette). */
const QUICK_REPLIES = ['J’arrive !', 'Je suis en partie, je te réponds après.', 'Invite-moi', 'OK 👍']

type Pane = { kind: 'friend'; id: string } | { kind: 'chat'; id: string } | null

const openHub = (section: string) => void quickMenuService.hub('friends', { section })

/**
 * Section « Amis » du Quick Menu, façon centre de contrôle : amis connectés
 * et leurs jeux, « Rejoindre » quand c'est possible, réponse rapide aux
 * messages, demandes d'amis et notifications sociales récentes. Les données
 * viennent des mêmes magasins que la page Amis du Hub (Supabase en direct).
 */
export function QuickMenuSocial({ active, notify }: SectionProps) {
  const friends = useFriends()
  const chat = useChat()
  const joinContext = useJoinContext()
  const [pane, setPane] = useState<Pane>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const notifications = usePolling(() => systemService.notifications(), 5000, active)

  // Relecture à l'ouverture du menu (les données ont pu vieillir, menu caché).
  useEffect(() => {
    if (active && friends.userId) {
      void friendsActions.reloadLists()
      chatActions.reload()
    }
  }, [active, friends.userId])

  if (!friends.configured || !friends.userId) {
    return (
      <div className="qm-section">
        <Card title="Amis" icon={<UsersIcon />}>
          <Empty title={friends.configured ? 'Non connecté' : 'Service en ligne indisponible'}>
            {friends.configured
              ? 'Connectez-vous à votre compte Gaming Hub pour voir vos amis, leurs jeux et vos messages.'
              : 'Le service en ligne du Gaming Hub n’est pas configuré dans cette version.'}
          </Empty>
          {friends.configured && (
            <div className="qm-actions qm-actions--compact">
              <ActionButton icon={<UsersIcon />} label="Se connecter dans le Hub" primary onClick={() => openHub('friends')} />
            </div>
          )}
        </Card>
      </div>
    )
  }

  const connected = friends.friends.filter((friend) => friend.status !== 'offline')
  const incoming = friends.requests.filter((request) => request.direction === 'incoming')
  const outgoing = friends.requests.filter((request) => request.direction === 'outgoing')
  const unread = unreadTotal(chat)
  const social = (notifications.data ?? []).filter((item) => item.kind === 'social').slice(0, 5)
  const socialUnread = social.filter((item) => !item.read).length
  const selected = pane ? friends.friends.find((friend) => friend.id === pane.id) ?? null : null

  const respond = async (id: string, action: () => Promise<unknown>, done: string) => {
    setBusy(id)
    try {
      await action()
      notify(done)
    } catch (error) {
      notify(friendlyError(error))
    } finally {
      setBusy(null)
      void friendsActions.reloadLists()
    }
  }

  return (
    <div className="qm-section qm-social">
      {/* Amis connectés */}
      <Card
        title="Amis en ligne"
        icon={<UsersIcon />}
        className="qm-card--scroll qm-social__friends"
        aside={`${connected.length} / ${friends.friends.length}`}
      >
        {connected.length === 0 ? (
          <Empty title={friends.friends.length === 0 ? 'Aucun ami pour l’instant' : 'Aucun ami connecté'}>
            {friends.friends.length === 0 ? 'Ajoutez des amis depuis la page Amis du Hub.' : 'Vos amis apparaîtront ici dès leur connexion.'}
          </Empty>
        ) : (
          <ul className="qm-list">
            {connected.map((friend, index) => (
              <li key={friend.id}>
                <button
                  type="button"
                  className={`qm-social__friend ${pane?.id === friend.id ? 'is-selected' : ''}`}
                  data-qm-primary={index === 0 || undefined}
                  onClick={() => setPane({ kind: 'friend', id: friend.id })}
                >
                  <PlayerAvatar url={friend.avatarUrl} name={friend.username} status={friend.status} size="small" />
                  <span className="qm-social__who">
                    <strong>{friend.username}</strong>
                    <small className={friend.activity ? 'is-playing' : ''}>
                      {friend.activity ? activityText(friend.activity) : STATUS_TEXT[friend.status]}
                    </small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <button type="button" className="qm-link" onClick={() => openHub('friends')}>
          Tous les amis dans le Hub
        </button>
      </Card>

      {/* Profil d'un ami ou conversation, sinon messages récents */}
      {selected && pane?.kind === 'friend' ? (
        <FriendCard
          friend={selected}
          onBack={() => setPane(null)}
          onChat={() => setPane({ kind: 'chat', id: selected.id })}
          join={<JoinControl activity={selected.activity} context={joinContext} onNotice={notify} onJoined={() => void quickMenuService.close()} className="qm-social__join" hintClassName="qm-hint" />}
        />
      ) : pane?.kind === 'chat' ? (
        <QuickChat
          friendId={pane.id}
          name={selected?.username ?? chat.conversations.find((c) => c.friend.id === pane.id)?.friend.username ?? 'Ami'}
          onBack={() => setPane(selected ? { kind: 'friend', id: pane.id } : null)}
        />
      ) : (
        <Card title="Messages" icon={<ChatIcon />} className="qm-card--scroll" aside={unread > 0 ? `${unread} non lu${unread > 1 ? 's' : ''}` : undefined}>
          {chat.conversations.filter((c) => c.last).length === 0 ? (
            <Empty title="Aucun message">Choisissez un ami pour lui écrire.</Empty>
          ) : (
            <ul className="qm-list">
              {chat.conversations
                .filter((c) => c.last)
                .slice(0, 6)
                .map((c) => (
                  <li key={c.friend.id} className={`qm-list__item ${c.unread > 0 ? 'is-unread' : ''}`}>
                    <button type="button" className="qm-list__button" onClick={() => setPane({ kind: 'chat', id: c.friend.id })}>
                      <span className="qm-list__main">
                        <strong>{c.friend.username}</strong> {c.last!.outgoing ? 'Vous : ' : ''}
                        {c.last!.body}
                      </span>
                      <span className="qm-list__meta">{formatDateTime(Math.floor(Date.parse(c.last!.createdAt) / 1000))}</span>
                    </button>
                  </li>
                ))}
            </ul>
          )}
        </Card>
      )}

      {/* Demandes et notifications */}
      <div className="qm-social__side">
        <Card title="Demandes d’amis" icon={<UsersIcon />} aside={incoming.length > 0 ? `${incoming.length} reçue${incoming.length > 1 ? 's' : ''}` : undefined}>
          {incoming.length === 0 && outgoing.length === 0 ? (
            <Empty title="Aucune demande en attente" />
          ) : (
            <ul className="qm-list">
              {incoming.slice(0, 3).map((request) => (
                <li key={request.id} className="qm-list__item qm-social__request">
                  <span className="qm-list__main">{request.player.username}</span>
                  <button
                    type="button"
                    className="qm-link"
                    disabled={busy === request.id}
                    onClick={() => void respond(request.id, () => friendsService.respond(request.id, true), `${request.player.username} est maintenant votre ami.`)}
                  >
                    Accepter
                  </button>
                  <button
                    type="button"
                    className="qm-link"
                    disabled={busy === request.id}
                    onClick={() => void respond(request.id, () => friendsService.respond(request.id, false), 'Demande refusée.')}
                  >
                    Refuser
                  </button>
                </li>
              ))}
              {outgoing.length > 0 && (
                <li className="qm-list__item">
                  <span className="qm-list__main qm-hint">
                    {outgoing.length} demande{outgoing.length > 1 ? 's' : ''} envoyée{outgoing.length > 1 ? 's' : ''} en attente
                  </span>
                </li>
              )}
            </ul>
          )}
          {(incoming.length > 3 || outgoing.length > 0) && (
            <button type="button" className="qm-link" onClick={() => openHub('requests')}>
              Gérer les demandes
            </button>
          )}
        </Card>

        <Card title="Activité" icon={<BellIcon />} aside={socialUnread > 0 ? `${socialUnread} nouvelle${socialUnread > 1 ? 's' : ''}` : undefined}>
          {social.length === 0 ? (
            <Empty title="Rien de nouveau" />
          ) : (
            <>
              <ul className="qm-list">
                {social.map((item) => (
                  <li key={item.id} className={`qm-list__item ${item.read ? '' : 'is-unread'}`}>
                    <button
                      type="button"
                      className="qm-list__button"
                      onClick={() => {
                        void systemService.markRead(item.id).then(() => notifications.refresh())
                        const target = item.url?.startsWith('hub:') ? item.url.slice(4) : 'friends'
                        const friendId = target.startsWith('messages/') ? target.slice(9) : null
                        if (friendId) setPane({ kind: 'chat', id: friendId })
                        else openHub(target)
                      }}
                    >
                      <span className="qm-list__main">{item.title}</span>
                      <span className="qm-list__meta">{formatDateTime(item.createdAt)}</span>
                    </button>
                  </li>
                ))}
              </ul>
              {socialUnread > 0 && (
                <button
                  type="button"
                  className="qm-link"
                  onClick={() => void Promise.all(social.filter((item) => !item.read).map((item) => systemService.markRead(item.id))).then(() => notifications.refresh())}
                >
                  Tout marquer comme lu
                </button>
              )}
            </>
          )}
        </Card>
      </div>
    </div>
  )
}

/** Profil d'un ami : statut, jeu en cours, Rejoindre, Message. */
function FriendCard({ friend, onBack, onChat, join }: { friend: FriendEntry; onBack: () => void; onChat: () => void; join: ReactNode }) {
  return (
    <Card className="qm-social__profile">
      <div className="qm-me__identity">
        <PlayerAvatar url={friend.avatarUrl} name={friend.username} status={friend.status} size="large" />
        <div>
          <h2>{friend.username}</h2>
          <span className="qm-presence">
            {STATUS_TEXT[friend.status]} · {formatHubId(friend.hubId)}
          </span>
          {friend.activity && <span className="qm-social__game">En jeu : {activityText(friend.activity)}</span>}
        </div>
      </div>
      {join}
      <div className="qm-actions qm-actions--compact qm-social__actions">
        <ActionButton icon={<ChatIcon />} label="Message" primary onClick={onChat} />
        <ActionButton icon={<UserIcon />} label="Voir le profil" onClick={() => openHub(`profile/${friend.id}`)} />
        <ActionButton icon={<UsersIcon />} label="Retour" onClick={onBack} />
      </div>
    </Card>
  )
}

/** Conversation courte : derniers messages et réponse rapide. */
function QuickChat({ friendId, name, onBack }: { friendId: string; name: string; onBack: () => void }) {
  const chat = useChat()
  const [text, setText] = useState('')
  const listRef = useRef<HTMLUListElement>(null)
  const thread = chat.threads[friendId]
  const messages = (thread?.messages ?? []).slice(-8)

  useEffect(() => {
    chatActions.open(friendId)
    chatActions.setViewing(true)
    return () => {
      chatActions.setViewing(false)
      chatActions.open(null)
    }
  }, [friendId])

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight })
  }, [messages.length])

  const send = (body: string) => {
    if (!body.trim()) return
    chatActions.send(friendId, body)
    setText('')
  }

  return (
    <Card title={name} icon={<ChatIcon />} className="qm-social__chat">
      <ul ref={listRef} className="qm-social__messages">
        {thread?.loading && messages.length === 0 && <li className="qm-hint">Chargement…</li>}
        {!thread?.loading && messages.length === 0 && <li className="qm-hint">Aucun message. Écrivez le premier !</li>}
        {messages.map((message) => (
          <li key={message.id} className={`qm-social__bubble ${message.senderId === friendId ? '' : 'is-mine'} ${message.failed ? 'is-failed' : ''}`}>
            {message.body}
            {message.failed && (
              <button type="button" className="qm-link" onClick={() => chatActions.retry(friendId, message.id)}>
                Réessayer
              </button>
            )}
          </li>
        ))}
      </ul>
      <div className="qm-chips">
        {QUICK_REPLIES.map((reply, index) => (
          <button key={reply} type="button" className="qm-chip" data-qm-primary={index === 0 || undefined} onClick={() => send(reply)}>
            {reply}
          </button>
        ))}
      </div>
      <form
        className="qm-social__compose"
        onSubmit={(event: FormEvent) => {
          event.preventDefault()
          send(text)
        }}
      >
        <input
          className="qm-social__input"
          type="text"
          maxLength={2000}
          placeholder={`Message pour ${name}`}
          value={text}
          onChange={(event) => setText(event.target.value)}
          // ←/→ déplacent le curseur du texte, pas le focus du menu.
          onKeyDown={(event) => {
            if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') event.stopPropagation()
          }}
        />
        <button type="submit" className="qm-chip" disabled={!text.trim()}>
          Envoyer
        </button>
        <button type="button" className="qm-chip" onClick={onBack}>
          Retour
        </button>
      </form>
    </Card>
  )
}
