/**
 * Identité des GH Coins et illustrations des objets du Gaming Hub Store,
 * dessinées ici (aucune image) :
 * - la pièce : tranche crénelée, avers frappé du symbole Gaming Hub (anneau
 *   ouvert, disque, triangle de lecture et point) ;
 * - les avatars illustrés, qui remplacent la photo quand ils sont portés.
 */
import { useId, type ReactNode } from 'react'
import { formatCoins } from '../../services/coinService'
import './cosmetics.css'

/** Pièce GH Coin. `spin` : retournement unique à l'apparition (gain). */
export function GhCoin({ size = 'medium', spin = false, className = '' }: { size?: 'tiny' | 'small' | 'medium' | 'large' | 'hero'; spin?: boolean; className?: string }) {
  const id = useId().replace(/:/g, '')
  return (
    <span className={`ghc ghc--${size} ${spin ? 'is-spinning' : ''} ${className}`} aria-hidden>
      <svg viewBox="0 0 64 64">
        <defs>
          <linearGradient id={`r${id}`} x1="0.1" y1="0" x2="0.9" y2="1">
            <stop offset="0" stopColor="#fff1bf" />
            <stop offset="0.45" stopColor="#f2b53f" />
            <stop offset="1" stopColor="#9c5a0b" />
          </linearGradient>
          <linearGradient id={`f${id}`} x1="0.2" y1="0" x2="0.8" y2="1">
            <stop offset="0" stopColor="#ffe08a" />
            <stop offset="0.6" stopColor="#efab2c" />
            <stop offset="1" stopColor="#c47d14" />
          </linearGradient>
        </defs>
        <circle cx="32" cy="32" r="30" fill={`url(#r${id})`} />
        <circle cx="32" cy="32" r="28.3" fill="none" stroke="#8a4f08" strokeOpacity="0.45" strokeWidth="1.6" strokeDasharray="1.6 2.1" />
        <circle cx="32" cy="32" r="25" fill={`url(#f${id})`} stroke="#fff3c9" strokeOpacity="0.55" strokeWidth="0.8" />
        {/* Symbole Gaming Hub, en creux */}
        <g className="ghc__emblem">
          <circle cx="32" cy="32" r="14.5" fill="none" stroke="#8d520a" strokeWidth="3.6" strokeLinecap="round" strokeDasharray="73.5 17.6" transform="rotate(-60 32 32)" />
          <circle cx="32" cy="32" r="8.4" fill="#8d520a" />
          <path d="M29.8 27.9 36.4 32 29.8 36.1Z" fill="#ffd56e" stroke="#ffd56e" strokeWidth="1.3" strokeLinejoin="round" />
          <circle cx="44.6" cy="19.8" r="2.2" fill="#8d520a" />
        </g>
        <ellipse className="ghc__shine" cx="24" cy="18" rx="11" ry="5.5" fill="#fff" opacity="0.28" transform="rotate(-28 24 18)" />
      </svg>
    </span>
  )
}

/** Montant : pièce, nombre, et « GH Coins » ou « GHC ». */
export function CoinAmount({
  value,
  label = 'long',
  size = 'small',
  sign = false,
  className = '',
}: {
  value: number
  label?: 'long' | 'short' | 'none'
  size?: 'tiny' | 'small' | 'medium' | 'large'
  /** Affiche « + » ou « − ». */
  sign?: boolean
  className?: string
}) {
  const prefix = sign ? (value > 0 ? '+' : value < 0 ? '−' : '') : ''
  return (
    <span className={`coin-amount coin-amount--${size} ${sign && value < 0 ? 'is-spent' : ''} ${className}`}>
      <GhCoin size={size === 'large' ? 'medium' : size === 'medium' ? 'small' : 'tiny'} />
      <strong>
        {prefix}
        {formatCoins(sign ? Math.abs(value) : value)}
      </strong>
      {label !== 'none' && <span className="coin-amount__unit">{label === 'long' ? 'GH Coins' : 'GHC'}</span>}
    </span>
  )
}

/* ------------------------------------------------------------------ */
/* Avatars illustrés                                                   */
/* ------------------------------------------------------------------ */

type AvatarDrawing = { colors: [string, string]; art: ReactNode }

const AVATARS: Record<string, AvatarDrawing> = {
  avatar_fox: {
    colors: ['#ffb26b', '#d9532a'],
    art: (
      <>
        <path d="M14 18 22 34h20l8-16-12 8h-12Z" fill="#f47a35" />
        <path d="M14 18 20 30l4-4ZM50 18 44 30l-4-4Z" fill="#3a1d10" opacity="0.55" />
        <path d="M18 32c2 9 8 15 14 17 6-2 12-8 14-17l-8 4h-12Z" fill="#f47a35" />
        <path d="M18 32l8 4 6 13c-7-2-12-8-14-17ZM46 32l-8 4-6 13c7-2 12-8 14-17Z" fill="#fff4e8" />
        <circle cx="26" cy="33" r="1.9" fill="#2a160d" />
        <circle cx="38" cy="33" r="1.9" fill="#2a160d" />
        <path d="M29.5 43.5h5L32 46.5Z" fill="#2a160d" />
      </>
    ),
  },
  avatar_android: {
    colors: ['#2c3342', '#0d1017'],
    art: (
      <>
        <path d="M32 10v6" stroke="#9aa7b8" strokeWidth="2" strokeLinecap="round" />
        <circle cx="32" cy="9" r="2.4" fill="#f5e663" />
        <rect x="17" y="16" width="30" height="30" rx="9" fill="#c7d1de" />
        <rect x="20" y="25" width="24" height="8" rx="4" fill="#0c1118" />
        <rect x="22" y="27.5" width="20" height="3" rx="1.5" fill="#2de2e6" />
        <path d="M24 40h16M27 46v6M37 46v6" stroke="#8592a5" strokeWidth="2" strokeLinecap="round" />
        <path d="M17 31h-3M50 31h-3" stroke="#f5e663" strokeWidth="2.4" strokeLinecap="round" />
      </>
    ),
  },
  avatar_astronaut: {
    colors: ['#2a2f74', '#0b0d2a'],
    art: (
      <>
        <circle cx="14" cy="14" r="0.9" fill="#fff" />
        <circle cx="50" cy="12" r="0.7" fill="#fff" />
        <circle cx="52" cy="44" r="0.8" fill="#fff" opacity="0.7" />
        <path d="M16 56c1-9 7-13 16-13s15 4 16 13" fill="#e9edf5" />
        <circle cx="32" cy="29" r="15" fill="#f4f6fb" />
        <circle cx="32" cy="29" r="15" fill="none" stroke="#b8c0d0" strokeWidth="1.2" />
        <path d="M20 29a12 10 0 0 1 24 0v1a12 9 0 0 1-24 0Z" fill="#e8a93a" />
        <path d="M23 26c3-3.5 8-4.5 12-3" stroke="#fff6d8" strokeWidth="1.6" strokeLinecap="round" fill="none" opacity="0.85" />
        <rect x="27" y="47" width="10" height="5" rx="1.5" fill="#7c8cff" />
      </>
    ),
  },
  avatar_racer: {
    colors: ['#ff5a4a', '#a5130d'],
    art: (
      <>
        <path d="M14 38c0-13 8-22 19-22 10 0 17 7 17 17v8c0 4-3 7-7 7H21c-4 0-7-3-7-7Z" fill="#f7f7f7" />
        <path d="M24 16.8c2 6 2 18 0 31" stroke="#e5261b" strokeWidth="5" fill="none" />
        <path d="M30 28h20v8c0 2-2 4-4 4H34c-2 0-4-2-4-4Z" fill="#14161c" />
        <path d="M33 31h13" stroke="#6fd3ff" strokeWidth="1.6" strokeLinecap="round" opacity="0.8" />
        <path d="M14 42h8" stroke="#14161c" strokeWidth="2" />
      </>
    ),
  },
  avatar_yeti: {
    colors: ['#bfeaff', '#5aa9d6'],
    art: (
      <>
        <circle cx="20" cy="24" r="8" fill="#fff" />
        <circle cx="44" cy="24" r="8" fill="#fff" />
        <circle cx="32" cy="20" r="10" fill="#fff" />
        <circle cx="32" cy="36" r="17" fill="#fff" />
        <ellipse cx="32" cy="36" rx="10.5" ry="9" fill="#7fb6dc" />
        <circle cx="28" cy="33" r="1.8" fill="#13314a" />
        <circle cx="36" cy="33" r="1.8" fill="#13314a" />
        <path d="M28 39c2.5 2 5.5 2 8 0" stroke="#13314a" strokeWidth="1.6" strokeLinecap="round" fill="none" />
        <path d="M30.5 39.6v1.8M33.5 39.6v1.8" stroke="#fff" strokeWidth="1.3" />
      </>
    ),
  },
  avatar_ghost: {
    colors: ['#4a2a6e', '#160a24'],
    art: (
      <>
        <path d="M18 50V30a14 14 0 0 1 28 0v20l-4.7-4-4.6 4-4.7-4-4.7 4-4.6-4Z" fill="#f3efff" />
        <ellipse cx="27" cy="31" rx="2.4" ry="3.4" fill="#1d1030" />
        <ellipse cx="37" cy="31" rx="2.4" ry="3.4" fill="#1d1030" />
        <ellipse cx="32" cy="39" rx="2.6" ry="2" fill="#1d1030" />
        <circle cx="49" cy="14" r="5" fill="#ff8a1f" opacity="0.85" />
      </>
    ),
  },
  avatar_phoenix: {
    colors: ['#ff8a2b', '#6e1208'],
    art: (
      <>
        <path d="M32 46C22 40 12 36 8 24c8 3 14 3 18 9-1-8 1-15 6-21 5 6 7 13 6 21 4-6 10-6 18-9-4 12-14 16-24 22Z" fill="#ffd36b" />
        <path d="M32 46c-6-4-12-7-15-14 5 2 9 3 12 7 0-7 1-12 3-16 2 4 3 9 3 16 3-4 7-5 12-7-3 7-9 10-15 14Z" fill="#ff7a1f" />
        <path d="M32 46v10M28 52l4 4 4-4" stroke="#ffd36b" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        <circle cx="32" cy="30" r="1.6" fill="#5a0e05" />
      </>
    ),
  },
}


/** Avatar illustré (`id` d'un objet « avatar »). */
export function AvatarArt({ id, size = 'medium' }: { id: string; size?: 'small' | 'medium' | 'large' }) {
  const gradient = useId().replace(/:/g, '')
  const drawing = AVATARS[id] ?? AVATARS.avatar_fox
  return (
    <span className={`avatar avatar--${size} avatar-art`}>
      <svg viewBox="0 0 64 64" aria-hidden>
        <defs>
          <radialGradient id={`a${gradient}`} cx="0.35" cy="0.25" r="0.9">
            <stop offset="0" stopColor={drawing.colors[0]} />
            <stop offset="1" stopColor={drawing.colors[1]} />
          </radialGradient>
        </defs>
        <rect width="64" height="64" fill={`url(#a${gradient})`} />
        {drawing.art}
      </svg>
    </span>
  )
}

