import { useEffect, useMemo, useState } from 'react'
import { useFriends } from '../../hooks/useFriends'
import { trophyActions, useTrophies } from '../../hooks/useTrophies'
import { friendlyError } from '../../services/friendsService'
import {
  CATEGORY_LABEL,
  DIFFICULTY_LABEL,
  formatXp,
  KIND_LABEL,
  KIND_SINGULAR,
  progressText,
  remaining,
  trophyService,
  type Challenge,
  type Cosmetic,
  type CosmeticKind,
  type LeaderboardPeriod,
  type LeaderboardRow,
  type LeaderboardScope,
  type PastChallenge,
  type Trophy,
  type TrophyCategory,
  type Visibility,
  type XpEntry,
} from '../../services/trophyService'
import { TROPHY_SECTIONS, type TrophySection } from '../../types/trophies'
import { Button, Segmented } from '../Controls'
import { CoinAmount, GhCoin } from '../coins/CoinArt'
import { CosmeticPreview, FramedAvatar, Glyph, LevelBadge, Medal, PlayerBadge } from './TrophyArt'
import { shortDate, titleOf } from './trophyLook'
import { Panel, Progress, TrophyCard, TrophyDetail, TrophyHero } from './TrophyParts'
import '../perf/perf.css'
import '../friends/player.css'
import './trophies.css'

type Props = {
  section: TrophySection
  onSectionChange: (section: TrophySection) => void
  /** Trophée à montrer (notification), ou « challenges ». */
  focus: string | null
  onOpenProfile: (id: string) => void
  onCompare: (id: string) => void
  onNotice: (message: string) => void
  onOpenFriends: () => void
  /** Montre un trophée de la collection (section Trophées). */
  onFocusTrophy: (id: string) => void
  /** Ouvre le Gaming Hub Store (section facultative : « customize », « earn »…). */
  onOpenStore: (section?: string) => void
}

const KIND_ORDER: CosmeticKind[] = ['frame', 'badge', 'title', 'color', 'background', 'icon', 'effect', 'banner', 'avatar', 'theme']
const XP_KIND: Record<XpEntry['kind'], string> = { trophy: 'trophy', challenge: 'target', daily: 'calendar', discovery: 'compass', admin: 'shield' }

/** Horloge à la minute (temps restant des défis). */
function useNow(stepMs = 30_000) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), stepMs)
    return () => clearInterval(timer)
  }, [stepMs])
  return now
}

/** Chargement d'une liste du serveur, relu quand `version` change. */
function useRemote<T>(load: () => Promise<T>, deps: unknown[]): { data: T | null; error: string | null } {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    load().then(
      (next) => {
        if (!alive) return
        setData(next)
        setError(null)
      },
      (failure) => alive && setError(friendlyError(failure)),
    )
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return { data, error }
}

/* ------------------------------------------------------------------ */
/* Défis                                                               */
/* ------------------------------------------------------------------ */

function ChallengeRow({ challenge, now, compact = false }: { challenge: Challenge; now: number; compact?: boolean }) {
  const done = !!challenge.completedAt
  return (
    <li className={`challenge challenge--${challenge.difficulty} ${done ? 'is-done' : ''} ${compact ? 'challenge--compact' : ''}`}>
      <span className="challenge__icon">
        <Glyph name={done ? 'check' : challenge.icon} />
      </span>
      <span className="challenge__body">
        <span className="challenge__head">
          <strong>{challenge.name}</strong>
          <span className="challenge__xp">
            +{challenge.xp} XP
            {challenge.coins > 0 && <CoinAmount value={challenge.coins} label="short" size="tiny" sign className="challenge__coins" />}
          </span>
        </span>
        {!compact && <span className="challenge__description">{challenge.description}</span>}
        <Progress value={challenge.progress / challenge.target} tone={done ? 'done' : 'accent'} label={challenge.name} />
        <span className="challenge__foot">
          <span>{done ? `Réussi le ${shortDate(challenge.completedAt!)}` : progressText(challenge.progress, challenge.target, challenge.unit)}</span>
          {!compact && <span className={`difficulty difficulty--${challenge.difficulty}`}>{DIFFICULTY_LABEL[challenge.difficulty]}</span>}
          {!done && !compact && (
            <span className="challenge__time">
              <Glyph name="clock" /> {remaining(challenge.endsAt, now)}
            </span>
          )}
        </span>
      </span>
    </li>
  )
}

function Challenges({ version }: { version: number }) {
  const now = useNow()
  const current = useRemote(() => trophyService.challenges(), [version])
  const history = useRemote(() => trophyService.history(), [version])
  const weeks = useMemo(() => {
    const groups = new Map<string, PastChallenge[]>()
    for (const item of history.data ?? []) groups.set(item.weekStart, [...(groups.get(item.weekStart) ?? []), item])
    return [...groups.entries()]
  }, [history.data])
  const list = current.data ?? []
  const done = list.filter((item) => item.completedAt).length
  const totalXp = list.reduce((sum, item) => sum + item.xp, 0)
  return (
    <>
      <Panel
        title="Défis de la semaine"
        aside={
          list.length > 0 && (
            <span className="trophy-panel__aside">
              {done} / {list.length} réussis · {formatXp(totalXp)} XP en jeu · nouveaux défis dans {remaining(list[0].endsAt, now)}
            </span>
          )
        }
      >
        {current.error ? (
          <p className="settings__note is-error">{current.error}</p>
        ) : !current.data ? (
          <p className="is-muted">Chargement des défis…</p>
        ) : (
          <ul className="challenges">
            {list.map((challenge) => (
              <ChallengeRow key={challenge.id} challenge={challenge} now={now} />
            ))}
          </ul>
        )}
        <p className="is-muted player-foot">
          Les mêmes défis pour tous les joueurs, renouvelés chaque lundi à 0 h (UTC). La progression compte ce qui se passe pendant la semaine : parties lancées depuis le Hub, messages envoyés
          dans une conversation à plusieurs, amis ajoutés.
        </p>
      </Panel>
      <Panel title="Historique">
        {!history.data ? (
          <p className="is-muted">Chargement…</p>
        ) : weeks.length === 0 ? (
          <p className="is-muted">Les défis des semaines passées apparaîtront ici.</p>
        ) : (
          <div className="challenge-history">
            {weeks.map(([week, items]) => (
              <div key={week} className="challenge-history__week">
                <h3>
                  Semaine du {new Date(`${week}T00:00:00Z`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}
                  <small>
                    {items.filter((item) => item.completedAt).length} / {items.length} réussis
                  </small>
                </h3>
                <ul>
                  {items.map((item) => (
                    <li key={item.id} className={item.completedAt ? 'is-done' : ''}>
                      <Glyph name={item.completedAt ? 'check' : item.icon} />
                      <span>{item.name}</span>
                      <small>{item.completedAt ? `+${item.xp} XP` : progressText(item.progress, item.target, item.unit)}</small>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </Panel>
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Collection                                                          */
/* ------------------------------------------------------------------ */

function Collection({ catalog, focus }: { catalog: Trophy[]; focus: string | null }) {
  const [category, setCategory] = useState<TrophyCategory | 'all'>('all')
  const [status, setStatus] = useState<'all' | 'unlocked' | 'locked'>('all')
  // Un nouveau trophée à montrer remonte le composant (clé) : sélection initiale.
  const [selected, setSelected] = useState<string | null>(focus && catalog.some((item) => item.id === focus) ? focus : null)
  useEffect(() => {
    if (!focus) return
    const frame = requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-trophy="${focus}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }))
    return () => cancelAnimationFrame(frame)
  }, [focus])
  const shown = catalog.filter(
    (item) => (category === 'all' || item.category === category) && (status === 'all' || (status === 'unlocked' ? !!item.unlockedAt : !item.unlockedAt)),
  )
  const current = catalog.find((item) => item.id === selected) ?? null
  return (
    <>
      <div className="player-toolbar">
        <Segmented
          label="Catégorie"
          value={category}
          onChange={setCategory}
          options={[{ value: 'all', label: 'Toutes' }, ...(Object.keys(CATEGORY_LABEL) as TrophyCategory[]).map((value) => ({ value, label: CATEGORY_LABEL[value] }))]}
        />
        <Segmented
          label="État"
          value={status}
          onChange={setStatus}
          options={[
            { value: 'all', label: 'Tous' },
            { value: 'unlocked', label: 'Obtenus' },
            { value: 'locked', label: 'À débloquer' },
          ]}
        />
      </div>
      <div className={`trophy-collection ${current ? 'has-detail' : ''}`}>
        <div className="trophy-grid">
          {shown.length === 0 ? (
            <p className="is-muted">Aucun trophée dans cette sélection.</p>
          ) : (
            shown.map((trophy) => (
              <TrophyCard key={trophy.id} trophy={trophy} selected={trophy.id === selected} onSelect={() => setSelected(trophy.id === selected ? null : trophy.id)} />
            ))
          )}
        </div>
        {current && <TrophyDetail trophy={current} />}
      </div>
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Vue d'ensemble                                                      */
/* ------------------------------------------------------------------ */

function Overview({ catalog, version, onShowTrophy, onShowChallenges }: { catalog: Trophy[]; version: number; onShowTrophy: (id: string) => void; onShowChallenges: () => void }) {
  const now = useNow()
  const challenges = useRemote(() => trophyService.challenges(), [version])
  const history = useRemote(() => trophyService.xpHistory(), [version])
  const [allXp, setAllXp] = useState(false)
  const recent = catalog.filter((item) => item.unlockedAt).sort((a, b) => b.unlockedAt!.localeCompare(a.unlockedAt!)).slice(0, 5)
  // Les plus proches du déblocage (en proportion), secrets exclus.
  const next = catalog
    .filter((item) => !item.unlockedAt && !item.hidden && item.progress > 0)
    .sort((a, b) => b.progress / b.threshold - a.progress / a.threshold)
    .slice(0, 4)
  const rarest = catalog.filter((item) => item.unlockedAt).sort((a, b) => a.ownersPercent - b.ownersPercent).slice(0, 3)
  const xp = history.data ?? []
  return (
    <div className="player-columns">
      <div className="player-stack">
        <Panel title="Bientôt à portée">
          {next.length === 0 ? (
            <p className="is-muted">Jouez, échangez avec vos amis et explorez le Hub : vos prochains trophées apparaîtront ici.</p>
          ) : (
            <ul className="trophy-list">
              {next.map((trophy) => (
                <li key={trophy.id}>
                  <button type="button" className="trophy-line" onClick={() => onShowTrophy(trophy.id)}>
                    <Medal rarity={trophy.rarity} icon={trophy.icon} locked size="small" />
                    <span className="trophy-line__text">
                      <strong>{trophy.name}</strong>
                      <Progress value={trophy.progress / trophy.threshold} tone={trophy.rarity} label={trophy.name} />
                      <small>
                        {progressText(trophy.progress, trophy.threshold)} · {trophy.description}
                      </small>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Derniers trophées">
          {recent.length === 0 ? (
            <p className="is-muted">Aucun trophée pour l’instant.</p>
          ) : (
            <ul className="trophy-list">
              {recent.map((trophy) => (
                <li key={trophy.id}>
                  <button type="button" className="trophy-line" onClick={() => onShowTrophy(trophy.id)}>
                    <Medal rarity={trophy.rarity} icon={trophy.icon} size="small" />
                    <span className="trophy-line__text">
                      <strong>{trophy.name}</strong>
                      <small>
                        {shortDate(trophy.unlockedAt!)} · {trophy.xp} XP
                      </small>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        {rarest.length > 0 && (
          <Panel title="Les plus rares">
            <ul className="rarest">
              {rarest.map((trophy) => (
                <li key={trophy.id}>
                  <button type="button" onClick={() => onShowTrophy(trophy.id)}>
                    <Medal rarity={trophy.rarity} icon={trophy.icon} />
                    <strong>{trophy.name}</strong>
                    <small>{trophy.ownersPercent.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} % des joueurs</small>
                  </button>
                </li>
              ))}
            </ul>
          </Panel>
        )}
      </div>
      <div className="player-stack">
        <Panel
          title="Défis de la semaine"
          aside={
            <button type="button" className="text-button" onClick={onShowChallenges}>
              Tout voir
            </button>
          }
        >
          {!challenges.data ? (
            <p className="is-muted">{challenges.error ?? 'Chargement…'}</p>
          ) : (
            <ul className="challenges challenges--compact">
              {challenges.data.map((challenge) => (
                <ChallengeRow key={challenge.id} challenge={challenge} now={now} compact />
              ))}
            </ul>
          )}
        </Panel>
        <Panel
          title="XP gagnés"
          aside={
            xp.length > 8 && (
              <button type="button" className="text-button" onClick={() => setAllXp((value) => !value)}>
                {allXp ? 'Réduire' : 'Tout l’historique'}
              </button>
            )
          }
        >
          {xp.length === 0 ? (
            <p className="is-muted">{history.error ?? 'Rien pour l’instant.'}</p>
          ) : (
            <ul className="xp-history">
              {(allXp ? xp : xp.slice(0, 8)).map((entry, index) => (
                <li key={`${entry.createdAt}-${index}`}>
                  <Glyph name={XP_KIND[entry.kind]} />
                  <span>{entry.reason}</span>
                  <small>{new Date(entry.createdAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}</small>
                  <strong>{entry.amount > 0 ? '+' : '−'}{Math.abs(entry.amount)}</strong>
                </li>
              ))}
            </ul>
          )}
          <p className="is-muted player-foot">
            Chaque source d’XP ne compte qu’une fois : un trophée, un défi par semaine, une découverte, et l’activité régulière une fois par jour.
          </p>
        </Panel>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Récompenses                                                         */
/* ------------------------------------------------------------------ */

function requirement(item: Cosmetic): string {
  if (item.unlock === 'default') return 'Offert'
  if (item.unlock === 'level') return `Niveau ${item.levelRequired}`
  if (item.unlock === 'trophy') return `Trophée « ${item.trophyName ?? item.trophyRequired} »`
  if (item.unlock === 'event') return 'Récompense d’événement'
  return 'Gaming Hub Store'
}

/**
 * Récompenses gagnées par la progression (niveaux, trophées, événements) et
 * confidentialité. Les objets à acheter sont dans le Gaming Hub Store.
 */
function Rewards({ version, coins, onNotice, onOpenStore }: { version: number; coins: number; onNotice: (message: string) => void; onOpenStore: (section?: string) => void }) {
  const [reload, setReload] = useState(0)
  const items = useRemote(() => trophyService.cosmetics(), [version, reload])
  const settings = useRemote(() => trophyService.settings(), [reload])
  const [busy, setBusy] = useState<string | null>(null)
  const [kind, setKind] = useState<CosmeticKind | 'all'>('all')

  const act = async (key: string, action: () => Promise<unknown>, done?: string) => {
    setBusy(key)
    try {
      await action()
      if (done) onNotice(done)
      setReload((value) => value + 1)
      trophyActions.refresh()
    } catch (failure) {
      onNotice(friendlyError(failure))
    } finally {
      setBusy(null)
    }
  }

  const earned = (items.data ?? []).filter((item) => item.unlock !== 'shop')
  const list = earned.filter((item) => kind === 'all' || item.kind === kind)
  const owned = earned.filter((item) => item.owned).length
  const updateSettings = (visibility: Visibility, global: boolean) => act('settings', () => trophyService.updateSettings(visibility, global), 'Réglages des trophées enregistrés.')

  return (
    <>
      <div className="rewards-head">
        <div className="credits credits--coins">
          <span className="credits__value">
            <GhCoin size="small" /> {formatXp(coins)}
          </span>
          <span className="credits__label">GH Coins disponibles</span>
          <small>Gagnés avec les trophées, les défis et les événements, à dépenser dans le Gaming Hub Store. Ils ne s’achètent pas.</small>
          <span className="credits__actions">
            <Button variant="primary" onClick={() => onOpenStore()}>
              Ouvrir le Gaming Hub Store
            </Button>
            <Button onClick={() => onOpenStore('customize')}>Personnaliser mon profil</Button>
          </span>
        </div>
        <div className="credits">
          <span className="credits__value">
            {owned}
            <small> / {earned.length || '—'}</small>
          </span>
          <span className="credits__label">récompenses de progression</span>
          <small>Offertes par les niveaux, les trophées et les événements. Purement cosmétiques, sans aucun avantage.</small>
        </div>
      </div>
      <div className="player-toolbar">
        <Segmented
          label="Type de récompense"
          value={kind}
          onChange={setKind}
          options={[{ value: 'all', label: 'Toutes' }, ...KIND_ORDER.map((value) => ({ value, label: KIND_LABEL[value] }))]}
        />
      </div>
      {items.error ? (
        <p className="settings__note is-error">{items.error}</p>
      ) : !items.data ? (
        <p className="is-muted">Chargement des récompenses…</p>
      ) : (
        <div className="cosmetics">
          {list.map((item) => {
            return (
              <div key={item.id} className={`cosmetic cosmetic--${item.rarity} ${item.owned ? 'is-owned' : 'is-locked'} ${item.equipped ? 'is-equipped' : ''}`}>
                <CosmeticPreview item={item} />
                <span className="cosmetic__text">
                  <strong>{item.name}</strong>
                  <small>{KIND_SINGULAR[item.kind]}</small>
                  <span className="cosmetic__description">{item.description}</span>
                </span>
                <span className="cosmetic__action">
                  {item.owned ? (
                    item.equipped ? (
                      <Button disabled={busy !== null} onClick={() => void act(item.id, () => trophyService.equip(item.kind, null))}>
                        Retirer
                      </Button>
                    ) : (
                      <Button variant="primary" disabled={busy !== null} onClick={() => void act(item.id, () => trophyService.equip(item.kind, item.id), `${item.name} porté.`)}>
                        Porter
                      </Button>
                    )
                  ) : (
                    <span className="cosmetic__requirement">
                      <Glyph name="lock" /> {requirement(item)}
                    </span>
                  )}
                </span>
              </div>
            )
          })}
        </div>
      )}
      <Panel title="Confidentialité des trophées">
        {settings.data ? (
          <>
            <div className="trophy-setting">
              <span>
                <strong>Qui voit mes trophées, mon niveau et mes récompenses</strong>
                <small>Plafonné par l’accès à votre profil. Un joueur bloqué ne voit jamais rien.</small>
              </span>
              <Segmented
                label="Visibilité des trophées"
                value={settings.data.visibility}
                onChange={(visibility) => void updateSettings(visibility, settings.data!.globalLeaderboard)}
                options={[
                  { value: 'public', label: 'Tout le monde' },
                  { value: 'friends', label: 'Mes amis' },
                  { value: 'private', label: 'Moi seul' },
                ]}
              />
            </div>
            <div className="trophy-setting">
              <span>
                <strong>Apparaître dans le classement général</strong>
                <small>Facultatif. Vos amis vous voient dans leur classement selon le réglage ci-dessus.</small>
              </span>
              <Segmented
                label="Classement général"
                value={settings.data.globalLeaderboard ? 'yes' : 'no'}
                onChange={(value) => void updateSettings(settings.data!.visibility, value === 'yes')}
                options={[
                  { value: 'no', label: 'Non' },
                  { value: 'yes', label: 'Oui' },
                ]}
              />
            </div>
            {settings.data.visibility === 'private' && <p className="is-muted player-foot">En « Moi seul », vous n’apparaissez dans aucun classement.</p>}
          </>
        ) : (
          <p className="is-muted">{settings.error ?? 'Chargement…'}</p>
        )}
      </Panel>
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Classement                                                          */
/* ------------------------------------------------------------------ */

function Leaderboard({ version, onOpenProfile, onCompare, titles }: { version: number; onOpenProfile: (id: string) => void; onCompare: (id: string) => void; titles: Map<string, string> }) {
  const [scope, setScope] = useState<LeaderboardScope>('friends')
  const [period, setPeriod] = useState<LeaderboardPeriod>('week')
  const rows = useRemote<LeaderboardRow[]>(() => trophyService.leaderboard(scope, period), [scope, period, version])
  const list = rows.data ?? []
  const periodLabel = period === 'week' ? 'cette semaine' : period === 'month' ? 'ce mois-ci' : 'au total'
  return (
    <>
      <div className="player-toolbar">
        <Segmented
          label="Classement"
          value={scope}
          onChange={setScope}
          options={[
            { value: 'friends', label: 'Amis' },
            { value: 'global', label: 'Général' },
          ]}
        />
        <Segmented
          label="Période"
          value={period}
          onChange={setPeriod}
          options={[
            { value: 'week', label: 'Semaine' },
            { value: 'month', label: 'Mois' },
            { value: 'all', label: 'Depuis toujours' },
          ]}
        />
      </div>
      <section className="perf-card leaderboard">
        {rows.error ? (
          <p className="settings__note is-error">{rows.error}</p>
        ) : !rows.data ? (
          <p className="is-muted">Chargement du classement…</p>
        ) : list.length <= 1 ? (
          <p className="is-muted">
            {scope === 'friends'
              ? 'Ajoutez des amis (qui partagent leurs trophées) pour vous mesurer à eux.'
              : 'Personne d’autre n’a encore rejoint le classement général. Il est facultatif : chacun choisit d’y apparaître dans Récompenses › Confidentialité.'}
          </p>
        ) : null}
        {list.length > 0 && (
          <ol className="leaderboard__list">
            <li className="leaderboard__header" aria-hidden>
              <span>#</span>
              <span>Joueur</span>
              <span>Niveau</span>
              <span>XP {periodLabel}</span>
              <span>Trophées</span>
              <span>Complétion</span>
              <span>Défis</span>
              <span />
            </li>
            {list.map((row, index) => (
              <li key={row.userId} className={`leaderboard__row ${row.isMe ? 'is-me' : ''} ${index < 3 ? `is-top is-top-${index + 1}` : ''}`} style={{ '--i': index } as React.CSSProperties}>
                <span className="leaderboard__rank">{index + 1}</span>
                <button type="button" className="leaderboard__player" onClick={() => onOpenProfile(row.userId)}>
                  <FramedAvatar url={row.avatarUrl} name={row.username} loadout={row.loadout} size="small" />
                  <span className="leaderboard__name">
                    <strong>
                      {row.username} <PlayerBadge id={row.loadout.badge} />
                    </strong>
                    {titleOf(row.loadout, titles) && <small>{titleOf(row.loadout, titles)}</small>}
                  </span>
                </button>
                <LevelBadge level={row.level} icon={row.loadout.icon} size="small" />
                <span className="leaderboard__xp">{formatXp(row.periodXp)}</span>
                <span className="leaderboard__trophies">
                  {row.trophies}
                  {row.platinum > 0 && (
                    <span title="Platine">
                      <Medal rarity="platinum" icon="diamond" size="small" /> {row.platinum}
                    </span>
                  )}
                  {row.gold > 0 && (
                    <span title="Or">
                      <Medal rarity="gold" icon="trophy" size="small" /> {row.gold}
                    </span>
                  )}
                </span>
                <span>{row.completion} %</span>
                <span>{row.challenges}</span>
                <span>
                  {!row.isMe && (
                    <button type="button" className="text-button" onClick={() => onCompare(row.userId)}>
                      Comparer
                    </button>
                  )}
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>
      <p className="is-muted player-foot">Classé par XP gagnée sur la période, puis par XP totale. Seuls les joueurs qui vous montrent leurs trophées apparaissent.</p>
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

/** Trophées Gaming Hub du joueur connecté : niveau, collection, défis, récompenses, classements. */
export function TrophiesPage({ section, onSectionChange, focus, onOpenProfile, onCompare, onNotice, onOpenFriends, onFocusTrophy, onOpenStore }: Props) {
  const friends = useFriends()
  const trophies = useTrophies()
  const catalog = useRemote(() => (friends.userId ? trophyService.catalog() : Promise.resolve([] as Trophy[])), [friends.userId, trophies.version])
  const names = useRemote(() => (friends.userId ? trophyService.cosmetics() : Promise.resolve([] as Cosmetic[])), [friends.userId])
  const titles = useMemo(() => new Map((names.data ?? []).filter((item) => item.kind === 'title').map((item) => [item.id, item.name])), [names.data])
  useEffect(() => {
    if (friends.userId) trophyActions.refresh()
  }, [friends.userId])

  if (!friends.configured || (friends.ready && !friends.userId))
    return (
      <div className="page player trophies">
        <div className="player-main player-main--alone">
          <section className="perf-card trophy-empty">
            <Medal rarity="gold" icon="trophy" size="hero" locked />
            <h1 className="page__title">Trophées Gaming Hub</h1>
            <p className="is-muted">
              {friends.configured
                ? 'Connectez-vous à votre compte Gaming Hub pour gagner des trophées, relever les défis de la semaine et vous mesurer à vos amis. Tout est enregistré sur votre compte.'
                : 'Le service en ligne du Gaming Hub n’est pas configuré dans cette version.'}
            </p>
            {friends.configured && (
              <Button variant="primary" onClick={onOpenFriends}>
                Se connecter
              </Button>
            )}
          </section>
        </div>
      </div>
    )

  const profile = trophies.profile
  const list = catalog.data ?? []
  const showTrophy = (id: string) => {
    onFocusTrophy(id)
    onSectionChange('trophies')
  }

  let body
  if (trophies.unavailable) body = <p className="settings__note is-error">Les trophées ne sont pas encore disponibles : le service en ligne du Hub doit être mis à jour.</p>
  else if (catalog.error) body = <p className="settings__note is-error">{catalog.error}</p>
  else if (!profile || !catalog.data) body = <p className="is-muted">Chargement de vos trophées…</p>
  else if (section === 'overview') body = <Overview catalog={list} version={trophies.version} onShowTrophy={showTrophy} onShowChallenges={() => onSectionChange('challenges')} />
  else if (section === 'trophies') body = <Collection key={focus ?? ''} catalog={list} focus={focus} />
  else if (section === 'challenges') body = <Challenges version={trophies.version} />
  else if (section === 'rewards') body = <Rewards version={trophies.version} coins={trophies.coins ?? profile.coins ?? 0} onNotice={onNotice} onOpenStore={onOpenStore} />
  else body = <Leaderboard version={trophies.version} onOpenProfile={onOpenProfile} onCompare={onCompare} titles={titles} />

  return (
    <div className="page player trophies">
      <div className="player-main player-main--alone">
        {profile ? (
          <TrophyHero
            profile={profile}
            title={titleOf(profile.loadout, titles)}
            aside={
              <button type="button" className="trophy-stat trophy-stat--coins" onClick={() => onOpenStore()} title="Ouvrir le Gaming Hub Store">
                <span className="trophy-stat__value">
                  <GhCoin size="small" /> {formatXp(trophies.coins ?? profile.coins ?? 0)}
                </span>
                <span className="trophy-stat__label">GH Coins</span>
              </button>
            }
          />
        ) : (
          <section className="trophy-hero trophy-hero--loading" />
        )}
        <nav className="player-nav trophies__nav" aria-label="Sections des trophées">
          {TROPHY_SECTIONS.map((item) => (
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
          {body}
        </div>
      </div>
    </div>
  )
}
