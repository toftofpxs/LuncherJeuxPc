import { useEffect, useRef, useState } from 'react'
import { friendlyError } from '../../../services/friendsService'
import { groupService, type GifResult, type GroupGif } from '../../../services/groupService'
import { SearchIcon } from '../../Icons'

type Page = { query: string; items: GifResult[]; next: number | null }

/** Tendances gardées 5 min pour la session (rouvrir le sélecteur ne relance pas GIPHY). */
let trending: { page: Page; at: number } | null = null
const freshTrending = () => (trending && Date.now() - trending.at < 5 * 60_000 ? trending.page : null)

/**
 * Sélecteur de GIF au-dessus de la saisie : tendances, recherche (après une
 * courte pause de frappe), défilement infini ; un clic envoie le GIF. Échap
 * ou un clic à côté ferme. Mention « Powered by GIPHY » obligatoire.
 */
export function GifPicker({ onPick, onClose }: { onPick: (gif: GroupGif) => void; onClose: () => void }) {
  const [query, setQuery] = useState('')
  const [found, setPage] = useState<Page | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const request = useRef(0)

  // Recherche : 350 ms après la dernière frappe (tendances si le champ est vide).
  useEffect(() => {
    const text = query.trim()
    if (!text && freshTrending()) return
    const id = ++request.current
    const timer = setTimeout(
      () => {
        setLoading(true)
        setError(null)
        groupService
          .searchGifs(text)
          .then((result) => {
            if (id !== request.current) return
            const next = { query: text, ...result }
            if (!text) trending = { page: next, at: Date.now() }
            setPage(next)
          })
          .catch((problem) => id === request.current && setError(friendlyError(problem)))
          .finally(() => id === request.current && setLoading(false))
      },
      text ? 350 : 0,
    )
    return () => clearTimeout(timer)
  }, [query])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopImmediatePropagation()
      onClose()
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null
      if (root.current && target && !root.current.contains(target) && !target.closest('.chat-compose__gif')) onClose()
    }
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('pointerdown', onPointerDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('pointerdown', onPointerDown, true)
    }
  }, [onClose])

  // Champ vide : tendances en cache s'il y en a.
  const page = !query.trim() ? (freshTrending() ?? found) : found

  const loadMore = () => {
    if (!page || page.next === null || loading) return
    const id = ++request.current
    setLoading(true)
    groupService
      .searchGifs(page.query, page.next)
      .then((result) => {
        if (id !== request.current) return
        // Doublons possibles d'une page à l'autre chez GIPHY : écartés.
        const seen = new Set(page.items.map((item) => item.id))
        const next = { query: page.query, items: [...page.items, ...result.items.filter((item) => !seen.has(item.id))], next: result.next }
        if (!page.query) trending = { page: next, at: Date.now() }
        setPage(next)
      })
      .catch((problem) => id === request.current && setError(friendlyError(problem)))
      .finally(() => id === request.current && setLoading(false))
  }

  const items = page?.items ?? []

  return (
    <div className="gif-picker" ref={root} role="dialog" aria-label="Choisir un GIF">
      <label className="gif-picker__search">
        <SearchIcon />
        <input
          type="search"
          value={query}
          maxLength={50}
          placeholder="Rechercher sur GIPHY"
          aria-label="Rechercher un GIF"
          onChange={(event) => {
            setQuery(event.target.value)
            setError(null)
          }}
          autoFocus
        />
      </label>
      <div
        className="gif-picker__grid"
        onScroll={(event) => {
          const element = event.currentTarget
          if (element.scrollHeight - element.scrollTop - element.clientHeight < 200) loadMore()
        }}
      >
        {!page && !error && <p className="is-muted gif-picker__hint">Chargement…</p>}
        {error && <p className="settings__note is-error gif-picker__hint">{error}</p>}
        {page && items.length === 0 && !loading && !error && <p className="is-muted gif-picker__hint">Aucun GIF pour « {query.trim()} ».</p>}
        <div className="gif-picker__columns">
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              className="gif-picker__item"
              style={{ aspectRatio: `${item.preview.width} / ${item.preview.height}` }}
              onClick={() => onPick({ id: item.id, width: item.width, height: item.height, title: item.title })}
              title={item.title || undefined}
              aria-label={item.title ? `Envoyer le GIF « ${item.title} »` : 'Envoyer ce GIF'}
            >
              <img src={item.preview.url} alt="" loading="lazy" decoding="async" draggable={false} />
            </button>
          ))}
        </div>
        {loading && page && <p className="is-muted gif-picker__hint">Chargement…</p>}
      </div>
      <footer className="gif-picker__footer">
        <span>{query.trim() ? 'Résultats' : 'Tendances'}</span>
        <span className="gif-picker__brand">Powered by GIPHY</span>
      </footer>
    </div>
  )
}
