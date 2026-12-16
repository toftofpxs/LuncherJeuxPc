import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useFriends } from '../../hooks/useFriends'
import { friendlyError } from '../../services/friendsService'
import { libraryService } from '../../services/libraryService'
import { profileService, type PlayerPage } from '../../services/profileService'
import { PLATFORM_NAMES } from '../../social/joinAdapters'
import {
  gameKey,
  isCompleted,
  latestUnlocked,
  localSnapshot,
  playedSince,
  SEE_ALL,
  totals,
  type LibraryEntry,
  type LibrarySnapshot,
  type ProfileAchievement,
  type Visibility,
} from '../../social/librarySnapshot'
import { ago, hours, percent, rarityText } from '../../social/profileFormat'
import type { Game, GameSession } from '../../types/game'
import { Button, Segmented } from '../Controls'
import { PlayerAvatar } from './PlayerAvatar'
import { formatXp, ownersText, RARITIES, RARITY_LABEL, trophyService, type Trophy, type TrophyProfile } from '../../services/trophyService'
import { Medal } from '../trophies/TrophyArt'
import '../trophies/trophies.css'
import { Cover, Empty } from './ProfileSections'
import '../perf/perf.css'
import './friends.css'
import './player.css'

type Props = {
  playerId: string
  games: Game[]
  onBack: () => void
  /** Onglet ouvert d'abord (classement des trophées : « hub »). */
  initialTab?: Tab
}

type Side = { name: string; library: LibrarySnapshot; see: Visibility }
type Tab = 'global' | 'achievements' | 'game' | 'hub'

/** Valeur d'une ligne : nombre comparable et texte affiché, ou raison de l'absence. */
type Cell = { value: number; text: string } | { missing: string }

const cell = (value: number | null, text: (value: number) => string, allowed: boolean): Cell =>
  !allowed ? { missing: 'non partagé' } : value === null ? { missing: 'inconnu' } : { value, text: text(value) }

function CompareRow({ label, mine, theirs }: { label: string; mine: Cell; theirs: Cell }) {
  const a = 'value' in mine ? mine.value : null
  const b = 'value' in theirs ? theirs.value : null
  const lead = a !== null && b !== null && a !== b ? (a > b ? 'mine' : 'theirs') : null
  const show = (value: Cell, side: 'mine' | 'theirs') => (
    <span className={`compare-row__value ${lead === side ? 'is-lead' : ''} ${'missing' in value ? 'is-missing' : ''}`}>{'missing' in value ? `— ${value.missing}` : value.text}</span>
  )
  return (
    <li className="compare-row">
      {show(mine, 'mine')}
      <span className="compare-row__label">{label}</span>
      {show(theirs, 'theirs')}
    </li>
  )
}

/* ------------------------------------------------------------------ */
/* Vue globale                                                         */
/* ------------------------------------------------------------------ */

function Global({ me, them, locals }: { me: Side; them: Side; locals: Map<string, Game> }) {
  const a = totals(me.library)
  const b = totals(them.library)
  const theirKeys = new Map(them.library.games.map((game) => [game.key, game]))
  const common = me.library.games.filter((game) => theirKeys.has(game.key))
  const commonFavorites = common.filter((game) => game.favorite && theirKeys.get(game.key)!.favorite)
  const month = (side: Side) => playedSince(side.library.sessions, 30).minutes
  const platforms = [...new Set([...me.library.games, ...them.library.games].filter((game) => game.total).map((game) => game.platform))]
  const perPlatform = (side: Side, platform: LibraryEntry['platform']) =>
    side.library.games.filter((game) => game.platform === platform && game.total).reduce((sum, game) => sum + (game.unlocked ?? 0), 0)
  return (
    <>
      <section className="perf-card">
        <ul className="compare-rows">
          <CompareRow label="Jeux" mine={cell(a.games, String, true)} theirs={cell(b.games, String, them.see.library)} />
          <CompareRow label="Temps de jeu total" mine={cell(a.playtimeMinutes, hours, true)} theirs={cell(b.playtimeMinutes, hours, them.see.playtime)} />
          <CompareRow label="Temps de jeu (30 jours)" mine={cell(month(me), hours, true)} theirs={cell(month(them), hours, them.see.playtime && them.see.activity)} />
          {platforms.map((platform) => (
            <CompareRow
              key={platform}
              label={`Succès ${PLATFORM_NAMES[platform]}`}
              mine={cell(perPlatform(me, platform), String, true)}
              theirs={cell(perPlatform(them, platform), String, them.see.achievements)}
            />
          ))}
          <CompareRow label="Progression des succès" mine={cell(a.total ? percent(a.unlocked, a.total) : null, (v) => `${v} %`, true)} theirs={cell(b.total ? percent(b.unlocked, b.total) : null, (v) => `${v} %`, them.see.achievements)} />
          <CompareRow label="Jeux à 100 %" mine={cell(a.tracked ? a.completed : null, String, true)} theirs={cell(b.tracked ? b.completed : null, String, them.see.achievements)} />
          <CompareRow label="Favoris" mine={cell(me.library.games.filter((game) => game.favorite).length, String, true)} theirs={cell(them.library.games.filter((game) => game.favorite).length, String, them.see.library)} />
        </ul>
        <p className="is-muted player-foot">Succès comparés par plateforme d’origine seulement : les systèmes de récompenses ne sont jamais additionnés entre eux.</p>
      </section>
      <section className="perf-card">
        <div className="player-toolbar">
          <h3 className="center__subtitle">
            {common.length} jeu{common.length > 1 ? 'x' : ''} en commun
          </h3>
          {commonFavorites.length > 0 && <span className="is-muted">dont {commonFavorites.length} favori{commonFavorites.length > 1 ? 's' : ''} de vous deux</span>}
        </div>
        {common.length === 0 ? (
          <p className="is-muted">Aucun jeu en commun parmi les bibliothèques visibles.</p>
        ) : (
          <ul className="compare-games">
            {common
              .sort((x, y) => (y.playtimeMinutes ?? 0) + (theirKeys.get(y.key)!.playtimeMinutes ?? 0) - ((x.playtimeMinutes ?? 0) + (theirKeys.get(x.key)!.playtimeMinutes ?? 0)))
              .map((mine) => {
                const theirs = theirKeys.get(mine.key)!
                const side = (entry: LibraryEntry, see: Visibility) => (
                  <span className="compare-games__side">
                    <span>{!see.playtime ? '🔒' : entry.playtimeMinutes !== null ? hours(entry.playtimeMinutes) : '—'}</span>
                    {entry.total !== null && see.achievements && (
                      <>
                        <small>
                          {entry.unlocked}/{entry.total} succès
                        </small>
                        <span className="player-bar" aria-hidden>
                          <span style={{ width: `${percent(entry.unlocked ?? 0, entry.total)}%` }} />
                        </span>
                      </>
                    )}
                  </span>
                )
                return (
                  <li key={mine.key}>
                    {side(mine, SEE_ALL)}
                    <span className="compare-games__game">
                      <Cover entry={mine} local={locals.get(mine.key)} className="player-game__art" />
                      <strong>{mine.title}</strong>
                    </span>
                    {side(theirs, them.see)}
                  </li>
                )
              })}
          </ul>
        )}
      </section>
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Succès                                                              */
/* ------------------------------------------------------------------ */

function AchievementsCompare({ me, them }: { me: Side; them: Side }) {
  if (!them.see.achievements) return <Empty>🔒 {them.name} ne partage pas ses succès avec vous.</Empty>
  const column = (side: Side) => {
    const names = new Map(side.library.games.map((game) => [game.key, game.title]))
    const completed = side.library.games.filter(isCompleted)
    const most = side.library.games.filter((game) => game.unlocked).sort((x, y) => y.unlocked! - x.unlocked!).slice(0, 5)
    const latest = latestUnlocked(side.library.achievements, 5)
    return (
      <section className="perf-card">
        <h3 className="center__subtitle">{side.name}</h3>
        <h4 className="privacy__title">Jeux à 100 % ({completed.length})</h4>
        {completed.length === 0 ? <p className="is-muted">Aucun.</p> : <p>{completed.map((game) => game.title).join(' · ')}</p>}
        <h4 className="privacy__title">Le plus de succès</h4>
        {most.length === 0 ? (
          <p className="is-muted">Aucun succès connu.</p>
        ) : (
          <ul className="player-bars">
            {most.map((game) => (
              <li key={game.key}>
                <span title={game.title}>{game.title}</span>
                <span className="player-bar">
                  <span style={{ width: `${percent(game.unlocked ?? 0, game.total ?? 1)}%` }} />
                </span>
                <small>
                  {game.unlocked}/{game.total}
                </small>
              </li>
            ))}
          </ul>
        )}
        <h4 className="privacy__title">Derniers débloqués</h4>
        {latest.length === 0 ? (
          <p className="is-muted">{side.see.activity ? 'Aucune date connue.' : '🔒 Dates non partagées.'}</p>
        ) : (
          <ul className="player-achievements">
            {latest.map((item) => (
              <li key={`${item.key}:${item.name}`} className="player-achievement">
                <span className="player-achievement__icon">{item.iconUrl ? <img src={item.iconUrl} alt="" loading="lazy" /> : '🏆'}</span>
                <span className="perf-row__text">
                  <strong>{item.name}</strong>
                  <small>
                    {names.get(item.key)} · {ago(item.unlockedAt!)}
                  </small>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    )
  }
  return (
    <div className="player-columns">
      {column(me)}
      {column(them)}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Un jeu précis                                                       */
/* ------------------------------------------------------------------ */

type Only = 'all' | 'mine' | 'theirs' | 'both'

function GameCompare({ me, them, playerId }: { me: Side; them: Side; playerId: string }) {
  const theirKeys = new Map(them.library.games.map((game) => [game.key, game]))
  const games = me.library.games.filter((game) => game.total && theirKeys.get(game.key)?.total).sort((x, y) => x.title.localeCompare(y.title, 'fr'))
  const [key, setKey] = useState(games[0]?.key ?? '')
  const [theirs, setTheirs] = useState<{ key: string; items: ProfileAchievement[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [only, setOnly] = useState<Only>('all')

  useEffect(() => {
    if (!key || !them.see.achievements) return
    let alive = true
    profileService.gameAchievements(playerId, key).then(
      (items) => alive && setTheirs({ key, items }),
      (failure) => alive && setError(friendlyError(failure)),
    )
    return () => {
      alive = false
    }
  }, [key, playerId, them.see.achievements])

  if (!them.see.achievements) return <Empty>🔒 {them.name} ne partage pas ses succès avec vous.</Empty>
  if (games.length === 0) return <Empty>Aucun jeu en commun dont les succès sont connus pour vous deux.</Empty>

  const mine = me.library.achievements.filter((item) => item.key === key)
  const loaded = theirs?.key === key ? theirs.items : null
  const theirMap = new Map((loaded ?? []).map((item) => [item.name, item]))
  const names = [...new Set([...mine.map((item) => item.name), ...(loaded ?? []).map((item) => item.name)])]
  const mineMap = new Map(mine.map((item) => [item.name, item]))
  const rows = names
    .map((name) => ({ name, a: mineMap.get(name), b: theirMap.get(name) }))
    .filter(({ a, b }) => {
      const x = !!a?.achieved
      const y = !!b?.achieved
      return only === 'all' || (only === 'mine' && x && !y) || (only === 'theirs' && y && !x) || (only === 'both' && x && y)
    })
    .sort((r, s) => Number(!!s.a?.achieved !== !!s.b?.achieved) - Number(!!r.a?.achieved !== !!r.b?.achieved) || r.name.localeCompare(s.name, 'fr'))
  const myGame = me.library.games.find((game) => game.key === key)!
  const theirGame = theirKeys.get(key)!
  const mark = (item: ProfileAchievement | undefined) => (item?.achieved ? <span className="compare-mark is-yes">✓</span> : <span className="compare-mark">—</span>)

  return (
    <section className="perf-card">
      <div className="player-toolbar">
        <label className="compare-select">
          <span className="is-muted">Jeu</span>
          <select className="field" value={key} onChange={(event) => setKey(event.target.value)}>
            {games.map((game) => (
              <option key={game.key} value={game.key}>
                {game.title} ({PLATFORM_NAMES[game.platform]})
              </option>
            ))}
          </select>
        </label>
        <Segmented<Only>
          label="Afficher"
          value={only}
          onChange={setOnly}
          options={[
            { value: 'all', label: 'Tous' },
            { value: 'mine', label: 'Seulement moi' },
            { value: 'theirs', label: `Seulement ${them.name}` },
            { value: 'both', label: 'Les deux' },
          ]}
        />
      </div>
      <ul className="compare-rows">
        <CompareRow label={`Succès ${PLATFORM_NAMES[myGame.platform]}`} mine={cell(myGame.unlocked, (v) => `${v} / ${myGame.total}`, true)} theirs={cell(theirGame.unlocked, (v) => `${v} / ${theirGame.total}`, true)} />
      </ul>
      {error && <p className="settings__note is-error">{error}</p>}
      {!loaded ? (
        <p className="is-muted">Chargement des succès de {them.name}…</p>
      ) : rows.length === 0 ? (
        <p className="is-muted">Aucun succès pour ce filtre.</p>
      ) : (
        <ul className="compare-achievements">
          <li className="compare-achievements__head">
            <span>Moi</span>
            <span />
            <span>{them.name}</span>
          </li>
          {rows.map(({ name, a, b }) => {
            const item = a ?? b!
            const differs = !!a?.achieved !== !!b?.achieved
            return (
              <li key={name} className={differs ? 'is-different' : ''}>
                {mark(a)}
                <span className="player-achievement">
                  <span className="player-achievement__icon">{item.iconUrl ? <img src={item.iconUrl} alt="" loading="lazy" /> : '🏆'}</span>
                  <span className="perf-row__text">
                    <strong>{name}</strong>
                    {item.rarity !== null && <small>{rarityText(item.rarity)}</small>}
                  </span>
                </span>
                {mark(b)}
              </li>
            )
          })}
        </ul>
      )}
      <p className="is-muted player-foot">
        Liste fournie par la plateforme d’origine ({PLATFORM_NAMES[myGame.platform]}) ; elle peut être incomplète pour certains jeux. En surbrillance : les succès que l’un a et pas
        l’autre.
      </p>
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* Trophées Gaming Hub                                                 */
/* ------------------------------------------------------------------ */

type HubSide = Extract<TrophyProfile, { visible: true }>

function HubCompare({ myId, playerId, name }: { myId: string; playerId: string; name: string }) {
  const [data, setData] = useState<{ mine: TrophyProfile | null; theirs: TrophyProfile | null; catalog: Trophy[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [onlyDiff, setOnlyDiff] = useState<'all' | 'diff'>('all')
  useEffect(() => {
    let alive = true
    Promise.all([trophyService.profile(myId), trophyService.profile(playerId), trophyService.catalog()]).then(
      ([mine, theirs, catalog]) => alive && setData({ mine, theirs, catalog }),
      (failure) => alive && setError(friendlyError(failure)),
    )
    return () => {
      alive = false
    }
  }, [myId, playerId])
  if (error) return <Empty>{error}</Empty>
  if (!data) return <p className="is-muted">Chargement des trophées…</p>
  if (!data.mine?.visible) return <Empty>Vos trophées ne sont pas encore disponibles.</Empty>
  if (!data.theirs?.visible) return <Empty>🔒 {name} ne partage pas ses trophées Gaming Hub avec vous.</Empty>
  const a: HubSide = data.mine
  const b: HubSide = data.theirs
  const mineAt = new Map(a.unlocked.map((item) => [item.id, item.at]))
  const theirAt = new Map(b.unlocked.map((item) => [item.id, item.at]))
  const rarest = (owned: Map<string, string>) => data.catalog.filter((item) => owned.has(item.id)).sort((x, y) => x.ownersPercent - y.ownersPercent).slice(0, 3)
  const rows = data.catalog.filter((item) => (mineAt.has(item.id) || theirAt.has(item.id)) && (onlyDiff === 'all' || mineAt.has(item.id) !== theirAt.has(item.id)))
  const value = (n: number, text: (v: number) => string = String): Cell => ({ value: n, text: text(n) })
  const mark = (owned: boolean) => <span className={`compare-mark ${owned ? 'is-yes' : ''}`}>{owned ? '✓' : '—'}</span>
  return (
    <>
      <section className="perf-card">
        <ul className="compare-rows">
          <CompareRow label="Niveau Gaming Hub" mine={value(a.level)} theirs={value(b.level)} />
          <CompareRow label="XP totale" mine={value(a.xp, formatXp)} theirs={value(b.xp, formatXp)} />
          <CompareRow label="Trophées" mine={value(a.trophies)} theirs={value(b.trophies)} />
          {RARITIES.slice()
            .reverse()
            .map((rarity) => (
              <CompareRow key={rarity} label={`Trophées ${RARITY_LABEL[rarity].toLowerCase()}`} mine={value(a.byRarity[rarity])} theirs={value(b.byRarity[rarity])} />
            ))}
          <CompareRow label="Complétion" mine={value(a.completion, (v) => `${v} %`)} theirs={value(b.completion, (v) => `${v} %`)} />
          <CompareRow label="Défis réussis" mine={value(a.challenges)} theirs={value(b.challenges)} />
        </ul>
      </section>
      <section className="perf-card compare-rarest">
        {[
          ['Mes plus rares', rarest(mineAt)],
          [`Les plus rares de ${name}`, rarest(theirAt)],
        ].map(([title, list]) => (
          <div key={title as string}>
            <h3 className="center__subtitle">{title as string}</h3>
            {(list as Trophy[]).length === 0 ? (
              <p className="is-muted">Aucun trophée.</p>
            ) : (
              <ul className="trophy-list">
                {(list as Trophy[]).map((trophy) => (
                  <li key={trophy.id} className="trophy-line">
                    <Medal rarity={trophy.rarity} icon={trophy.icon} size="small" />
                    <span className="trophy-line__text">
                      <strong>{trophy.name}</strong>
                      <small>{ownersText(trophy.ownersPercent)}</small>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </section>
      <section className="perf-card">
        <div className="player-toolbar">
          <h3 className="center__subtitle">Trophée par trophée</h3>
          <Segmented
            label="Filtre"
            value={onlyDiff}
            onChange={setOnlyDiff}
            options={[
              { value: 'all', label: 'Tous' },
              { value: 'diff', label: 'Différences' },
            ]}
          />
        </div>
        {rows.length === 0 ? (
          <p className="is-muted">Rien à comparer pour l’instant.</p>
        ) : (
          <ul className="compare-achievements">
            {rows.map((trophy) => (
              <li key={trophy.id} className={mineAt.has(trophy.id) !== theirAt.has(trophy.id) ? 'is-different' : ''}>
                {mark(mineAt.has(trophy.id))}
                <span className="player-achievement">
                  <Medal rarity={trophy.rarity} icon={trophy.icon} size="small" locked={!mineAt.has(trophy.id) && !theirAt.has(trophy.id)} />
                  <span className="perf-row__text">
                    <strong>{trophy.name}</strong>
                    <small>
                      {RARITY_LABEL[trophy.rarity]} · {ownersText(trophy.ownersPercent)}
                    </small>
                  </span>
                </span>
                {mark(theirAt.has(trophy.id))}
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

/** Comparaison côte à côte avec un ami : bibliothèques, temps de jeu, succès. */
export function ComparePage({ playerId, games, onBack, initialTab = 'global' }: Props) {
  const friends = useFriends()
  const [page, setPage] = useState<PlayerPage | null>(null)
  const [remote, setRemote] = useState<LibrarySnapshot | null>(null)
  const [sessions, setSessions] = useState<GameSession[]>([])
  const [error, setError] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>(initialTab)

  useEffect(() => {
    let alive = true
    libraryService.recentSessions().then((list) => alive && setSessions(list), () => {})
    Promise.all([profileService.get(playerId), profileService.library(playerId)]).then(
      ([next, library]) => {
        if (!alive) return
        if (!next) setError('Ce joueur n’est plus disponible.')
        setPage(next)
        setRemote(library)
      },
      (failure) => alive && setError(friendlyError(failure)),
    )
    return () => {
      alive = false
    }
  }, [playerId])

  const mine = useMemo(() => localSnapshot(games, sessions), [games, sessions])
  const locals = useMemo(() => new Map(games.map((game) => [gameKey(game), game])), [games])

  let body: ReactNode
  if (error) body = <Empty>{error}</Empty>
  else if (tab === 'hub' && friends.userId) body = <HubCompare myId={friends.userId} playerId={playerId} name={page?.username ?? '…'} />
  else if (!page || !remote) body = <p className="is-muted">Chargement de la comparaison…</p>
  else if (!page.see.library) body = <Empty>🔒 {page.username} ne partage pas sa bibliothèque avec vous : rien à comparer.</Empty>
  else {
    const me: Side = { name: 'Moi', library: mine, see: SEE_ALL }
    const them: Side = { name: page.username, library: remote, see: page.see }
    body =
      tab === 'global' ? <Global me={me} them={them} locals={locals} /> : tab === 'achievements' ? <AchievementsCompare me={me} them={them} /> : <GameCompare me={me} them={them} playerId={playerId} />
  }

  return (
    <div className="page player compare">
      <div className="player-main player-main--alone">
        <div className="compare-head">
          <Button onClick={onBack}>← Retour au profil</Button>
          <div className="compare-head__players">
            <span className="compare-head__player">
              <PlayerAvatar url={friends.me?.avatarUrl ?? null} name={friends.me?.username ?? 'Moi'} size="large" />
              <strong>{friends.me?.username ?? 'Moi'}</strong>
            </span>
            <span className="compare-head__vs">VS</span>
            <span className="compare-head__player">
              <PlayerAvatar url={page?.avatarUrl ?? null} name={page?.username ?? '…'} size="large" />
              <strong>{page?.username ?? '…'}</strong>
            </span>
          </div>
        </div>
        <nav className="player-nav" aria-label="Comparaison">
          {(
            [
              ['global', 'Vue globale'],
              ['achievements', 'Succès'],
              ['game', 'Par jeu'],
              ['hub', 'Trophées Hub'],
            ] as const
          ).map(([id, label]) => (
            <button key={id} type="button" className={`tab ${tab === id ? 'is-active' : ''}`} aria-current={tab === id ? 'true' : undefined} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </nav>
        <div className="player-body" key={tab}>
          {body}
        </div>
      </div>
    </div>
  )
}
