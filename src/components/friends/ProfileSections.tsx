import { useMemo, useState, type ReactNode } from 'react'
import { fallbackGradient, initials, tileImage } from '../../lib/gamePresentation'
import type { PlayerPage, ShowcaseItem } from '../../services/profileService'
import { SHOWCASE_SECTIONS } from '../../services/profileService'
import { activityText, PLATFORM_NAMES } from '../../social/joinAdapters'
import {
  isCompleted,
  latestUnlocked,
  mostPlayed,
  playedSince,
  rarest,
  recentlyPlayed,
  totals,
  type LibraryEntry,
  type LibrarySnapshot,
  type ProfileAchievement,
  type Visibility,
} from '../../social/librarySnapshot'
import { ago, dateTime, hours, numbers, percent, rarityText, shortDate, SHORT_PLATFORM, SOURCE_TEXT } from '../../social/profileFormat'
import type { Game } from '../../types/game'
import { Segmented } from '../Controls'

export type SectionProps = {
  library: LibrarySnapshot
  locals: Map<string, Game>
  see: Visibility
  /** Pseudo du joueur (messages « X ne partage pas… »). */
  name: string
  self: boolean
  onOpenGame: (entry: LibraryEntry) => void
}

/* ------------------------------------------------------------------ */
/* Éléments                                                            */
/* ------------------------------------------------------------------ */

/** Jaquette : visuel du jeu installé sur ce PC s'il y est, sinon celui publié. */
export function Cover({ entry, local, className }: { entry: Pick<LibraryEntry, 'title' | 'coverUrl'>; local: Game | undefined; className: string }) {
  const image = local ? tileImage(local) : entry.coverUrl ? `url("${entry.coverUrl}")` : null
  const gradient = local ? fallbackGradient(local) : 'linear-gradient(140deg, rgba(var(--ink), 0.16), rgba(var(--ink), 0.04))'
  return (
    <span className={`cover-art ${className}`} style={{ backgroundImage: gradient }}>
      <span className="cover-art__initials">{initials(entry.title)}</span>
      {image && <span className="cover-art__image" style={{ backgroundImage: image }} />}
    </span>
  )
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="settings__note perf__notice">{children}</p>
}

/** Donnée que le joueur ne partage pas avec vous. */
function Hidden({ name, what }: { name: string; what: string }) {
  return (
    <Empty>
      🔒 {name} ne partage pas {what} avec vous.
    </Empty>
  )
}

export function GameRow({ entry, local, detail, onOpen }: { entry: LibraryEntry; local: Game | undefined; detail: ReactNode; onOpen: () => void }) {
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

export function AchievementItem({ item, detail }: { item: ProfileAchievement; detail: ReactNode }) {
  return (
    <li className={`player-achievement ${item.achieved ? '' : 'is-locked'}`}>
      <span className="player-achievement__icon">{item.iconUrl ? <img src={item.iconUrl} alt="" loading="lazy" /> : '🏆'}</span>
      <span className="perf-row__text">
        <strong>{item.name}</strong>
        <small>{detail}</small>
      </span>
      {item.rarity !== null && item.rarity < 10 && <span className="player-badge player-badge--rare">Rare</span>}
    </li>
  )
}

const gameDetail = (entry: LibraryEntry) =>
  [
    PLATFORM_NAMES[entry.platform],
    entry.playtimeMinutes !== null ? hours(entry.playtimeMinutes) : null,
    entry.total !== null ? `${entry.unlocked}/${entry.total} succès` : null,
  ]
    .filter(Boolean)
    .join(' · ')

const achievementDetail = (item: ProfileAchievement, names: Map<string, string>) =>
  [names.get(item.key), item.unlockedAt ? ago(item.unlockedAt) : null, item.rarity !== null ? rarityText(item.rarity) : null].filter(Boolean).join(' · ')

/* ------------------------------------------------------------------ */
/* Vue d'ensemble et vitrine                                           */
/* ------------------------------------------------------------------ */

/** Aucun FPS publié : sur son propre profil, comment en obtenir. */
const noFps = (self: boolean) =>
  self
    ? 'Aucun FPS mesuré pour l’instant : le Hub les mesure tout seul pendant vos parties (AMD Software, ou PresentMon sur les autres cartes, voir Performances).'
    : 'Aucun FPS mesuré pour l’instant.'

function ShowcaseSection({ id, props }: { id: ShowcaseItem['id']; props: SectionProps }) {
  const { library, locals, see, onOpenGame, self } = props
  const names = new Map(library.games.map((game) => [game.key, game.title]))
  const title = SHOWCASE_SECTIONS.find((section) => section.id === id)!.label
  let body: ReactNode
  if (id === 'favorites') {
    const list = library.games.filter((game) => game.favorite).slice(0, 6)
    body = list.length ? (
      <ul className="perf-list">
        {list.map((entry) => (
          <GameRow key={entry.key} entry={entry} local={locals.get(entry.key)} detail={gameDetail(entry)} onOpen={() => onOpenGame(entry)} />
        ))}
      </ul>
    ) : (
      <p className="is-muted">Aucun jeu favori.</p>
    )
  } else if (id === 'top_played') {
    const list = mostPlayed(library.games)
    body = !see.playtime ? (
      <p className="is-muted">🔒 Temps de jeu non partagé.</p>
    ) : list.length ? (
      <ol className="player-bars player-bars--ranked">
        {list.map((game) => (
          <li key={game.key}>
            <span title={game.title}>{game.title}</span>
            <span className="player-bar">
              <span style={{ width: `${(game.playtimeMinutes! / list[0].playtimeMinutes!) * 100}%` }} />
            </span>
            <small>{hours(game.playtimeMinutes!)}</small>
          </li>
        ))}
      </ol>
    ) : (
      <p className="is-muted">Aucun temps de jeu connu.</p>
    )
  } else if (id === 'performance') {
    const list = library.games.filter((game) => game.averageFps !== null).sort((a, b) => b.averageFps! - a.averageFps!).slice(0, 5)
    body = !see.stats ? (
      <p className="is-muted">🔒 Statistiques non partagées.</p>
    ) : list.length ? (
      <ul className="perf-list">
        {list.map((entry) => (
          <GameRow key={entry.key} entry={entry} local={locals.get(entry.key)} detail={`${Math.round(entry.averageFps!)} FPS en moyenne`} onOpen={() => onOpenGame(entry)} />
        ))}
      </ul>
    ) : (
      <p className="is-muted">{noFps(self)}</p>
    )
  } else if (id === 'completed') {
    const list = library.games.filter(isCompleted)
    body = !see.achievements ? (
      <p className="is-muted">🔒 Succès non partagés.</p>
    ) : list.length ? (
      <ul className="perf-list">
        {list.slice(0, 6).map((entry) => (
          <GameRow key={entry.key} entry={entry} local={locals.get(entry.key)} detail={`${entry.total} / ${entry.total} succès · ${PLATFORM_NAMES[entry.platform]}`} onOpen={() => onOpenGame(entry)} />
        ))}
      </ul>
    ) : (
      <p className="is-muted">Aucun jeu terminé à 100 % parmi les jeux aux succès connus.</p>
    )
  } else {
    const list = id === 'rarest' ? rarest(library.achievements, 5) : latestUnlocked(library.achievements, 5)
    body = !see.achievements ? (
      <p className="is-muted">🔒 Succès non partagés.</p>
    ) : list.length ? (
      <ul className="player-achievements">
        {list.map((item) => (
          <AchievementItem key={`${item.key}:${item.name}`} item={item} detail={achievementDetail(item, names)} />
        ))}
      </ul>
    ) : (
      <p className="is-muted">{id === 'rarest' ? 'Rareté non fournie par les plateformes pour ces succès.' : 'Aucun succès daté.'}</p>
    )
  }
  return (
    <section className="perf-card player-showcase__card">
      <h3 className="center__subtitle">{title}</h3>
      {body}
    </section>
  )
}

export function Overview(props: SectionProps & { showcase: ShowcaseItem[] }) {
  const { library, locals, see, onOpenGame, showcase } = props
  const recent = see.activity ? library.games.filter((game) => game.lastPlayed).sort((a, b) => b.lastPlayed!.localeCompare(a.lastPlayed!)).slice(0, 5) : []
  const shown = showcase.filter((item) => item.shown)
  return (
    <>
      <div className="player-columns">
        <section className="perf-card">
          <h3 className="center__subtitle">Joué récemment</h3>
          {!see.activity ? (
            <p className="is-muted">🔒 Activité non partagée.</p>
          ) : recent.length === 0 ? (
            <p className="is-muted">Aucune date de partie connue.</p>
          ) : (
            <ul className="perf-list">
              {recent.map((entry) => (
                <GameRow key={entry.key} entry={entry} local={locals.get(entry.key)} detail={`Joué ${ago(entry.lastPlayed!)} · ${gameDetail(entry)}`} onOpen={() => onOpenGame(entry)} />
              ))}
            </ul>
          )}
        </section>
        {shown[0] && <ShowcaseSection id={shown[0].id} props={props} />}
      </div>
      {shown.length > 1 && (
        <div className="player-showcase">
          {shown.slice(1).map((item) => (
            <ShowcaseSection key={item.id} id={item.id} props={props} />
          ))}
        </div>
      )}
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Bibliothèque                                                        */
/* ------------------------------------------------------------------ */

type LibraryFilter = 'all' | 'recent' | 'played'

export function Library({ library, locals, see, self, onOpenGame }: SectionProps) {
  const [filter, setFilter] = useState<LibraryFilter>('all')
  const [platform, setPlatform] = useState<string>('all')
  const platforms = useMemo(() => [...new Set(library.games.map((game) => game.platform))].sort(), [library.games])
  const list = useMemo(() => {
    let copy = library.games.filter((game) => platform === 'all' || game.platform === platform)
    if (filter === 'recent') {
      copy = recentlyPlayed(copy, 30)
    } else if (filter === 'played') {
      copy = copy.filter((game) => game.playtimeMinutes).sort((a, b) => b.playtimeMinutes! - a.playtimeMinutes!)
    } else {
      copy = [...copy].sort((a, b) => (b.lastPlayed ?? '').localeCompare(a.lastPlayed ?? '') || a.title.localeCompare(b.title, 'fr'))
    }
    return copy
  }, [library.games, filter, platform])
  const confirmed = library.games.filter((game) => game.confirmed || game.source === 'account').length
  return (
    <section className="perf-card">
      <div className="player-toolbar">
        <h3 className="center__subtitle">
          {list.length} jeu{list.length > 1 ? 'x' : ''}
        </h3>
        <div className="player-filters">
          <Segmented<LibraryFilter>
            label="Filtrer"
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: 'Tous' },
              { value: 'recent', label: 'Joués récemment' },
              { value: 'played', label: 'Les plus joués' },
            ]}
          />
          {platforms.length > 1 && (
            <Segmented<string>
              label="Plateforme"
              value={platform}
              onChange={setPlatform}
              options={[{ value: 'all', label: 'Toutes' }, ...platforms.map((value) => ({ value, label: SHORT_PLATFORM[value] }))]}
            />
          )}
        </div>
      </div>
      {filter === 'recent' && !see.activity ? (
        <p className="is-muted">🔒 Dates de partie non partagées.</p>
      ) : filter === 'played' && !see.playtime ? (
        <p className="is-muted">🔒 Temps de jeu non partagé.</p>
      ) : list.length === 0 ? (
        <p className="is-muted">Aucun jeu pour ce filtre.</p>
      ) : (
        <ul className="player-library">
          {list.map((entry, index) => {
            const local = locals.get(entry.key)
            return (
              <li key={entry.key}>
                <button type="button" className="player-tile" style={{ '--i': Math.min(index, 24) } as React.CSSProperties} onClick={() => onOpenGame(entry)} title={entry.title}>
                  <Cover entry={entry} local={local} className="player-tile__art" />
                  <span className="player-tile__badges">
                    {entry.favorite && <span className="player-badge" title="Favori">★</span>}
                    {(entry.confirmed || entry.source === 'account') && (
                      <span className="player-badge player-badge--ok" title="Possédé sur le compte Steam lié (Steam Web API)">
                        ✓ Steam
                      </span>
                    )}
                  </span>
                  <strong>{entry.title}</strong>
                  <small>
                    {SHORT_PLATFORM[entry.platform]} · {SOURCE_TEXT[entry.source]}
                  </small>
                  <small className="player-tile__numbers">{numbers(entry) || ' '}</small>
                  <small className="player-tile__numbers">{entry.lastPlayed ? `Lancé ${ago(entry.lastPlayed)}` : ' '}</small>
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
      )}
      <p className="is-muted player-foot">
        Installé : détecté sur le PC{self ? '' : ' du joueur'}. Compte Steam : possédé sur le compte Steam lié, relevé par la Steam Web API
        {confirmed ? ` (${confirmed} jeu${confirmed > 1 ? 'x' : ''} confirmé${confirmed > 1 ? 's' : ''})` : ''} — nécessite des détails de jeux publics sur Steam. Epic,
        Xbox, EA et Ubisoft n’offrent pas d’API publique pour les launchers tiers : seuls les jeux détectés sur le PC apparaissent.
      </p>
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* Activité                                                            */
/* ------------------------------------------------------------------ */

export function Activity({ library, locals, see, name, onOpenGame, current }: SectionProps & { current: PlayerPage['activity'] }) {
  if (!see.activity && !see.history) return <Hidden name={name} what="son activité" />
  type Event = { at: string; key: string; text: ReactNode; entry: LibraryEntry; icon: string | null; time: string }
  const byKey = new Map(library.games.map((game) => [game.key, game]))
  const withSessions = new Set(library.sessions.map((session) => session.key))
  const events: Event[] = [
    ...library.sessions
      .filter((session) => byKey.has(session.key))
      .map((session, index) => {
        const entry = byKey.get(session.key)!
        return {
          at: session.startedAt,
          key: `session:${session.key}:${index}`,
          text: (
            <>
              A joué {session.minutes !== null ? <>{hours(session.minutes)} à </> : 'à '}
              <strong>{entry.title}</strong>
            </>
          ),
          entry,
          icon: null,
          time: dateTime(session.startedAt),
        }
      }),
    // Jeux sans session mesurée : dernière partie connue de la plateforme.
    ...library.games
      .filter((game) => game.lastPlayed && !withSessions.has(game.key))
      .map((game) => ({ at: game.lastPlayed!, key: `play:${game.key}`, text: <>Dernière partie de <strong>{game.title}</strong></>, entry: game, icon: null, time: shortDate(game.lastPlayed!) })),
    ...library.achievements
      .filter((item) => item.achieved && item.unlockedAt && byKey.has(item.key))
      .map((item) => ({
        at: item.unlockedAt!,
        key: `ach:${item.key}:${item.name}`,
        text: (
          <>
            A débloqué « {item.name} » dans <strong>{byKey.get(item.key)!.title}</strong>
          </>
        ),
        entry: byKey.get(item.key)!,
        icon: item.iconUrl,
        time: shortDate(item.unlockedAt!),
      })),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 60)
  const periods: [string, number][] = [
    ['7 derniers jours', 7],
    ['30 derniers jours', 30],
  ]
  return (
    <div className="player-columns player-columns--wide">
      <section className="perf-card">
        {current && (
          <p className="player-now">
            <span className="status-dot status-dot--online" /> En jeu maintenant : {activityText(current)}
          </p>
        )}
        {events.length === 0 ? (
          <p className="is-muted">Aucune activité connue : ni session, ni date de partie, ni succès daté.</p>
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
                    <small>{event.time}</small>
                  </span>
                </button>
              </li>
            ))}
          </ol>
        )}
        <p className="is-muted player-foot">
          Sessions : parties lancées depuis le Gaming Hub et mesurées par lui{see.history ? '' : ' (30 derniers jours seulement)'}. Pour les autres jeux, seule la dernière
          partie fournie par la plateforme est connue.
        </p>
      </section>
      <div className="player-stack">
        <section className="perf-card">
          <h3 className="center__subtitle">Temps de jeu enregistré</h3>
          {!see.playtime ? (
            <p className="is-muted">🔒 Temps de jeu non partagé.</p>
          ) : (
            <ul className="player-periods">
              {periods.map(([label, days]) => {
                const period = playedSince(library.sessions, days)
                return (
                  <li key={label}>
                    <span className="player-counter__value">{period.minutes !== null ? hours(period.minutes) : '—'}</span>
                    <span className="player-counter__label">{label}</span>
                    <span className="player-counter__hint">
                      {period.sessions} session{period.sessions > 1 ? 's' : ''}
                    </span>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Succès et trophées                                                  */
/* ------------------------------------------------------------------ */

/** Systèmes de récompenses par plateforme d'origine (jamais mélangés). */
const UNAVAILABLE_SYSTEMS = [
  { name: 'Trophées PlayStation', note: 'aucune API publique pour les launchers tiers' },
  { name: 'Gamerscore Xbox', note: 'aucune API publique pour les launchers tiers' },
  { name: 'Succès Epic Games', note: 'non exposés sur le PC' },
]

export function Achievements({ library, locals, see, name, onOpenGame }: SectionProps) {
  if (!see.achievements) return <Hidden name={name} what="ses succès" />
  const tracked = library.games.filter((game) => game.total).sort((a, b) => percent(b.unlocked ?? 0, b.total!) - percent(a.unlocked ?? 0, a.total!))
  if (tracked.length === 0) return <Empty>Aucun jeu avec des succès connus (les plateformes ne les fournissent pas pour tous les jeux).</Empty>
  const sum = totals(library)
  const names = new Map(library.games.map((game) => [game.key, game.title]))
  const byPlatform = [...tracked.reduce((map, game) => {
    const row = map.get(game.platform) ?? { unlocked: 0, total: 0, games: 0, completed: 0 }
    row.unlocked += game.unlocked ?? 0
    row.total += game.total!
    row.games++
    if (isCompleted(game)) row.completed++
    return map.set(game.platform, row)
  }, new Map<LibraryEntry['platform'], { unlocked: number; total: number; games: number; completed: number }>())]
  const rare = rarest(library.achievements, 8)
  const latest = latestUnlocked(library.achievements, 8)
  const tiles: [string, string, string?][] = [
    ['Succès débloqués', String(sum.unlocked), `sur ${sum.total}`],
    ['Progression globale', `${percent(sum.unlocked, sum.total)} %`, `${sum.tracked} jeu${sum.tracked > 1 ? 'x' : ''} suivi${sum.tracked > 1 ? 's' : ''}`],
    ['Jeux à 100 %', String(sum.completed)],
  ]
  return (
    <>
      <div className="player-counters player-counters--three">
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
          <h3 className="center__subtitle">Par plateforme d’origine</h3>
          <ul className="player-systems">
            {byPlatform.map(([platform, row]) => (
              <li key={platform}>
                <strong>Succès {PLATFORM_NAMES[platform]}</strong>
                <span>
                  {row.unlocked} / {row.total} · {percent(row.unlocked, row.total)} % · {row.completed} jeu{row.completed > 1 ? 'x' : ''} à 100 %
                </span>
                <span className="player-bar" aria-hidden>
                  <span style={{ width: `${percent(row.unlocked, row.total)}%` }} />
                </span>
              </li>
            ))}
            {UNAVAILABLE_SYSTEMS.map((system) => (
              <li key={system.name} className="is-unavailable">
                <strong>{system.name}</strong>
                <span>Indisponible — {system.note}</span>
              </li>
            ))}
          </ul>
        </section>
        <section className="perf-card">
          <h3 className="center__subtitle">Les plus rares</h3>
          {rare.length === 0 ? (
            <p className="is-muted">Rareté non fournie par les plateformes pour ces succès.</p>
          ) : (
            <ul className="player-achievements">
              {rare.map((item) => (
                <AchievementItem key={`${item.key}:${item.name}`} item={item} detail={achievementDetail(item, names)} />
              ))}
            </ul>
          )}
        </section>
      </div>
      <div className="player-columns">
        <section className="perf-card">
          <h3 className="center__subtitle">Progression par jeu</h3>
          <ul className="perf-list">
            {tracked.map((entry) => (
              <li key={entry.key}>
                <button type="button" className="player-game" onClick={() => onOpenGame(entry)}>
                  <Cover entry={entry} local={locals.get(entry.key)} className="player-game__art" />
                  <span className="perf-row__text">
                    <strong>
                      {entry.title} {isCompleted(entry) && <span className="player-badge player-badge--ok">100 %</span>}
                    </strong>
                    <small>
                      {entry.unlocked} / {entry.total} · {percent(entry.unlocked ?? 0, entry.total!)} % · {PLATFORM_NAMES[entry.platform]}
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
          {latest.length === 0 ? (
            <p className="is-muted">Aucune date de déblocage connue.</p>
          ) : (
            <ul className="player-achievements">
              {latest.map((item) => (
                <AchievementItem key={`${item.key}:${item.name}`} item={item} detail={achievementDetail(item, names)} />
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Statistiques                                                        */
/* ------------------------------------------------------------------ */

export function Stats({ library, see, name, friendsCount, self }: SectionProps & { friendsCount: number | null }) {
  if (!see.stats) return <Hidden name={name} what="ses statistiques" />
  const sum = totals(library)
  const platforms = [...library.games.reduce((map, game) => map.set(game.platform, (map.get(game.platform) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1])
  const top = mostPlayed(library.games)
  const max = top[0]?.playtimeMinutes ?? 1
  const fps = library.games.filter((game) => game.averageFps !== null).sort((a, b) => b.averageFps! - a.averageFps!).slice(0, 5)
  const tiles: [string, string, string?][] = [
    ['Jeux', String(sum.games)],
    [
      'Temps de jeu total',
      !see.playtime ? '🔒' : sum.playtimeMinutes !== null ? hours(sum.playtimeMinutes) : '—',
      !see.playtime ? 'non partagé' : sum.playtimeMinutes !== null ? `connu pour ${sum.timedGames} jeu${sum.timedGames > 1 ? 'x' : ''}` : 'non fourni par les plateformes',
    ],
    ['Succès', !see.achievements ? '🔒' : sum.total ? `${sum.unlocked}` : '—', see.achievements && sum.total ? `sur ${sum.total} (${percent(sum.unlocked, sum.total)} %)` : undefined],
    ['Jeux terminés', !see.achievements ? '🔒' : sum.tracked ? String(sum.completed) : '—', see.achievements && sum.tracked ? `à 100 % sur ${sum.tracked} suivis` : undefined],
    ['Amis', friendsCount === null ? '—' : String(friendsCount)],
  ]
  const periods: [string, number][] = [
    ['7 jours', 7],
    ['30 jours', 30],
    ['180 jours', 180],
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
          <h3 className="center__subtitle">Temps de jeu par période</h3>
          {!see.playtime ? (
            <p className="is-muted">🔒 Temps de jeu non partagé.</p>
          ) : (
            <>
              <ul className="player-periods">
                {periods.map(([label, days]) => {
                  const period = playedSince(library.sessions, days)
                  return (
                    <li key={label}>
                      <span className="player-counter__value">{period.minutes !== null ? hours(period.minutes) : '—'}</span>
                      <span className="player-counter__label">{label}</span>
                      <span className="player-counter__hint">
                        {period.sessions} session{period.sessions > 1 ? 's' : ''}
                      </span>
                    </li>
                  )
                })}
              </ul>
              <p className="is-muted player-foot">Mesuré par le Gaming Hub pour les parties lancées depuis lui.</p>
            </>
          )}
        </section>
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
      </div>
      <div className="player-columns">
        <section className="perf-card">
          <h3 className="center__subtitle">Les plus joués</h3>
          {!see.playtime ? (
            <p className="is-muted">🔒 Temps de jeu non partagé.</p>
          ) : top.length === 0 ? (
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
        <section className="perf-card">
          <h3 className="center__subtitle">Meilleures performances</h3>
          {fps.length === 0 ? (
            <p className="is-muted">{noFps(self)}</p>
          ) : (
            <ul className="player-bars">
              {fps.map((game) => (
                <li key={game.key}>
                  <span title={game.title}>{game.title}</span>
                  <span className="player-bar">
                    <span style={{ width: `${(game.averageFps! / fps[0].averageFps!) * 100}%` }} />
                  </span>
                  <small>{Math.round(game.averageFps!)} FPS</small>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  )
}
