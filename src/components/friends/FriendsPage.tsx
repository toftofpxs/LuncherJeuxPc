import { createContext, useContext, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { friendsActions, useFriends } from '../../hooks/useFriends'
import {
  accountService,
  formatHubId,
  friendlyError,
  friendsService,
  STATUS_TEXT,
  USERNAME_RULE,
  type ChosenStatus,
  type FriendEntry,
  type FriendRequest,
  type MyProfile,
  type OnlineStatus,
  type SearchResult,
} from '../../services/friendsService'
import { ConfirmDialog, type Confirmation } from '../ConfirmDialog'
import { Button, Segmented } from '../Controls'
import '../perf/perf.css'
import './friends.css'
import { PlayerAvatar } from './PlayerAvatar'
import { ChatPanel } from './ChatPanel'
import { ProfileEditor } from './ProfileEditor'
import { ActivityCard } from './ActivityCard'
import { JoinControl } from './FriendActivity'
import { useJoinContext } from '../../social/useJoinContext'
import { activityText, joinOption } from '../../social/joinAdapters'
import { chatActions, unreadTotal, useChat } from '../../hooks/useChat'

import { FRIENDS_SECTIONS, type FriendsSection } from '../../types/friends'

type Props = {
  section: FriendsSection
  onSectionChange: (section: FriendsSection) => void
  onNotice: (message: string) => void
  /** Ouvre le profil d'un joueur. */
  onOpenProfile: (id: string) => void
}

/** Ouverture d'un profil, pour les lignes de joueurs de la page. */
const OpenProfile = createContext<((id: string) => void) | null>(null)

/* ------------------------------------------------------------------ */
/* Éléments communs                                                    */
/* ------------------------------------------------------------------ */

function HubId({ hubId, onNotice }: { hubId: string; onNotice: (m: string) => void }) {
  const text = formatHubId(hubId)
  return (
    <button
      type="button"
      className="friends-id"
      title="Copier l’identifiant"
      onClick={() =>
        void navigator.clipboard.writeText(text).then(
          () => onNotice(`Identifiant ${text} copié.`),
          () => onNotice(text),
        )
      }
    >
      {text}
    </button>
  )
}

function Row({
  player,
  detail,
  status,
  activity,
  children,
}: {
  player: { id: string; username: string; avatarUrl: string | null }
  detail: ReactNode
  status?: OnlineStatus
  /** Ligne « en jeu » et indication pour rejoindre, sous le détail. */
  activity?: ReactNode
  children?: ReactNode
}) {
  const openProfile = useContext(OpenProfile)
  return (
    <li className="friends-row">
      {openProfile ? (
        <button type="button" className="friends-row__who" title={`Voir le profil de ${player.username}`} onClick={() => openProfile(player.id)}>
          <PlayerAvatar url={player.avatarUrl} name={player.username} status={status} />
        </button>
      ) : (
        <PlayerAvatar url={player.avatarUrl} name={player.username} status={status} />
      )}
      <span className="perf-row__text">
        {openProfile ? (
          <button type="button" className="friends-row__name" onClick={() => openProfile(player.id)}>
            {player.username}
          </button>
        ) : (
          <strong>{player.username}</strong>
        )}
        <small>{detail}</small>
        {activity}
      </span>
      {children && <span className="friends-row__actions">{children}</span>}
    </li>
  )
}

/** Exécute une action, signale l'erreur, puis relit les listes. */
function useRunner(onNotice: (m: string) => void) {
  const [busy, setBusy] = useState<string | null>(null)
  const run = async (key: string, action: () => Promise<unknown>, done?: string) => {
    setBusy(key)
    try {
      await action()
      if (done) onNotice(done)
    } catch (error) {
      onNotice(friendlyError(error))
    } finally {
      setBusy(null)
      void friendsActions.reloadLists()
    }
  }
  return { busy, run }
}

/* ------------------------------------------------------------------ */
/* Connexion et inscription                                            */
/* ------------------------------------------------------------------ */

function AuthPanel({ onNotice }: { onNotice: (m: string) => void }) {
  const [mode, setMode] = useState<'signin' | 'signup'>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [username, setUsername] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setMessage(null)
    try {
      if (mode === 'signin') {
        await accountService.signIn(email.trim(), password)
        onNotice('Connecté au Gaming Hub.')
      } else {
        const open = await accountService.signUp(email.trim(), password, username.trim())
        if (open) onNotice(`Compte ${username.trim()} créé.`)
        else {
          setMode('signin')
          setPassword('')
          setMessage({ text: 'Compte créé. Ouvrez le lien de confirmation reçu par e-mail, puis connectez-vous.', error: false })
        }
      }
    } catch (error) {
      setMessage({ text: friendlyError(error), error: true })
    } finally {
      setBusy(false)
    }
  }

  const usernameInvalid = mode === 'signup' && username.length > 0 && !USERNAME_RULE.test(username.trim())

  return (
    <section className="perf-card friends-auth">
      <div>
        <h2 className="center__title">{mode === 'signin' ? 'Se connecter' : 'Créer un compte Gaming Hub'}</h2>
        <p className="is-muted">
          Un compte permet de retrouver d’autres joueurs, de les ajouter en amis et de voir s’ils sont en ligne. Le mot de
          passe est vérifié par le service en ligne et n’est jamais enregistré sur ce PC.
        </p>
      </div>
      <form className="friends-auth__form" onSubmit={(event) => void submit(event)}>
        {mode === 'signup' && (
          <label className="friends-auth__field">
            <span>Pseudo</span>
            <input
              className="field"
              type="text"
              autoComplete="username"
              maxLength={20}
              required
              value={username}
              onChange={(event) => setUsername(event.target.value)}
            />
            <small className={usernameInvalid ? 'is-error' : 'is-muted'}>
              Unique, 3 à 20 caractères : lettres, chiffres, « _ », « . » ou « - ».
            </small>
          </label>
        )}
        <label className="friends-auth__field">
          <span>Adresse e-mail</span>
          <input className="field" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
        </label>
        <label className="friends-auth__field">
          <span>Mot de passe</span>
          <input
            className="field"
            type="password"
            autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
            minLength={mode === 'signup' ? 8 : undefined}
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          {mode === 'signup' && <small className="is-muted">8 caractères au moins.</small>}
        </label>
        {message && <p className={`settings__note ${message.error ? 'is-error' : ''}`}>{message.text}</p>}
        <div className="friends-auth__actions">
          <button type="submit" className="button button--primary" disabled={busy || usernameInvalid}>
            {busy ? 'Patientez…' : mode === 'signin' ? 'Se connecter' : 'Créer le compte'}
          </button>
          <Button
            onClick={() => {
              setMode(mode === 'signin' ? 'signup' : 'signin')
              setMessage(null)
            }}
          >
            {mode === 'signin' ? 'Créer un compte' : 'J’ai déjà un compte'}
          </Button>
        </div>
      </form>
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* Mon profil                                                          */
/* ------------------------------------------------------------------ */

const CHOSEN: ChosenStatus[] = ['online', 'away', 'busy', 'invisible']

function MyCard({ me, onNotice }: { me: MyProfile; onNotice: (m: string) => void }) {
  const [editing, setEditing] = useState(false)
  const openProfile = useContext(OpenProfile)
  if (editing) return <ProfileEditor me={me} onClose={() => setEditing(false)} onNotice={onNotice} />
  return (
    <section className="perf-card friends-me">
      <PlayerAvatar url={me.avatarUrl} name={me.username} status={me.status} size="large" />
      <div className="friends-me__identity">
        <h2 className="center__title">{me.username}</h2>
        <HubId hubId={me.hubId} onNotice={onNotice} />
        <Segmented<ChosenStatus>
          label="Statut"
          value={me.status}
          onChange={(status) => void friendsActions.setStatus(status).catch((error) => onNotice(friendlyError(error)))}
          options={CHOSEN.map((status) => ({
            value: status,
            label: (
              <>
                <span className={`status-dot status-dot--${status}`} />
                {STATUS_TEXT[status]}
              </>
            ),
          }))}
        />
      </div>
      <div className="friends-me__actions">
        {openProfile && (
          <Button variant="primary" onClick={() => openProfile(me.id)}>
            Voir mon profil
          </Button>
        )}
        <Button onClick={() => setEditing(true)}>Modifier le profil</Button>
        <Button onClick={() => void friendsActions.signOut().then(() => onNotice('Déconnecté.'), (error) => onNotice(friendlyError(error)))}>
          Se déconnecter
        </Button>
      </div>
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* Sections                                                            */
/* ------------------------------------------------------------------ */

/** « à l'instant », « il y a 5 min », « hier »… */
function ago(iso: string): string {
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60_000))
  if (minutes < 1) return 'à l’instant'
  if (minutes < 60) return `il y a ${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `il y a ${hours} h`
  const days = Math.floor(hours / 24)
  return days === 1 ? 'hier' : `il y a ${days} jours`
}

const lastSeenText = (friend: FriendEntry) => {
  if (friend.status !== 'offline') return STATUS_TEXT[friend.status]
  if (!friend.lastSeen) return 'Hors ligne'
  return `Hors ligne · vu ${ago(friend.lastSeen)}`
}

function FriendsList({ friends, onNotice, confirm, onMessage }: { friends: FriendEntry[]; onNotice: (m: string) => void; confirm: (c: Confirmation) => void; onMessage: (id: string) => void }) {
  const { busy, run } = useRunner(onNotice)
  const joinContext = useJoinContext()
  if (friends.length === 0) {
    return (
      <p className="settings__note perf__notice">
        Aucun ami pour l’instant. Recherchez un joueur par pseudo ou par identifiant dans « Ajouter un ami ».
      </p>
    )
  }
  const connected = friends.filter((friend) => friend.status !== 'offline')
  const offline = friends.filter((friend) => friend.status === 'offline')
  const group = (title: string, list: FriendEntry[]) =>
    list.length > 0 && (
      <section className="perf-card">
        <h3 className="center__subtitle">
          {title} <span className="is-muted">({list.length})</span>
        </h3>
        <ul className="perf-list">
          {list.map((friend) => (
            <Row
              key={friend.id}
              player={friend}
              status={friend.status}
              detail={<>{lastSeenText(friend)} · {formatHubId(friend.hubId)}</>}
              activity={
                friend.activity && (
                  <>
                    <small className="friends-ingame">En jeu : {activityText(friend.activity)}</small>
                    <JoinControl activity={friend.activity} context={joinContext} onNotice={onNotice} only="hint" />
                  </>
                )
              }
            >
              <JoinControl activity={friend.activity} context={joinContext} onNotice={onNotice} only="join" />
              <Button variant={joinOption(friend.activity, joinContext)?.kind === 'join' ? 'secondary' : 'primary'} onClick={() => onMessage(friend.id)}>
                Message
              </Button>
              <Button
                variant="danger"
                disabled={busy === friend.id}
                onClick={() =>
                  confirm({
                    title: `Retirer ${friend.username} de vos amis ?`,
                    message: 'Vous ne verrez plus son statut. Une nouvelle demande sera nécessaire pour redevenir amis.',
                    confirmLabel: 'Retirer',
                    action: () => run(friend.id, () => friendsService.remove(friend.id), `${friend.username} a été retiré de vos amis.`),
                  })
                }
              >
                Retirer
              </Button>
            </Row>
          ))}
        </ul>
      </section>
    )
  return (
    <>
      {group('En ligne', connected)}
      {group('Hors ligne', offline)}
    </>
  )
}

function RequestsList({ requests, onNotice }: { requests: FriendRequest[]; onNotice: (m: string) => void }) {
  const { busy, run } = useRunner(onNotice)
  const incoming = requests.filter((request) => request.direction === 'incoming')
  const outgoing = requests.filter((request) => request.direction === 'outgoing')
  return (
    <>
      <section className="perf-card">
        <h3 className="center__subtitle">
          Reçues <span className="is-muted">({incoming.length})</span>
        </h3>
        {incoming.length === 0 ? (
          <p className="is-muted">Aucune demande reçue.</p>
        ) : (
          <ul className="perf-list">
            {incoming.map((request) => (
              <Row key={request.id} player={request.player} detail={<>{formatHubId(request.player.hubId)} · reçue {ago(request.createdAt)}</>}>
                <Button
                  variant="primary"
                  disabled={busy === request.id}
                  onClick={() => void run(request.id, () => friendsService.respond(request.id, true), `${request.player.username} est maintenant votre ami.`)}
                >
                  Accepter
                </Button>
                <Button disabled={busy === request.id} onClick={() => void run(request.id, () => friendsService.respond(request.id, false))}>
                  Refuser
                </Button>
              </Row>
            ))}
          </ul>
        )}
      </section>
      <section className="perf-card">
        <h3 className="center__subtitle">
          Envoyées <span className="is-muted">({outgoing.length})</span>
        </h3>
        {outgoing.length === 0 ? (
          <p className="is-muted">Aucune demande en attente.</p>
        ) : (
          <ul className="perf-list">
            {outgoing.map((request) => (
              <Row key={request.id} player={request.player} detail={<>En attente · envoyée {ago(request.createdAt)}</>}>
                <Button disabled={busy === request.id} onClick={() => void run(request.id, () => friendsService.cancel(request.id), 'Demande annulée.')}>
                  Annuler
                </Button>
              </Row>
            ))}
          </ul>
        )}
      </section>
    </>
  )
}

function AddFriend({ onNotice, version }: { onNotice: (m: string) => void; version: unknown }) {
  const [query, setQuery] = useState('')
  // Dernière réponse, avec le terme cherché : celle d'un ancien terme n'est
  // pas affichée.
  const [answer, setAnswer] = useState<{ term: string; results: SearchResult[] | null; error: string | null } | null>(null)
  const [tick, setTick] = useState(0)
  const { busy, run } = useRunner(onNotice)
  const term = query.trim()

  // Recherche pendant la frappe (après une courte pause), relancée quand les
  // listes changent (demande acceptée ailleurs…).
  useEffect(() => {
    if (term.length < 2) return
    let active = true
    const timer = setTimeout(() => {
      friendsService.search(term).then(
        (results) => active && setAnswer({ term, results, error: null }),
        (failure) => active && setAnswer({ term, results: null, error: friendlyError(failure) }),
      )
    }, 350)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [term, version, tick])

  const current = answer?.term === term ? answer : null
  const results = current?.results ?? null
  const error = current?.error ?? null
  const searching = term.length >= 2 && !current

  const act = (key: string, action: () => Promise<unknown>, done?: string) =>
    void run(key, action, done).then(() => setTick((value) => value + 1))

  const actions = (result: SearchResult) => {
    switch (result.relation) {
      case 'friend':
        return <span className="is-muted">Déjà ami</span>
      case 'sent':
        return (
          <Button disabled={busy === result.id} onClick={() => act(result.id, () => friendsService.cancel(result.requestId!), 'Demande annulée.')}>
            Annuler la demande
          </Button>
        )
      case 'received':
        return (
          <>
            <Button
              variant="primary"
              disabled={busy === result.id}
              onClick={() => act(result.id, () => friendsService.respond(result.requestId!, true), `${result.username} est maintenant votre ami.`)}
            >
              Accepter
            </Button>
            <Button disabled={busy === result.id} onClick={() => act(result.id, () => friendsService.respond(result.requestId!, false))}>
              Refuser
            </Button>
          </>
        )
      default:
        return (
          <Button
            variant="primary"
            disabled={busy === result.id}
            onClick={() =>
              act(result.id, async () => {
                const outcome = await friendsService.sendRequest(result.id)
                onNotice(outcome === 'accepted' ? `${result.username} vous avait déjà invité : vous êtes maintenant amis.` : `Demande envoyée à ${result.username}.`)
              })
            }
          >
            Ajouter
          </Button>
        )
    }
  }

  return (
    <section className="perf-card">
      <h3 className="center__subtitle">Rechercher un joueur</h3>
      <div className="ssearch__box friends-search">
        <input
          className="ssearch__input"
          type="search"
          placeholder="Pseudo ou identifiant (GH-1234-5678)"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          autoFocus
        />
      </div>
      {error && <p className="settings__note is-error">{error}</p>}
      {query.trim().length < 2 ? (
        <p className="is-muted">Tapez au moins 2 caractères : début du pseudo, ou identifiant Gaming Hub complet.</p>
      ) : results === null ? (
        searching && <p className="is-muted">Recherche…</p>
      ) : results.length === 0 ? (
        <p className="is-muted">Aucun joueur trouvé.</p>
      ) : (
        <ul className="perf-list">
          {results.map((result) => (
            <Row key={result.id} player={result} detail={formatHubId(result.hubId)}>
              {actions(result)}
            </Row>
          ))}
        </ul>
      )}
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export function FriendsPage({ section, onSectionChange, onNotice, onOpenProfile }: Props) {
  const friends = useFriends()
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)
  const incoming = friends.requests.filter((request) => request.direction === 'incoming').length
  const unread = unreadTotal(useChat())
  // Messages lus seulement quand la section est affichée.
  useEffect(() => {
    chatActions.setViewing(section === 'messages')
    return () => chatActions.setViewing(false)
  }, [section])
  const online = friends.friends.filter((friend) => friend.status !== 'offline').length
  const signedIn = friends.userId !== null

  const body = !friends.configured ? (
    <p className="settings__note perf__notice">
      Le service en ligne du Gaming Hub n’est pas configuré dans cette version : les comptes et les amis sont
      indisponibles. Le reste du Hub fonctionne normalement.
    </p>
  ) : !friends.ready ? (
    <p className="is-muted">Vérification de la session…</p>
  ) : !signedIn ? (
    <AuthPanel onNotice={onNotice} />
  ) : !friends.me ? (
    <p className="settings__note perf__notice">
      {friends.error ?? 'Chargement du profil…'}{' '}
      {friends.error && <Button onClick={() => void friendsActions.refresh()}>Réessayer</Button>}
    </p>
  ) : (
    <>
      <MyCard me={friends.me} onNotice={onNotice} />
      {friends.error && <p className="settings__note is-error">{friends.error}</p>}
      {section === 'friends' && (
        <>
          <FriendsList
            friends={friends.friends}
            onNotice={onNotice}
            confirm={setConfirmation}
            onMessage={(id) => {
              chatActions.open(id)
              onSectionChange('messages')
            }}
          />
          <ActivityCard onNotice={onNotice} />
        </>
      )}
      {section === 'messages' && <ChatPanel onOpenProfile={onOpenProfile} />}
      {section === 'requests' && <RequestsList requests={friends.requests} onNotice={onNotice} />}
      {section === 'add' && <AddFriend onNotice={onNotice} version={friends.requests} />}
    </>
  )

  return (
    <OpenProfile.Provider value={onOpenProfile}>
      <div className="page perf friends">
        <header className="perf__head">
          <h1 className="page__title">Amis</h1>
          {signedIn && friends.me && (
            <span className="is-muted">
              {online} en ligne sur {friends.friends.length}
            </span>
          )}
        </header>
        {signedIn && friends.me && (
          <nav className="perf__nav updates__filters friends__nav" aria-label="Amis" data-hscroll="">
            {FRIENDS_SECTIONS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`tab ${item.id === section ? 'is-active' : ''}`}
                aria-current={item.id === section ? 'true' : undefined}
                onClick={() => onSectionChange(item.id)}
              >
                {item.label}
                {item.id === 'requests' && incoming > 0 && <span className="friends__badge">{incoming}</span>}
                {item.id === 'messages' && unread > 0 && <span className="friends__badge">{unread > 99 ? '99+' : unread}</span>}
              </button>
            ))}
          </nav>
        )}
        <div className="perf__body" key={signedIn ? section : 'auth'}>
          {body}
        </div>
        {confirmation && <ConfirmDialog confirmation={confirmation} onClose={() => setConfirmation(null)} />}
      </div>
    </OpenProfile.Provider>
  )
}
