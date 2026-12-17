import { useEffect, useState, type ReactNode } from 'react'
import {
  formatXp,
  levelProgress,
  ownersText,
  progressText,
  RARITIES,
  RARITY_LABEL,
  TROPHY_COINS,
  type Rarity,
  type Trophy,
  type TrophyProfile,
} from '../../services/trophyService'
import { FramedAvatar, LevelBadge, Medal, PlayerBadge } from './TrophyArt'
import { accentStyle, shortDate } from './trophyLook'

type VisibleProfile = Extract<TrophyProfile, { visible: true }>


/** Barre de progression ; elle se remplit à l'apparition. */
export function Progress({ value, tone, label }: { value: number; tone?: Rarity | 'accent' | 'done'; label?: string }) {
  const [shown, setShown] = useState(0)
  useEffect(() => {
    const frame = requestAnimationFrame(() => setShown(Math.min(1, Math.max(0, value))))
    return () => cancelAnimationFrame(frame)
  }, [value])
  return (
    <span className={`tprogress tprogress--${tone ?? 'accent'}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)} aria-label={label}>
      <span className="tprogress__fill" style={{ transform: `scaleX(${shown})` }} />
    </span>
  )
}

/** Niveau, XP et progression vers le niveau suivant. */
export function XpMeter({ profile }: { profile: VisibleProfile }) {
  const into = profile.xp - profile.levelFloor
  const span = profile.nextFloor - profile.levelFloor
  return (
    <div className="xp-meter">
      <div className="xp-meter__head">
        <span>
          Niveau <strong>{profile.level}</strong>
        </span>
        <span className="xp-meter__numbers">
          {formatXp(into)} / {formatXp(span)} XP
        </span>
      </div>
      <Progress value={levelProgress(profile)} label="Progression vers le niveau suivant" />
      <span className="xp-meter__foot">
        {formatXp(profile.nextFloor - profile.xp)} XP avant le niveau {profile.level + 1} · {formatXp(profile.xp)} XP au total
      </span>
    </div>
  )
}

/** Compte de trophées par rareté. */
export function RarityCounts({ counts }: { counts: Record<Rarity, number> }) {
  return (
    <ul className="rarity-counts">
      {RARITIES.map((rarity) => (
        <li key={rarity} title={RARITY_LABEL[rarity]}>
          <Medal rarity={rarity} icon="trophy" size="small" locked={!counts[rarity]} />
          <span className="rarity-counts__value">{counts[rarity]}</span>
        </li>
      ))}
    </ul>
  )
}

/**
 * En-tête d'un profil de trophées : avatar encadré, pseudo et badge, titre,
 * niveau, XP, compteurs. Le fond et la couleur portés l'habillent.
 */
export function TrophyHero({ profile, title, aside, children }: { profile: VisibleProfile; title: string | null; aside?: ReactNode; children?: ReactNode }) {
  return (
    <section className={`trophy-hero ${profile.loadout.background ? `bg--${profile.loadout.background}` : ''}`} style={accentStyle(profile.loadout)}>
      <div className="trophy-hero__identity">
        <FramedAvatar url={profile.avatarUrl} name={profile.username} loadout={profile.loadout} size="large" />
        <div className="trophy-hero__text">
          <h1 className="trophy-hero__name">
            <span>{profile.username}</span>
            <PlayerBadge id={profile.loadout.badge} />
          </h1>
          {title && <p className="trophy-hero__title">{title}</p>}
          <XpMeter profile={profile} />
        </div>
        <LevelBadge level={profile.level} icon={profile.loadout.icon} size="large" />
      </div>
      <div className="trophy-hero__stats">
        <div className="trophy-stat">
          <span className="trophy-stat__value">
            {profile.trophies}
            <small> / {profile.total}</small>
          </span>
          <span className="trophy-stat__label">Trophées</span>
        </div>
        <div className="trophy-stat">
          <span className="trophy-stat__value">{profile.completion} %</span>
          <span className="trophy-stat__label">Complétion</span>
        </div>
        <div className="trophy-stat">
          <span className="trophy-stat__value">{profile.challenges}</span>
          <span className="trophy-stat__label">Défis réussis</span>
        </div>
        {aside}
        <RarityCounts counts={profile.byRarity} />
      </div>
      {children}
    </section>
  )
}

/** Carte d'un trophée (grille de la collection). */
export function TrophyCard({ trophy, selected, onSelect, unlockedAt }: { trophy: Trophy; selected?: boolean; onSelect?: () => void; unlockedAt?: string | null }) {
  const at = unlockedAt === undefined ? trophy.unlockedAt : unlockedAt
  const locked = !at
  return (
    <button
      type="button"
      className={`trophy-card trophy-card--${trophy.rarity} ${locked ? 'is-locked' : ''} ${selected ? 'is-selected' : ''}`}
      data-trophy={trophy.id}
      aria-pressed={selected}
      onClick={onSelect}
    >
      <Medal rarity={trophy.rarity} icon={trophy.icon} locked={locked} />
      <span className="trophy-card__text">
        <strong>{trophy.name}</strong>
        <span className="trophy-card__description">{trophy.description}</span>
        {locked && !trophy.hidden && trophy.threshold > 1 && unlockedAt === undefined ? (
          <span className="trophy-card__progress">
            <Progress value={trophy.progress / trophy.threshold} tone={trophy.rarity} label={`Progression de ${trophy.name}`} />
            <small>{progressText(trophy.progress, trophy.threshold)}</small>
          </span>
        ) : (
          <span className="trophy-card__meta">
            <span className={`rarity-tag rarity-tag--${trophy.rarity}`}>{RARITY_LABEL[trophy.rarity]}</span>
            {at ? <span>{shortDate(at)}</span> : <span>{trophy.xp} XP</span>}
          </span>
        )}
      </span>
    </button>
  )
}

/** Détail d'un trophée (panneau latéral). */
export function TrophyDetail({ trophy, unlockedAt }: { trophy: Trophy; unlockedAt?: string | null }) {
  const at = unlockedAt === undefined ? trophy.unlockedAt : unlockedAt
  return (
    <aside className={`trophy-detail trophy-detail--${trophy.rarity}`} key={trophy.id}>
      <Medal rarity={trophy.rarity} icon={trophy.icon} locked={!at} size="hero" className={at ? 'is-shining' : ''} />
      <span className={`rarity-tag rarity-tag--${trophy.rarity}`}>{RARITY_LABEL[trophy.rarity]}</span>
      <h2 className="trophy-detail__name">{trophy.name}</h2>
      <p className="trophy-detail__description">{trophy.description}</p>
      <dl className="trophy-detail__facts">
        <div>
          <dt>Récompense</dt>
          <dd>
            {trophy.xp} XP · {TROPHY_COINS[trophy.rarity]} GH Coins
          </dd>
        </div>
        <div>
          <dt>Rareté</dt>
          <dd>{ownersText(trophy.ownersPercent)}</dd>
        </div>
        <div>
          <dt>{at ? 'Obtenu le' : 'Progression'}</dt>
          <dd>{at ? shortDate(at) : trophy.hidden ? 'Secret' : progressText(trophy.progress, trophy.threshold)}</dd>
        </div>
      </dl>
      {!at && !trophy.hidden && <Progress value={trophy.progress / trophy.threshold} tone={trophy.rarity} label="Progression" />}
    </aside>
  )
}

export function Panel({ title, aside, children, className = '' }: { title: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`perf-card trophy-panel ${className}`}>
      <header className="trophy-panel__head">
        <h2 className="center__subtitle">{title}</h2>
        {aside}
      </header>
      {children}
    </section>
  )
}
