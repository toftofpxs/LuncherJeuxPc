import { useEffect, useState } from 'react'
import { useStoreRequest, useOnline } from '../../hooks/useStore'
import { formatStoreDate, heroSources, wideSources } from '../../lib/storePresentation'
import { storeService, type LibraryProfile } from '../../services/storeService'
import type { StoreGame } from '../../types/store'
import { Button } from '../Controls'
import { CheckIcon, HeartIcon } from '../Icons'
import { Art, PriceTag, RailSkeleton, StaleNotice, StoreMessage, StoreRail, type CardActions } from './StoreParts'

const ROTATE_MS = 9000

/** Grand jeu mis en avant, avec ses vignettes pour passer aux suivants. */
function Hero({ games, actions }: { games: StoreGame[]; actions: CardActions }) {
  const [index, setIndex] = useState(0)
  const [paused, setPaused] = useState(false)
  const game = games[index % games.length]

  useEffect(() => {
    if (paused || games.length < 2) return
    const timer = window.setTimeout(() => setIndex((i) => (i + 1) % games.length), ROTATE_MS)
    return () => window.clearTimeout(timer)
  }, [index, paused, games.length])

  if (!game) return null
  const owned = actions.owned(game)
  const wished = actions.wished(game)
  return (
    <section
      className="shero"
      aria-roledescription="carrousel"
      aria-label="À la une"
      data-nav-entry=".shero__actions .button--primary"
      onPointerEnter={() => setPaused(true)}
      onPointerLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <div className="shero__art" key={game.id}>
        <Art game={game} sources={heroSources(game)} eager />
      </div>
      <div className="shero__shade" aria-hidden="true" />
      <div className="shero__content" key={`c-${game.id}`}>
        <span className="shero__kicker">À la une</span>
        <h2 className="shero__title">{game.title}</h2>
        <p className="shero__meta">
          {[game.developer, game.comingSoon ? formatStoreDate(game.releaseDate, true) : game.releaseDate?.slice(0, 4), game.genres.slice(0, 2).join(', ')]
            .filter(Boolean)
            .join('  ·  ')}
        </p>
        <p className="shero__description">{game.shortDescription}</p>
        <div className="shero__buy">
          <PriceTag game={game} size="lg" />
          {game.price?.dealEndsAt && game.price.cut > 0 && (
            <span className="shero__ends">Offre valable jusqu’au {formatStoreDate(game.price.dealEndsAt)}</span>
          )}
        </div>
        <div className="shero__actions">
          <Button variant="primary" onClick={() => actions.onOpen(game)}>
            Voir le jeu
          </Button>
          <Button onClick={() => actions.onWish(game)}>
            <HeartIcon filled={wished} />
            {wished ? 'Dans la wishlist' : 'Wishlist'}
          </Button>
          {owned && (
            <span className="shero__owned">
              <CheckIcon /> Déjà dans votre bibliothèque
            </span>
          )}
        </div>
      </div>
      {games.length > 1 && (
        <div className="shero__thumbs" role="tablist" aria-label="Jeux à la une">
          {games.map((item, i) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={i === index % games.length}
              aria-label={item.title}
              className={`shero__thumb ${i === index % games.length ? 'is-active' : ''}`}
              onClick={() => setIndex(i)}
              onFocus={() => setIndex(i)}
            >
              {/* Vignette : bandeau léger plutôt que le grand visuel. */}
              <Art game={item} sources={wideSources(item)} />
              {i === index % games.length && !paused && <span className="shero__timer" style={{ animationDuration: `${ROTATE_MS}ms` }} />}
            </button>
          ))}
        </div>
      )}
    </section>
  )
}

const WIDE_RAILS = new Set(['deals', 'anticipated', 'upcoming'])

export function StoreHome({ profile, actions }: { profile: LibraryProfile; actions: CardActions }) {
  const online = useOnline()
  const key = `home:${profile.genres.slice(0, 4).join(',')}:${profile.ownedSteamIds.length}`
  const home = useStoreRequest(key, (signal) => storeService.home(profile, signal))

  if (home.status === 'loading') {
    return (
      <div className="store__body">
        <div className="shero is-skeleton skel" aria-hidden="true" />
        <RailSkeleton />
        <RailSkeleton variant="wide" count={4} />
      </div>
    )
  }
  if (home.status === 'error' || !home.data) {
    return (
      <div className="store__body">
        <StoreMessage
          tone={online ? 'error' : 'offline'}
          title={online ? 'Le Store n’a pas pu être chargé' : 'Vous êtes hors ligne'}
          action={<Button onClick={home.reload}>Réessayer</Button>}
        >
          {online ? home.error : 'Reconnectez-vous pour découvrir les jeux et les promotions du moment.'}
        </StoreMessage>
      </div>
    )
  }
  return (
    <div className="store__body">
      <StaleNotice offline={!online} error={home.stale ? home.error : home.data.cached ? 'cache' : null} />
      <Hero games={home.data.featured} actions={actions} />
      {home.data.rails.map((rail) => (
        <StoreRail
          key={rail.id}
          title={rail.title}
          subtitle={rail.subtitle}
          games={rail.games}
          actions={actions}
          variant={WIDE_RAILS.has(rail.id) ? 'wide' : 'cover'}
        />
      ))}
    </div>
  )
}
