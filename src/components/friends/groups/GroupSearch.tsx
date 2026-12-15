import { useEffect, useRef, useState, type ReactNode } from 'react'
import { friendlyError } from '../../../services/friendsService'
import { groupService, type GroupSearchHit } from '../../../services/groupService'
import { CloseIcon, SearchIcon } from '../../Icons'
import { PlayerAvatar } from '../PlayerAvatar'
import { fullWhen, shortWhen } from '../chatDates'
import { fold } from './groupFormat'

/** Extrait autour de la première occurrence, occurrence surlignée. */
function excerpt(body: string, needle: string): ReactNode {
  const folded = fold(body)
  const at = folded.indexOf(fold(needle))
  if (at < 0) return body.length > 160 ? `${body.slice(0, 160)}…` : body
  const start = Math.max(0, at - 50)
  const end = Math.min(body.length, at + needle.length + 90)
  return (
    <>
      {start > 0 && '…'}
      {body.slice(start, at)}
      <mark>{body.slice(at, at + needle.length)}</mark>
      {body.slice(at + needle.length, end)}
      {end < body.length && '…'}
    </>
  )
}

/**
 * Recherche dans les messages du groupe ou de la conversation privée (panneau de droite) : après une
 * courte pause de frappe, 30 résultats par page ; un clic amène au message.
 */
export function GroupSearch({ groupId, onJump, onClose }: { groupId: string; onJump: (id: string) => void; onClose: () => void }) {
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<GroupSearchHit[] | null>(null)
  const [more, setMore] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const request = useRef(0)
  const text = query.trim()

  useEffect(() => {
    const id = ++request.current
    if (text.length < 2) return
    const timer = setTimeout(() => {
      setLoading(true)
      setError(null)
      groupService
        .searchMessages(groupId, text)
        .then((found) => {
          if (id !== request.current) return
          setHits(found)
          setMore(found.length === 30)
        })
        .catch((problem) => id === request.current && setError(friendlyError(problem)))
        .finally(() => id === request.current && setLoading(false))
    }, 300)
    return () => clearTimeout(timer)
  }, [groupId, text])

  const loadMore = () => {
    const last = hits?.[hits.length - 1]
    if (!last || loading) return
    const id = ++request.current
    setLoading(true)
    groupService
      .searchMessages(groupId, text, { at: last.createdAt, id: last.id })
      .then((found) => {
        if (id !== request.current) return
        setHits((current) => [...(current ?? []), ...found])
        setMore(found.length === 30)
      })
      .catch((problem) => id === request.current && setError(friendlyError(problem)))
      .finally(() => id === request.current && setLoading(false))
  }

  const shown = text.length >= 2 ? hits : null

  return (
    <aside className="group-info group-search" aria-label="Rechercher dans la conversation">
      <header className="group-search__head">
        <h3>Rechercher</h3>
        <button type="button" className="group-search__close" onClick={onClose} aria-label="Fermer la recherche">
          <CloseIcon />
        </button>
      </header>
      <label className="gif-picker__search group-search__field">
        <SearchIcon />
        <input
          type="search"
          value={query}
          maxLength={100}
          placeholder="Mot, phrase…"
          aria-label="Rechercher dans les messages"
          onChange={(event) => {
            setQuery(event.target.value)
            setError(null)
            if (event.target.value.trim().length < 2) setHits(null)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation()
              onClose()
            }
          }}
          autoFocus
        />
      </label>
      <div className="group-search__results" aria-live="polite">
        {text.length < 2 && <p className="is-muted">Tapez au moins 2 caractères. Seul le texte des messages est cherché.</p>}
        {error && <p className="settings__note is-error">{error}</p>}
        {shown && shown.length === 0 && !loading && !error && <p className="is-muted">Aucun message ne contient « {text} ».</p>}
        {shown && shown.length > 0 && (
          <>
            <p className="is-muted group-search__count">
              {shown.length}
              {more ? '+' : ''} résultat{shown.length > 1 ? 's' : ''}
            </p>
            <ul>
              {shown.map((hit) => (
                <li key={hit.id}>
                  <button type="button" className="group-search__hit" onClick={() => onJump(hit.id)}>
                    <PlayerAvatar url={hit.avatarUrl} name={hit.senderName ?? '?'} size="small" />
                    <span>
                      <span className="group-search__meta">
                        <strong>{hit.senderName ?? 'Joueur supprimé'}</strong>
                        <time dateTime={hit.createdAt} title={fullWhen(hit.createdAt)}>
                          {shortWhen(hit.createdAt)}
                        </time>
                      </span>
                      <span className="group-search__body">{excerpt(hit.body, text)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {more && (
              <button type="button" className="button button--secondary group-search__more" onClick={loadMore} disabled={loading}>
                {loading ? 'Chargement…' : 'Plus de résultats'}
              </button>
            )}
          </>
        )}
        {loading && !shown && <p className="is-muted">Recherche…</p>}
      </div>
    </aside>
  )
}
