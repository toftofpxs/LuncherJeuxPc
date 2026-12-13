import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { friendsActions, useFriends } from '../../hooks/useFriends'
import { fallbackGradient, initials, tileImage } from '../../lib/gamePresentation'
import { formatHubId, friendlyError, friendsService, STATUS_TEXT } from '../../services/friendsService'
import { profileService, type PlayerPage } from '../../services/profileService'
import { activityText, PLATFORM_NAMES } from '../../social/joinAdapters'
import { gameKey, localSnapshot, totals, type LibraryEntry, type LibrarySnapshot } from '../../social/librarySnapshot'
import { useJoinContext } from '../../social/useJoinContext'
import { PROFILE_SECTIONS, VISIBILITY_TEXT, type ProfileSection } from '../../types/friends'
import type { Game } from '../../types/game'
import { Button, Segmented } from '../Controls'
import { JoinControl } from './FriendActivity'
import { PlayerAvatar } from './PlayerAvatar'
import { ProfileEditor } from './ProfileEditor'
import '../perf/perf.css'
import './friends.css'
import './player.css'

type Props = {
  playerId: string
  section: ProfileSection
  onSectionChange: (section: ProfileSection) => void
  games: Game[]
  onNotice: (message: string) => void
  onMessage: (id: string) => void
  onSelectGame: (id: string) => void
}

/* ------------------------------------------------------------------ */
/* Mise en forme                                                       */
/* ------------------------------------------------------------------ */

const hours = (minutes: number) => {
  if (minutes < 60) return `${minutes} min`
  const value = minutes / 60
  return `${value < 10 ? value.toFixed(1).replace('.0', '').replace('.', ',') : Math.round(value).toLocaleString('fr-FR')} h`
}

const longDate = (iso: string) => new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso))
const shortDate = (iso: string) => new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso))

function ago(iso: string): string {
  const days = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000)
  if (days <= 0) return 'aujourd’hui'
  if (days === 1) return 'hier'
  if (days < 30) return `il y a ${days} jours`
  return `le ${shortDate(iso)}`
}

const percent = (unlocked: number, total: number) => (total > 0 ? Math.round((unlocked / total) * 100) : 0)

/** Jaquette : visuel du jeu installé sur ce PC s'il y est, sinon celui publié. */
function Cover({ entry, local, className }: { entry: LibraryEntry; local: Game | undefined; className: string }) {
  const image = local ? tileImage(local) : entry.coverUrl ? `url("${entry.coverUrl}")` : null
  const gradient = local ? fallbackGradient(local) : 'linear-gradient(140deg, rgba(var(--ink), 0.16), rgba(var(--ink), 0.04))'
  return (
    <span className={`cover-art ${className}`} style={{ backgroundImage: gradient }}>
      <span className="cover-art__initials">{initials(entry.title)}</span>
      {image && <span className="cover-art__image" style={{ backgroundImage: image }} />}
    </span>
  )
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="settings__note perf__notice">{children}</p>
}

/* ------------------------------------------------------------------ */
/* Sections                                                            */
/* ------------------------------------------------------------------ */

type SectionProps = {
  library: LibrarySnapshot
  locals: Map<string, Game>
  onOpenGame: (entry: LibraryEntry) => void
}

function GameRow({ entry, local, detail, onOpen }: { entry: LibraryEntry; local: Game | undefined; detail: ReactNode; onOpen: () => void }) {
  return (
    <li>
      <button type="button" className="player-game" onClick={onOpen} title={local ? 'Ouvrir dans ma bibliothèque' : entry.title}>
        <Cover entry={entry} local={local} className="player-game__art" />
        <span className="perf-row__text">
          <strong>{entry.title}</strong>
          <small>{detail}</small>
        </span>
      </button>
    </li>
  )
}

/** Noms courts (tuiles). */
const SHORT_PLATFORM: Record<LibraryEntry['platform'], string> = {
  steam: 'Steam',
  epic: 'Epic Games',
  ubisoft: 'Ubisoft',
  ea: 'EA',
  xbox: 'Xbox',
  rockstar: 'Rockstar',
  other: 'Autre',
  custom: 'Ajouté',
}

/** « 97 h · 6/709 succès » (vide si rien n'est connu). */
const numbers = (entry: LibraryEntry) =>
  [entry.playtimeMinutes !== null ? hours(entry.playtimeMinutes) : null, entry.total !== null ? `${entry.unlocked}/${entry.total} succès` : null]
    .filter(Boolean)
    .join(' · ')

const gameDetail = (entry: LibraryEntry) =>
  [
    PLATFORM_NAMES[entry.platform],
    entry.playtimeMinutes !== null ? hours(entry.playtimeMinutes) : null,
    entry.total !== null ? `${entry.unlocked}/${entry.total} succès` : null,
  ]
    .filter(Boolean)
    .join(' · ')

function Overview({ library, locals, onOpenGame }: SectionProps) {
  const recent = library.games.filter((game) => game.lastPlayed).sort((a, b) => b.lastPlayed!.localeCompare(a.lastPlayed!)).slice(0, 5)
  const mostPlayed = library.games.filter((game) => game.playtimeMinutes).sort((a, b) => b.playtimeMinutes! - a.playtimeMinutes!)[0]
  const names = new Map(library.games.map((game) => [game.key, game.title]))
  return (
    <div className="player-columns">
      <section className="perf-card">
        <h3 className="center__subtitle">Joué récemment</h3>
        {recent.length === 0 ? (
          <p className="is-muted">Aucune date de partie connue.</p>
        ) : (
          <ul className="perf-list">
            {recent.map((entry) => (
              <GameRow key={entry.key} entry={entry} local={locals.get(entry.key)} detail={`Joué ${ago(entry.lastPlayed!)} · ${gameDetail(entry)}`} onOpen={() => onOpenGame(entry)} />
            ))}
          </ul>
        )}
      </section>
      <div className="player-stack">
        {mostPlayed && (
          <section className="perf-card">
            <h3 className="center__subtitle">Jeu le plus joué</h3>
            <ul className="perf-list">
              <GameRow entry={mostPlayed} local={locals.get(mostPlayed.key)} detail={gameDetail(mostPlayed)} onOpen={() => onOpenGame(mostPlayed)} />
            </ul>
          </section>
        )}
        <section className="perf-card">
          <h3 className="center__subtitle">Derniers succès</h3>
          {library.achievements.length === 0 ? (
            <p className="is-muted">Aucun succès débloqué connu.</p>
          ) : (
            <ul className="player-achievements">
              {library.achievements.slice(0, 4).map((item) => (
                <li key={`${item.key}:${item.name}`} className="player-achievement">
                  <span className="player-achievement__icon">{item.iconUrl ? <img src={item.iconUrl} alt="" loading="lazy" /> : '🏆'}</span>
                  <span className="perf-row__text">
                    <strong>{item.name}</strong>
                    <small>
                      {names.get(item.key)} · {ago(item.unlockedAt)}
                    </small>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  )
}

type LibrarySort = 'recent' | 'playtime' | 'name'

function Library({ library, locals, onOpenGame }: SectionProps) {
  const [sort, setSort] = useState<LibrarySort>('recent')
  const list = useMemo(() => {
    const copy = [...library.games]
    if (sort === 'name') copy.sort((a, b) => a.title.localeCompare(b.title, 'fr'))
    else if (sort === 'playtime') copy.sort((a, b) => (b.playtimeMinutes ?? -1) - (a.playtimeMinutes ?? -1) || a.title.localeCompare(b.title, 'fr'))
    else copy.sort((a, b) => (b.lastPlayed ?? '').localeCompare(a.lastPlayed ?? '') || a.title.localeCompare(b.title, 'fr'))
    return copy
  }, [library.games, sort])
  return (
    <section className="perf-card">
      <div className="player-toolbar">
        <h3 className="center__subtitle">
          {library.games.length} jeu{library.games.length > 1 ? 'x' : ''}
        </h3>
        <Segmented<LibrarySort>
          label="Trier"
          value={sort}
          onChange={setSort}
          options={[
            { value: 'recent', label: 'Récents' },
            { value: 'playtime', label: 'Temps de jeu' },
            { value: 'name', label: 'Nom' },
          ]}
        />
      </div>
      <ul className="player-library">
        {list.map((entry, index) => {
          const local = locals.get(entry.key)
          return (
            <li key={entry.key}>
              <button type="button" className="player-tile" style={{ '--i': Math.min(index, 24) } as React.CSSProperties} onClick={() => onOpenGame(entry)} title={entry.title}>
                <Cover entry={entry} local={local} className="player-tile__art" />
                <strong>{entry.title}</strong>
                <small>{SHORT_PLATFORM[entry.platform]}</small>
                <small className="player-tile__numbers">{numbers(entry) || ' '}</small>
                {entry.total !== null && (
                  <span className="player-bar" aria-hidden>
                    <span style={{ width: `${percent(entry.unlocked ?? 0, entry.total)}%` }} />
                  </span>
                )}
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function Activity({ library, locals, onOpenGame, current }: SectionProps & { current: PlayerPage['activity'] }) {
  type Event = { at: string; key: string; text: ReactNode; entry: LibraryEntry; icon: string | null }
  const byKey = new Map(library.games.map((game) => [game.key, game]))
  const events: Event[] = [
    ...library.games
      .filter((game) => game.lastPlayed)
      .map((game) => ({ at: game.lastPlayed!, key: `play:${game.key}`, text: <>A joué à <strong>{game.title}</strong></>, entry: game, icon: null })),
    ...library.achievements
      .filter((item) => byKey.has(item.key))
      .map((item) => ({
        at: item.unlockedAt,
        key: `ach:${item.key}:${item.name}`,
        text: (
          <>
            A débloqué « {item.name} » dans <strong>{byKey.get(item.key)!.title}</strong>
          </>
        ),
        entry: byKey.get(item.key)!,
        icon: item.iconUrl,
      })),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 40)
  return (
    <section className="perf-card">
      {current && (
        <p className="player-now">
          <span className="status-dot status-dot--online" /> En jeu maintenant : {activityText(current)}
        </p>
      )}
      {events.length === 0 ? (
        <p className="is-muted">Aucune activité connue : ni date de partie, ni succès daté.</p>
      ) : (
        <ol className="player-timeline">
          {events.map((event) => (
            <li key={event.key}>
              <button type="button" className="player-timeline__item" onClick={() => onOpenGame(event.entry)}>
                {event.icon ? (
                  <span className="player-achievement__icon">
                    <img src={event.icon} alt="" loading="lazy" />
                  </span>
                ) : (
                  <Cover entry={event.entry} local={locals.get(event.entry.key)} className="player-timeline__art" />
                )}
                <span className="perf-row__text">
                  <span>{event.text}</span>
                  <small>{shortDate(event.at)}</small>
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
      <p className="is-muted player-foot">
        Dates fournies par les plateformes (dernière partie de chaque jeu, succès datés) : seule la plus récente partie de chaque jeu est connue.
      </p>
    </section>
  )
}

function Achievements({ library, locals, onOpenGame }: SectionProps) {
  const tracked = library.games.filter((game) => game.total !== null).sort((a, b) => percent(b.unlocked ?? 0, b.total!) - percent(a.unlocked ?? 0, a.total!))
  const sum = totals(library)
  const names = new Map(library.games.map((game) => [game.key, game.title]))
  if (tracked.length === 0) return <Empty>Aucun jeu avec des succès connus (les plateformes ne les fournissent pas pour tous les jeux).</Empty>
  return (
    <div className="player-columns">
      <section className="perf-card">
        <div className="player-toolbar">
          <h3 className="center__subtitle">Progression par jeu</h3>
          <span className="is-muted">
            {sum.unlocked} / {sum.total} · {percent(sum.unlocked, sum.total)} %
          </span>
        </div>
        <ul className="perf-list">
          {tracked.map((entry) => (
            <li key={entry.key}>
              <button type="button" className="player-game" onClick={() => onOpenGame(entry)}>
                <Cover entry={entry} local={locals.get(entry.key)} className="player-game__art" />
                <span className="perf-row__text">
                  <strong>{entry.title}</strong>
                  <small>
                    {entry.unlocked} / {entry.total} · {percent(entry.unlocked ?? 0, entry.total!)} %
                  </small>
                  <span className="player-bar" aria-hidden>
                    <span style={{ width: `${percent(entry.unlocked ?? 0, entry.total!)}%` }} />
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section className="perf-card">
        <h3 className="center__subtitle">Derniers débloqués</h3>
        {library.achievements.length === 0 ? (
          <p className="is-muted">Aucune date de déblocage connue.</p>
        ) : (
          <ul className="player-achievements">
            {library.achievements.map((item) => (
              <li key={`${item.key}:${item.name}`} className="player-achievement">
                <span className="player-achievement__icon">{item.iconUrl ? <img src={item.iconUrl} alt="" loading="lazy" /> : '🏆'}</span>
                <span className="perf-row__text">
                  <strong>{item.name}</strong>
                  <small>
                    {names.get(item.key)} · {shortDate(item.unlockedAt)}
                  </small>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

function Stats({ library, friendsCount }: { library: LibrarySnapshot; friendsCount: number | null }) {
  const sum = totals(library)
  const platforms = [...library.games.reduce((map, game) => map.set(game.platform, (map.get(game.platform) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1])
  const top = library.games.filter((game) => game.playtimeMinutes).sort((a, b) => b.playtimeMinutes! - a.playtimeMinutes!).slice(0, 5)
  const max = top[0]?.playtimeMinutes ?? 1
  const tiles: [string, string, string?][] = [
    ['Jeux détectés', String(sum.games)],
    ['Temps de jeu', sum.playtimeMinutes !== null ? hours(sum.playtimeMinutes) : '—', sum.playtimeMinutes !== null ? `connu pour ${sum.timedGames} jeu${sum.timedGames > 1 ? 'x' : ''}` : 'non fourni par les plateformes'],
    ['Succès', sum.total ? `${sum.unlocked}` : '—', sum.total ? `sur ${sum.total} (${percent(sum.unlocked, sum.total)} %)` : undefined],
    ['Amis', friendsCount === null ? '—' : String(friendsCount)],
  ]
  return (
    <>
      <div className="player-counters player-counters--stats">
        {tiles.map(([label, value, hint], index) => (
          <div key={label} className="player-counter" style={{ '--i': index } as React.CSSProperties}>
            <span className="player-counter__value">{value}</span>
            <span className="player-counter__label">{label}</span>
            {hint && <span className="player-counter__hint">{hint}</span>}
          </div>
        ))}
      </div>
      <div className="player-columns">
        <section className="perf-card">
          <h3 className="center__subtitle">Jeux par plateforme</h3>
          <ul className="player-bars">
            {platforms.map(([platform, count]) => (
              <li key={platform}>
                <span>{PLATFORM_NAMES[platform as LibraryEntry['platform']]}</span>
                <span className="player-bar">
                  <span style={{ width: `${(count / sum.games) * 100}%` }} />
                </span>
                <small>{count}</small>
              </li>
            ))}
          </ul>
        </section>
        <section className="perf-card">
          <h3 className="center__subtitle">Les plus joués</h3>
          {top.length === 0 ? (
            <p className="is-muted">Aucun temps de jeu connu.</p>
          ) : (
            <ul className="player-bars">
              {top.map((game) => (
                <li key={game.key}>
                  <span title={game.title}>{game.title}</span>
                  <span className="player-bar">
                    <span style={{ width: `${(game.playtimeMinutes! / max) * 100}%` }} />
                  </span>
                  <small>{hours(game.playtimeMinutes!)}</small>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

/**
 * Profil d'un joueur Gaming Hub (soi-même ou un autre). Ses données viennent
 * du service en ligne ; pour soi, la bibliothèque est lue directement sur ce
 * PC (toujours à jour, même en « Moi seul »).
 */
export function PlayerProfilePage({ playerId, section, onSectionChange, games, onNotice, onMessage, onSelectGame }: Props) {
  const friends = useFriends()
  const joinContext = useJoinContext()
  const [page, setPage] = useState<PlayerPage | null>(null)
  const [remote, setRemote] = useState<LibrarySnapshot | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [version, setVersion] = useState(0)
  const isSelf = playerId === friends.userId

  useEffect(() => {
    let alive = true
    profileService.get(playerId).then(
      (next) => {
        if (!alive) return
        setPage(next)
        setError(next ? null : 'Ce joueur n’existe plus.')
        if (next && !isSelfId(next) && next.canViewLibrary && next.publishedAt) {
          profileService.library(playerId).then(
            (snapshot) => alive && setRemote(snapshot),
            (failure) => alive && setError(friendlyError(failure)),
          )
        }
      },
      (failure) => alive && setError(/player_profile|function/i.test(String(failure)) ? 'Profils indisponibles : la migration des profils n’a pas encore été exécutée sur le service en ligne.' : friendlyError(failure)),
    )
    return () => {
      alive = false
    }
    // Relu après une action (demande, édition) et quand mon profil change.
  }, [playerId, version, friends.me])

  const local = useMemo(() => (isSelf ? localSnapshot(games) : null), [isSelf, games])
  const locals = useMemo(() => new Map(games.map((game) => [gameKey(game), game])), [games])
  const library = local ?? remote
  const friend = friends.friends.find((item) => item.id === playerId)

  const act = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try {
      await action()
      onNotice(done)
    } catch (failure) {
      onNotice(friendlyError(failure))
    } finally {
      setBusy(false)
      void friendsActions.reloadLists()
      setVersion((value) => value + 1)
    }
  }

  if (error && !page)
    return (
      <div className="page player">
        <div className="player-main player-main--alone">
          <Empty>{error}</Empty>
        </div>
      </div>
    )
  if (!page)
    return (
      <div className="page player">
        <div className="player-main player-main--alone">
          <p className="is-muted">Chargement du profil…</p>
        </div>
      </div>
    )

  const sum = library ? totals(library) : null
  const gamesCount = sum?.games ?? page.gamesCount
  const playtime = sum ? sum.playtimeMinutes : page.playtimeMinutes
  const unlocked = sum ? sum.unlocked : page.achievementsUnlocked
  const status = page.status
  const activity = friend?.activity ?? page.activity
  const openGame = (entry: LibraryEntry) => {
    const mine = locals.get(entry.key)
    if (mine) onSelectGame(mine.id)
    else onNotice(`${entry.title} n’est pas dans votre bibliothèque.`)
  }

  const counters: [string, string][] = [
    ['Amis', page.friendsCount === null ? '—' : String(page.friendsCount)],
    ['Jeux', gamesCount === null ? '—' : String(gamesCount)],
    ['Temps de jeu', playtime ? hours(playtime) : '—'],
    ['Succès', unlocked ? String(unlocked) : '—'],
  ]

  const hidden = !library ? (
    <Empty>
      {!page.canViewLibrary
        ? `${page.username} réserve sa bibliothèque, ses statistiques et ses succès à : ${VISIBILITY_TEXT[page.visibility].toLowerCase()}.`
        : !page.publishedAt
          ? `${page.username} n’a pas encore publié sa bibliothèque (elle l’est automatiquement depuis son Gaming Hub).`
          : 'Chargement de la bibliothèque…'}
    </Empty>
  ) : null

  const sectionProps: SectionProps | null = library ? { library, locals, onOpenGame: openGame } : null

  return (
    <div className="page player" style={page.accentColor ? ({ '--accent': page.accentColor } as React.CSSProperties) : undefined}>
      <section className="player-hero">
        <div className="player-hero__banner" style={page.bannerUrl ? { backgroundImage: `url("${page.bannerUrl}")` } : undefined} />
        <div className="player-hero__content">
          <PlayerAvatar url={page.avatarUrl} name={page.username} status={status ?? undefined} size="large" />
          <div className="player-hero__identity">
            <h1 className="player-hero__name">{page.username}</h1>
            <p className="player-hero__status">
              {status ? (
                <>
                  <span className={`status-dot status-dot--${status}`} />
                  {activity && status !== 'offline' ? <span className="player-hero__game">En jeu : {activityText(activity)}</span> : STATUS_TEXT[status]}
                </>
              ) : (
                <span className="is-muted">Statut visible de ses amis seulement</span>
              )}
            </p>
            <p className="player-hero__meta">
              {formatHubId(page.hubId)} · Membre depuis le {longDate(page.createdAt)}
            </p>
            {page.bio && <p className="player-hero__bio">{page.bio}</p>}
          </div>
          <div className="player-hero__actions">
            {isSelf ? (
              <Button onClick={() => setEditing((value) => !value)}>{editing ? 'Fermer l’édition' : 'Modifier le profil'}</Button>
            ) : page.relation === 'friend' ? (
              <>
                {friend && <JoinControl activity={friend.activity} context={joinContext} onNotice={onNotice} only="join" />}
                <Button variant="primary" onClick={() => onMessage(page.id)}>
                  Message
                </Button>
              </>
            ) : page.relation === 'received' && page.requestId ? (
              <>
                <Button variant="primary" disabled={busy} onClick={() => void act(() => friendsService.respond(page.requestId!, true), `${page.username} est maintenant votre ami.`)}>
                  Accepter la demande
                </Button>
                <Button disabled={busy} onClick={() => void act(() => friendsService.respond(page.requestId!, false), 'Demande refusée.')}>
                  Refuser
                </Button>
              </>
            ) : page.relation === 'sent' && page.requestId ? (
              <Button disabled={busy} onClick={() => void act(() => friendsService.cancel(page.requestId!), 'Demande annulée.')}>
                Annuler la demande
              </Button>
            ) : (
              <Button variant="primary" disabled={busy} onClick={() => void act(() => friendsService.sendRequest(page.id), `Demande envoyée à ${page.username}.`)}>
                Ajouter en ami
              </Button>
            )}
          </div>
        </div>
      </section>

      <div className="player-main">
        {isSelf && editing && friends.me && (
          <div className="player-editor">
            <ProfileEditor me={friends.me} onClose={() => setEditing(false)} onNotice={onNotice} />
          </div>
        )}

        <div className="player-counters">
          {counters.map(([label, value], index) => (
            <div key={label} className="player-counter" style={{ '--i': index } as React.CSSProperties}>
              <span className="player-counter__value">{value}</span>
              <span className="player-counter__label">{label}</span>
            </div>
          ))}
        </div>

        <nav className="player-nav" aria-label="Sections du profil">
          {PROFILE_SECTIONS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`tab ${item.id === section ? 'is-active' : ''}`}
              aria-current={item.id === section ? 'true' : undefined}
              onClick={() => onSectionChange(item.id)}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <div className="player-body" key={section}>
          {isSelf && (
            <p className="is-muted player-foot">
              {friends.me?.libraryVisibility === 'private'
                ? 'Bibliothèque visible de vous seul : rien n’est publié.'
                : `Bibliothèque visible par : ${VISIBILITY_TEXT[friends.me?.libraryVisibility ?? 'friends'].toLowerCase()}. Elle est publiée automatiquement depuis ce PC (jeux masqués exclus).`}
            </p>
          )}
          {!sectionProps
            ? hidden
            : section === 'overview'
              ? <Overview {...sectionProps} />
              : section === 'library'
                ? <Library {...sectionProps} />
                : section === 'activity'
                  ? <Activity {...sectionProps} current={status && status !== 'offline' ? activity : null} />
                  : section === 'achievements'
                    ? <Achievements {...sectionProps} />
                    : <Stats library={sectionProps.library} friendsCount={page.friendsCount} />}
          {error && page && <p className="settings__note is-error">{error}</p>}
        </div>
      </div>
    </div>
  )
}

const isSelfId = (page: PlayerPage) => page.relation === 'self'
