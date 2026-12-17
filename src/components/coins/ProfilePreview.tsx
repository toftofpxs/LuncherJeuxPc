/**
 * Carte de profil telle que les autres joueurs la verront : bannière, thème,
 * fond, avatar (illustré ou photo) encadré et son effet, pseudo et badge,
 * titre, niveau, couleur et trophées mis en avant. Sert d'aperçu en direct
 * dans l'éditeur et d'essayage dans la boutique.
 */
import type { CSSProperties } from 'react'
import type { Loadout, Trophy } from '../../services/trophyService'
import { FramedAvatar, LevelBadge, Medal, PlayerBadge } from '../trophies/TrophyArt'
import { PROFILE_COLORS } from '../trophies/trophyLook'
import { THEMES, themeStyle } from './coinLook'

export function ProfilePreview({
  username,
  avatarUrl,
  bannerUrl,
  level,
  loadout,
  titleName,
  featured,
  className = '',
}: {
  username: string
  avatarUrl: string | null
  /** Bannière envoyée par le joueur, montrée quand aucune bannière de la boutique n'est portée. */
  bannerUrl: string | null
  level: number
  loadout: Loadout
  titleName: string | null
  featured: Trophy[]
  className?: string
}) {
  const accent = (loadout.color && PROFILE_COLORS[loadout.color]) || (loadout.theme && THEMES[loadout.theme]?.accent) || null
  const style = {
    ...themeStyle(loadout.theme),
    ...(accent ? { '--accent': accent, '--trophy-accent': accent } : {}),
  } as CSSProperties
  return (
    <div className={`pcard ${loadout.theme ? 'ptheme' : ''} ${className}`} style={style}>
      <div
        className={`pcard__banner ${loadout.banner ? `gh-banner gh-banner--${loadout.banner}` : ''}`}
        style={!loadout.banner && bannerUrl ? { backgroundImage: `url("${bannerUrl}")` } : undefined}
      />
      <div className={`pcard__body ${loadout.theme ? 'ptheme-surface' : ''}`}>
        {loadout.background && <span className={`pcard__pattern bg--${loadout.background}`} aria-hidden />}
        <span className="pcard__avatar">
          <FramedAvatar url={avatarUrl} name={username} loadout={loadout} size="large" />
        </span>
        <div className="pcard__identity">
          <strong className="pcard__name">
            {username}
            <PlayerBadge id={loadout.badge} />
          </strong>
          {titleName ? <span className="pcard__title">{titleName}</span> : <span className="pcard__title is-empty">Sans titre</span>}
        </div>
        <LevelBadge level={level} icon={loadout.icon} size="medium" />
        <ul className="pcard__featured" aria-label="Trophées mis en avant">
          {featured.length === 0 ? (
            <li className="pcard__featured-empty">Aucun trophée mis en avant</li>
          ) : (
            featured.map((trophy) => (
              <li key={trophy.id} title={trophy.name}>
                <Medal rarity={trophy.rarity} icon={trophy.icon} size="small" />
                <span>{trophy.name}</span>
              </li>
            ))
          )}
        </ul>
      </div>
    </div>
  )
}
