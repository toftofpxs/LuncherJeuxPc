/**
 * Aperçu d'un objet du Gaming Hub Store, à la taille d'une vignette ou d'une
 * fiche : chaque type d'objet est montré tel qu'il sera porté (bannière en
 * bandeau, cadre et effet autour de l'avatar du joueur, titre sur sa plaque…).
 */
import type { CSSProperties } from 'react'
import { ITEM_RARITY_LABEL, type CosmeticKind, type ItemRarity } from '../../services/trophyService'
import { FramedAvatar, LevelBadge, PlayerBadge } from '../trophies/TrophyArt'
import { PROFILE_COLORS } from '../trophies/trophyLook'
import { themeStyle } from './coinLook'

type Visualizable = { id: string; kind: CosmeticKind; name: string; rarity: ItemRarity }

export function ItemVisual({
  item,
  size = 'tile',
  avatarUrl = null,
  username = '',
}: {
  item: Visualizable
  size?: 'tile' | 'large'
  /** Photo du joueur, pour essayer un cadre ou un effet sur son propre avatar. */
  avatarUrl?: string | null
  username?: string
}) {
  const avatarSize = size === 'large' ? 'large' : 'medium'
  let content
  switch (item.kind) {
    case 'banner':
      content = <span className={`ivis__banner gh-banner gh-banner--${item.id}`} />
      break
    case 'avatar':
      content = <FramedAvatar url={null} name={username} loadout={{ avatar: item.id }} size={avatarSize} />
      break
    case 'frame':
      content = <FramedAvatar url={avatarUrl} name={username || '?'} loadout={{ frame: item.id }} size={avatarSize} />
      break
    case 'effect':
      content = <FramedAvatar url={avatarUrl} name={username || '?'} loadout={{ effect: item.id }} size={avatarSize} />
      break
    case 'background':
      content = <span className={`ivis__fill bg--${item.id}`} />
      break
    case 'theme':
      content = (
        <span className="ivis__theme ptheme-surface" style={themeStyle(item.id)}>
          <span className="ivis__theme-card">
            <span className="ivis__theme-dot" />
            <span className="ivis__theme-line" />
            <span className="ivis__theme-line ivis__theme-line--short" />
          </span>
        </span>
      )
      break
    case 'badge':
      content = (
        <span className="ivis__badge">
          <PlayerBadge id={item.id} />
        </span>
      )
      break
    case 'title':
      content = <span className="ivis__title">{item.name}</span>
      break
    case 'color':
      content = <span className="ivis__color" style={{ '--swatch': PROFILE_COLORS[item.id] ?? '#888' } as CSSProperties} />
      break
    default:
      content = <LevelBadge level={12} icon={item.id} size={size === 'large' ? 'large' : 'medium'} />
  }
  return <span className={`ivis ivis--${item.kind} ivis--${size} rarity--${item.rarity}`}>{content}</span>
}

/** Rareté : losange de couleur et libellé. */
export function RarityTag({ rarity, short = false }: { rarity: ItemRarity; short?: boolean }) {
  return (
    <span className={`irarity irarity--${rarity}`}>
      <span className="irarity__gem" aria-hidden />
      {!short && ITEM_RARITY_LABEL[rarity]}
    </span>
  )
}

