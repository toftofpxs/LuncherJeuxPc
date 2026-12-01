import { useMemo, useState } from 'react'
import { useStoreRequest, useWishlist, wishlistActions } from '../../hooks/useStore'
import { coverSources, formatMoney, formatStoreDate, isOnSale } from '../../lib/storePresentation'
import { storeService } from '../../services/storeService'
import type { StoreGame, WishlistItem } from '../../types/store'
import { Button, Segmented } from '../Controls'
import { CheckIcon, HeartIcon } from '../Icons'
import { Art, PriceTag, StoreMessage, STORE_GAME_ATTR, type CardActions } from './StoreParts'

type Filter = 'all' | 'deals' | 'target' | 'upcoming'
type Sort = 'added' | 'price' | 'cut'

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'Tous' },
  { value: 'deals', label: 'En promotion' },
  { value: 'target', label: 'Prix cible atteint' },
  { value: 'upcoming', label: 'À venir' },
]

const SORTS: { value: Sort; label: string }[] = [
  { value: 'added', label: 'Date d’ajout' },
  { value: 'price', label: 'Prix' },
  { value: 'cut', label: 'Réduction' },
]

/** Prix cible atteint : seulement sur un prix vérifié (jamais sur une absence de prix). */
const targetReached = (item: WishlistItem) =>
  item.targetPrice !== null && !!item.game?.price && item.game.price.current.amount <= item.targetPrice

const STEP = 1

/** Prix cible réglable à la souris, au clavier et à la manette (− / +). */
function TargetEditor({ item }: { item: WishlistItem & { game: StoreGame } }) {
  const current = item.game.price?.current.amount ?? null
  const [draft, setDraft] = useState(item.targetPrice?.toFixed(2).replace('.', ',') ?? '')
  const commit = (value: number | null) => {
    const clean = value === null ? null : Math.max(0, Math.round(value * 100) / 100)
    setDraft(clean === null ? '' : clean.toFixed(2).replace('.', ','))
    void wishlistActions.setTarget(item.gameId, clean)
  }
  const parsed = () => {
    const n = Number(draft.replace(',', '.').replace(/[^\d.]/g, ''))
    return draft.trim() && Number.isFinite(n) ? n : null
  }
  const base = item.targetPrice ?? (current !== null ? Math.floor(current * 0.7) : 20)
  if (item.game.free) return <span className="wish__na">Jeu gratuit</span>
  return (
    <div className="wish__target">
      <span className="wish__label">Prix cible</span>
      <div className="stepper">
        <button type="button" className="stepper__button" aria-label="Baisser le prix cible" onClick={() => commit(Math.max(0, base - STEP))}>
          −
        </button>
        <input
          className="stepper__input"
          inputMode="decimal"
          placeholder="—"
          value={draft}
          aria-label={`Prix cible pour ${item.game.title}, en euros`}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => commit(parsed())}
          onKeyDown={(event) => event.key === 'Enter' && (event.target as HTMLInputElement).blur()}
        />
        <span className="stepper__unit">€</span>
        <button type="button" className="stepper__button" aria-label="Augmenter le prix cible" onClick={() => commit(base + STEP)}>
          +
        </button>
      </div>
      {item.targetPrice !== null && (
        <button type="button" className="slink" onClick={() => commit(null)}>
          Retirer le prix cible
        </button>
      )}
    </div>
  )
}

export function StoreWishlist({ actions, onBrowse }: { actions: CardActions; onBrowse: () => void }) {
  const entries = useWishlist()
  const ids = entries.map((entry) => entry.gameId)
  const request = useStoreRequest(ids.length ? `games:${[...ids].sort().join(',')}` : null, (signal) =>
    storeService.games(ids, signal),
  )
  const [filter, setFilter] = useState<Filter>('all')
  const [sort, setSort] = useState<Sort>('added')

  const items = useMemo<WishlistItem[]>(
    () => entries.map((entry) => ({ ...entry, game: request.data?.find((game) => game.id === entry.gameId) ?? null })),
    [entries, request.data],
  )
  const stats = {
    deals: items.filter((item) => item.game && isOnSale(item.game)).length,
    targets: items.filter(targetReached).length,
    total: items.reduce((sum, item) => sum + (item.game?.price?.current.amount ?? 0), 0),
  }
  const visible = useMemo(() => {
    const filtered = items.filter((item) => {
      if (filter === 'deals') return !!item.game && isOnSale(item.game)
      if (filter === 'target') return targetReached(item)
      if (filter === 'upcoming') return !!item.game?.comingSoon
      return true
    })
    const price = (item: WishlistItem) => (item.game?.free ? 0 : (item.game?.price?.current.amount ?? Infinity))
    return filtered.sort((a, b) =>
      sort === 'price'
        ? price(a) - price(b)
        : sort === 'cut'
          ? (b.game?.price?.cut ?? 0) - (a.game?.price?.cut ?? 0)
          : b.addedAt - a.addedAt,
    )
  }, [items, filter, sort])

  if (entries.length === 0) {
    return (
      <div className="store__body">
        <StoreMessage
          title="Votre wishlist est vide"
          action={
            <Button variant="primary" onClick={onBrowse}>
              Découvrir des jeux
            </Button>
          }
        >
          Ajoutez des jeux avec le cœur d’une jaquette (ou Y à la manette), puis fixez un prix cible : la wishlist
          signale les jeux qui l’ont atteint.
        </StoreMessage>
      </div>
    )
  }

  return (
    <div className="store__body">
      <ul className="wish__stats">
        <li>
          <strong>{entries.length}</strong> jeu{entries.length > 1 ? 'x' : ''}
        </li>
        <li>
          <strong>{stats.deals}</strong> en promotion
        </li>
        <li className={stats.targets ? 'is-hit' : undefined}>
          <strong>{stats.targets}</strong> prix cible{stats.targets > 1 ? 's' : ''} atteint{stats.targets > 1 ? 's' : ''}
        </li>
        <li>
          <strong>{formatMoney({ amount: stats.total, currency: 'EUR' })}</strong> au total
        </li>
      </ul>
      <div className="sfilters sfilters--inline">
        <Segmented label="Afficher" value={filter} options={FILTERS} onChange={setFilter} />
        <Segmented label="Trier par" value={sort} options={SORTS} onChange={setSort} />
      </div>

      {request.status === 'error' && !request.data && (
        <StoreMessage tone="error" title="Les prix n’ont pas pu être actualisés" action={<Button onClick={request.reload}>Réessayer</Button>}>
          {request.error}
        </StoreMessage>
      )}
      {visible.length === 0 && request.data && <StoreMessage title="Aucun jeu dans ce filtre" />}

      <ul className="wish__list">
        {visible.map((item) => {
          const game = item.game
          if (!game) {
            return (
              <li key={item.gameId} className="wish is-skeleton" aria-hidden="true">
                <span className="wish__art skel" />
                <span className="skel skel--line" />
              </li>
            )
          }
          const hit = targetReached(item)
          const owned = actions.owned(game)
          return (
            <li key={item.gameId} className={`wish ${hit ? 'is-hit' : ''}`}>
              <button
                type="button"
                className="wish__game"
                {...{ [STORE_GAME_ATTR]: game.id }}
                onClick={() => actions.onOpen(game)}
                aria-label={`Voir ${game.title}`}
              >
                <Art game={game} sources={coverSources(game)} className="wish__art" />
                <span className="wish__text">
                  <strong>{game.title}</strong>
                  <small>
                    {[game.genres.slice(0, 2).join(', '), game.comingSoon ? formatStoreDate(game.releaseDate, true) : null]
                      .filter(Boolean)
                      .join('  ·  ')}
                  </small>
                  <small className="wish__added">Ajouté le {new Date(item.addedAt * 1000).toLocaleDateString('fr-FR')}</small>
                  {owned && (
                    <small className="wish__owned">
                      <CheckIcon /> Dans votre bibliothèque
                    </small>
                  )}
                </span>
              </button>
              <div className="wish__price">
                <PriceTag game={game} />
                {game.price?.lowest && (
                  <small>
                    Plus bas historique : {formatMoney(game.price.lowest.price)} ({game.price.lowest.store})
                  </small>
                )}
                {game.price && <small>Meilleure offre : {game.price.store}</small>}
              </div>
              <TargetEditor item={{ ...item, game }} />
              <div className="wish__status">
                {hit ? (
                  <span className="sbadge sbadge--hit">
                    <CheckIcon /> Prix cible atteint
                  </span>
                ) : item.targetPrice !== null ? (
                  <span className="sbadge">Cible : {formatMoney({ amount: item.targetPrice, currency: 'EUR' })}</span>
                ) : null}
                <button type="button" className="wish__remove" onClick={() => actions.onWish(game)} aria-label={`Retirer ${game.title} de la wishlist`}>
                  <HeartIcon filled /> Retirer
                </button>
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
