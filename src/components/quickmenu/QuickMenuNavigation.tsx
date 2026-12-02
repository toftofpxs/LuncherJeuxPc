import type { ReactNode } from 'react'
import { QUICK_MENU_SECTIONS, type QuickMenuSection } from '../../types/quickMenu'
import { DownloadsIcon, GamepadIcon, MusicIcon, PowerIcon, SlidersIcon, UserIcon } from './QuickMenuIcons'

const ICONS: Record<QuickMenuSection, ReactNode> = {
  game: <GamepadIcon />,
  profile: <UserIcon />,
  music: <MusicIcon />,
  downloads: <DownloadsIcon />,
  settings: <SlidersIcon />,
  power: <PowerIcon />,
}

/**
 * Barre d'icônes en bas du menu. Comme sur console, se déplacer sur une
 * icône affiche sa section au-dessus ; ↑ entre dans la section.
 */
export function QuickMenuNavigation({
  section,
  onSelect,
  badges,
}: {
  section: QuickMenuSection
  onSelect: (section: QuickMenuSection) => void
  badges: Partial<Record<QuickMenuSection, number>>
}) {
  return (
    <nav className="qm-nav" aria-label="Sections du menu rapide">
      {QUICK_MENU_SECTIONS.map((item) => (
        <button
          key={item.id}
          type="button"
          className={`qm-nav__item ${item.id === section ? 'is-active' : ''}`}
          aria-current={item.id === section ? 'true' : undefined}
          aria-label={item.label}
          data-qm-tab={item.id}
          onFocus={() => onSelect(item.id)}
          onClick={() => onSelect(item.id)}
        >
          <span className="qm-nav__icon">{ICONS[item.id]}</span>
          {!!badges[item.id] && <span className="qm-nav__badge">{badges[item.id]! > 9 ? '9+' : badges[item.id]}</span>}
          <span className="qm-nav__label">{item.label}</span>
        </button>
      ))}
    </nav>
  )
}
