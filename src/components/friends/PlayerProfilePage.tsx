import { useEffect, useMemo, useState } from 'react'
import { friendsActions, useFriends } from '../../hooks/useFriends'
import { formatHubId, friendlyError, friendsService, STATUS_TEXT } from '../../services/friendsService'
import { libraryService } from '../../services/libraryService'
import { DEFAULT_SHOWCASE, profileService, type PlayerPage } from '../../services/profileService'
import { activityText } from '../../social/joinAdapters'
import { gameKey, localSnapshot, SEE_ALL, totals, type LibraryEntry, type LibrarySnapshot } from '../../social/librarySnapshot'
import { hours, longDate } from '../../social/profileFormat'
import { useJoinContext } from '../../social/useJoinContext'
import { PROFILE_SECTIONS, type ProfileSection } from '../../types/friends'
import type { Game, GameSession } from '../../types/game'
import { Button } from '../Controls'
import { JoinControl } from './FriendActivity'
import { ProfileEditor } from './ProfileEditor'
import { ReportPlayerDialog } from './ReportPlayerDialog'
import { Achievements, Activity, Empty, Library, Overview, Stats, type SectionProps } from './ProfileSections'
import { PrivacyPanel, ShowcaseEditor } from './ProfileSettingsPanels'
import { coinService } from '../../services/coinService'
import { trophyService, type Flair, type Trophy } from '../../services/trophyService'
import { THEMES, themeStyle } from '../coins/coinLook'
import { FeaturedTrophies } from '../coins/GhStorePage'
import { PlayerTrophies } from '../trophies/PlayerTrophies'
import { FramedAvatar, LevelBadge, PlayerBadge } from '../trophies/TrophyArt'
import { PROFILE_COLORS } from '../trophies/trophyLook'
import '../coins/coins.css'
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
  onCompare: (id: string) => void
  onBack: () => void
}

type Panel = 'edit' | 'showcase' | 'privacy' | null

function BackBar({ onBack }: { onBack: () => void }) {
  return (
    <div className="player-back">
      <button type="button" className="player-back__button" onClick={onBack}>
        <span aria-hidden>←</span> Retour
      </button>
      <span className="player-back__hint">Échap / B</span>
    </div>
  )
}

/**
 * Profil d'un joueur Gaming Hub (soi-même ou un autre). Ses données viennent
 * du service en ligne, qui ne renvoie que ce que le joueur partage avec
 * vous ; pour soi, la bibliothèque est lue directement sur ce PC (toujours à
 * jour, quels que soient les réglages).
 */
export function PlayerProfilePage({ playerId, section, onSectionChange, games, onNotice, onMessage, onSelectGame, onCompare, onBack }: Props) {
  const friends = useFriends()
  const joinContext = useJoinContext()
  const [page, setPage] = useState<PlayerPage | null>(null)
  const [missing, setMissing] = useState(false)
  const [remote, setRemote] = useState<LibrarySnapshot | null>(null)
  const [sessions, setSessions] = useState<GameSession[]>([])
  const [error, setError] = useState<string | null>(null)
  const [panel, setPanel] = useState<Panel>(null)
  const [busy, setBusy] = useState(false)
  const [confirmBlock, setConfirmBlock] = useState(false)
  const [reporting, setReporting] = useState(false)
  const [version, setVersion] = useState(0)
  const isSelf = playerId === friends.userId

  useEffect(() => {
    let alive = true
    profileService.get(playerId).then(
      (next) => {
        if (!alive) return
        setPage(next)
        setMissing(!next)
        setError(null)
        if (next && next.relation !== 'self' && next.see.library) {
          profileService.library(playerId).then(
            (snapshot) => alive && setRemote(snapshot),
            (failure) => alive && setError(friendlyError(failure)),
          )
        } else setRemote(null)
      },
      (failure) =>
        alive && setError(/player_profile|function|column/i.test(String(failure)) ? 'Profils indisponibles : les migrations des profils n’ont pas encore été exécutées sur le service en ligne.' : friendlyError(failure)),
    )
    return () => {
      alive = false
    }
    // Relu après une action (demande, blocage, réglages) et quand mon profil change.
  }, [playerId, version, friends.me])

  useEffect(() => {
    if (!isSelf) return
    let alive = true
    libraryService.recentSessions().then((list) => alive && setSessions(list), () => {})
    return () => {
      alive = false
    }
  }, [isSelf])

  // Niveau et objets portés (si ses trophées vous sont visibles).
  const [flair, setFlair] = useState<Flair | null>(null)
  useEffect(() => {
    let alive = true
    trophyService.flair([playerId]).then(
      (list) => alive && setFlair(list[0] ?? null),
      () => alive && setFlair(null),
    )
    return () => {
      alive = false
    }
  }, [playerId, version])

  // Noms des titres et trophées mis en avant (personnalisation visible).
  const [titles, setTitles] = useState<Map<string, string>>(new Map())
  const [trophyCatalog, setTrophyCatalog] = useState<Trophy[]>([])
  const wantsFeatured = (flair?.loadout.featured?.length ?? 0) > 0
  const wantsTitle = !!flair?.loadout.title
  useEffect(() => {
    if (!wantsTitle) return
    let alive = true
    coinService.catalog().then(
      (items) => alive && setTitles(new Map(items.filter((item) => item.kind === 'title').map((item) => [item.id, item.name]))),
      () => {},
    )
    return () => {
      alive = false
    }
  }, [wantsTitle])
  useEffect(() => {
    if (!wantsFeatured) return
    let alive = true
    trophyService.catalog().then(
      (list) => alive && setTrophyCatalog(list),
      () => {},
    )
    return () => {
      alive = false
    }
  }, [wantsFeatured])

  const local = useMemo(() => (isSelf ? localSnapshot(games, sessions) : null), [isSelf, games, sessions])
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
      setConfirmBlock(false)
      void friendsActions.reloadLists()
      setVersion((value) => value + 1)
    }
  }

  if ((error && !page) || missing || !page)
    return (
      <div className="page player">
        <div className="player-main player-main--alone">
          <BackBar onBack={onBack} />
          {error ? (
            <Empty>{error}</Empty>
          ) : missing ? (
            <section className="perf-card player-locked">
              <span className="player-locked__icon" aria-hidden>
                🚫
              </span>
              <h2 className="center__subtitle">Profil indisponible</h2>
              <p className="is-muted">Ce joueur n’existe plus ou son profil ne vous est pas accessible.</p>
            </section>
          ) : (
            <p className="is-muted">Chargement du profil…</p>
          )}
        </div>
      </div>
    )

  const see = isSelf ? SEE_ALL : page.see
  const sum = library ? totals(library) : null
  const gamesCount = sum?.games ?? page.gamesCount
  const playtime = sum ? sum.playtimeMinutes : page.playtimeMinutes
  const unlocked = sum ? sum.unlocked : page.achievementsUnlocked
  const status = page.status
  const activity = friend?.activity ?? page.activity
  const blocked = page.relation === 'blocked'
  const openGame = (entry: LibraryEntry) => {
    const mine = locals.get(entry.key)
    if (mine) onSelectGame(mine.id)
    else onNotice(`${entry.title} n’est pas dans votre bibliothèque.`)
  }

  const counters: [string, string][] = [
    ['Amis', page.friendsCount === null ? (see.stats ? '—' : '🔒') : String(page.friendsCount)],
    ['Jeux', gamesCount === null ? (see.library ? '—' : '🔒') : String(gamesCount)],
    ['Temps de jeu', !see.playtime ? '🔒' : playtime ? hours(playtime) : '—'],
    ['Succès', !see.achievements ? '🔒' : unlocked ? String(unlocked) : '—'],
  ]

  const sectionProps: SectionProps | null = library ? { library, locals, see, name: page.username, self: isSelf, onOpenGame: openGame } : null

  const content = () => {
    if (blocked)
      return (
        <section className="perf-card player-locked">
          <span className="player-locked__icon" aria-hidden>
            🚫
          </span>
          <h2 className="center__subtitle">Vous avez bloqué {page.username}</h2>
          <p className="is-muted">Ce joueur ne peut plus vous trouver, voir votre profil, vous écrire ni vous ajouter.</p>
          <Button disabled={busy} onClick={() => void act(() => profileService.unblock(page.id), `${page.username} est débloqué.`)}>
            Débloquer
          </Button>
        </section>
      )
    if (!isSelf && !page.profileAccess)
      return (
        <section className="perf-card player-locked">
          <span className="player-locked__icon" aria-hidden>
            🔒
          </span>
          <h2 className="center__subtitle">Profil restreint</h2>
          <p className="is-muted">
            {page.username} a limité l’accès à son profil
            {page.relation === 'friend' ? '.' : ' : seuls ses amis peuvent le consulter, ou personne.'}
          </p>
        </section>
      )
    // Trophées Gaming Hub : leur propre réglage, indépendant de la bibliothèque.
    if (section === 'trophies')
      return <PlayerTrophies playerId={page.id} name={page.username} onCompare={!isSelf && page.relation === 'friend' ? () => onCompare(page.id) : undefined} />
    if (!sectionProps)
      return (
        <Empty>
          {!see.library
            ? `🔒 ${page.username} ne partage pas sa bibliothèque avec vous.`
            : !page.publishedAt
              ? `${page.username} n’a pas encore publié sa bibliothèque (elle l’est automatiquement depuis son Gaming Hub).`
              : 'Chargement de la bibliothèque…'}
        </Empty>
      )
    if (section === 'overview') return <Overview {...sectionProps} showcase={isSelf && page.showcase.length === 0 ? DEFAULT_SHOWCASE : page.showcase} />
    if (section === 'library') return <Library {...sectionProps} />
    if (section === 'activity') return <Activity {...sectionProps} current={status && status !== 'offline' ? activity : null} />
    if (section === 'achievements') return <Achievements {...sectionProps} />
    return <Stats {...sectionProps} friendsCount={page.friendsCount} />
  }

  const togglePanel = (next: Panel) => setPanel((value) => (value === next ? null : next))

  // Personnalisation portée (visible selon la confidentialité des trophées) :
  // couleur portée, sinon celle du thème, sinon la couleur choisie dans le profil.
  const skin = flair?.loadout
  const accent = (skin?.color && PROFILE_COLORS[skin.color]) || (skin?.theme && THEMES[skin.theme]?.accent) || page.accentColor
  const pageStyle = { ...themeStyle(skin?.theme), ...(accent ? { '--accent': accent } : {}) } as React.CSSProperties

  return (
    <div className={`page player ${skin?.theme ? 'ptheme' : ''}`} style={pageStyle}>
      <section className="player-hero">
        <div className="player-hero__banner" style={page.bannerUrl && !skin?.banner ? { backgroundImage: `url("${page.bannerUrl}")` } : undefined}>
          {skin?.banner && <span className={`player-hero__skin gh-banner gh-banner--${skin.banner}`} />}
        </div>
        {skin?.background && <span className={`player-hero__pattern bg--${skin.background}`} aria-hidden />}
        <BackBar onBack={onBack} />
        <div className="player-hero__content">
          <FramedAvatar url={page.avatarUrl} name={page.username} loadout={skin} status={status ?? undefined} size="large" />
          <div className="player-hero__identity">
            <h1 className="player-hero__name">
              {page.username}
              {flair && (
                <button type="button" className="player-hero__level" title="Trophées Gaming Hub" onClick={() => onSectionChange('trophies')}>
                  <LevelBadge level={flair.level} icon={flair.loadout.icon} size="small" />
                  <PlayerBadge id={flair.loadout.badge} />
                </button>
              )}
            </h1>
            <p className="player-hero__status">
              {status ? (
                <>
                  <span className={`status-dot status-dot--${status}`} />
                  {activity && status !== 'offline' ? <span className="player-hero__game">En jeu : {activityText(activity)}</span> : STATUS_TEXT[status]}
                </>
              ) : (
                <span className="is-muted">Statut non partagé</span>
              )}
            </p>
            {skin?.title && titles.get(skin.title) && <p className="player-hero__title">{titles.get(skin.title)}</p>}
            <p className="player-hero__meta">
              {formatHubId(page.hubId)} · Membre depuis le {longDate(page.createdAt)}
            </p>
            <FeaturedTrophies ids={skin?.featured} catalog={trophyCatalog} />
            {page.bio && <p className="player-hero__bio">{page.bio}</p>}
          </div>
          <div className="player-hero__actions">
            {isSelf ? (
              <>
                <Button variant={panel === 'edit' ? 'primary' : 'secondary'} onClick={() => togglePanel('edit')}>
                  Modifier le profil
                </Button>
                <Button variant={panel === 'showcase' ? 'primary' : 'secondary'} onClick={() => togglePanel('showcase')}>
                  Vitrine
                </Button>
                <Button variant={panel === 'privacy' ? 'primary' : 'secondary'} onClick={() => togglePanel('privacy')}>
                  Confidentialité
                </Button>
              </>
            ) : blocked ? null : (
              <>
                {page.relation === 'friend' ? (
                  <>
                    {friend && <JoinControl activity={friend.activity} context={joinContext} onNotice={onNotice} only="join" />}
                    {page.canMessage && (
                      <Button variant="primary" onClick={() => onMessage(page.id)}>
                        Message
                      </Button>
                    )}
                    <Button onClick={() => onCompare(page.id)}>Comparer</Button>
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
                ) : page.canRequest ? (
                  <Button variant="primary" disabled={busy} onClick={() => void act(() => friendsService.sendRequest(page.id), `Demande envoyée à ${page.username}.`)}>
                    Ajouter en ami
                  </Button>
                ) : (
                  <span className="is-muted player-hero__note">N’accepte pas de demandes d’ami</span>
                )}
                {confirmBlock ? (
                  <>
                    <Button variant="danger" disabled={busy} onClick={() => void act(() => profileService.block(page.id), `${page.username} est bloqué.`)}>
                      Confirmer le blocage
                    </Button>
                    <Button onClick={() => setConfirmBlock(false)}>Annuler</Button>
                  </>
                ) : (
                  <Button onClick={() => setConfirmBlock(true)}>Bloquer</Button>
                )}
                <Button onClick={() => setReporting(true)}>Signaler</Button>
              </>
            )}
          </div>
        </div>
        {confirmBlock && (
          <p className="player-hero__warning">
            Bloquer {page.username} retire votre amitié et les demandes en cours ; il ne pourra plus vous trouver, voir votre profil ni vous écrire.
          </p>
        )}
        {reporting && (
          <ReportPlayerDialog
            target={page.id}
            name={page.username}
            onClose={() => setReporting(false)}
            onDone={(text) => {
              setReporting(false)
              onNotice(text)
            }}
          />
        )}
      </section>

      <div className="player-main">
        {isSelf && panel && friends.me && (
          <div className="player-editor">
            {panel === 'edit' ? (
              <ProfileEditor me={friends.me} onClose={() => setPanel(null)} onNotice={onNotice} />
            ) : panel === 'showcase' ? (
              <ShowcaseEditor
                value={page.showcase}
                onNotice={onNotice}
                onSaved={() => {
                  setPanel(null)
                  setVersion((value) => value + 1)
                }}
              />
            ) : (
              <PrivacyPanel onNotice={onNotice} />
            )}
          </div>
        )}

        {!blocked && (isSelf || page.profileAccess) && (
          <>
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
          </>
        )}

        <div className="player-body" key={section}>
          {isSelf && (
            <p className="is-muted player-foot">
              {friends.me?.libraryVisibility === 'private'
                ? 'Bibliothèque visible de vous seul : rien n’est publié.'
                : 'Votre bibliothèque est publiée automatiquement depuis ce PC (jeux masqués exclus). Qui voit quoi : bouton Confidentialité.'}
            </p>
          )}
          {content()}
          {error && <p className="settings__note is-error">{error}</p>}
        </div>
      </div>
    </div>
  )
}
