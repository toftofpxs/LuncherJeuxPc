import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useWishlist, wishlistActions } from '../../hooks/useStore'
import { findInLibrary } from '../../lib/storePresentation'
import { storeService, type LibraryProfile } from '../../services/storeService'
import { STORE_SECTIONS, type StoreGame, type StoreSection } from '../../types/store'
import type { Game } from '../../types/game'
import { BagIcon } from '../Icons'
import { StoreDeals, StoreDiscover, StoreSearch } from './StoreBrowse'
import { StoreGamePage } from './StoreGamePage'
import { StoreHome } from './StoreHome'
import type { CardActions } from './StoreParts'
import { StoreWishlist } from './StoreWishlist'
import './store.css'

type Props = {
  library: Game[]
  section: StoreSection
  onSectionChange: (section: StoreSection) => void
  /** Fiche ouverte (gérée par l'application : Retour la ferme d'abord). */
  gameId: string | null
  onOpenGame: (id: string | null) => void
  /** Incrémenté par le raccourci de recherche (/ ou Ctrl+F). */
  searchFocus: number
  onNotice: (message: string) => void
  onOpenExternal: (url: string) => void
  onOpenInLibrary: (id: string) => void
}

/** Genres de la bibliothèque, pondérés par le temps de jeu. */
function libraryProfile(library: Game[]): LibraryProfile {
  const weight = new Map<string, number>()
  for (const game of library) {
    for (const genre of game.genres) weight.set(genre, (weight.get(genre) ?? 0) + 1 + game.playtimeMinutes / 600)
  }
  return {
    genres: [...weight.entries()].sort((a, b) => b[1] - a[1]).map(([genre]) => genre),
    ownedSteamIds: library
      .map((game) => game.steamAppId ?? (game.platform === 'steam' ? game.platformId : null))
      .filter((id): id is string => !!id),
  }
}

export function StorePage({
  library,
  section,
  onSectionChange,
  gameId,
  onOpenGame,
  searchFocus,
  onNotice,
  onOpenExternal,
  onOpenInLibrary,
}: Props) {
  const wishlist = useWishlist()
  const wishedIds = useMemo(() => new Set(wishlist.map((entry) => entry.gameId)), [wishlist])
  const profile = useMemo(() => libraryProfile(library), [library])
  // Jeu installé correspondant (identifiant Steam, sinon titre exact).
  const ownedGame = useCallback((game: StoreGame) => findInLibrary(game, library), [library])

  const toggleWish = useCallback(
    async (game: StoreGame) => {
      try {
        const added = await wishlistActions.toggle(game.id)
        onNotice(added ? `${game.title} ajouté à la wishlist` : `${game.title} retiré de la wishlist`)
      } catch (error) {
        onNotice(error instanceof Error ? error.message : String(error))
      }
    },
    [onNotice],
  )

  const actions: CardActions = useMemo(
    () => ({
      owned: (game) => !!ownedGame(game),
      wished: (game) => wishedIds.has(game.id),
      onOpen: (game) => onOpenGame(game.id),
      onWish: (game) => void toggleWish(game),
    }),
    [ownedGame, wishedIds, onOpenGame, toggleWish],
  )

  const [visited, setVisited] = useState(() => new Set<StoreSection>([section]))
  if (!visited.has(section)) setVisited(new Set([...visited, section]))

  // Chaque section (et chaque fiche) garde sa position de défilement.
  const page = useRef<HTMLDivElement>(null)
  const positions = useRef(new Map<string, number>())
  const view = gameId ? `detail:${gameId}` : section
  const previous = useRef(view)
  useLayoutEffect(() => {
    const element = page.current
    if (!element || previous.current === view) return
    positions.current.set(previous.current, element.scrollTop)
    previous.current = view
    element.scrollTop = gameId ? 0 : (positions.current.get(view) ?? 0)
  }, [view, gameId])

  return (
    <div className={`page store store--${gameId ? 'detail' : section}`} ref={page}>
      <header className="store__head">
        <h1 className="store__brand">
          <BagIcon />
          Store
        </h1>
        <nav className="store__nav" aria-label="Sections du Store" data-hscroll="">
          {STORE_SECTIONS.map((item) => {
            const active = item.id === section && !gameId
            return (
              <button
                key={item.id}
                type="button"
                className={`tab ${item.id === section ? 'is-active' : ''} ${active ? '' : 'is-dim'}`}
                aria-current={active ? 'page' : undefined}
                onClick={() => {
                  onOpenGame(null)
                  onSectionChange(item.id)
                }}
              >
                {item.label}
                {item.id === 'wishlist' && wishlist.length > 0 && <span className="store__count">{wishlist.length}</span>}
              </button>
            )
          })}
        </nav>
        {storeService.demo && (
          <span
            className="store__demo"
            title="Prix, réductions, notes et offres fictifs : les sources de données ne sont pas encore branchées."
          >
            Données de démonstration
          </span>
        )}
      </header>

      {gameId && (
        <StoreGamePage
          key={gameId}
          gameId={gameId}
          owned={ownedGame}
          onWish={(game) => void toggleWish(game)}
          onOpenExternal={onOpenExternal}
          onOpenInLibrary={onOpenInLibrary}
        />
      )}
      {/* Une section visitée reste montée (masquée) : ses filtres, sa saisie
          et ses résultats sont intacts au retour. */}
      {STORE_SECTIONS.filter((item) => visited.has(item.id)).map((item) => (
        <div key={item.id} className="store__section" hidden={!!gameId || item.id !== section}>
          {item.id === 'home' ? (
            <StoreHome profile={profile} actions={actions} />
          ) : item.id === 'discover' ? (
            <StoreDiscover actions={actions} />
          ) : item.id === 'deals' ? (
            <StoreDeals actions={actions} />
          ) : item.id === 'wishlist' ? (
            <StoreWishlist actions={actions} onBrowse={() => onSectionChange('discover')} />
          ) : (
            <StoreSearch actions={actions} focusToken={searchFocus} />
          )}
        </div>
      ))}
    </div>
  )
}
