/**
 * Visuels des trophées et des récompenses, dessinés ici (aucune image) :
 * - une silhouette de médaille par rareté (bronze : pièce, argent : hexagone,
 *   or : écu, platine : diamant taillé), reconnaissable même verrouillée ;
 * - un glyphe par trophée (`icon` du catalogue ; inconnu : coupe) ;
 * - badge de niveau, avatar encadré et ses effets, aperçus des récompenses.
 */
import { useId, type ReactNode } from 'react'
import type { Cosmetic, CosmeticKind, Loadout, Rarity } from '../../services/trophyService'
import { AvatarArt } from '../coins/CoinArt'
import { themeStyle } from '../coins/coinLook'
import { PlayerAvatar } from '../friends/PlayerAvatar'
import { PROFILE_COLORS } from './trophyLook'
import { useHubStatus } from '../../services/hubStatusService'

/* ------------------------------------------------------------------ */
/* Glyphes (grille 24, trait)                                          */
/* ------------------------------------------------------------------ */

const GLYPHS: Record<string, ReactNode> = {
  trophy: <path d="M8 20h8M12 16v4M7 4h10v5a5 5 0 0 1-10 0V4ZM7 6H4.5a2.5 2.5 0 0 0 2.6 3.6M17 6h2.5a2.5 2.5 0 0 1-2.6 3.6" />,
  door: <path d="M6 20V4h9l3 2v14M3 20h18M12 12.5v.5M15 4v16" />,
  play: <path d="M8 5.5v13l10.5-6.5L8 5.5Z" />,
  stack: <path d="M4 8h16v11H4zM6 5h12M8 2.5h8" />,
  card: <path d="M3 6h18v12H3zM7 10.5a1.8 1.8 0 1 0 3.6 0 1.8 1.8 0 0 0-3.6 0M6 15.5c.6-1.4 1.7-2 2.8-2s2.2.6 2.8 2M14 10h4M14 13.5h3" />,
  brush: <path d="M14.5 4.5 19.5 9.5 11 18l-5-5 8.5-8.5ZM6 13c-2 0-3 1.6-3 3.2 0 1.2-.4 2.3-1 2.8 2.8.3 5.6-.4 6.4-2.6" />,
  compass: <path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM15.5 8.5l-2 5-5 2 2-5 5-2Z" />,
  handshake: <path d="m3 11 3.5-4 4 1.5L13 7l4.5 1.5L21 12M6.5 7 9 14.5l2 1.5M17.5 8.5 15 15l-2 1.5-2-1.5M9 14.5l2 1.5M13 16.5l1.5 1" />,
  group: <path d="M8.5 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM3 19c.6-3 2.8-4.8 5.5-4.8S13.4 16 14 19M15.5 5.3a3 3 0 0 1 0 5.4M17 14.4c2 .5 3.4 2.1 3.9 4.6" />,
  flag: <path d="M5 21V4M5 4h11l-2 4 2 4H5" />,
  bubble: <path d="M4 5h16v10H9l-5 4V5ZM8 9.5h8M8 12h5" />,
  chorus: <path d="M3 6h11v7H7l-4 3V6ZM10 16h7l4 3V9h-4" />,
  crowd: <path d="M12 9a2.6 2.6 0 1 0 0-5.2A2.6 2.6 0 0 0 12 9ZM5.5 11a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4ZM18.5 11a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4ZM7.5 19c.5-3.2 2.2-5 4.5-5s4 1.8 4.5 5M2 17.5c.4-2 1.6-3.3 3.3-3.4M22 17.5c-.4-2-1.6-3.3-3.3-3.4" />,
  megaphone: <path d="M3 10v4h3l8 5V5L6 10H3ZM18 9a4 4 0 0 1 0 6M6 14l1.5 5h2.5l-1-4.4" />,
  calendar: <path d="M4 6h16v14H4zM4 10h16M8 3.5v4M16 3.5v4M8.5 14l2 2 4-4" />,
  dice: <path d="M4 4h16v16H4zM8.5 8.5h.01M15.5 8.5h.01M12 12h.01M8.5 15.5h.01M15.5 15.5h.01" />,
  hourglass: <path d="M6 3h12M6 21h12M7 3c0 5 5 6 5 9s-5 4-5 9M17 3c0 5-5 6-5 9s5 4 5 9M9.5 18h5" />,
  runner: <path d="M14 5.5a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6ZM5 12l3.5-3 4 .5 2.5 3.5 3.5 1M10 9.5l-1.5 5 3.5 2.5-1 4.5M8.5 14.5 6 19.5H3" />,
  moon: <path d="M19 14.5A8 8 0 0 1 9.5 5a8 8 0 1 0 9.5 9.5ZM17 3.5v3M15.5 5h3" />,
  heart: <path d="M12 20s-7.5-4.4-7.5-10A4.3 4.3 0 0 1 12 7.4 4.3 4.3 0 0 1 19.5 10c0 5.6-7.5 10-7.5 10Z" />,
  infinity: <path d="M12 12c-2-2.8-3.6-4-5.4-4a4 4 0 0 0 0 8c1.8 0 3.4-1.2 5.4-4Zm0 0c2 2.8 3.6 4 5.4 4a4 4 0 0 0 0-8c-1.8 0-3.4 1.2-5.4 4Z" />,
  vault: <path d="M4 4h16v15H4zM12 8.5a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM12 8.5V7M15 11.5h1.5M6 19v2M18 19v2" />,
  target: <path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 7.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9ZM12 11.2a.8.8 0 1 0 0 1.6.8.8 0 0 0 0-1.6" />,
  check: <path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM7.5 12.5l3 3 6-6.5" />,
  chevrons: <path d="m6 13 6-5 6 5M6 19l6-5 6 5M6 7l6-5 6 5" />,
  crosshair: <path d="M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16ZM12 1.5v5M12 17.5v5M1.5 12h5M17.5 12h5" />,
  wings: <path d="M12 8v11M12 9C9 5 5 4 2 5c1 4 4 7 10 8M12 9c3-4 7-5 10-4-1 4-4 7-10 8M9 19h6" />,
  crown: <path d="M4 18h16M4 18 3 7l5 4 4-6 4 6 5-4-1 11M12 14.5h.01" />,
  diamond: <path d="M7 4h10l4 5-9 11L3 9l4-5ZM3 9h18M9.5 4 8 9l4 11 4-11-1.5-5" />,
  secret: <path d="M9 9.2a3 3 0 1 1 4.3 2.7c-.8.4-1.3 1-1.3 1.9v.7M12 17.5h.01" />,
  sparkle: <path d="M12 3c.5 4.5 2.5 6.5 7 7-4.5.5-6.5 2.5-7 7-.5-4.5-2.5-6.5-7-7 4.5-.5 6.5-2.5 7-7ZM19 16c.2 1.6.9 2.3 2.5 2.5-1.6.2-2.3.9-2.5 2.5-.2-1.6-.9-2.3-2.5-2.5 1.6-.2 2.3-.9 2.5-2.5Z" />,
  pad: <path d="M7 8h10a4 4 0 0 1 4 4.5l-.6 4a2.4 2.4 0 0 1-4.2 1.1L14.5 16h-5l-1.7 1.6a2.4 2.4 0 0 1-4.2-1.1l-.6-4A4 4 0 0 1 7 8ZM8 11v3M6.5 12.5h3M15.5 11.5h.01M17 13.5h.01" />,
  star: <path d="m12 3 2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.4 6.7 19.4l1.2-6L3.4 9.3l6-.7L12 3Z" />,
  bolt: <path d="M13 2 5 13.5h6L10 22l8.5-12H12.5L13 2Z" />,
  skull: <path d="M12 3c-4.4 0-7.5 3-7.5 7 0 2.4 1 4 2.5 5v3h10v-3c1.5-1 2.5-2.6 2.5-5 0-4-3.1-7-7.5-7ZM9 11.5h.01M15 11.5h.01M10 21v-3M14 21v-3" />,
  shield: <path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.2 7.5 9.5 4.3-1.3 7.5-4.9 7.5-9.5V6L12 3Z" />,
  lock: <path d="M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3" />,
  clock: <path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 7.5V12l3 2" />,
  coin: <path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 6.5a5.5 5.5 0 1 0 5.2 3.7M10.8 10l3 2-3 2v-4ZM17.3 6.8h.01" />,
  chip: <path d="M7 7h10v10H7zM10 10h4v4h-4zM9.5 3.5V7M14.5 3.5V7M9.5 17v3.5M14.5 17v3.5M3.5 9.5H7M3.5 14.5H7M17 9.5h3.5M17 14.5h3.5" />,
  planet: <path d="M12 6.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11ZM6.6 10.5C3.3 12 1.8 13.6 2.4 14.8c.9 1.7 6.4.5 12.2-2.7 5.8-3.2 9.6-7.3 8.6-9-.5-1-2.5-1-5.2-.2" />,
  snowflake: <path d="M12 2.5v19M3.8 7.2l16.4 9.6M3.8 16.8l16.4-9.6M9.5 4l2.5 2 2.5-2M9.5 20l2.5-2 2.5 2M4.5 10.6l3.2-.6-1-3M19.5 13.4l-3.2.6 1 3M4.5 13.4l3.2.6-1 3M19.5 10.6l-3.2-.6 1-3" />,
  bat: <path d="M12 9c-1 0-1.5-1.5-1.5-1.5L9.8 9C7 7.5 4 8 2 10.5c2 0 3 1 3.2 2.6 1.5-1 3-.8 3.8.6.8-1 2-1.4 3-1.4s2.2.4 3 1.4c.8-1.4 2.3-1.6 3.8-.6.2-1.6 1.2-2.6 3.2-2.6-2-2.5-5-3-7.8-1.5L13.5 7.5S13 9 12 9Z" />,
}

export function Glyph({ name, className }: { name: string; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {GLYPHS[name] ?? GLYPHS.trophy}
    </svg>
  )
}

/* ------------------------------------------------------------------ */
/* Médailles                                                           */
/* ------------------------------------------------------------------ */

const SHAPES: Record<Rarity, string> = {
  bronze: 'M32 4a28 28 0 1 1 0 56 28 28 0 0 1 0-56Z',
  silver: 'M32 3.5 57 18v28L32 60.5 7 46V18L32 3.5Z',
  gold: 'M32 3 56 11v20c0 15-10 25-24 30C18 56 8 46 8 31V11l24-8Z',
  platinum: 'M32 2 60 24 32 62 4 24 32 2Z',
  legendary: 'M32 2 41 11.5 54.5 9.5 52.5 23 62 32 52.5 41 54.5 54.5 41 52.5 32 62 23 52.5 9.5 54.5 11.5 41 2 32 11.5 23 9.5 9.5 23 11.5Z',
}

/** Liseré intérieur, qui donne l'épaisseur du métal. */
const INNER: Record<Rarity, string> = {
  bronze: 'M32 10a22 22 0 1 1 0 44 22 22 0 0 1 0-44Z',
  silver: 'M32 10.5 51 21.5v21L32 53.5 13 42.5v-21L32 10.5Z',
  gold: 'M32 9.5 50 15.5v15.3c0 11.2-7.4 18.9-18 23-10.6-4.1-18-11.8-18-23V15.5l18-6Z',
  platinum: 'M32 9 53 25 32 54 11 25 32 9Z',
  legendary: 'M32 10.5 38.8 17.6 48.5 15.5 46.4 25.2 53.5 32 46.4 38.8 48.5 48.5 38.8 46.4 32 53.5 25.2 46.4 15.5 48.5 17.6 38.8 10.5 32 17.6 25.2 15.5 15.5 25.2 17.6Z',
}

const METAL: Record<Rarity, [string, string, string]> = {
  bronze: ['#e5a676', '#a8653a', '#5c3218'],
  silver: ['#f2f5f8', '#a9b4c0', '#525c68'],
  gold: ['#fbe3a0', '#d6a23c', '#7a5212'],
  platinum: ['#f4fbff', '#a9dcec', '#4a7a8c'],
  legendary: ['#fff0b8', '#ff9d2e', '#8a2d0c'],
}

/**
 * Médaille d'un trophée. Verrouillée : silhouette mate, glyphe à peine
 * visible (secret : point d'interrogation), pour donner envie sans tout dire.
 */
export function Medal({
  rarity,
  icon,
  locked = false,
  size = 'medium',
  className = '',
}: {
  rarity: Rarity
  icon: string
  locked?: boolean
  size?: 'small' | 'medium' | 'large' | 'hero'
  className?: string
}) {
  const id = useId().replace(/:/g, '')
  const [light, mid, dark] = METAL[rarity]
  return (
    <span className={`medal medal--${size} medal--${rarity} ${locked ? 'is-locked' : ''} ${className}`}>
      <svg viewBox="0 0 64 64" aria-hidden>
        <defs>
          <linearGradient id={`m${id}`} x1="0.15" y1="0" x2="0.85" y2="1">
            <stop offset="0" stopColor={light} />
            <stop offset="0.55" stopColor={mid} />
            <stop offset="1" stopColor={dark} />
          </linearGradient>
        </defs>
        <path className="medal__body" d={SHAPES[rarity]} fill={locked ? 'currentColor' : `url(#m${id})`} />
        <path className="medal__inner" d={INNER[rarity]} fill="none" stroke={locked ? 'currentColor' : dark} strokeOpacity={locked ? 0.35 : 0.45} strokeWidth={1.4} />
        {rarity === 'platinum' && !locked && <path d="M4 24h56M20 12l-4 12 16 38 16-38-4-12" fill="none" stroke={light} strokeOpacity={0.55} strokeWidth={0.9} />}
        {rarity === 'legendary' && !locked && <circle cx="32" cy="32" r="15.5" fill="none" stroke={light} strokeOpacity={0.6} strokeWidth={0.9} />}
      </svg>
      <span className="medal__glyph">
        <Glyph name={icon} />
      </span>
    </span>
  )
}

/* ------------------------------------------------------------------ */
/* Niveau                                                              */
/* ------------------------------------------------------------------ */

const LEVEL_ICON: Record<string, string> = { icon_skull: 'skull', icon_crown: 'crown' }

/** Badge de niveau (hexagone), avec l'icône de niveau portée. */
export function LevelBadge({ level, icon, size = 'medium' }: { level: number; icon?: string | null; size?: 'small' | 'medium' | 'large' }) {
  const glyph = icon ? LEVEL_ICON[icon] : undefined
  const tier = level >= 50 ? 'platinum' : level >= 25 ? 'gold' : level >= 10 ? 'silver' : 'bronze'
  return (
    <span className={`level-badge level-badge--${size} level-badge--${tier}`} title={`Niveau ${level}`}>
      {glyph && (
        <span className="level-badge__icon">
          <Glyph name={glyph} />
        </span>
      )}
      <span className="level-badge__value">{level}</span>
    </span>
  )
}

/* ------------------------------------------------------------------ */
/* Cosmétiques                                                         */
/* ------------------------------------------------------------------ */

const BADGE_GLYPHS: Record<string, string> = {
  badge_pioneer: 'flag',
  badge_social: 'chorus',
  badge_collector: 'vault',
  badge_marathon: 'runner',
  badge_pad: 'pad',
  badge_star: 'star',
  badge_bolt: 'bolt',
  badge_chip: 'chip',
  badge_planet: 'planet',
  badge_flag: 'flag',
  badge_snowflake: 'snowflake',
  badge_bat: 'bat',
  badge_gem: 'diamond',
}

/** Petit badge à côté du pseudo. */
export function PlayerBadge({ id }: { id: string | null | undefined }) {
  // Badges créés depuis la console : symbole et couleur publiés avec l'objet.
  const { art } = useHubStatus()
  if (!id) return null
  const custom = BADGE_GLYPHS[id] ? undefined : art[id]
  const color = custom?.color && /^#[0-9a-f]{6}$/i.test(custom.color) ? custom.color : undefined
  return (
    <span className={`player-badge player-badge--${id}`} aria-label="Badge" style={color ? { background: color } : undefined}>
      <Glyph name={BADGE_GLYPHS[id] ?? (custom?.glyph && custom.glyph in GLYPHS ? custom.glyph : 'star')} />
    </span>
  )
}

/** Avatar avec le cadre et l'effet portés ; l'avatar illustré porté remplace la photo. */
export function FramedAvatar({
  url,
  name,
  loadout,
  size = 'medium',
  status,
}: {
  url: string | null
  name: string
  loadout?: Loadout
  size?: 'small' | 'medium' | 'large'
  status?: Parameters<typeof PlayerAvatar>[0]['status']
}) {
  return (
    <span className={`framed framed--${size} ${loadout?.frame ? `frame--${loadout.frame}` : ''} ${loadout?.effect ? `fx--${loadout.effect}` : ''}`}>
      {loadout?.avatar ? <AvatarArt id={loadout.avatar} size={size} /> : <PlayerAvatar url={url} name={name} size={size} status={status} />}
    </span>
  )
}


/** Aperçu d'une récompense dans la boutique et la collection. */
export function CosmeticPreview({ item }: { item: Pick<Cosmetic, 'id' | 'kind' | 'name' | 'rarity'> }) {
  const kind: CosmeticKind = item.kind
  return (
    <span className={`cosmetic-preview cosmetic-preview--${kind}`}>
      {kind === 'frame' || kind === 'effect' ? (
        <span className={`framed framed--medium ${kind === 'frame' ? `frame--${item.id}` : `fx--${item.id}`}`}>
          <span className="avatar avatar--medium cosmetic-preview__avatar" />
        </span>
      ) : kind === 'badge' ? (
        <PlayerBadge id={item.id} />
      ) : kind === 'background' ? (
        <span className={`cosmetic-preview__swatch bg--${item.id}`} />
      ) : kind === 'color' ? (
        <span className="cosmetic-preview__color" style={{ background: PROFILE_COLORS[item.id] ?? 'rgba(var(--ink), 0.4)' }} />
      ) : kind === 'title' ? (
        <span className="cosmetic-preview__title">« {item.name} »</span>
      ) : kind === 'banner' ? (
        <span className={`cosmetic-preview__swatch gh-banner gh-banner--${item.id}`} />
      ) : kind === 'avatar' ? (
        <AvatarArt id={item.id} size="medium" />
      ) : kind === 'theme' ? (
        <span className="cosmetic-preview__theme ptheme-surface" style={themeStyle(item.id)}>
          <span />
          <span />
          <span />
        </span>
      ) : (
        <LevelBadge level={12} icon={item.id} />
      )}
    </span>
  )
}
