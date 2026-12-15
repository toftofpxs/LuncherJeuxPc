import type { ReactNode } from 'react'
import { stickerById, type Sticker, type StickerIcon } from '../../../social/stickers'

/**
 * Pictogrammes des stickers, dessinés dans un carré de 48 × 48 avec la
 * couleur d'encre du sticker (`ink`) et du blanc pour les reflets.
 */
function icon(name: StickerIcon, ink: string): ReactNode {
  const line = { fill: 'none', stroke: ink, strokeWidth: 4.5, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
  switch (name) {
    case 'crown':
      return (
        <>
          <path d="M6 36 L4 14 L16 24 L24 8 L32 24 L44 14 L42 36 Z" fill={ink} />
          <rect x="6" y="38" width="36" height="6" rx="2" fill={ink} />
          <circle cx="24" cy="27" r="3.5" fill="#fff" />
        </>
      )
    case 'handshake':
      return (
        <>
          <path d="M2 22 L12 14 L22 18 L30 14 L46 22 L40 34 L28 40 L18 36 L8 32 Z" fill={ink} />
          <path d="M18 26 L26 32 M22 22 L30 28 M26 19 L34 25" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
        </>
      )
    case 'bolt':
      return <path d="M28 2 L8 28 L22 28 L18 46 L40 18 L26 18 Z" fill={ink} />
    case 'rocket':
      return (
        <>
          <path d="M24 2 C34 10 36 22 32 34 L16 34 C12 22 14 10 24 2 Z" fill={ink} />
          <path d="M16 26 L8 36 L16 36 Z M32 26 L40 36 L32 36 Z" fill={ink} />
          <circle cx="24" cy="18" r="5" fill="#fff" />
          <path d="M19 37 L24 47 L29 37 Z" fill="#fff" />
        </>
      )
    case 'baby':
      return (
        <>
          <circle cx="24" cy="11" r="7" {...line} />
          <path d="M8 22 C8 18 40 18 40 22 C40 34 32 42 24 42 C16 42 8 34 8 22 Z" fill={ink} />
          <circle cx="24" cy="29" r="5" fill="#fff" />
        </>
      )
    case 'zzz':
      return (
        <>
          <path d="M4 22 L18 22 L4 40 L18 40" {...line} />
          <path d="M22 10 L34 10 L22 26 L34 26" {...line} strokeWidth={4} />
          <path d="M36 2 L45 2 L36 13 L45 13" {...line} strokeWidth={3.5} />
        </>
      )
    case 'clock':
      return (
        <>
          <circle cx="24" cy="25" r="19" fill={ink} />
          <path d="M24 13 L24 25 L32 31" stroke="#fff" strokeWidth="4.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M8 6 L14 2 M40 6 L34 2" {...line} />
        </>
      )
    case 'signal':
      return (
        <>
          <rect x="4" y="32" width="7" height="12" rx="2" fill={ink} />
          <rect x="15" y="24" width="7" height="20" rx="2" fill={ink} />
          <rect x="26" y="14" width="7" height="30" rx="2" fill={ink} opacity="0.3" />
          <rect x="37" y="4" width="7" height="40" rx="2" fill={ink} opacity="0.3" />
          <path d="M28 4 L44 20 M44 4 L28 20" stroke={ink} strokeWidth="5" strokeLinecap="round" />
        </>
      )
    case 'flame':
      return (
        <>
          <path d="M24 2 C28 12 40 18 40 31 C40 41 33 46 24 46 C15 46 8 41 8 31 C8 22 14 18 16 10 C20 16 20 20 22 22 C24 16 24 8 24 2 Z" fill={ink} />
          <path d="M24 26 C27 31 32 33 32 38 C32 42 28 44 24 44 C20 44 16 42 16 38 C16 33 22 31 24 26 Z" fill="#fff" />
        </>
      )
    case 'spiral':
      return <path d="M24 24 C24 20 30 20 30 25 C30 31 20 32 18 25 C16 17 28 12 34 18 C41 25 36 38 25 38 C13 38 8 28 10 20 C12 10 22 5 32 7" {...line} />
    case 'target':
      return (
        <>
          <circle cx="24" cy="24" r="20" fill={ink} />
          <circle cx="24" cy="24" r="13" fill="#fff" />
          <circle cx="24" cy="24" r="7" fill={ink} />
          <circle cx="24" cy="24" r="2.5" fill="#fff" />
        </>
      )
    case 'oops':
      return (
        <>
          <circle cx="22" cy="26" r="19" fill={ink} />
          <circle cx="15" cy="21" r="3" fill="#fff" />
          <circle cx="29" cy="21" r="3" fill="#fff" />
          <ellipse cx="22" cy="33" rx="5" ry="6" fill="#fff" />
          <path d="M42 4 C46 10 46 14 42 15 C38 14 38 10 42 4 Z" fill={ink} />
        </>
      )
    case 'skull':
      return (
        <>
          <path d="M24 3 C36 3 44 11 44 22 C44 29 40 33 36 35 L36 43 L12 43 L12 35 C8 33 4 29 4 22 C4 11 12 3 24 3 Z" fill={ink} />
          <circle cx="16" cy="22" r="5.5" fill="#fff" />
          <circle cx="32" cy="22" r="5.5" fill="#fff" />
          <path d="M24 28 L21 33 L27 33 Z" fill="#fff" />
          <path d="M18 38 L18 43 M24 38 L24 43 M30 38 L30 43" stroke="#fff" strokeWidth="2.5" />
        </>
      )
    case 'laugh':
      return (
        <>
          <circle cx="24" cy="24" r="20" fill={ink} />
          <path d="M12 18 L18 21 L12 24 M36 18 L30 21 L36 24" stroke="#fff" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M12 28 L36 28 C36 36 30 40 24 40 C18 40 12 36 12 28 Z" fill="#fff" />
          <path d="M3 22 C0 28 2 31 5 31 C8 31 9 28 3 22 Z M45 22 C48 28 46 31 43 31 C40 31 39 28 45 22 Z" fill="#fff" />
        </>
      )
    case 'pray':
      return (
        <>
          <path d="M23 4 C18 12 14 22 12 32 L6 38 L12 44 L23 34 Z" fill={ink} />
          <path d="M25 4 C30 12 34 22 36 32 L42 38 L36 44 L25 34 Z" fill={ink} />
          <path d="M6 10 L2 6 M42 10 L46 6 M24 0 L24 -2" {...line} strokeWidth={3} />
        </>
      )
    case 'star':
      return <path d="M24 2 L30 17 L46 18 L34 28 L38 44 L24 35 L10 44 L14 28 L2 18 L18 17 Z" fill={ink} />
    case 'crosshair':
      return (
        <>
          <circle cx="24" cy="24" r="16" {...line} />
          <path d="M24 0 L24 14 M24 34 L24 48 M0 24 L14 24 M34 24 L48 24" {...line} />
          <circle cx="24" cy="24" r="4" fill={ink} />
        </>
      )
    case 'trophy':
      return (
        <>
          <path d="M12 4 L36 4 L36 18 C36 26 31 31 24 31 C17 31 12 26 12 18 Z" fill={ink} />
          <path d="M12 9 L5 9 C5 18 9 21 13 21 M36 9 L43 9 C43 18 39 21 35 21" {...line} strokeWidth={3.5} />
          <rect x="21" y="30" width="6" height="8" fill={ink} />
          <rect x="13" y="38" width="22" height="7" rx="2" fill={ink} />
          <path d="M19 9 L19 18" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
        </>
      )
    case 'broken':
      return (
        <>
          <path d="M22 12 C18 4 4 4 4 16 C4 26 14 34 22 42 L18 28 L25 22 Z" fill={ink} />
          <path d="M27 12 C31 4 44 4 44 16 C44 26 34 34 26 42 L30 28 L24 22 Z" fill={ink} />
        </>
      )
    case 'controller':
      return (
        <>
          <path d="M12 12 L36 12 C43 12 47 20 47 30 C47 38 42 42 38 38 L32 32 L16 32 L10 38 C6 42 1 38 1 30 C1 20 5 12 12 12 Z" fill={ink} />
          <path d="M13 18 L13 28 M8 23 L18 23" stroke="#fff" strokeWidth="3.5" strokeLinecap="round" />
          <circle cx="33" cy="20" r="3" fill="#fff" />
          <circle cx="39" cy="26" r="3" fill="#fff" />
        </>
      )
    case 'replay':
      return (
        <>
          <path d="M38 14 C34 8 29 5 24 5 C13 5 5 13 5 24 C5 35 13 43 24 43 C34 43 42 36 43 26" {...line} strokeWidth={5.5} />
          <path d="M44 2 L42 18 L27 14 Z" fill={ink} />
        </>
      )
    case 'arrows':
      return (
        <path
          d="M2 10 L14 24 L2 38 M17 10 L29 24 L17 38 M32 10 L44 24 L32 38"
          fill="none"
          stroke={ink}
          strokeWidth="6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )
    case 'chest':
      return (
        <>
          <path d="M4 20 C4 10 12 6 24 6 C36 6 44 10 44 20 Z" fill={ink} />
          <rect x="4" y="22" width="40" height="22" rx="3" fill={ink} />
          <rect x="20" y="18" width="8" height="12" rx="2" fill="#fff" />
          <path d="M4 22 L44 22" stroke="#fff" strokeWidth="2" opacity="0.6" />
        </>
      )
    case 'shield':
      return (
        <>
          <path d="M24 2 L42 9 L42 22 C42 33 34 41 24 46 C14 41 6 33 6 22 L6 9 Z" fill={ink} />
          <path d="M15 24 L22 31 L34 17" stroke="#fff" strokeWidth="5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        </>
      )
  }
}

/** Taille du texte selon sa longueur (au plus 120 unités de large). */
const fontSize = (text: string) => (text.length <= 2 ? 40 : text.length <= 4 ? 31 : text.length <= 6 ? 25 : 20)

/**
 * Sticker dessiné : forme découpée (contour blanc), dégradé, reflet,
 * pictogramme et texte. `id` inconnu (catalogue plus récent ailleurs) :
 * étiquette « Sticker ».
 */
export function StickerArt({ id, size = 96, className }: { id: string; size?: number; className?: string }) {
  const sticker: Sticker | undefined = stickerById(id)
  if (!sticker) {
    return (
      <span className={`sticker-art sticker-art--unknown ${className ?? ''}`} style={{ width: size, height: size }}>
        Sticker
      </span>
    )
  }
  const gradient = `sticker-${sticker.id}`
  const size2 = fontSize(sticker.text)
  return (
    <svg className={`sticker-art ${className ?? ''}`} width={size} height={size} viewBox="0 0 160 160" role="img" aria-label={`Sticker « ${sticker.label} »`}>
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={sticker.colors[0]} />
          <stop offset="1" stopColor={sticker.colors[1]} />
        </linearGradient>
      </defs>
      <g transform={`rotate(${sticker.tilt} 80 80)`}>
        <rect x="14" y="14" width="132" height="132" rx="36" fill="#fff" />
        <rect x="21" y="21" width="118" height="118" rx="30" fill={`url(#${gradient})`} />
        <path d="M30 52 C34 34 48 27 66 27 L104 27 C88 31 50 36 30 52 Z" fill="#fff" opacity="0.35" />
        <g transform="translate(49 22) scale(1.3)">{icon(sticker.icon, sticker.ink)}</g>
        <text
          x="80"
          y={114 + size2 / 3}
          textAnchor="middle"
          fontFamily="'Arial Black', 'Segoe UI Black', 'Segoe UI', sans-serif"
          fontWeight="900"
          fontSize={size2}
          fill="#fff"
          stroke={sticker.ink}
          strokeWidth={size2 > 30 ? 6 : 5}
          strokeLinejoin="round"
          paintOrder="stroke"
          {...(sticker.text.length > 6 ? { textLength: 104, lengthAdjust: 'spacingAndGlyphs' } : {})}
        >
          {sticker.text}
        </text>
      </g>
    </svg>
  )
}
