import { useEffect, useMemo, useRef, useState } from 'react'
import { useOnline, useStoreRequest, useWishlist } from '../../hooks/useStore'
import { coverSources, formatCheckedAt, formatMoney, formatStoreDate, heroSources } from '../../lib/storePresentation'
import { storeService } from '../../services/storeService'
import type { Rating, StoreGame, StoreOffer } from '../../types/store'
import type { Game } from '../../types/game'
import { Button } from '../Controls'
import { CheckIcon, ExternalIcon, HeartIcon } from '../Icons'
import { PriceHistory } from './PriceHistory'
import { Art, PriceTag, StaleNotice, StoreMessage, STORE_GAME_ATTR } from './StoreParts'

type Props = {
  gameId: string
  owned: (game: StoreGame) => Game | undefined
  onWish: (game: StoreGame) => void
  onOpenExternal: (url: string) => void
  onOpenInLibrary: (id: string) => void
}

const SOURCE_SITES: Record<string, string> = {
  Steam: 'https://store.steampowered.com/',
  IsThereAnyDeal: 'https://isthereanydeal.com/',
}

/** Attribution des données de prix, avec un lien vers chaque source. */
function Sources({ sources, onOpen }: { sources: string[]; onOpen: (url: string) => void }) {
  return (
    <>
      {sources.map((source, index) => (
        <span key={source}>
          {index > 0 && (index === sources.length - 1 ? ' et ' : ', ')}
          {SOURCE_SITES[source] ? (
            <button type="button" className="slink slink--inline" onClick={() => onOpen(SOURCE_SITES[source])}>
              {source}
            </button>
          ) : (
            source
          )}
        </span>
      ))}
    </>
  )
}

const compact = new Intl.NumberFormat('fr-FR', { notation: 'compact', maximumFractionDigits: 1 })

/** Jauge de la note ; nombre d'avis abrégé quand la source ne note pas. */
function ScoreBadge({ rating }: { rating: Rating }) {
  if (rating.score === null) {
    return (
      <span className="srating__score is-count" aria-hidden="true">
        {compact.format(rating.count ?? 0)}
      </span>
    )
  }
  return (
    <span className="srating__score" style={{ '--score': rating.score } as React.CSSProperties}>
      {rating.score}
    </span>
  )
}

/** Nombre d'avis, quand il n'est pas déjà le libellé de la note. */
const ratingCount = (rating: Rating) =>
  rating.score !== null && rating.count ? ` · ${rating.count.toLocaleString('fr-FR')} avis` : ''

/** Offres regroupées par édition : une édition Deluxe n'est jamais comparée à une Standard. */
function byEdition(offers: StoreOffer[]) {
  const groups = new Map<string, StoreOffer[]>()
  for (const offer of offers) groups.set(offer.edition, [...(groups.get(offer.edition) ?? []), offer])
  return [...groups.entries()]
    .sort(([a], [b]) => (a === 'Standard' ? -1 : b === 'Standard' ? 1 : a.localeCompare(b)))
    .map(([edition, list]) => ({ edition, offers: [...list].sort((a, b) => a.price.amount - b.price.amount) }))
}

function Offers({ offers, onOpen }: { offers: StoreOffer[]; onOpen: (url: string) => void }) {
  if (offers.length === 0) {
    return <p className="is-muted">Aucune offre vérifiée pour le moment. Aucun prix n’est affiché plutôt qu’un prix incertain.</p>
  }
  return (
    <div className="offers">
      {byEdition(offers).map(({ edition, offers: list }) => (
        <OfferEdition key={edition} edition={edition} list={list} onOpen={onOpen} />
      ))}
    </div>
  )
}

/** Offres repliées au-delà de 6 : la liste reste lisible à la manette. */
const VISIBLE_OFFERS = 6

function OfferEdition({ edition, list, onOpen }: { edition: string; list: StoreOffer[]; onOpen: (url: string) => void }) {
  const [expanded, setExpanded] = useState(false)
  const shown = expanded ? list : list.slice(0, VISIBLE_OFFERS)
  return (
        <section className="offers__edition">
          <h3 className="offers__title">
            Édition {edition} <span>· {list.length} offre{list.length > 1 ? 's' : ''}</span>
          </h3>
          <ul className="offers__list">
            {shown.map((offer, index) => (
              <li key={`${offer.store}-${offer.edition}`} className={`offer ${index === 0 ? 'is-best' : ''}`}>
                <span className="offer__store">
                  <strong>{offer.store}</strong>
                  <small>
                    {[offer.drm && `Activation ${offer.drm}`, `Région ${offer.region}`, offer.price.currency].filter(Boolean).join('  ·  ')}
                  </small>
                </span>
                {index === 0 && <span className="sbadge sbadge--hit">Meilleur prix</span>}
                <span className="offer__price">
                  {offer.cut > 0 && <span className="price__cut">−{offer.cut} %</span>}
                  {offer.cut > 0 && offer.regular && <s className="price__regular">{formatMoney(offer.regular)}</s>}
                  <strong>{offer.price.amount === 0 ? 'Gratuit' : formatMoney(offer.price)}</strong>
                </span>
                <small className="offer__checked">Vérifié {formatCheckedAt(offer.checkedAt)}</small>
                <Button variant={index === 0 ? 'primary' : 'secondary'} onClick={() => onOpen(offer.url)}>
                  Ouvrir <ExternalIcon />
                </Button>
              </li>
            ))}
          </ul>
          {list.length > VISIBLE_OFFERS && (
            <button type="button" className="slink offers__more" onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>
              {expanded ? 'Réduire la liste' : `Afficher les ${list.length - VISIBLE_OFFERS} autres offres`}
            </button>
          )}
        </section>
  )
}

function Gallery({ game }: { game: StoreGame }) {
  const media = useMemo(
    () => [
      ...(game.trailerUrl ? [{ kind: 'video' as const, src: game.trailerUrl }] : []),
      ...game.screenshots.map((src) => ({ kind: 'image' as const, src })),
    ],
    [game],
  )
  const [index, setIndex] = useState(0)
  const current = media[index]
  if (!current) return null
  return (
    <section className="sgallery" aria-label="Bande-annonce et captures">
      <div className="sgallery__stage">
        {current.kind === 'video' ? (
          <video key={current.src} src={current.src} controls preload="metadata" className="sgallery__media" />
        ) : (
          <img key={current.src} src={current.src} alt={`${game.title}, capture ${index + 1}`} className="sgallery__media" />
        )}
      </div>
      {media.length > 1 && (
        <div className="sgallery__thumbs" data-hscroll="">
          {media.map((item, i) => (
            <button
              key={item.src}
              type="button"
              className={`sgallery__thumb ${i === index ? 'is-active' : ''}`}
              aria-label={item.kind === 'video' ? 'Bande-annonce' : `Capture ${i + 1}`}
              aria-current={i === index}
              onClick={() => setIndex(i)}
              onFocus={() => setIndex(i)}
            >
              {item.kind === 'video' ? <span className="sgallery__play">▶</span> : <img src={item.src} alt="" loading="lazy" />}
            </button>
          ))}
        </div>
      )}
    </section>
  )
}

export function StoreGamePage({ gameId, owned, onWish, onOpenExternal, onOpenInLibrary }: Props) {
  const online = useOnline()
  const request = useStoreRequest(`details:${gameId}`, (signal) => storeService.details(gameId, signal))
  const wishlist = useWishlist()
  const offersRef = useRef<HTMLElement>(null)
  const loaded = !!request.data

  // Clavier / manette : une fois la fiche chargée, le focus passe sur l'action
  // principale (sauf si l'utilisateur est déjà allé ailleurs entre-temps).
  useEffect(() => {
    if (!loaded || document.querySelector('.shell')?.getAttribute('data-input') === 'mouse') return
    const active = document.activeElement
    if (active && active !== document.body && !active.closest('.store__nav')) return
    document.querySelector<HTMLElement>('.sbuy .button')?.focus({ preventScroll: true })
  }, [loaded])

  if (request.status === 'loading') {
    return (
      <div className="sdetail" aria-busy="true">
        <div className="sdetail__banner skel" />
        <div className="sdetail__head">
          <span className="sdetail__cover skel" />
          <div className="sdetail__intro">
            <span className="skel skel--title" />
            <span className="skel skel--line" />
          </div>
        </div>
      </div>
    )
  }
  if (!request.data) {
    return (
      <div className="store__body">
        <StoreMessage
          tone={online ? 'error' : 'offline'}
          title={online ? 'Fiche indisponible' : 'Vous êtes hors ligne'}
          action={<Button onClick={request.reload}>Réessayer</Button>}
        >
          {online ? request.error : 'Cette fiche n’a pas encore été consultée : elle n’est pas dans le cache.'}
        </StoreMessage>
      </div>
    )
  }

  const { game, offers, history, pricesCheckedAt, sources } = request.data
  const libraryGame = owned(game)
  const wished = wishlist.some((entry) => entry.gameId === game.id)
  const standard = offers.filter((offer) => offer.edition === 'Standard')
  const best = standard[0] ?? offers[0]
  const info: [string, string | null][] = [
    ['Développeur', game.developer],
    ['Éditeur', game.publisher],
    ['Sortie', formatStoreDate(game.releaseDate, game.comingSoon)],
    ['Genres', game.genres.join(', ')],
    ['Plateformes', game.platforms.join(', ')],
    ['Disponible sur', game.stores.join(', ') || null],
  ]

  return (
    <div className="sdetail">
      <div className="sdetail__banner" aria-hidden="true">
        <Art game={game} sources={heroSources(game)} eager />
        <span className="sdetail__fade" />
      </div>

      <header className="sdetail__head">
        <Art game={game} sources={coverSources(game)} className="sdetail__cover" eager />
        <div className="sdetail__intro">
          <h1 className="sdetail__title">{game.title}</h1>
          <p className="sdetail__meta">
            {[game.developer, game.publisher !== game.developer ? game.publisher : null, formatStoreDate(game.releaseDate, game.comingSoon)]
              .filter(Boolean)
              .join('  ·  ')}
          </p>
          <div className="schips schips--static">
            {game.genres.map((genre) => (
              <span key={genre} className="schip">
                {genre}
              </span>
            ))}
          </div>
          {game.ratings.length > 0 && (
            <ul className="sratings">
              {game.ratings.map((rating) => (
                <li key={rating.source} className="srating">
                  <ScoreBadge rating={rating} />
                  <span>
                    <strong>{rating.label}</strong>
                    <small>
                      {rating.source}
                      {ratingCount(rating)}
                    </small>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <aside className="sbuy" aria-label="Achat">
          {libraryGame && (
            <p className="sbuy__owned">
              <CheckIcon /> Déjà dans votre bibliothèque
            </p>
          )}
          <PriceTag game={game} size="lg" />
          {game.price?.lowest && (
            <p className="sbuy__note">
              Plus bas historique : <strong>{formatMoney(game.price.lowest.price)}</strong> chez {game.price.lowest.store}
            </p>
          )}
          {game.price?.dealEndsAt && game.price.cut > 0 && (
            <p className="sbuy__note">Promotion jusqu’au {formatStoreDate(game.price.dealEndsAt)}</p>
          )}
          <div className="sbuy__actions">
            {libraryGame && (
              <Button variant="primary" onClick={() => onOpenInLibrary(libraryGame.id)}>
                Ouvrir dans la bibliothèque
              </Button>
            )}
            {best ? (
              <Button variant={libraryGame ? 'secondary' : 'primary'} onClick={() => onOpenExternal(best.url)}>
                {game.free ? 'Obtenir' : 'Acheter'} sur {best.store} <ExternalIcon />
              </Button>
            ) : (
              <p className="sbuy__note">{game.comingSoon ? 'Pas encore en vente.' : 'Aucune offre vérifiée.'}</p>
            )}
            <Button onClick={() => onWish(game)}>
              <HeartIcon filled={wished} />
              {wished ? 'Retirer de la wishlist' : 'Ajouter à la wishlist'}
            </Button>
            {offers.length > 1 && (
              <button
                type="button"
                className="slink"
                onClick={() => offersRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
              >
                Voir les {offers.length} offres
              </button>
            )}
          </div>
          <p className="sbuy__legal">L’achat se fait sur la boutique, dans votre navigateur. Gaming Hub ne vend rien.</p>
        </aside>
      </header>

      <div className="sdetail__body">
        <StaleNotice offline={!online} error={request.stale ? request.error : null} />
        <div className="sdetail__columns">
          <div className="sdetail__main">
            <Gallery game={game} />
            <section>
              <h2 className="srail__title">À propos du jeu</h2>
              {game.description.split(/\n+/).filter((line) => line.trim()).map((paragraph, i) => (
                <p key={i} className="sdetail__text">
                  {paragraph}
                </p>
              ))}
            </section>
          </div>
          <dl className="sinfo">
            {info
              .filter((row): row is [string, string] => !!row[1])
              .map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
          </dl>
        </div>

        <section ref={offersRef} className="sdetail__section">
          <header className="sbrowse__head">
            <h2 className="srail__title">Comparateur de prix</h2>
            {pricesCheckedAt && (
              <small className="is-muted">
                France, en euros · actualisés {formatCheckedAt(pricesCheckedAt)} · Sources : <Sources sources={sources} onOpen={onOpenExternal} />
              </small>
            )}
          </header>
          <Offers offers={offers} onOpen={onOpenExternal} />
        </section>

        {history.length > 1 && (
          <section className="sdetail__section">
            <h2 className="srail__title">Historique du meilleur prix · toutes boutiques</h2>
            <p className="sdetail__source is-muted">
              Meilleur prix relevé chaque jour sur 12 mois, édition Standard. Source : <Sources sources={sources.filter((s) => s !== 'Steam')} onOpen={onOpenExternal} />
            </p>
            <PriceHistory points={history} />
          </section>
        )}

        {game.requirements && (
          <section className="sdetail__section">
            <h2 className="srail__title">Configuration requise</h2>
            <div className="sreqs">
              {(
                [
                  ['Minimale', game.requirements.minimum],
                  ['Recommandée', game.requirements.recommended],
                ] as const
              ).map(
                ([title, specs]) =>
                  specs && (
                    <dl key={title} className="sreqs__column">
                      <h3 className="center__subtitle">{title}</h3>
                      {specs.map(([label, value], index) => (
                        <div key={index}>
                          <dt>{label}</dt>
                          <dd>{value}</dd>
                        </div>
                      ))}
                    </dl>
                  ),
              )}
            </div>
          </section>
        )}

        {game.ratings.length > 0 && (
          <section className="sdetail__section">
            <h2 className="srail__title">Notes et avis</h2>
            <ul className="sratings sratings--full">
              {game.ratings.map((rating) => (
                <li key={rating.source} className="srating">
                  <ScoreBadge rating={rating} />
                  <span>
                    <strong>{rating.label}</strong>
                    <small>
                      Source : {rating.source}
                      {ratingCount(rating)}
                    </small>
                  </span>
                  {rating.url && (
                    <button type="button" className="slink" onClick={() => onOpenExternal(rating.url!)}>
                      Lire les avis <ExternalIcon />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
        {/* Ancre pour la manette (Y = wishlist) quand rien d'autre n'a le focus. */}
        <span hidden {...{ [STORE_GAME_ATTR]: game.id }} />
      </div>
    </div>
  )
}
