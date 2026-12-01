import { useRef, useState, type ReactNode } from 'react'
import { coverSources, formatMoney, isOnSale, priceLabel, storeGradient, wideSources } from '../../lib/storePresentation'
import type { StoreGame } from '../../types/store'
import { initials } from '../../lib/gamePresentation'
import { CheckIcon, ChevronLeftIcon, ChevronRightIcon, HeartIcon, OfflineIcon } from '../Icons'

/**
 * Visuel chargé à la demande (`loading="lazy"`). Les sources sont essayées
 * dans l'ordre ; si aucune ne charge, le dégradé et les initiales restent.
 */
export function Art({
  game,
  sources,
  className = '',
  eager = false,
}: {
  game: StoreGame
  sources: (string | null)[]
  className?: string
  eager?: boolean
}) {
  const list = sources.filter((s): s is string => !!s)
  const [index, setIndex] = useState(0)
  const [loaded, setLoaded] = useState(false)
  const src = list[index]
  return (
    <span className={`sart ${className}`} style={{ backgroundImage: storeGradient(game) }}>
      <span className="sart__initials" aria-hidden="true">
        {initials(game.title)}
      </span>
      {src && (
        <img
          key={src}
          className={`sart__img ${loaded ? 'is-loaded' : ''}`}
          src={src}
          alt=""
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          draggable={false}
          onLoad={() => setLoaded(true)}
          onError={() => {
            setLoaded(false)
            setIndex((i) => i + 1)
          }}
        />
      )}
    </span>
  )
}

/** Prix d'un jeu : réduction, ancien prix barré, prix actuel. */
export function PriceTag({ game, size = 'md' }: { game: StoreGame; size?: 'sm' | 'md' | 'lg' }) {
  const sale = isOnSale(game)
  return (
    <span className={`price price--${size} ${sale ? 'is-sale' : ''}`}>
      {sale && <span className="price__cut">−{game.price!.cut} %</span>}
      <span className="price__values">
        {sale && game.price!.regular && <s className="price__regular">{formatMoney(game.price!.regular)}</s>}
        <span className={`price__current ${!game.price && !game.free ? 'is-muted' : ''}`}>{priceLabel(game)}</span>
      </span>
    </span>
  )
}

/** Attribut lu par la manette (Y) pour ajouter le jeu focalisé à la wishlist. */
export const STORE_GAME_ATTR = 'data-store-game'

export type CardProps = {
  game: StoreGame
  owned: boolean
  wished: boolean
  onOpen: (game: StoreGame) => void
  onWish: (game: StoreGame) => void
  variant?: 'cover' | 'wide'
  /** Position dans la rangée (cascade d'apparition). */
  index?: number
}

export function StoreCard({ game, owned, wished, onOpen, onWish, variant = 'cover', index = 0 }: CardProps) {
  const sources = variant === 'wide' ? wideSources(game) : coverSources(game)
  return (
    <div className={`scard scard--${variant}`} style={{ '--i': Math.min(index, 10) } as React.CSSProperties}>
      <button
        type="button"
        className="scard__open"
        {...{ [STORE_GAME_ATTR]: game.id }}
        onClick={() => onOpen(game)}
        aria-label={`${game.title}, ${priceLabel(game)}${owned ? ', déjà dans votre bibliothèque' : ''}`}
      >
        <span className="scard__frame">
          <Art game={game} sources={sources} />
          {variant === 'wide' && <span className="scard__shade" aria-hidden="true" />}
          {owned && (
            <span className="scard__owned">
              <CheckIcon /> Installé
            </span>
          )}
          {game.comingSoon && !owned && <span className="scard__soon">Bientôt</span>}
        </span>
        <span className="scard__body">
          <span className="scard__title">{game.title}</span>
          <span className="scard__meta">
            <PriceTag game={game} size="sm" />
          </span>
        </span>
      </button>
      <button
        type="button"
        className={`scard__wish ${wished ? 'is-on' : ''}`}
        // Souris seulement : à la manette, Y ; au clavier, la fiche.
        tabIndex={-1}
        data-nav-skip=""
        aria-label={wished ? `Retirer ${game.title} de la wishlist` : `Ajouter ${game.title} à la wishlist`}
        aria-pressed={wished}
        onClick={() => onWish(game)}
      >
        <HeartIcon filled={wished} />
      </button>
    </div>
  )
}

type Lookup = { owned: (game: StoreGame) => boolean; wished: (game: StoreGame) => boolean }
export type CardActions = Lookup & { onOpen: (game: StoreGame) => void; onWish: (game: StoreGame) => void }

/** Carrousel horizontal : ←/→, molette et manette (rangée `data-hscroll`). */
export function StoreRail({
  title,
  subtitle,
  games,
  actions,
  variant = 'cover',
  action,
}: {
  title: string
  subtitle?: string
  games: StoreGame[]
  actions: CardActions
  variant?: 'cover' | 'wide'
  action?: ReactNode
}) {
  const track = useRef<HTMLDivElement>(null)
  const page = (direction: number) => {
    const row = track.current
    row?.scrollBy({ left: direction * row.clientWidth * 0.85, behavior: 'smooth' })
  }
  if (games.length === 0) return null
  return (
    <section className={`srail srail--${variant}`}>
      <header className="srail__head">
        <div>
          <h2 className="srail__title">{title}</h2>
          {subtitle && <p className="srail__subtitle">{subtitle}</p>}
        </div>
        <div className="srail__tools">
          {action}
          <button type="button" className="srail__arrow" data-nav-skip="" tabIndex={-1} aria-label="Précédents" onClick={() => page(-1)}>
            <ChevronLeftIcon />
          </button>
          <button type="button" className="srail__arrow" data-nav-skip="" tabIndex={-1} aria-label="Suivants" onClick={() => page(1)}>
            <ChevronRightIcon />
          </button>
        </div>
      </header>
      <div className="srail__track" ref={track} data-hscroll="">
        {games.map((game, index) => (
          <StoreCard
            key={game.id}
            game={game}
            index={index}
            variant={variant}
            owned={actions.owned(game)}
            wished={actions.wished(game)}
            onOpen={actions.onOpen}
            onWish={actions.onWish}
          />
        ))}
      </div>
    </section>
  )
}

export function StoreGrid({ games, actions }: { games: StoreGame[]; actions: CardActions }) {
  return (
    <div className="sgrid">
      {games.map((game, index) => (
        <StoreCard
          key={game.id}
          game={game}
          index={index % 12}
          owned={actions.owned(game)}
          wished={actions.wished(game)}
          onOpen={actions.onOpen}
          onWish={actions.onWish}
        />
      ))}
    </div>
  )
}

/** Squelettes pendant le premier chargement (aucun écran bloqué). */
export function RailSkeleton({ count = 7, variant = 'cover' }: { count?: number; variant?: 'cover' | 'wide' }) {
  return (
    <div className={`srail srail--${variant} is-skeleton`} aria-hidden="true">
      <div className="srail__head">
        <span className="skel skel--title" />
      </div>
      <div className="srail__track">
        {Array.from({ length: count }, (_, i) => (
          <div key={i} className={`scard scard--${variant}`}>
            <span className="scard__frame skel" />
            <span className="skel skel--line" />
            <span className="skel skel--short" />
          </div>
        ))}
      </div>
    </div>
  )
}

export function GridSkeleton({ count = 12 }: { count?: number }) {
  return (
    <div className="sgrid" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="scard scard--cover">
          <span className="scard__frame skel" />
          <span className="skel skel--line" />
          <span className="skel skel--short" />
        </div>
      ))}
    </div>
  )
}

/** Message d'état : vide, erreur, hors ligne. */
export function StoreMessage({
  tone = 'empty',
  title,
  children,
  action,
}: {
  tone?: 'empty' | 'error' | 'offline'
  title: string
  children?: ReactNode
  action?: ReactNode
}) {
  return (
    <div className={`smessage smessage--${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      {tone === 'offline' && (
        <span className="smessage__icon">
          <OfflineIcon />
        </span>
      )}
      <strong>{title}</strong>
      {children && <p>{children}</p>}
      {action}
    </div>
  )
}

/** Bandeau discret : données en cache, ou rafraîchissement impossible. */
export function StaleNotice({ offline, error }: { offline: boolean; error: string | null }) {
  if (!offline && !error) return null
  return (
    <p className="sstale" role="status">
      <OfflineIcon />
      {offline ? 'Hors ligne : affichage des données en cache.' : 'Actualisation impossible : affichage des données en cache.'}
    </p>
  )
}
