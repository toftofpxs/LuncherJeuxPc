import { useEffect, useRef, useState } from 'react'
import { useFriends } from '../../hooks/useFriends'
import { groupActions } from '../../hooks/useGroups'
import type { Recap } from '../../lib/wrapped'
import { CARD_FORMATS, CARD_KINDS, canvasBlob, renderCard, shareCaption, type CardColors, type CardFormat, type CardKind } from '../../lib/wrappedCards'
import { friendlyError } from '../../services/friendsService'
import { prepareImage, saveImage } from '../../services/groupService'
import { Segmented } from '../Controls'

type Props = {
  recap: Recap
  initialKind: CardKind
  colors: CardColors
  onClose: () => void
}

/**
 * Partage d'une carte Gaming Wrapped : aperçu en pleine définition,
 * téléchargement (PNG), copie dans le presse-papiers (à coller dans Discord,
 * un réseau social…) et envoi à un ami par message privé.
 */
export function WrappedShare({ recap, initialKind, colors, onClose }: Props) {
  const friends = useFriends()
  const kinds = CARD_KINDS.filter((kind) => (kind.id === 'top' ? !!recap.top : kind.id === 'top5' ? recap.games.length > 1 : true))
  const [kind, setKind] = useState<CardKind>(kinds.some((item) => item.id === initialKind) ? initialKind : 'summary')
  const [format, setFormat] = useState<CardFormat>('square')
  const [image, setImage] = useState<{ key: string; url: string; blob: Blob } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const [sending, setSending] = useState<string | null>(null)
  const [picking, setPicking] = useState(false)
  const first = useRef<HTMLDivElement>(null)
  const key = `${kind}:${format}`

  useEffect(() => {
    let alive = true
    let url: string | null = null
    renderCard(recap, kind, format, colors)
      .then(canvasBlob)
      .then((blob) => {
        if (!alive) return
        url = URL.createObjectURL(blob)
        setImage({ key, url, blob })
        setError(null)
      })
      .catch((failure) => alive && setError(friendlyError(failure)))
    return () => {
      alive = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [recap, kind, format, colors, key])

  useEffect(() => {
    first.current?.querySelector<HTMLButtonElement>('button')?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopImmediatePropagation()
      onClose()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [onClose])

  const ready = image?.key === key ? image : null
  const fileName = `gaming-wrapped-${recap.period}-${kind}-${format}`

  const download = async () => {
    if (!ready) return
    try {
      if (await saveImage(ready.url, 'image/png', fileName)) setStatus('Image enregistrée.')
    } catch (failure) {
      setError(friendlyError(failure))
    }
  }

  const copy = async () => {
    if (!ready) return
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': ready.blob })])
      setStatus('Image copiée : colle-la dans Discord, un message ou un réseau social.')
    } catch {
      setError('Copie impossible ici : enregistre plutôt l’image.')
    }
  }

  const copyCaption = async () => {
    try {
      await navigator.clipboard.writeText(`${shareCaption(recap, kind)} #GamingWrapped`)
      setStatus('Texte copié.')
    } catch {
      setError('Copie du texte impossible.')
    }
  }

  const sendTo = async (friendId: string, name: string) => {
    if (!ready || sending) return
    setSending(friendId)
    setError(null)
    try {
      const groupId = await groupActions.ensureDirect(friendId)
      const prepared = await prepareImage(new File([ready.blob], `${fileName}.png`, { type: 'image/png' }))
      groupActions.send(groupId, shareCaption(recap, kind), [prepared])
      setStatus(`Envoyé à ${name}.`)
      setPicking(false)
    } catch (failure) {
      setError(friendlyError(failure))
    } finally {
      setSending(null)
    }
  }

  return (
    <div className="dialog-backdrop wshare-layer" onPointerDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="dialog wshare" role="dialog" aria-modal="true" aria-labelledby="wshare-title">
        <div className="wshare__preview" data-format={format}>
          {ready ? <img src={ready.url} alt={`Aperçu : ${shareCaption(recap, kind)}`} /> : <span className="wshare__loading">Création de l’image…</span>}
        </div>
        <div className="wshare__side" ref={first}>
          <h2 id="wshare-title">Partager mon Wrapped</h2>
          <div className="wshare__field">
            <span>Carte</span>
            <Segmented label="Carte" value={kind} options={kinds.map((item) => ({ value: item.id, label: item.label }))} onChange={setKind} />
          </div>
          <div className="wshare__field">
            <span>Format</span>
            <Segmented label="Format" value={format} options={CARD_FORMATS.map((item) => ({ value: item.id, label: item.label }))} onChange={setFormat} />
            <small>{CARD_FORMATS.find((item) => item.id === format)?.hint}</small>
          </div>
          <div className="wshare__actions">
            <button type="button" className="button button--primary" disabled={!ready} onClick={() => void download()}>
              Télécharger l’image
            </button>
            <button type="button" className="button button--secondary" disabled={!ready} onClick={() => void copy()}>
              Copier l’image
            </button>
            <button type="button" className="button button--secondary" onClick={() => void copyCaption()}>
              Copier le texte
            </button>
            {friends.userId && friends.friends.length > 0 && (
              <button type="button" className="button button--secondary" disabled={!ready} aria-expanded={picking} onClick={() => setPicking((open) => !open)}>
                Envoyer à un ami
              </button>
            )}
          </div>
          {picking && (
            <ul className="wshare__friends" aria-label="Amis">
              {friends.friends.map((friend) => (
                <li key={friend.id}>
                  <button type="button" disabled={!!sending} onClick={() => void sendTo(friend.id, friend.username)}>
                    {friend.avatarUrl ? <img src={friend.avatarUrl} alt="" /> : <span className="wshare__initial">{friend.username[0]?.toUpperCase()}</span>}
                    <span>{friend.username}</span>
                    {sending === friend.id && <small>Envoi…</small>}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {status && !error && <p className="wshare__status">{status}</p>}
          {error && <p className="wshare__status is-error">{error}</p>}
          <div className="dialog__actions">
            <button type="button" className="button button--secondary" onClick={onClose}>
              Fermer
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
