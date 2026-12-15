import { useEffect, useRef, useState } from 'react'
import { friendlyError } from '../../../services/friendsService'
import { groupService } from '../../../services/groupService'
import { EMOJI_CATEGORIES, searchEmojis } from '../../../social/emojis'
import { pushRecent, readRecents } from '../../../social/recents'
import { STICKER_PACKS, STICKERS, stickerById } from '../../../social/stickers'
import { SearchIcon, StarIcon } from '../../Icons'
import { StickerArt } from './StickerArt'

export type ExpressionTab = 'emoji' | 'sticker'

/** Favoris du joueur, chargés une fois par session (le serveur fait foi). */
let favoritesCache: string[] | null = null

/**
 * Emojis et stickers au-dessus de la saisie.
 * - Emojis : récents, catégories, recherche en français ; un clic insère
 *   l'emoji dans le message (le sélecteur reste ouvert).
 * - Stickers : favoris (étoile au survol), récents, collections ; un clic
 *   envoie le sticker et ferme.
 * Échap ou un clic à côté ferme.
 */
export function ExpressionPicker({
  tab,
  onTab,
  emojiOnly = false,
  onEmoji,
  onSticker,
  onClose,
  onNotice,
}: {
  tab: ExpressionTab
  onTab: (tab: ExpressionTab) => void
  /** Réaction à un message : emojis seulement, pas d'onglet Stickers. */
  emojiOnly?: boolean
  onEmoji: (emoji: string) => void
  onSticker: (id: string) => void
  onClose: () => void
  onNotice?: (text: string) => void
}) {
  const root = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const [emojiRecents, setEmojiRecents] = useState(() => readRecents('emoji'))
  const [stickerRecents] = useState(() => readRecents('sticker').filter((id) => stickerById(id)))
  const [favorites, setFavorites] = useState<string[] | null>(favoritesCache)

  useEffect(() => {
    if (favoritesCache) return
    let live = true
    groupService
      .stickerFavorites()
      .then((list) => {
        favoritesCache = list
        if (live) setFavorites(list)
      })
      .catch(() => live && setFavorites([]))
    return () => {
      live = false
    }
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopImmediatePropagation()
      onClose()
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null
      if (root.current && target && !root.current.contains(target) && !target.closest('.chat-compose__expr')) onClose()
    }
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('pointerdown', onPointerDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('pointerdown', onPointerDown, true)
    }
  }, [onClose])

  const pickEmoji = (emoji: string) => {
    setEmojiRecents(pushRecent('emoji', emoji))
    onEmoji(emoji)
  }

  const pickSticker = (id: string) => {
    pushRecent('sticker', id)
    onSticker(id)
  }

  const toggleFavorite = (id: string) => {
    const current = favorites ?? []
    const on = !current.includes(id)
    const optimistic = on ? [id, ...current] : current.filter((item) => item !== id)
    setFavorites(optimistic)
    favoritesCache = optimistic
    groupService
      .setStickerFavorite(id, on)
      .then((list) => {
        favoritesCache = list
        setFavorites(list)
      })
      .catch((error) => {
        favoritesCache = current
        setFavorites(current)
        onNotice?.(friendlyError(error))
      })
  }

  const scrollTo = (id: string) => root.current?.querySelector(`[data-section="${id}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' })

  const term = query.trim().toLowerCase()
  const emojiResults = tab === 'emoji' && term ? searchEmojis(term) : null
  const stickerResults =
    tab === 'sticker' && term
      ? STICKERS.filter((sticker) => sticker.label.toLowerCase().includes(term) || sticker.text.toLowerCase().includes(term) || sticker.id.includes(term))
      : null

  const stickerTile = (id: string, key = id) => {
    const sticker = stickerById(id)
    if (!sticker) return null
    const favorite = favorites?.includes(id) ?? false
    return (
      <li key={key} className="expr-sticker">
        <button type="button" className="expr-sticker__send" onClick={() => pickSticker(id)} title={sticker.label} aria-label={`Envoyer le sticker « ${sticker.label} »`}>
          <StickerArt id={id} size={72} />
        </button>
        <button
          type="button"
          className={`expr-sticker__star ${favorite ? 'is-on' : ''}`}
          onClick={() => toggleFavorite(id)}
          disabled={favorites === null}
          aria-pressed={favorite}
          aria-label={favorite ? `Retirer « ${sticker.label} » des favoris` : `Ajouter « ${sticker.label} » aux favoris`}
          title={favorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}
        >
          <StarIcon filled={favorite} />
        </button>
      </li>
    )
  }

  const emojiButton = (emoji: string, key: string) => (
    <li key={key}>
      <button type="button" className="expr-emoji" onClick={() => pickEmoji(emoji)} aria-label={emoji}>
        {emoji}
      </button>
    </li>
  )

  return (
    <div className="expr-picker" ref={root} role="dialog" aria-label={tab === 'emoji' ? 'Emojis' : 'Stickers'}>
      {emojiOnly ? (
        <p className="expr-picker__title">Réagir avec…</p>
      ) : (
      <div className="expr-picker__tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'emoji'} className={tab === 'emoji' ? 'is-active' : ''} onClick={() => {
            setQuery('')
            onTab('emoji')
          }}>
          Emojis
        </button>
        <button type="button" role="tab" aria-selected={tab === 'sticker'} className={tab === 'sticker' ? 'is-active' : ''} onClick={() => {
            setQuery('')
            onTab('sticker')
          }}>
          Stickers
        </button>
      </div>
      )}

      <label className="gif-picker__search expr-picker__search">
        <SearchIcon />
        <input
          type="search"
          value={query}
          maxLength={40}
          placeholder={tab === 'emoji' ? 'Rechercher un emoji (ex. rire, gg, feu)' : 'Rechercher un sticker'}
          aria-label={tab === 'emoji' ? 'Rechercher un emoji' : 'Rechercher un sticker'}
          onChange={(event) => setQuery(event.target.value)}
          autoFocus
        />
      </label>

      {tab === 'emoji' && !term && (
        <nav className="expr-picker__nav" aria-label="Catégories">
          {emojiRecents.length > 0 && (
            <button type="button" onClick={() => scrollTo('recents')} title="Récents" aria-label="Récents">
              🕘
            </button>
          )}
          {EMOJI_CATEGORIES.map((category) => (
            <button key={category.id} type="button" onClick={() => scrollTo(category.id)} title={category.label} aria-label={category.label}>
              {category.icon}
            </button>
          ))}
        </nav>
      )}

      <div className="expr-picker__body">
        {tab === 'emoji' &&
          (emojiResults ? (
            emojiResults.length > 0 ? (
              <ul className="expr-picker__emojis">{emojiResults.map((emoji) => emojiButton(emoji, emoji))}</ul>
            ) : (
              <p className="is-muted gif-picker__hint">Aucun emoji pour « {query.trim()} ».</p>
            )
          ) : (
            <>
              {emojiRecents.length > 0 && (
                <section data-section="recents">
                  <h4>Récents</h4>
                  <ul className="expr-picker__emojis">{emojiRecents.map((emoji) => emojiButton(emoji, `r-${emoji}`))}</ul>
                </section>
              )}
              {EMOJI_CATEGORIES.map((category) => (
                <section key={category.id} data-section={category.id}>
                  <h4>{category.label}</h4>
                  <ul className="expr-picker__emojis">{category.items.map((item) => emojiButton(item.char, item.char))}</ul>
                </section>
              ))}
            </>
          ))}

        {tab === 'sticker' &&
          (stickerResults ? (
            stickerResults.length > 0 ? (
              <ul className="expr-picker__stickers">{stickerResults.map((sticker) => stickerTile(sticker.id))}</ul>
            ) : (
              <p className="is-muted gif-picker__hint">Aucun sticker pour « {query.trim()} ».</p>
            )
          ) : (
            <>
              <section>
                <h4>Favoris</h4>
                {favorites === null ? (
                  <p className="is-muted expr-picker__empty">Chargement…</p>
                ) : favorites.length === 0 ? (
                  <p className="is-muted expr-picker__empty">Survolez un sticker et cliquez sur l’étoile pour le retrouver ici.</p>
                ) : (
                  <ul className="expr-picker__stickers">{favorites.map((id) => stickerTile(id, `f-${id}`))}</ul>
                )}
              </section>
              {stickerRecents.length > 0 && (
                <section>
                  <h4>Récents</h4>
                  <ul className="expr-picker__stickers">{stickerRecents.slice(0, 8).map((id) => stickerTile(id, `r-${id}`))}</ul>
                </section>
              )}
              {STICKER_PACKS.map((pack) => (
                <section key={pack.id}>
                  <h4>{pack.label}</h4>
                  <ul className="expr-picker__stickers">{STICKERS.filter((sticker) => sticker.pack === pack.id).map((sticker) => stickerTile(sticker.id))}</ul>
                </section>
              ))}
            </>
          ))}
      </div>
    </div>
  )
}
