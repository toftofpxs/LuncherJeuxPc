import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { formatHubId, STATUS_TEXT, type ChosenStatus, type OnlineStatus } from '../../services/friendsService'
import { PlayerAvatar } from '../friends/PlayerAvatar'
import { BellIcon, CheckIcon, CloseIcon, SearchIcon, SendIcon, TrophyIcon, UsersIcon } from '../Icons'
import { ChatIcon, GamepadIcon } from '../quickmenu/QuickMenuIcons'
import { LevelBadge, Medal } from '../trophies/TrophyArt'
import '../trophies/trophies.css'
import '../coins/cosmetics.css'

/*
 * Démonstrations du guide Social. Tout y est fictif et local : joueurs
 * inventés, aucune demande d'ami ni aucun message envoyé, aucune donnée du
 * compte affichée. Les textes décrivent les fonctions réelles du Hub.
 */

type DemoPlayer = { id: string; username: string; hubId: string; hue: number }

const PLAYERS: DemoPlayer[] = [
  { id: 'nova', username: 'Nova', hubId: '48213907', hue: 265 },
  { id: 'kairo', username: 'Kairo', hubId: '17730452', hue: 200 },
  { id: 'lumi', username: 'Lumi', hubId: '90215566', hue: 320 },
  { id: 'axel', username: 'Axel_77', hubId: '33091284', hue: 25 },
  { id: 'mira', username: 'Mira.gg', hubId: '61548820', hue: 150 },
  { id: 'sora', username: 'Sora', hubId: '25867013', hue: 45 },
]
const player = (id: string) => PLAYERS.find((item) => item.id === id)!

/** Jeu fictif affiché dans les démonstrations de présence. */
const DEMO_GAME = 'Skyline Racers'

/** Avatar fictif : initiales sur un dégradé propre au joueur. */
function DemoAvatar({ who, status, size = 'medium' }: { who: DemoPlayer; status?: OnlineStatus | 'invisible'; size?: 'small' | 'medium' | 'large' }) {
  return (
    <span className="onb-avatar" style={{ '--av': who.hue } as React.CSSProperties}>
      <PlayerAvatar url={null} name={who.username} status={status} size={size} />
    </span>
  )
}

/** Mention discrète : rien n'est envoyé. */
function DemoNote({ children }: { children: React.ReactNode }) {
  return <p className="onb-demo-note">{children}</p>
}

/* ------------------------------------------------------------------ */
/* Fond : constellation de joueurs et de messages                       */
/* ------------------------------------------------------------------ */

const ORBITS = [
  { id: 'kairo', x: 14, y: 22, s: 1.1 },
  { id: 'lumi', x: 82, y: 18, s: 0.9 },
  { id: 'axel', x: 9, y: 70, s: 0.85 },
  { id: 'mira', x: 88, y: 66, s: 1.15 },
  { id: 'sora', x: 30, y: 86, s: 0.75 },
  { id: 'nova', x: 68, y: 88, s: 0.8 },
  { id: 'kairo', x: 50, y: 10, s: 0.6 },
  { id: 'lumi', x: 26, y: 46, s: 0.55 },
  { id: 'axel', x: 74, y: 42, s: 0.6 },
]

const BUBBLES = [
  { text: 'GG !', x: 20, y: 34 },
  { text: 'On lance une partie ?', x: 70, y: 28 },
  { text: 'J’arrive dans 5 min', x: 76, y: 78 },
  { text: 'Bien joué hier soir', x: 16, y: 80 },
]

export function SocialConstellation({ converge = false }: { converge?: boolean }) {
  return (
    <div className={`onb-constellation ${converge ? 'is-converging' : ''}`} aria-hidden="true">
      <svg className="onb-constellation__links" viewBox="0 0 100 100" preserveAspectRatio="none">
        {ORBITS.slice(0, 6).map((orb, index) => {
          const next = ORBITS[(index + 2) % 6]
          return <line key={index} x1={orb.x} y1={orb.y} x2={next.x} y2={next.y} style={{ '--i': index } as React.CSSProperties} />
        })}
      </svg>
      {ORBITS.map((orb, index) => (
        <span
          key={index}
          className="onb-constellation__orb"
          style={{ left: `${orb.x}%`, top: `${orb.y}%`, '--s': orb.s, '--i': index } as React.CSSProperties}
        >
          <DemoAvatar who={player(orb.id)} status={index % 3 === 0 ? 'online' : index % 3 === 1 ? 'away' : undefined} />
        </span>
      ))}
      {BUBBLES.map((bubble, index) => (
        <span
          key={bubble.text}
          className="onb-constellation__bubble"
          style={{ left: `${bubble.x}%`, top: `${bubble.y}%`, '--i': index } as React.CSSProperties}
        >
          {bubble.text}
        </span>
      ))}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Profil                                                               */
/* ------------------------------------------------------------------ */

type Viewer = 'me' | 'friend' | 'other'
const VIEWERS: { id: Viewer; label: string }[] = [
  { id: 'me', label: 'Vous' },
  { id: 'friend', label: 'Un ami' },
  { id: 'other', label: 'Un autre joueur' },
]
const ACCENTS = ['#8b7bff', '#3d8bff', '#ff4fa3', '#3fd6a0', '#ffb547']
/** Bannières du Gaming Hub Store essayées sur le profil fictif. */
const BANNERS: { id: string | null; label: string }[] = [
  { id: null, label: 'Couleur' },
  { id: 'banner_dusk', label: 'Crépuscule' },
  { id: 'banner_finish', label: 'Ligne d’arrivée' },
  { id: 'banner_nebula', label: 'Nébuleuse' },
]

export function ProfileDemo() {
  const nova = player('nova')
  const [accent, setAccent] = useState(ACCENTS[0])
  const [viewer, setViewer] = useState<Viewer>('friend')
  const [banner, setBanner] = useState<string | null>(null)
  // Réglages fictifs de Nova : description publique, le reste pour les amis.
  const sees = (visibility: 'public' | 'friends') => viewer === 'me' || visibility === 'public' || viewer === 'friend'

  return (
    <div className="onb-profile">
      <div className="onb-screen onb-profile__card" style={{ '--pa': accent } as React.CSSProperties}>
        <span className="onb-badge">Profil fictif</span>
        <div className={`onb-profile__banner ${banner ? `gh-banner gh-banner--${banner}` : ""}`} />
        <div className="onb-profile__identity">
          <DemoAvatar who={nova} status="online" size="large" />
          <div>
            <strong>
              {nova.username}
              <LevelBadge level={27} size="small" />
            </strong>
            <span className="onb-profile__title">Pilote d’élite</span>
            <small>{formatHubId(nova.hubId)}</small>
            <span className="onb-profile__status">
              <span className="status-dot status-dot--online" /> En ligne
            </span>
          </div>
        </div>
        <p className="onb-profile__bio">Fan de jeux de course et de coop du dimanche soir.</p>
        <div className="onb-profile__showcase" key={viewer}>
          {sees('friends') ? (
            <>
              <span className="onb-stat-chip">
                <GamepadIcon />
                <strong>42</strong> jeux
              </span>
              <span className="onb-stat-chip">
                <TrophyIcon />
                <strong>318</strong> succès
              </span>
              <span className="onb-stat-chip">
                <UsersIcon />
                <strong>27</strong> amis
              </span>
              <span className="onb-stat-chip onb-profile__medals" title="Trophées mis en avant">
                <Medal rarity="gold" icon="target" size="small" />
                <Medal rarity="platinum" icon="crown" size="small" />
                <Medal rarity="silver" icon="handshake" size="small" />
              </span>
            </>
          ) : (
            <span className="onb-profile__hidden">Bibliothèque et statistiques visibles par ses amis seulement</span>
          )}
        </div>
      </div>
      <div className="onb-profile__controls">
        <div className="onb-control">
          <span>Couleur du profil</span>
          <div className="onb-swatches" role="radiogroup" aria-label="Couleur du profil">
            {ACCENTS.map((color) => (
              <button
                key={color}
                type="button"
                role="radio"
                aria-checked={accent === color}
                aria-label={`Couleur ${color}`}
                className={`onb-swatch ${accent === color ? 'is-active' : ''}`}
                style={{ background: color }}
                onClick={() => setAccent(color)}
              />
            ))}
          </div>
        </div>
        <div className="onb-control">
          <span>Bannière</span>
          <div className="onb-segment" role="radiogroup" aria-label="Bannière du profil">
            {BANNERS.map((item) => (
              <button
                key={item.label}
                type="button"
                role="radio"
                aria-checked={banner === item.id}
                className={`onb-chip ${banner === item.id ? 'is-active' : ''}`}
                onClick={() => setBanner(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
        <div className="onb-control">
          <span>Vu par</span>
          <div className="onb-segment" role="radiogroup" aria-label="Voir le profil comme">
            {VIEWERS.map((item) => (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={viewer === item.id}
                className={`onb-chip ${viewer === item.id ? 'is-active' : ''}`}
                onClick={() => setViewer(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Progression entre amis : classement                                  */
/* ------------------------------------------------------------------ */

type Period = 'week' | 'month' | 'all'
const PERIODS: { id: Period; label: string }[] = [
  { id: 'week', label: 'Cette semaine' },
  { id: 'month', label: 'Ce mois-ci' },
  { id: 'all', label: 'Depuis toujours' },
]

/** XP fictive gagnée par période ; « Vous » est le joueur du guide. */
const BOARD: { who: DemoPlayer; level: number; xp: Record<Period, number> }[] = [
  { who: player('nova'), level: 27, xp: { week: 640, month: 2150, all: 18400 } },
  { who: player('kairo'), level: 19, xp: { week: 820, month: 1780, all: 9900 } },
  { who: { id: 'me', username: 'Vous', hubId: '00000000', hue: 222 }, level: 14, xp: { week: 710, month: 1990, all: 6100 } },
  { who: player('lumi'), level: 31, xp: { week: 230, month: 1240, all: 24800 } },
  { who: player('axel'), level: 9, xp: { week: 410, month: 860, all: 3150 } },
]

export function LeaderboardDemo() {
  const [period, setPeriod] = useState<Period>('week')
  const rows = useMemo(() => [...BOARD].sort((a, b) => b.xp[period] - a.xp[period]), [period])
  return (
    <div className="onb-board">
      <div className="onb-screen onb-board__card">
        <span className="onb-badge">Classement fictif</span>
        <strong className="onb-board__title">Classement entre amis</strong>
        <ol className="onb-board__list" key={period}>
          {rows.map((row, index) => (
            <li key={row.who.id} className={row.who.id === 'me' ? 'is-me' : ''} style={{ '--i': index } as React.CSSProperties}>
              <span className="onb-board__rank">{index + 1}</span>
              <DemoAvatar who={row.who} size="small" />
              <span className="onb-board__name">{row.who.username}</span>
              <LevelBadge level={row.level} size="small" />
              <span className="onb-board__xp">
                {row.xp[period].toLocaleString('fr-FR')} <small>XP</small>
              </span>
            </li>
          ))}
        </ol>
      </div>
      <div className="onb-control">
        <span>Période</span>
        <div className="onb-segment" role="radiogroup" aria-label="Période du classement">
          {PERIODS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="radio"
              aria-checked={period === item.id}
              className={`onb-chip ${period === item.id ? 'is-active' : ''}`}
              onClick={() => setPeriod(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Amis : recherche, demande, liste                                     */
/* ------------------------------------------------------------------ */

export function FriendsDemo({ motion }: { motion: boolean }) {
  // Sans animation, la recherche d'exemple est déjà saisie.
  const [query, setQuery] = useState(() => (motion ? '' : 'Mi'))
  const [typed, setTyped] = useState(false)
  const [sent, setSent] = useState<Set<string>>(new Set())
  const [incoming, setIncoming] = useState<'pending' | 'accepted' | 'declined'>('pending')
  const directory = useMemo(() => PLAYERS.filter((item) => item.id !== 'kairo' && item.id !== 'nova'), [])

  // Recherche qui se tape d'elle-même, tant que le joueur n'a rien saisi.
  useEffect(() => {
    if (typed || !motion) return
    const word = 'Mi'
    let index = 0
    const timer = window.setInterval(() => {
      index++
      setQuery(word.slice(0, index))
      if (index >= word.length) window.clearInterval(timer)
    }, 380)
    return () => window.clearInterval(timer)
  }, [typed, motion])

  const needle = query.trim().toLowerCase().replace(/[^a-z0-9_.]/g, '')
  const results = needle
    ? directory.filter((item) => item.username.toLowerCase().includes(needle) || item.hubId.includes(needle))
    : []
  const kairo = player('kairo')

  return (
    <div className="onb-friends">
      <div className="onb-screen onb-friends__panel">
        <span className="onb-badge">Démonstration</span>
        <label className="onb-search">
          <SearchIcon />
          <input
            type="text"
            value={query}
            placeholder="Pseudo ou identifiant"
            aria-label="Rechercher un joueur (démonstration)"
            onChange={(event) => {
              setTyped(true)
              setQuery(event.target.value)
            }}
          />
        </label>
        <div className="onb-suggest" role="group" aria-label="Exemples de recherche">
          {['Mira', 'Axel', 'Sora'].map((word) => (
            <button
              key={word}
              type="button"
              className="onb-chip onb-chip--small"
              onClick={() => {
                setTyped(true)
                setQuery(word)
              }}
            >
              {word}
            </button>
          ))}
        </div>
        <ul className="onb-rows" aria-live="polite">
          {results.length === 0 && <li className="onb-rows__empty">{needle ? 'Aucun joueur fictif ne correspond.' : 'Tapez un pseudo pour chercher.'}</li>}
          {results.slice(0, 3).map((item, index) => (
            <li key={item.id} className="onb-row" style={{ '--i': index } as React.CSSProperties}>
              <DemoAvatar who={item} />
              <span className="onb-row__text">
                <strong>{item.username}</strong>
                <small>{formatHubId(item.hubId)}</small>
              </span>
              {sent.has(item.id) ? (
                <span className="onb-pill is-done">
                  <CheckIcon /> Demande envoyée
                </span>
              ) : (
                <button type="button" className="onb-chip is-active" onClick={() => setSent(new Set(sent).add(item.id))}>
                  Ajouter
                </button>
              )}
            </li>
          ))}
        </ul>
        <div className="onb-request">
          {incoming === 'pending' ? (
            <>
              <DemoAvatar who={kairo} status="online" />
              <span className="onb-row__text">
                <strong>{kairo.username}</strong>
                <small>vous a envoyé une demande d’ami</small>
              </span>
              <button type="button" className="onb-chip is-active" onClick={() => setIncoming('accepted')}>
                Accepter
              </button>
              <button type="button" className="onb-icon-button" aria-label="Refuser" onClick={() => setIncoming('declined')}>
                <CloseIcon />
              </button>
            </>
          ) : (
            <span className="onb-request__done" key={incoming}>
              {incoming === 'accepted' ? (
                <>
                  <CheckIcon /> {kairo.username} fait maintenant partie de vos amis.
                </>
              ) : (
                'Demande refusée : Kairo n’en est pas averti.'
              )}
            </span>
          )}
        </div>
      </div>
      <DemoNote>Démonstration : aucune demande n’est réellement envoyée.</DemoNote>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Messagerie                                                           */
/* ------------------------------------------------------------------ */

type DemoMessage = { id: number; mine: boolean; text: string }

const QUICK_REPLIES = ['On lance une partie ?', 'GG pour hier !', 'J’arrive dans 5 min']
const ANSWERS = ['Carrément, je lance le jeu !', 'Merci, c’était serré 😄', 'Ça marche, je t’attends.']

export function ChatDemo({ motion }: { motion: boolean }) {
  const lumi = player('lumi')
  const axel = player('axel')
  const [messages, setMessages] = useState<DemoMessage[]>([
    { id: 1, mine: false, text: 'Salut ! Tu es dispo ce soir ?' },
    { id: 2, mine: true, text: 'Oui, après 21 h.' },
  ])
  const [typing, setTyping] = useState(false)
  const [draft, setDraft] = useState('')
  const nextId = useRef(3)
  const timers = useRef<number[]>([])
  const thread = useRef<HTMLDivElement>(null)

  useEffect(() => () => timers.current.forEach((timer) => window.clearTimeout(timer)), [])
  useEffect(() => {
    thread.current?.scrollTo({ top: thread.current.scrollHeight, behavior: motion ? 'smooth' : 'auto' })
  }, [messages, typing, motion])

  const send = (text: string) => {
    const clean = text.trim().slice(0, 120)
    if (!clean || typing) return
    setMessages((list) => [...list, { id: nextId.current++, mine: true, text: clean }])
    setDraft('')
    // Réponse fictive de Lumi, après l'indicateur « écrit… ».
    timers.current.push(window.setTimeout(() => setTyping(true), motion ? 500 : 0))
    timers.current.push(
      window.setTimeout(
        () => {
          setTyping(false)
          setMessages((list) => [...list, { id: nextId.current++, mine: false, text: ANSWERS[(nextId.current - 4) % ANSWERS.length] }])
        },
        motion ? 1900 : 0,
      ),
    )
  }

  return (
    <div className="onb-chat">
      <div className="onb-screen onb-chat__window">
        <span className="onb-badge">Démonstration</span>
        <aside className="onb-chat__list" aria-label="Conversations (démonstration)">
          <div className="onb-chat__conv is-active">
            <DemoAvatar who={lumi} status="online" size="small" />
            <span>
              <strong>{lumi.username}</strong>
              <small>{typing ? 'écrit…' : 'En ligne'}</small>
            </span>
          </div>
          <div className="onb-chat__conv is-unread">
            <DemoAvatar who={axel} status="away" size="small" />
            <span>
              <strong>{axel.username}</strong>
              <small>Partie demain ?</small>
            </span>
            <span className="onb-chat__badge">2</span>
          </div>
        </aside>
        <div className="onb-chat__thread">
          <header className="onb-chat__head">
            <DemoAvatar who={lumi} status="online" size="small" />
            <strong>{lumi.username}</strong>
            <small className={typing ? 'is-typing' : ''}>{typing ? 'écrit…' : 'En ligne'}</small>
          </header>
          <div className="onb-chat__messages" ref={thread} aria-live="polite">
            {messages.map((message) => (
              <p key={message.id} className={`onb-bubble ${message.mine ? 'is-mine' : ''}`}>
                {message.text}
              </p>
            ))}
            {typing && (
              <p className="onb-bubble onb-bubble--typing" aria-label="Lumi écrit">
                <i />
                <i />
                <i />
              </p>
            )}
          </div>
          <div className="onb-chat__replies" role="group" aria-label="Réponses rapides">
            {QUICK_REPLIES.map((reply) => (
              <button key={reply} type="button" className="onb-chip onb-chip--small" disabled={typing} onClick={() => send(reply)}>
                {reply}
              </button>
            ))}
          </div>
          <form
            className="onb-chat__composer"
            onSubmit={(event: FormEvent) => {
              event.preventDefault()
              send(draft)
            }}
          >
            <input
              type="text"
              value={draft}
              maxLength={120}
              placeholder="Écrire à Lumi…"
              aria-label="Message (démonstration)"
              onChange={(event) => setDraft(event.target.value)}
            />
            <button type="submit" className="onb-icon-button is-primary" aria-label="Envoyer (démonstration)" disabled={!draft.trim() || typing}>
              <SendIcon />
            </button>
          </form>
        </div>
      </div>
      <DemoNote>Démonstration : aucun message n’est réellement envoyé.</DemoNote>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Présence                                                             */
/* ------------------------------------------------------------------ */

const CHOSEN: ChosenStatus[] = ['online', 'away', 'busy', 'invisible']

export function PresenceDemo() {
  const nova = player('nova')
  const [status, setStatus] = useState<ChosenStatus>('online')
  const [playing, setPlaying] = useState(true)
  const [gameVisible, setGameVisible] = useState(true)
  // Invisible : les amis voient « Hors ligne ».
  const seen: OnlineStatus = status === 'invisible' ? 'offline' : status
  const showGame = playing && gameVisible && seen !== 'offline'

  return (
    <div className="onb-presence">
      <div className="onb-screen onb-presence__side">
        <span className="onb-presence__label">Vous</span>
        <div className="onb-presence__me">
          <DemoAvatar who={nova} status={status} size="medium" />
          <strong>{nova.username}</strong>
        </div>
        <div className="onb-segment onb-segment--grid" role="radiogroup" aria-label="Votre statut (démonstration)">
          {CHOSEN.map((item) => (
            <button
              key={item}
              type="button"
              role="radio"
              aria-checked={status === item}
              className={`onb-chip ${status === item ? 'is-active' : ''}`}
              onClick={() => setStatus(item)}
            >
              <span className={`status-dot status-dot--${item}`} />
              {STATUS_TEXT[item]}
            </button>
          ))}
        </div>
        <div className="onb-toggles">
          <button type="button" className={`onb-toggle ${playing ? 'is-on' : ''}`} aria-pressed={playing} onClick={() => setPlaying(!playing)}>
            <span />
            En jeu sur {DEMO_GAME}
          </button>
          <button type="button" className={`onb-toggle ${gameVisible ? 'is-on' : ''}`} aria-pressed={gameVisible} onClick={() => setGameVisible(!gameVisible)}>
            <span />
            Jeu en cours visible par mes amis
          </button>
        </div>
      </div>
      <div className="onb-presence__arrow" aria-hidden="true" />
      <div className="onb-screen onb-presence__side">
        <span className="onb-presence__label">Ce que voit un ami</span>
        <div className="onb-row onb-presence__row" key={`${seen}-${showGame}`}>
          <DemoAvatar who={nova} status={seen} />
          <span className="onb-row__text">
            <strong>{nova.username}</strong>
            <small>{seen === 'offline' ? 'Hors ligne · vu il y a 2 min' : STATUS_TEXT[seen]}</small>
            {showGame && <small className="onb-presence__game">En jeu : {DEMO_GAME}</small>}
          </span>
        </div>
        <p className="onb-presence__hint">
          {status === 'invisible'
            ? 'Invisible : vous jouez tranquille, vos amis vous voient hors ligne.'
            : status === 'busy'
              ? 'Occupé : vos amis savent qu’il vaut mieux ne pas vous déranger.'
              : status === 'away'
                ? 'Absent : affiché à vos amis le temps de revenir.'
                : 'En ligne : visible de vos amis, prêt à jouer.'}
        </p>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Notifications                                                        */
/* ------------------------------------------------------------------ */

type NotifKind = 'request' | 'accepted' | 'message' | 'online' | 'game'

const NOTIFS: Record<NotifKind, { label: string; who: string; text: string; icon: React.ReactNode }> = {
  request: { label: 'Demande d’ami', who: 'sora', text: 'Sora vous a envoyé une demande d’ami', icon: <UsersIcon /> },
  accepted: { label: 'Demande acceptée', who: 'mira', text: 'Mira.gg a accepté votre demande d’ami', icon: <CheckIcon /> },
  message: { label: 'Message', who: 'lumi', text: 'Lumi : « On lance une partie ? »', icon: <ChatIcon /> },
  online: { label: 'Ami en ligne', who: 'kairo', text: 'Kairo est en ligne', icon: <span className="status-dot status-dot--online" /> },
  game: { label: 'Ami en jeu', who: 'axel', text: `Axel_77 joue à ${DEMO_GAME}`, icon: <GamepadIcon /> },
}

export function NotificationsDemo({ motion }: { motion: boolean }) {
  const [items, setItems] = useState<{ id: number; kind: NotifKind }[]>([])
  const [toast, setToast] = useState<{ id: number; kind: NotifKind } | null>(null)
  const nextId = useRef(1)

  const push = (kind: NotifKind) => {
    const item = { id: nextId.current++, kind }
    setItems((list) => [item, ...list].slice(0, 4))
    setToast(item)
  }

  // Deux notifications arrivent d'elles-mêmes à l'ouverture de l'étape.
  useEffect(() => {
    const timers = [window.setTimeout(() => push('request'), motion ? 700 : 0), window.setTimeout(() => push('message'), motion ? 1900 : 0)]
    return () => timers.forEach((timer) => window.clearTimeout(timer))
  }, [motion])
  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 2600)
    return () => window.clearTimeout(timer)
  }, [toast])

  return (
    <div className="onb-notifs">
      <div className="onb-screen onb-notifs__screen">
        <span className="onb-badge">Démonstration</span>
        <div className="onb-notifs__bar" aria-hidden="true">
          <span className="onb-notifs__bell">
            <BellIcon />
            {items.length > 0 && <span className="onb-chat__badge">{items.length}</span>}
          </span>
        </div>
        {toast && (
          <div className="onb-toast" key={toast.id} role="status">
            <DemoAvatar who={player(NOTIFS[toast.kind].who)} size="small" />
            <span>{NOTIFS[toast.kind].text}</span>
          </div>
        )}
        <ul className="onb-notifs__list">
          {items.length === 0 && <li className="onb-rows__empty">Vos notifications apparaîtront ici.</li>}
          {items.map((item) => (
            <li key={item.id} className="onb-notif">
              <span className="onb-notif__icon">{NOTIFS[item.kind].icon}</span>
              <span>{NOTIFS[item.kind].text}</span>
              <small>à l’instant</small>
            </li>
          ))}
        </ul>
      </div>
      <div className="onb-suggest" role="group" aria-label="Simuler une notification">
        {(Object.keys(NOTIFS) as NotifKind[]).map((kind) => (
          <button key={kind} type="button" className="onb-chip" onClick={() => push(kind)}>
            {NOTIFS[kind].label}
          </button>
        ))}
      </div>
    </div>
  )
}
