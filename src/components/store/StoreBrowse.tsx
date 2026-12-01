import { useEffect, useMemo, useRef, useState } from 'react'
import { useDebounced, useOnline, useStoreRequest } from '../../hooks/useStore'
import { storeService } from '../../services/storeService'
import { DEFAULT_QUERY, type StoreGame, type StoreQuery, type StoreResults, type StoreSort } from '../../types/store'
import { Button, Segmented, Toggle } from '../Controls'
import { SearchIcon, TagIcon } from '../Icons'
import { Art, GridSkeleton, StaleNotice, StoreGrid, StoreMessage, type CardActions } from './StoreParts'
import { heroSources, wideSources } from '../../lib/storePresentation'

const PAGE = 24

const SORT_OPTIONS: { value: StoreSort; label: string }[] = [
  { value: 'popularity', label: 'Popularité' },
  { value: 'price_asc', label: 'Prix croissant' },
  { value: 'price_desc', label: 'Prix décroissant' },
  { value: 'cut', label: 'Réduction' },
  { value: 'release', label: 'Date de sortie' },
]

/**
 * Résultats paginés par lots de 24. Les résultats précédents restent affichés
 * pendant un rechargement (filtre, page suivante) : la grille ne clignote pas.
 */
function Results({
  query,
  actions,
  emptyTitle,
  emptyText,
  onReset,
}: {
  query: Omit<StoreQuery, 'offset' | 'limit'>
  actions: CardActions
  emptyTitle: string
  emptyText?: string
  onReset?: () => void
}) {
  const online = useOnline()
  const base = JSON.stringify(query)
  const [pages, setPages] = useState({ base, count: 1 })
  if (pages.base !== base) setPages({ base, count: 1 })
  const count = pages.base === base ? pages.count : 1
  const full: StoreQuery = { ...query, offset: 0, limit: PAGE * count }
  const request = useStoreRequest(`search:${base}:${count}`, (signal) => storeService.search(full, signal))
  const [last, setLast] = useState<StoreResults | null>(null)
  if (request.data && request.data !== last) setLast(request.data)
  const data = request.data ?? last
  const loading = !request.data && request.status === 'loading'

  if (!data && loading) return <GridSkeleton />
  if (!data) {
    return (
      <StoreMessage
        tone={online ? 'error' : 'offline'}
        title={online ? 'Le catalogue est injoignable' : 'Vous êtes hors ligne'}
        action={<Button onClick={request.reload}>Réessayer</Button>}
      >
        {online ? request.error : 'La recherche dans le catalogue demande une connexion.'}
      </StoreMessage>
    )
  }
  return (
    <div className={`sresults ${loading ? 'is-loading' : ''}`} aria-busy={loading}>
      <StaleNotice offline={!online} error={request.stale ? request.error : data.cached ? 'cache' : null} />
      <p className="sresults__count" aria-live="polite">
        {data.total === 0 ? 'Aucun jeu' : `${data.total} jeu${data.total > 1 ? 'x' : ''}`}
        {loading && <span className="sresults__spinner" aria-label="Chargement" />}
      </p>
      {data.total === 0 ? (
        <StoreMessage title={emptyTitle} action={onReset && <Button onClick={onReset}>Réinitialiser les filtres</Button>}>
          {emptyText}
        </StoreMessage>
      ) : (
        <StoreGrid games={data.items} actions={actions} />
      )}
      {data.items.length < data.total && (
        <div className="sresults__more">
          <Button onClick={() => setPages({ base, count: count + 1 })} disabled={loading}>
            {loading ? 'Chargement…' : `Afficher plus (${data.total - data.items.length})`}
          </Button>
        </div>
      )}
    </div>
  )
}

/* ---------------- Découvrir ---------------- */

export function StoreDiscover({ actions }: { actions: CardActions }) {
  const facets = useStoreRequest('facets', (signal) => storeService.facets(signal))
  const showcase = useStoreRequest('search:showcase', (signal) =>
    storeService.search({ ...DEFAULT_QUERY, limit: 200 }, signal),
  )
  const [genre, setGenre] = useState<string | null>(null)
  const [sort, setSort] = useState<StoreSort>('popularity')
  const genres = useMemo(() => facets.data?.genres.slice(0, 12) ?? [], [facets.data])
  // Chaque genre est illustré par son jeu le plus populaire qui n'illustre
  // pas déjà un genre précédent (pas deux tuiles identiques).
  const covers = useMemo(() => {
    const map = new Map<string, StoreGame>()
    const used = new Set<string>()
    const items = showcase.data?.items ?? []
    for (const name of genres) {
      const pick =
        items.find((game) => game.heroUrl && game.genres.includes(name) && !used.has(game.id)) ??
        items.find((game) => game.heroUrl && game.genres.includes(name))
      if (pick) {
        map.set(name, pick)
        used.add(pick.id)
      }
    }
    return map
  }, [showcase.data, genres])

  return (
    <div className="store__body">
      <section>
        <h2 className="srail__title">Explorer par genre</h2>
        {genres.length === 0 ? (
          <div className="sgenres" aria-hidden="true">
            {Array.from({ length: 8 }, (_, i) => (
              <span key={i} className="sgenre skel" />
            ))}
          </div>
        ) : (
          <div className="sgenres">
            {genres.map((name) => {
              const game = covers.get(name)
              return (
                <button
                  key={name}
                  type="button"
                  className={`sgenre ${genre === name ? 'is-active' : ''}`}
                  aria-pressed={genre === name}
                  onClick={() => setGenre(genre === name ? null : name)}
                >
                  {game && <Art game={game} sources={wideSources(game)} />}
                  <span className="sgenre__label">{name}</span>
                </button>
              )
            })}
          </div>
        )}
      </section>
      <section className="sbrowse">
        <header className="sbrowse__head">
          <h2 className="srail__title">{genre ? genre : 'Tout le catalogue'}</h2>
          <Segmented label="Trier par" value={sort} options={SORT_OPTIONS} onChange={setSort} />
        </header>
        <Results
          query={{ ...DEFAULT_QUERY, genres: genre ? [genre] : [], sort }}
          actions={actions}
          emptyTitle="Aucun jeu dans ce genre"
        />
      </section>
    </div>
  )
}

/* ---------------- Promotions ---------------- */

const CUTS = [
  { value: '0', label: 'Toutes' },
  { value: '25', label: '−25 % et plus' },
  { value: '50', label: '−50 % et plus' },
  { value: '75', label: '−75 % et plus' },
] as const

const CEILINGS = [
  { value: 'any', label: 'Tous les prix' },
  { value: '10', label: 'Moins de 10 €' },
  { value: '20', label: 'Moins de 20 €' },
  { value: '40', label: 'Moins de 40 €' },
] as const

export function StoreDeals({ actions }: { actions: CardActions }) {
  const [cut, setCut] = useState<(typeof CUTS)[number]['value']>('0')
  const [ceiling, setCeiling] = useState<(typeof CEILINGS)[number]['value']>('any')
  const [sort, setSort] = useState<StoreSort>('cut')
  const best = useStoreRequest('search:best-deal', (signal) =>
    storeService.search({ ...DEFAULT_QUERY, dealsOnly: true, sort: 'cut', limit: 1 }, signal),
  )
  const top = best.data?.items[0]
  return (
    <div className="store__body">
      {top && (
        <button type="button" className="sdeal" onClick={() => actions.onOpen(top)} data-store-game={top.id}>
          <Art game={top} sources={heroSources(top)} eager />
          <span className="sdeal__shade" aria-hidden="true" />
          <span className="sdeal__content">
            <span className="shero__kicker">
              <TagIcon /> Plus forte réduction du moment
            </span>
            <span className="sdeal__title">{top.title}</span>
            <span className="sdeal__cut">−{top.price?.cut} %</span>
          </span>
        </button>
      )}
      <div className="sfilters sfilters--inline">
        <Segmented label="Réduction minimale" value={cut} options={CUTS} onChange={setCut} />
        <Segmented label="Prix maximal" value={ceiling} options={CEILINGS} onChange={setCeiling} />
        <Segmented
          label="Trier par"
          value={sort}
          options={SORT_OPTIONS.filter((o) => o.value !== 'release')}
          onChange={setSort}
        />
      </div>
      <Results
        query={{
          ...DEFAULT_QUERY,
          dealsOnly: true,
          minCut: cut === '0' ? null : Number(cut),
          maxPrice: ceiling === 'any' ? null : Number(ceiling),
          sort,
        }}
        actions={actions}
        emptyTitle="Aucune promotion ne correspond"
        emptyText="Élargissez la réduction minimale ou le prix maximal."
        onReset={() => {
          setCut('0')
          setCeiling('any')
        }}
      />
    </div>
  )
}

/* ---------------- Recherche ---------------- */

const RELEASES = [
  { value: 'any', label: 'Toutes' },
  { value: 'recent', label: 'Moins d’un an' },
  { value: 'released', label: 'Disponibles' },
  { value: 'upcoming', label: 'À venir' },
] as const

type Filters = Omit<StoreQuery, 'offset' | 'limit' | 'text'>
const DEFAULT_FILTERS: Filters = {
  genres: [],
  publisher: null,
  minPrice: null,
  maxPrice: null,
  freeOnly: false,
  dealsOnly: false,
  release: 'any',
  minCut: null,
  sort: 'popularity',
}

const parsePrice = (value: string) => {
  const n = Number(value.replace(',', '.'))
  return value.trim() === '' || !Number.isFinite(n) || n < 0 ? null : n
}

export function StoreSearch({ actions, focusToken }: { actions: CardActions; focusToken: number }) {
  const [text, setText] = useState('')
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS)
  const [minText, setMinText] = useState('')
  const [maxText, setMaxText] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const facets = useStoreRequest('facets', (signal) => storeService.facets(signal))
  // Une requête par pause de frappe, pas une par touche.
  const debouncedText = useDebounced(text.trim(), 300)
  const minPrice = useDebounced(minText, 400)
  const maxPrice = useDebounced(maxText, 400)
  const prices = { min: parsePrice(minPrice), max: parsePrice(maxPrice) }

  useEffect(() => {
    if (focusToken) input.current?.focus()
  }, [focusToken])

  const set = <K extends keyof Filters>(key: K, value: Filters[K]) => setFilters((f) => ({ ...f, [key]: value }))
  const toggleGenre = (genre: string) =>
    set('genres', filters.genres.includes(genre) ? filters.genres.filter((g) => g !== genre) : [...filters.genres, genre])
  const reset = () => {
    setFilters(DEFAULT_FILTERS)
    setMinText('')
    setMaxText('')
  }
  const active =
    filters.genres.length + Number(!!filters.publisher) + Number(filters.freeOnly) + Number(filters.dealsOnly) +
    Number(filters.release !== 'any') + Number(prices.min !== null) + Number(prices.max !== null)

  return (
    <div className="store__body ssearch">
      <label className="ssearch__box">
        <SearchIcon />
        <input
          ref={input}
          className="ssearch__input"
          type="search"
          placeholder="Rechercher un jeu, une licence…"
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              input.current?.blur()
              document.querySelector<HTMLElement>('.ssearch .scard__open')?.focus()
            }
          }}
          aria-label="Rechercher dans le Store"
        />
        <kbd className="ssearch__kbd">/</kbd>
      </label>

      <div className="ssearch__layout">
        <aside className="sfilters" aria-label="Filtres">
          <div className="sfilters__head">
            <h2 className="center__subtitle">Filtres{active ? ` · ${active}` : ''}</h2>
            {active > 0 && (
              <button type="button" className="slink" onClick={reset}>
                Effacer
              </button>
            )}
          </div>

          <div className="sfilter">
            <span className="sfilter__label">Prix</span>
            <div className="sfilter__toggles">
              <label className="sfilter__toggle">
                Gratuits uniquement
                <Toggle checked={filters.freeOnly} onChange={(v) => set('freeOnly', v)} label="Gratuits uniquement" />
              </label>
              <label className="sfilter__toggle">
                En promotion uniquement
                <Toggle checked={filters.dealsOnly} onChange={(v) => set('dealsOnly', v)} label="En promotion uniquement" />
              </label>
            </div>
            <div className="sfilter__range">
              <input className="field" inputMode="decimal" placeholder="Min €" value={minText} onChange={(e) => setMinText(e.target.value)} aria-label="Prix minimum en euros" />
              <span aria-hidden="true">—</span>
              <input className="field" inputMode="decimal" placeholder="Max €" value={maxText} onChange={(e) => setMaxText(e.target.value)} aria-label="Prix maximum en euros" />
            </div>
          </div>

          <div className="sfilter">
            <span className="sfilter__label">Date de sortie</span>
            <Segmented label="Date de sortie" value={filters.release} options={RELEASES} onChange={(v) => set('release', v)} />
          </div>

          <div className="sfilter">
            <span className="sfilter__label">Genres</span>
            <div className="schips">
              {(facets.data?.genres ?? []).map((genre) => (
                <button
                  key={genre}
                  type="button"
                  className={`schip ${filters.genres.includes(genre) ? 'is-on' : ''}`}
                  aria-pressed={filters.genres.includes(genre)}
                  onClick={() => toggleGenre(genre)}
                >
                  {genre}
                </button>
              ))}
            </div>
          </div>

          <div className="sfilter">
            <span className="sfilter__label">Éditeur</span>
            <select
              className="field"
              value={filters.publisher ?? ''}
              onChange={(event) => set('publisher', event.target.value || null)}
              aria-label="Éditeur"
            >
              <option value="">Tous les éditeurs</option>
              {(facets.data?.publishers ?? []).map((publisher) => (
                <option key={publisher} value={publisher}>
                  {publisher}
                </option>
              ))}
            </select>
          </div>
        </aside>

        <section className="sbrowse">
          <header className="sbrowse__head">
            <h2 className="srail__title">{debouncedText ? `Résultats pour « ${debouncedText} »` : 'Catalogue'}</h2>
            <Segmented label="Trier par" value={filters.sort} options={SORT_OPTIONS} onChange={(v) => set('sort', v)} />
          </header>
          <Results
            query={{ ...filters, text: debouncedText, minPrice: prices.min, maxPrice: prices.max }}
            actions={actions}
            emptyTitle={debouncedText ? `Aucun jeu ne correspond à « ${debouncedText} »` : 'Aucun jeu ne correspond aux filtres'}
            emptyText="Vérifiez l’orthographe ou retirez des filtres."
            onReset={active ? reset : undefined}
          />
        </section>
      </div>
    </div>
  )
}
