import type { ReactNode } from 'react'
import { QUICK_MENU_SECTIONS, type QuickMenuSection } from '../../types/quickMenu'
import { PowerIcon } from './QuickMenuIcons'

/* Icônes pleines de la barre (plus lisibles de loin que les icônes au trait). */
const solid = { width: '1em', height: '1em', viewBox: '0 0 24 24', fill: 'currentColor', 'aria-hidden': true } as const

const GameSolid = () => (
  <svg {...solid} fillRule="evenodd">
    <path d="M7.5 7h9a4.8 4.8 0 0 1 4.7 5.7l-.8 3.9a2.3 2.3 0 0 1-3.9 1.2L14.6 16H9.4l-1.9 1.8a2.3 2.3 0 0 1-3.9-1.2l-.8-3.9A4.8 4.8 0 0 1 7.5 7Zm-.3 3.9h1.6v.8h.8v1.6h-.8v.8H7.2v-.8h-.8v-1.6h.8ZM14.6 11.5a.9.9 0 1 0 1.8 0a.9.9 0 1 0-1.8 0ZM16.1 13.5a.9.9 0 1 0 1.8 0a.9.9 0 1 0-1.8 0Z" />
  </svg>
)

const MusicSolid = () => (
  <svg {...solid}>
    <path d="M9 4.8 20 3v12.5a2.8 2.8 0 1 1-2-2.7V7.4l-7 1.2v9a2.8 2.8 0 1 1-2-2.7Z" />
  </svg>
)

const PerfSolid = () => (
  <svg {...solid}>
    <path d="M12 4a9 9 0 0 0-8.5 12.1 1 1 0 0 0 .9.6h15.2a1 1 0 0 0 .9-.6A9 9 0 0 0 12 4Zm4.6 4.3-3.2 5a1.8 1.8 0 1 1-1.7-1.1l3.3-4.8a1 1 0 0 1 1.6.9Z" />
  </svg>
)

const DownloadsSolid = () => (
  <svg {...solid}>
    <path d="M11 3h2v9.6l3.3-3.3 1.4 1.4-5.7 5.7-5.7-5.7 1.4-1.4 3.3 3.3ZM4 19h16v2H4Z" />
  </svg>
)

const SettingsSolid = () => (
  <svg {...solid}>
    <path d="M3 6h9v2H3zM18 6h3v2h-3zM3 16h3v2H3zM12 16h9v2h-9z" />
    <circle cx="15" cy="7" r="2.6" />
    <circle cx="9" cy="17" r="2.6" />
  </svg>
)

const ProfileSolid = () => (
  <svg {...solid}>
    <circle cx="12" cy="8" r="4" />
    <path d="M4 20a8 8 0 0 1 16 0Z" />
  </svg>
)

const FriendsSolid = () => (
  <svg {...solid}>
    <circle cx="9" cy="8" r="3.6" />
    <path d="M2 20a7 7 0 0 1 14 0Z" />
    <circle cx="17" cy="9" r="2.8" />
    <path d="M17.6 20H22a5.5 5.5 0 0 0-7.6-5.1 8.6 8.6 0 0 1 3.2 5.1Z" />
  </svg>
)

const ICONS: Record<QuickMenuSection, ReactNode> = {
  game: <GameSolid />,
  profile: <ProfileSolid />,
  social: <FriendsSolid />,
  music: <MusicSolid />,
  perf: <PerfSolid />,
  downloads: <DownloadsSolid />,
  settings: <SettingsSolid />,
  power: <PowerIcon />,
}

/**
 * Barre d'icônes en bas de l'écran. Comme sur console, se déplacer sur une
 * icône affiche sa section au-dessus ; ↑ entre dans la section. La section
 * profil montre l'avatar du joueur.
 */
export function QuickMenuNavigation({
  section,
  onSelect,
  badges,
  alerts = {},
  avatar,
}: {
  section: QuickMenuSection
  onSelect: (section: QuickMenuSection) => void
  /** Nombre en bas à droite de l'icône (amis connectés, notifications…). */
  badges: Partial<Record<QuickMenuSection, number>>
  /** Point d'alerte en haut à droite (ex. messages non lus, demandes). */
  alerts?: Partial<Record<QuickMenuSection, boolean>>
  avatar?: ReactNode
}) {
  return (
    <nav className="qm-nav" aria-label="Sections du menu rapide">
      {QUICK_MENU_SECTIONS.map((item) => {
        const isAvatar = item.id === 'profile' && !!avatar
        const count = badges[item.id]
        const alert = !!alerts[item.id]
        const description = [
          item.id === 'social' && count ? `${count} connecté${count > 1 ? 's' : ''}` : count ? String(count) : '',
          alert ? 'nouveautés' : '',
        ]
          .filter(Boolean)
          .join(', ')
        return (
          <button
            key={item.id}
            type="button"
            className={`qm-nav__item ${item.id === section ? 'is-active' : ''}`}
            aria-current={item.id === section ? 'true' : undefined}
            aria-label={description ? `${item.label} (${description})` : item.label}
            data-qm-tab={item.id}
            onFocus={() => onSelect(item.id)}
            onClick={() => onSelect(item.id)}
          >
            <span className={`qm-nav__icon ${isAvatar ? 'qm-nav__icon--avatar' : ''} qm-nav__icon--${item.id}`}>
              {isAvatar ? avatar : ICONS[item.id]}
            </span>
            {/* Point vert : amis en ligne. Ailleurs (notifications, mises à jour), un compteur. */}
            {!!count && (
              <span className={`qm-nav__badge ${item.id === 'social' ? 'qm-nav__badge--online' : 'qm-nav__badge--count'}`}>{count > 9 ? '9+' : count}</span>
            )}
            {alert && <span className="qm-nav__alert" aria-hidden="true" />}
          </button>
        )
      })}
    </nav>
  )
}
