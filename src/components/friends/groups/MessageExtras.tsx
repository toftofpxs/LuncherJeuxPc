import { useEffect, useRef } from 'react'
import type { GroupMessage, GroupReaction, GroupReply } from '../../../services/groupService'
import { CloseIcon } from '../../Icons'
import { reactorsLabel, replyExcerpt } from './groupFormat'

/** Réactions proposées en un clic (le « + » ouvre tous les emojis). */
const QUICK = ['👍', '❤️', '😂', '😮', '😢', '🔥', '🎮', '💯']

/** Pastilles de réactions sous un message : clic = ajouter / retirer la mienne. */
export function ReactionBar({
  reactions,
  disabled,
  onToggle,
  onMore,
}: {
  reactions: GroupReaction[]
  disabled?: boolean
  onToggle: (emoji: string) => void
  onMore: () => void
}) {
  if (reactions.length === 0) return null
  return (
    <ul className="chat-reactions" aria-label="Réactions">
      {reactions.map((reaction) => {
        const who = reactorsLabel(reaction.users.slice(0, 5), reaction.count)
        return (
          <li key={reaction.emoji}>
            <button
              type="button"
              className={`chat-reaction ${reaction.mine ? 'is-mine' : ''}`}
              onClick={() => onToggle(reaction.emoji)}
              disabled={disabled}
              aria-pressed={reaction.mine}
              aria-label={`${reaction.emoji} ${reaction.count} : ${who}${reaction.mine ? ' (dont vous)' : ''}`}
              title={`${who} ${reaction.count > 1 ? 'ont' : 'a'} réagi avec ${reaction.emoji}`}
            >
              <span className="chat-reaction__emoji">{reaction.emoji}</span>
              <span className="chat-reaction__count">{reaction.count}</span>
            </button>
          </li>
        )
      })}
      {!disabled && (
        <li>
          <button type="button" className="chat-reaction chat-reaction--add" onClick={onMore} aria-label="Ajouter une réaction" title="Ajouter une réaction">
            +
          </button>
        </li>
      )}
    </ul>
  )
}

/** Barre de réactions rapides (au survol d'un message). Échap ou clic à côté ferme. */
export function QuickReactions({ onPick, onMore, onClose }: { onPick: (emoji: string) => void; onMore: () => void; onClose: () => void }) {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopImmediatePropagation()
      onClose()
    }
    const onPointerDown = (event: PointerEvent) => {
      if (root.current && !root.current.contains(event.target as Node)) onClose()
    }
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('pointerdown', onPointerDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('pointerdown', onPointerDown, true)
    }
  }, [onClose])
  return (
    <div className="chat-quick" ref={root} role="menu" aria-label="Réagir">
      {QUICK.map((emoji) => (
        <button key={emoji} type="button" role="menuitem" onClick={() => onPick(emoji)} aria-label={`Réagir avec ${emoji}`}>
          {emoji}
        </button>
      ))}
      <button type="button" role="menuitem" className="chat-quick__more" onClick={onMore} aria-label="Plus d’emojis" title="Plus d’emojis">
        +
      </button>
    </div>
  )
}

/** Extrait du message cité, au-dessus d'une réponse : clic = aller au message. */
export function ReplyQuote({ reply, onJump }: { reply: GroupReply; onJump: (id: string) => void }) {
  return (
    <button
      type="button"
      className={`chat-quote ${reply.deleted ? 'is-deleted' : ''}`}
      onClick={() => onJump(reply.id)}
      disabled={reply.deleted}
      title={reply.deleted ? undefined : 'Aller au message'}
    >
      <span className="chat-quote__arrow" aria-hidden="true">
        ↱
      </span>
      <strong>{reply.senderName ?? 'Joueur supprimé'}</strong>
      <span className="chat-quote__text">{replyExcerpt(reply)}</span>
    </button>
  )
}

/** Bandeau « Réponse à … » au-dessus de la saisie (× ou Échap pour annuler). */
export function ReplyBar({ message, mine, onCancel }: { message: GroupMessage; mine: boolean; onCancel: () => void }) {
  const name = mine ? 'vous-même' : (message.sender?.username ?? 'Joueur supprimé')
  const excerpt = replyExcerpt({
    id: message.id,
    senderId: message.senderId,
    senderName: null,
    body: message.body,
    images: message.attachments.length,
    gif: Boolean(message.gif),
    sticker: message.sticker,
    deleted: Boolean(message.deletedAt),
  })
  return (
    <div className="chat-replybar">
      <span className="chat-replybar__text">
        Réponse à <strong>{name}</strong> <span className="is-muted">· {excerpt}</span>
      </span>
      <button type="button" onClick={onCancel} aria-label="Annuler la réponse" title="Annuler (Échap)">
        <CloseIcon />
      </button>
    </div>
  )
}
