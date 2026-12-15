import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent, type ReactNode } from 'react'
import { useFriends } from '../../../hooks/useFriends'
import { groupActions, livePartner, useGroups } from '../../../hooks/useGroups'
import { friendlyError } from '../../../services/friendsService'
import {
  GROUP_MESSAGE_MAX,
  MEDIA_LIMITS,
  gifUrls,
  groupService,
  prepareImage,
  type ChatGroup,
  type GroupAttachment,
  type GroupGif,
  type GroupMessage,
  type PreparedImage,
} from '../../../services/groupService'
import type { Confirmation } from '../../ConfirmDialog'
import { Button } from '../../Controls'
import { CloseIcon, ImageIcon, SendIcon, SmileIcon, StickerIcon } from '../../Icons'
import { isJumboEmoji } from '../../../social/emojis'
import { ExpressionPicker, type ExpressionTab } from '../stickers/ExpressionPicker'
import { StickerArt } from '../stickers/StickerArt'
import { PlayerAvatar } from '../PlayerAvatar'
import { dayLabel, fullWhen, sameDay, time } from '../chatDates'
import { GroupAvatar } from './GroupAvatar'
import { membersLabel } from './groupFormat'
import { GifPicker } from './GifPicker'
import { ImageViewer } from './ImageViewer'
import { QuickReactions, ReactionBar, ReplyBar, ReplyQuote } from './MessageExtras'

const longDate = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })

/* ------------------------------------------------------------------ */
/* Messages système                                                    */
/* ------------------------------------------------------------------ */

/** Pseudo cité dans un message système (compte supprimé : « Joueur supprimé »). */
const Name = ({ value }: { value: string | null }) => <strong>{value ?? 'Joueur supprimé'}</strong>

function eventText(message: GroupMessage): ReactNode {
  const system = message.system
  if (!system) return null
  const actor = <Name value={message.actorName} />
  const target = <Name value={message.targetName} />
  switch (system.event) {
    case 'created':
      return <>{actor} a créé le groupe « {system.name} »</>
    case 'joined':
      return system.actor && system.actor !== system.target ? (
        <>
          {target} a rejoint le groupe · invité par {actor}
        </>
      ) : (
        <>{target} a rejoint le groupe</>
      )
    case 'left':
      return <>{actor} a quitté le groupe</>
    case 'removed':
      return (
        <>
          {actor} a retiré {target} du groupe
        </>
      )
    case 'promoted':
      return system.actor ? (
        <>
          {actor} a nommé {target} administrateur
        </>
      ) : (
        <>{target} est désormais administrateur</>
      )
    case 'demoted':
      return system.actor === system.target ? (
        <>{actor} n’est plus administrateur</>
      ) : (
        <>
          {actor} a retiré le rôle d’administrateur à {target}
        </>
      )
    case 'renamed':
      return <>{actor} a renommé le groupe « {system.name} »</>
    case 'avatar':
      return system.removed ? <>{actor} a retiré l’image du groupe</> : <>{actor} a changé l’image du groupe</>
    default:
      return null
  }
}

const EVENT_ICON: Record<string, string> = {
  created: '✦',
  joined: '→',
  left: '←',
  removed: '×',
  promoted: '★',
  demoted: '☆',
  renamed: '✎',
  avatar: '◐',
}

function SystemLine({ message }: { message: GroupMessage }) {
  return (
    <p className={`chat-system chat-system--${message.system?.event ?? 'other'}`}>
      <span className="chat-system__icon" aria-hidden="true">
        {EVENT_ICON[message.system?.event ?? ''] ?? '•'}
      </span>
      <span className="chat-system__text">{eventText(message)}</span>
      <time dateTime={message.createdAt} title={fullWhen(message.createdAt)}>
        {time(new Date(message.createdAt))}
      </time>
    </p>
  )
}

/* ------------------------------------------------------------------ */
/* Regroupement                                                        */
/* ------------------------------------------------------------------ */

type Block =
  | { kind: 'system'; key: string; day: string | null; unreadMark: boolean; message: GroupMessage }
  | { kind: 'text'; key: string; day: string | null; unreadMark: boolean; senderId: string | null; messages: GroupMessage[] }

/**
 * Messages texte d'un même auteur à moins de 7 min d'écart : un bloc (avatar
 * et pseudo une fois). Séparateurs de jour, et « Nouveaux messages » avant le
 * premier message d'un autre arrivé après `readMarker`.
 */
function blocks(messages: GroupMessage[], me: string | null, readMarker: string | null): Block[] {
  const out: Block[] = []
  let marked = false
  for (const message of messages) {
    const date = new Date(message.createdAt)
    const previous = out[out.length - 1]
    const previousMessage = previous ? (previous.kind === 'system' ? previous.message : previous.messages[previous.messages.length - 1]) : undefined
    const newDay = !previousMessage || !sameDay(new Date(previousMessage.createdAt), date)
    const unreadMark = !marked && readMarker !== null && message.kind === 'text' && message.senderId !== me && message.createdAt > readMarker
    if (unreadMark) marked = true
    if (message.kind === 'system') {
      out.push({ kind: 'system', key: message.id, day: newDay ? dayLabel(date) : null, unreadMark, message })
      continue
    }
    if (
      previous?.kind === 'text' &&
      !newDay &&
      !unreadMark &&
      previous.senderId === message.senderId &&
      date.getTime() - new Date(previousMessage!.createdAt).getTime() < 7 * 60_000
    ) {
      previous.messages.push(message)
    } else {
      out.push({ kind: 'text', key: message.id, day: newDay ? dayLabel(date) : null, unreadMark, senderId: message.senderId, messages: [message] })
    }
  }
  return out
}

/* ------------------------------------------------------------------ */
/* Saisie : indicateur « écrit… »                                     */
/* ------------------------------------------------------------------ */

function useGroupTyping(groupId: string, me: { id: string; username: string } | null) {
  const [typers, setTypers] = useState<Record<string, string>>({})
  const channel = useRef<ReturnType<typeof groupService.typing> | null>(null)
  const lastSent = useRef(0)
  useEffect(() => {
    if (!me) return
    const expiries = new Map<string, ReturnType<typeof setTimeout>>()
    const drop = (from: string) =>
      setTypers((current) => {
        if (!(from in current)) return current
        const next = { ...current }
        delete next[from]
        return next
      })
    const typing = groupService.typing(groupId, me, (from, name, value) => {
      clearTimeout(expiries.get(from))
      if (!value) {
        drop(from)
        return
      }
      setTypers((current) => (current[from] === name ? current : { ...current, [from]: name }))
      // Plus de nouvelles (fenêtre fermée, réseau coupé) : l'indicateur s'éteint.
      expiries.set(from, setTimeout(() => drop(from), 6000))
    })
    channel.current = typing
    return () => {
      for (const timer of expiries.values()) clearTimeout(timer)
      typing.stop()
      channel.current = null
      setTypers({})
    }
  }, [groupId, me])
  return {
    names: Object.values(typers),
    /** À chaque frappe : un signal toutes les 2,5 s au plus. */
    typed(hasText: boolean) {
      const now = Date.now()
      if (!hasText) {
        if (lastSent.current) channel.current?.send(false)
        lastSent.current = 0
      } else if (now - lastSent.current > 2500) {
        channel.current?.send(true)
        lastSent.current = now
      }
    },
  }
}

function typingText(names: string[]): ReactNode {
  if (names.length === 1) return <><strong>{names[0]}</strong> est en train d’écrire…</>
  if (names.length === 2) return <><strong>{names[0]}</strong> et <strong>{names[1]}</strong> écrivent…</>
  return <>Plusieurs membres écrivent…</>
}

/* ------------------------------------------------------------------ */
/* Images d'un message                                                 */
/* ------------------------------------------------------------------ */

/** Lien affichable : aperçu local pendant l'envoi, sinon lien signé. */
const imageUrl = (item: GroupAttachment, images: Record<string, string>) => item.localUrl ?? (item.path ? images[item.path] : undefined)

function MessageImages({
  items,
  images,
  onOpen,
}: {
  items: GroupAttachment[]
  images: Record<string, string>
  onOpen: (index: number) => void
}) {
  const single = items.length === 1
  return (
    <div className={`chat-images chat-images--${Math.min(items.length, 4)}`}>
      {items.map((item, index) => {
        const url = imageUrl(item, images)
        return (
          <button
            key={item.id}
            type="button"
            className="chat-images__item"
            // Une seule image : ses proportions (place réservée avant le chargement).
            style={single ? { aspectRatio: `${item.width} / ${item.height}` } : undefined}
            onClick={() => onOpen(index)}
            aria-label={items.length > 1 ? `Agrandir l’image ${index + 1} sur ${items.length}` : 'Agrandir l’image'}
          >
            {url ? (
              <img
                src={url}
                width={item.width}
                height={item.height}
                loading="lazy"
                decoding="async"
                alt=""
                draggable={false}
                // Lien signé expiré : un nouveau, une seule fois par image.
                onError={() => item.path && !item.localUrl && retried.add(item.path) && groupActions.refreshImage(item.path)}
              />
            ) : (
              <span className="chat-images__placeholder" aria-hidden="true" />
            )}
          </button>
        )
      })}
    </div>
  )
}

/** Images dont le lien a déjà été redemandé (évite une boucle d'erreurs). */
const refreshed = new Set<string>()
const retried = {
  add(path: string) {
    if (refreshed.has(path)) return false
    refreshed.add(path)
    return true
  },
}

/** Nom de fichier proposé au téléchargement (caractères interdits sous Windows retirés). */
const fileSafe = (name: string) =>
  [...name.replace(/[<>:"/\\|?*]/g, '')]
    .filter((char) => char >= ' ')
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120) || 'image'

/* ------------------------------------------------------------------ */
/* Un message texte                                                    */
/* ------------------------------------------------------------------ */

function MessageLine({
  groupId,
  message,
  mine,
  editing,
  onEdit,
  onStopEdit,
  confirm,
  onNotice,
  images,
  onOpenImage,
  onReply,
  onJump,
  onMoreReactions,
  flash,
}: {
  groupId: string
  message: GroupMessage
  images: Record<string, string>
  onOpenImage: (index: number) => void
  onReply: () => void
  onJump: (id: string) => void
  onMoreReactions: () => void
  /** Mis en évidence (on vient d'y aller depuis une réponse). */
  flash: boolean
  mine: boolean
  editing: boolean
  onEdit: () => void
  onStopEdit: () => void
  confirm: (confirmation: Confirmation) => void
  onNotice?: (text: string) => void
}) {
  const [draft, setDraft] = useState(message.body ?? '')
  const deleted = message.deletedAt !== null
  const save = () => {
    const text = draft.trim()
    onStopEdit()
    if (!text || text === message.body) return
    groupActions.edit(groupId, message.id, text).catch((error) => onNotice?.(friendlyError(error)))
  }
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      onStopEdit()
    } else if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      save()
    }
  }
  const live = !deleted && !message.pending && !message.failed
  const canAct = mine && live
  const [quick, setQuick] = useState(false)
  const react = (emoji: string) => {
    setQuick(false)
    groupActions.toggleReaction(groupId, message.id, emoji).catch((error) => onNotice?.(friendlyError(error)))
  }

  return (
    <li
      id={`group-msg-${message.id}`}
      className={`chat-msg ${message.pending ? 'is-pending' : ''} ${message.failed ? 'is-failed' : ''} ${editing ? 'is-editing' : ''} ${quick ? 'is-reacting' : ''} ${flash ? 'is-flash' : ''}`}
      data-sender={mine ? 'me' : 'friend'}
    >
      <time className="chat-msg__time" dateTime={message.createdAt} title={fullWhen(message.createdAt)}>
        {time(new Date(message.createdAt))}
      </time>
      {message.reply && !deleted && <ReplyQuote reply={message.reply} onJump={onJump} />}
      {editing ? (
        <div className="chat-edit">
          <textarea
            className="chat-compose__input chat-edit__input"
            value={draft}
            maxLength={GROUP_MESSAGE_MAX}
            rows={Math.min(6, draft.split('\n').length)}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
            autoFocus
            aria-label="Modifier le message"
          />
          <small className="is-muted">
            Échap pour annuler · Entrée pour enregistrer{' '}
            <button type="button" className="chat-link" onClick={save}>
              Enregistrer
            </button>
          </small>
        </div>
      ) : deleted ? (
        <p className="chat-msg__body is-deleted">Message supprimé</p>
      ) : !message.body ? null : (
        <p className={`chat-msg__body ${isJumboEmoji(message.body) ? 'is-jumbo' : ''}`}>
          {message.body}
          {message.editedAt && (
            <span className="chat-msg__edited" title={`Modifié le ${fullWhen(message.editedAt)}`}>
              {' '}
              (modifié)
            </span>
          )}
        </p>
      )}
      {!deleted && message.attachments.length > 0 && <MessageImages items={message.attachments} images={images} onOpen={onOpenImage} />}
      {!deleted && message.sticker && (
        <div className="chat-sticker">
          <StickerArt id={message.sticker} size={136} />
        </div>
      )}
      {!deleted && message.gif && (
        <button
          type="button"
          className="chat-gif"
          style={{ aspectRatio: `${message.gif.width} / ${message.gif.height}` }}
          onClick={() => onOpenImage(0)}
          aria-label={message.gif.title ? `GIF « ${message.gif.title} », agrandir` : 'GIF, agrandir'}
        >
          <img src={gifUrls(message.gif.id).feed} alt={message.gif.title} loading="lazy" decoding="async" draggable={false} />
          <span className="chat-gif__badge" aria-hidden="true">
            GIF
          </span>
        </button>
      )}
      {!deleted && (
        <ReactionBar reactions={message.reactions} disabled={!live} onToggle={react} onMore={onMoreReactions} />
      )}
      {quick && <QuickReactions onPick={react} onMore={() => {
        setQuick(false)
        onMoreReactions()
      }} onClose={() => setQuick(false)} />}
      {live && !editing && (
        <span className="chat-msg__actions">
          <button type="button" onClick={() => setQuick((open) => !open)} aria-label="Réagir" title="Réagir" aria-expanded={quick}>
            ☺
          </button>
          <button type="button" onClick={onReply} aria-label="Répondre" title="Répondre">
            ↩
          </button>
          {canAct && message.body && (
            <button type="button" onClick={onEdit} aria-label="Modifier le message" title="Modifier">
              ✎
            </button>
          )}
          {canAct && (
          <button
            type="button"
            className="is-danger"
            aria-label="Supprimer le message"
            title="Supprimer"
            onClick={() =>
              confirm({
                title: 'Supprimer ce message ?',
                message:
                  message.attachments.length > 0
                    ? 'Il sera remplacé par « Message supprimé » pour tous les membres du groupe, et ses images seront effacées.'
                    : 'Il sera remplacé par « Message supprimé » pour tous les membres du groupe.',
                confirmLabel: 'Supprimer',
                action: () => groupActions.deleteMessage(groupId, message.id).catch((error) => onNotice?.(friendlyError(error))),
              })
            }
          >
            ×
          </button>
          )}
        </span>
      )}
      {message.failed && (
        <span className="chat-msg__error">
          {message.failed.reason}{' '}
          <button type="button" className="chat-link" onClick={() => groupActions.retry(groupId, message.id)}>
            Réessayer
          </button>
          {' · '}
          <button type="button" className="chat-link" onClick={() => groupActions.discard(groupId, message.id)}>
            Supprimer
          </button>
        </span>
      )}
    </li>
  )
}

/* ------------------------------------------------------------------ */
/* Fil du groupe                                                       */
/* ------------------------------------------------------------------ */

/**
 * Fil du groupe : accueil (au début de l'historique), messages et
 * événements, saisie. À l'ouverture, place au premier message non lu (sinon
 * en bas) ; ensuite, suit les nouveaux messages si on était en bas ; position
 * conservée quand des pages plus anciennes arrivent.
 */
export function GroupFeed({
  group,
  image,
  confirm,
  onOpenProfile,
  onNotice,
  jump,
}: {
  group: ChatGroup
  /** Message à rejoindre (recherche), relancé à chaque nouveau `nonce`. */
  jump?: { id: string; nonce: number } | null
  image: string | null
  confirm: (confirmation: Confirmation) => void
  onOpenProfile?: (id: string) => void
  onNotice?: (text: string) => void
}) {
  const groups = useGroups()
  const friends = useFriends()
  const me = friends.me
  const myId = me?.id ?? null
  const typingMe = useMemo(() => (me ? { id: me.id, username: me.username } : null), [me])
  /** Conversation privée : l'ami ; plus amis, la conversation est en lecture seule. */
  const partner = livePartner(group, friends.friends)
  const readOnly = Boolean(partner && !partner.isFriend)
  const thread = groups.threads[group.id]
  const members = groups.details[group.id]?.members ?? []
  const messages = useMemo(() => thread?.messages ?? [], [thread])
  const list = useMemo(() => blocks(messages, myId, thread?.readMarker ?? null), [messages, myId, thread?.readMarker])
  const { names: typers, typed } = useGroupTyping(group.id, typingMe)
  const [draft, setDraft] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [tray, setTray] = useState<TrayItem[]>([])
  const [dragging, setDragging] = useState(false)
  const [viewer, setViewer] = useState<{ messageId: string; index: number } | null>(null)
  const [gifOpen, setGifOpen] = useState(false)
  const [expr, setExpr] = useState<ExpressionTab | null>(null)
  /** Réaction « + » : le sélecteur d'emojis réagit à ce message au lieu d'écrire. */
  const [reactingTo, setReactingTo] = useState<string | null>(null)
  const [replyTo, setReplyTo] = useState<GroupMessage | null>(null)
  const [flash, setFlash] = useState<string | null>(null)
  const dragDepth = useRef(0)
  const fileInput = useRef<HTMLInputElement>(null)
  const trayRef = useRef(tray)
  const scroller = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const stick = useRef(true)
  const placed = useRef(false)
  const anchor = useRef<{ height: number; top: number } | null>(null)

  // Dernier message envoyé : « Envoi… », « Envoyé » ou, en privé, « Lu ».
  const lastText = [...messages].reverse().find((message) => message.kind === 'text')
  const lastMine = lastText && lastText.senderId === myId && !lastText.failed ? lastText : null

  useLayoutEffect(() => {
    const element = scroller.current
    if (!element || messages.length === 0) return
    if (!placed.current) {
      // Première page : au premier non lu s'il y en a, sinon en bas.
      placed.current = true
      const mark = element.querySelector<HTMLElement>('.chat-unread')
      if (mark) {
        element.scrollTop = Math.max(0, mark.offsetTop - element.clientHeight / 3)
        stick.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80
        return
      }
      element.scrollTop = element.scrollHeight
      return
    }
    if (anchor.current) {
      element.scrollTop = element.scrollHeight - anchor.current.height + anchor.current.top
      anchor.current = null
    } else if (stick.current) {
      element.scrollTop = element.scrollHeight
    }
  }, [messages, typers.length])

  useEffect(() => {
    input.current?.focus({ preventScroll: true })
  }, [])

  useEffect(() => {
    trayRef.current = tray
  }, [tray])

  // Aperçus du plateau libérés en quittant le groupe.
  useEffect(
    () => () => {
      for (const item of trayRef.current) URL.revokeObjectURL(item.preview)
    },
    [],
  )

  /** Images choisies, collées ou déposées : préparées (réduites, réencodées) aussitôt. */
  const addFiles = (files: File[]) => {
    if (readOnly) return
    const pictures = files.filter((file) => file.type.startsWith('image/'))
    if (pictures.length < files.length) onNotice?.('Seules les images (PNG, JPEG, WebP, GIF) peuvent être envoyées.')
    const room = MEDIA_LIMITS.maxPerMessage - trayRef.current.length
    if (pictures.length > room) onNotice?.(`${MEDIA_LIMITS.maxPerMessage} images par message au plus.`)
    const added = pictures.slice(0, Math.max(0, room)).map((file) => ({ id: crypto.randomUUID(), name: file.name, preview: URL.createObjectURL(file), image: null }))
    if (added.length === 0) return
    trayRef.current = [...trayRef.current, ...added]
    setTray(trayRef.current)
    added.forEach((item, index) => {
      prepareImage(pictures[index])
        .then((image) => setTray((current) => current.map((entry) => (entry.id === item.id ? { ...entry, image } : entry))))
        .catch((error) => {
          onNotice?.(`${item.name} : ${friendlyError(error)}`)
          dropFromTray(item.id)
        })
    })
    input.current?.focus({ preventScroll: true })
  }

  const dropFromTray = (id: string) => {
    setTray((current) => {
      const item = current.find((entry) => entry.id === id)
      if (item) URL.revokeObjectURL(item.preview)
      return current.filter((entry) => entry.id !== id)
    })
  }

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(event.clipboardData.files)
    if (files.length === 0) return
    event.preventDefault()
    addFiles(files)
  }

  const hasFiles = (event: DragEvent) => !readOnly && event.dataTransfer.types.includes('Files')
  const onDragEnter = (event: DragEvent) => {
    if (!hasFiles(event)) return
    event.preventDefault()
    dragDepth.current++
    setDragging(true)
  }
  const onDragLeave = (event: DragEvent) => {
    if (!hasFiles(event)) return
    dragDepth.current = Math.max(0, dragDepth.current - 1)
    if (dragDepth.current === 0) setDragging(false)
  }
  const onDragOver = (event: DragEvent) => {
    if (!hasFiles(event)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
  }
  const onDrop = (event: DragEvent) => {
    if (!hasFiles(event)) return
    event.preventDefault()
    dragDepth.current = 0
    setDragging(false)
    addFiles(Array.from(event.dataTransfer.files))
  }

  const loadOlder = () => {
    const element = scroller.current
    if (!element || !thread?.hasMore || thread.loading) return
    anchor.current = { height: element.scrollHeight, top: element.scrollTop }
    void groupActions.loadOlderMessages(group.id)
  }

  const onScroll = () => {
    const element = scroller.current
    if (!element) return
    stick.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80
    if (element.scrollTop < 60) loadOlder()
  }

  const preparing = tray.some((item) => !item.image)
  const canSend = (draft.trim().length > 0 || tray.length > 0) && draft.length <= GROUP_MESSAGE_MAX && !preparing

  const send = () => {
    if (!canSend) return
    groupActions.send(
      group.id,
      draft,
      tray.map((item) => item.image as PreparedImage),
      null,
      null,
      replyTo,
    )
    setReplyTo(null)
    for (const item of tray) URL.revokeObjectURL(item.preview)
    setTray([])
    stick.current = true
    setDraft('')
    typed(false)
  }

  const sendSticker = (id: string) => {
    setExpr(null)
    groupActions.send(group.id, '', [], null, id, replyTo)
    setReplyTo(null)
    stick.current = true
    input.current?.focus({ preventScroll: true })
  }

  const startReply = (message: GroupMessage) => {
    setEditingId(null)
    setReplyTo(message)
    input.current?.focus({ preventScroll: true })
  }

  /**
   * Aller au message cité : déjà chargé, ou en remontant l'historique
   * (10 pages au plus) ; mis en évidence un instant.
   */
  const jumpTo = async (id: string, maxPages = 10) => {
    const find = () => scroller.current?.querySelector<HTMLElement>(`#group-msg-${CSS.escape(id)}`)
    for (let page = 0; !find() && page < maxPages; page++) {
      const current = groupActions.thread(group.id)
      if (!current?.hasMore) break
      const element = scroller.current
      if (element) anchor.current = { height: element.scrollHeight, top: element.scrollTop }
      await groupActions.loadOlderMessages(group.id)
      await new Promise((resolve) => requestAnimationFrame(resolve))
    }
    const target = find()
    if (!target) {
      onNotice?.('Message introuvable : il est trop ancien ou a été supprimé.')
      return
    }
    stick.current = false
    target.scrollIntoView({ block: 'center', behavior: 'smooth' })
    setFlash(id)
    setTimeout(() => setFlash((current) => (current === id ? null : current)), 1600)
  }

  // Résultat de recherche choisi : on remonte plus loin (40 pages au plus).
  const jumpRef = useRef(jumpTo)
  useEffect(() => {
    jumpRef.current = jumpTo
  })
  useEffect(() => {
    if (jump) void jumpRef.current(jump.id, 40)
  }, [jump])

  /** Emoji choisi dans le sélecteur : réaction au message visé, sinon dans la saisie. */
  const pickEmoji = (emoji: string) => {
    if (reactingTo) {
      const target = reactingTo
      setReactingTo(null)
      setExpr(null)
      groupActions.toggleReaction(group.id, target, emoji).catch((error) => onNotice?.(friendlyError(error)))
      return
    }
    insertEmoji(emoji)
  }

  /** Emoji inséré à la place du curseur (ou de la sélection) dans la saisie. */
  const insertEmoji = (emoji: string) => {
    const field = input.current
    const start = field?.selectionStart ?? draft.length
    const end = field?.selectionEnd ?? draft.length
    const next = (draft.slice(0, start) + emoji + draft.slice(end)).slice(0, GROUP_MESSAGE_MAX)
    setDraft(next)
    typed(true)
    requestAnimationFrame(() => {
      const caret = Math.min(start + emoji.length, next.length)
      field?.setSelectionRange(caret, caret)
    })
  }

  const sendGif = (gif: GroupGif) => {
    setGifOpen(false)
    groupActions.send(group.id, '', [], gif, null, replyTo)
    setReplyTo(null)
    stick.current = true
    input.current?.focus({ preventScroll: true })
  }

  const viewed = viewer ? messages.find((message) => message.id === viewer.messageId) : undefined

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Entrée envoie, Maj + Entrée passe à la ligne ; ↑ (champ vide) modifie son dernier message.
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      send()
    } else if (event.key === 'Escape' && replyTo) {
      event.preventDefault()
      event.stopPropagation()
      setReplyTo(null)
    } else if (event.key === 'ArrowUp' && !draft) {
      const last = [...messages].reverse().find((message) => message.kind === 'text' && message.senderId === myId && !message.deletedAt && !message.pending && !message.failed)
      if (last) {
        event.preventDefault()
        setEditingId(last.id)
      }
    }
  }

  const authorOf = (senderId: string | null, sample: GroupMessage) => {
    if (senderId && senderId === myId && me) return { username: me.username, avatarUrl: me.avatarUrl }
    return sample.sender ?? members.find((member) => member.id === senderId) ?? { username: 'Joueur supprimé', avatarUrl: null }
  }

  return (
    <div className="group-chat" onDragEnter={onDragEnter} onDragLeave={onDragLeave} onDragOver={onDragOver} onDrop={onDrop}>
      {dragging && (
        <div className="group-drop" aria-hidden="true">
          <div>
            <ImageIcon />
            <strong>{partner ? `Déposer pour envoyer à ${partner.username}` : `Déposer pour envoyer dans ${group.name}`}</strong>
            <span>PNG, JPEG, WebP ou GIF · {MEDIA_LIMITS.maxPerMessage} images au plus</span>
          </div>
        </div>
      )}
      <div className="group-feed" ref={scroller} onScroll={onScroll}>
        {thread && !thread.hasMore && partner && (
          <div className="group-welcome">
            <PlayerAvatar url={partner.avatarUrl} name={partner.username} size="large" />
            <h2>{partner.username}</h2>
            <p className="is-muted">
              Début de votre conversation avec <strong>{partner.username}</strong>. Seuls vous deux pouvez lire ces messages.
            </p>
          </div>
        )}
        {thread && !thread.hasMore && !partner && (
          <div className="group-welcome">
            <GroupAvatar id={group.id} name={group.name} url={image} size="large" />
            <h2>{group.name}</h2>
            <p className="is-muted">
              Groupe créé le {longDate(group.createdAt)} · {membersLabel(group.memberCount)}
            </p>
            {members.length > 0 && (
              <ul className="group-welcome__members" aria-label="Membres">
                {members.slice(0, 8).map((member) => (
                  <li key={member.id} title={member.username}>
                    <PlayerAvatar url={member.avatarUrl} name={member.username} size="small" />
                  </li>
                ))}
                {members.length > 8 && <li className="group-welcome__more">+{members.length - 8}</li>}
              </ul>
            )}
            <p className="is-muted">Début de la discussion. Seuls les membres du groupe peuvent la lire.</p>
          </div>
        )}
        {thread?.hasMore && (
          <div className="chat-view__older">
            <Button disabled={thread.loading} onClick={loadOlder}>
              {thread.loading ? 'Chargement…' : 'Messages plus anciens'}
            </Button>
          </div>
        )}
        {!thread || (thread.loading && messages.length === 0) ? (
          <p className="is-muted chat-view__hint">{partner ? 'Chargement de la conversation…' : 'Chargement du groupe…'}</p>
        ) : (
          <ol className="group-feed__list">
            {list.map((block) => (
              <li key={block.key}>
                {block.day && (
                  <div className="chat-day" role="separator">
                    <span>{block.day}</span>
                  </div>
                )}
                {block.unreadMark && (
                  <div className="chat-unread" role="separator">
                    <span>Nouveaux messages</span>
                  </div>
                )}
                {block.kind === 'system' ? (
                  <SystemLine message={block.message} />
                ) : (
                  (() => {
                    const mine = block.senderId === myId
                    const author = authorOf(block.senderId, block.messages[0])
                    const canOpen = !mine && block.senderId && onOpenProfile
                    return (
                      <article className={`chat-group ${mine ? 'is-mine' : ''}`}>
                        <button
                          type="button"
                          className="chat-group__avatar"
                          disabled={!canOpen}
                          onClick={() => block.senderId && onOpenProfile?.(block.senderId)}
                          aria-label={canOpen ? `Voir le profil de ${author.username}` : undefined}
                          tabIndex={canOpen ? 0 : -1}
                        >
                          <PlayerAvatar url={author.avatarUrl} name={author.username} />
                        </button>
                        <div className="chat-group__body">
                          <header>
                            <strong>{author.username}</strong>
                            <time dateTime={block.messages[0].createdAt} title={fullWhen(block.messages[0].createdAt)}>
                              {time(new Date(block.messages[0].createdAt))}
                            </time>
                          </header>
                          <ul>
                            {block.messages.map((message) => (
                              <MessageLine
                                key={message.id}
                                groupId={group.id}
                                message={message}
                                mine={mine}
                                editing={editingId === message.id}
                                onEdit={() => setEditingId(message.id)}
                                onStopEdit={() => {
                                  setEditingId(null)
                                  input.current?.focus({ preventScroll: true })
                                }}
                                confirm={confirm}
                                onNotice={onNotice}
                                images={groups.images}
                                onOpenImage={(index) => setViewer({ messageId: message.id, index })}
                                onReply={() => startReply(message)}
                                onJump={(id) => void jumpTo(id)}
                                onMoreReactions={() => {
                                  setGifOpen(false)
                                  setReactingTo(message.id)
                                  setExpr('emoji')
                                }}
                                flash={flash === message.id}
                              />
                            ))}
                          </ul>
                        </div>
                      </article>
                    )
                  })()
                )}
              </li>
            ))}
          </ol>
        )}
        {lastMine && (
          <p className="chat-receipt">
            {lastMine.pending
              ? 'Envoi…'
              : partner?.readAt && partner.readAt >= lastMine.createdAt
                ? `Lu à ${time(new Date(partner.readAt))}`
                : 'Envoyé'}
          </p>
        )}
        {thread?.error && <p className="settings__note is-error">{thread.error}</p>}
      </div>

      <div className="chat-typing" aria-live="polite">
        {typers.length > 0 && (
          <>
            <span className="chat-typing__dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            {typingText(typers)}
          </>
        )}
      </div>

      {readOnly && partner ? (
        <p className="settings__note perf__notice chat-readonly">
          Vous n’êtes plus amis avec {partner.username} : l’historique reste consultable, mais plus aucun message ne peut être envoyé.
        </p>
      ) : (
      <>
      {gifOpen && <GifPicker onPick={sendGif} onClose={() => setGifOpen(false)} />}
      {expr && (
        <ExpressionPicker
          tab={expr}
          onTab={setExpr}
          emojiOnly={reactingTo !== null}
          onEmoji={pickEmoji}
          onSticker={sendSticker}
          onClose={() => {
            setExpr(null)
            setReactingTo(null)
          }}
          onNotice={onNotice}
        />
      )}

      {replyTo && <ReplyBar message={replyTo} mine={replyTo.senderId === myId} onCancel={() => setReplyTo(null)} />}

      {tray.length > 0 && (
        <ul className="chat-tray" aria-label="Images à envoyer">
          {tray.map((item) => (
            <li key={item.id} className={item.image ? '' : 'is-busy'} title={item.name}>
              <img src={item.preview} alt="" draggable={false} />
              {!item.image && <span className="chat-tray__busy">Préparation…</span>}
              <button type="button" onClick={() => dropFromTray(item.id)} aria-label={`Retirer ${item.name}`}>
                <CloseIcon />
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="chat-compose">
        <button
          type="button"
          className="chat-compose__attach"
          onClick={() => fileInput.current?.click()}
          disabled={tray.length >= MEDIA_LIMITS.maxPerMessage}
          aria-label="Joindre des images"
          title="Joindre des images (ou coller, ou glisser-déposer)"
        >
          <ImageIcon />
        </button>
        <button
          type="button"
          className={`chat-compose__gif ${gifOpen ? 'is-active' : ''}`}
          onClick={() => {
            setExpr(null)
            setGifOpen((open) => !open)
          }}
          aria-label="Envoyer un GIF"
          aria-expanded={gifOpen}
          title="GIF"
        >
          GIF
        </button>
        <input
          ref={fileInput}
          type="file"
          accept={MEDIA_LIMITS.types.join(',')}
          multiple
          hidden
          onChange={(event) => {
            addFiles(Array.from(event.target.files ?? []))
            event.target.value = ''
          }}
        />
        <textarea
          ref={input}
          className="chat-compose__input"
          rows={1}
          maxLength={GROUP_MESSAGE_MAX}
          placeholder={partner ? `Écrire à ${partner.username}` : `Écrire dans ${group.name}`}
          aria-label={partner ? `Message à ${partner.username}` : `Message au groupe ${group.name}`}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value)
            typed(event.target.value.trim().length > 0)
          }}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onBlur={() => typed(false)}
        />
        <button
          type="button"
          className={`chat-compose__expr ${expr === 'sticker' ? 'is-active' : ''}`}
          onClick={() => {
            setGifOpen(false)
            setExpr((current) => (current === 'sticker' ? null : 'sticker'))
          }}
          aria-label="Stickers"
          aria-expanded={expr === 'sticker'}
          title="Stickers"
        >
          <StickerIcon />
        </button>
        <button
          type="button"
          className={`chat-compose__expr ${expr === 'emoji' ? 'is-active' : ''}`}
          onClick={() => {
            setGifOpen(false)
            setExpr((current) => (current === 'emoji' ? null : 'emoji'))
          }}
          aria-label="Emojis"
          aria-expanded={expr === 'emoji'}
          title="Emojis"
        >
          <SmileIcon />
        </button>
        {draft.length > GROUP_MESSAGE_MAX - 300 && (
          <span className="chat-compose__count">
            {draft.length} / {GROUP_MESSAGE_MAX}
          </span>
        )}
        <button type="button" className="chat-compose__send" aria-label="Envoyer" disabled={!canSend} onClick={send}>
          <SendIcon />
        </button>
      </div>
      </>
      )}

      {viewed && viewer && (
        <ImageViewer
          key={viewed.id}
          images={
            viewed.gif
              ? [
                  {
                    url: gifUrls(viewed.gif.id).full,
                    mime: 'image/webp',
                    width: viewed.gif.width,
                    height: viewed.gif.height,
                    name: fileSafe(viewed.gif.title || `GIF ${viewed.gif.id}`),
                  },
                ]
              : viewed.attachments.map((item, index) => ({
                  url: imageUrl(item, groups.images),
                  mime: item.mime,
                  width: item.width,
                  height: item.height,
                  name: fileSafe(`${group.name} - ${authorOf(viewed.senderId, viewed).username} - ${viewed.createdAt.slice(0, 10)}${viewed.attachments.length > 1 ? ` (${index + 1})` : ''}`),
                }))
          }
          start={viewer.index}
          caption={viewed.body ?? (viewed.gif ? `${viewed.gif.title ? `${viewed.gif.title} · ` : ''}via GIPHY` : undefined)}
          onClose={() => setViewer(null)}
          onNotice={onNotice}
        />
      )}
    </div>
  )
}

type TrayItem = { id: string; name: string; preview: string; image: PreparedImage | null }
