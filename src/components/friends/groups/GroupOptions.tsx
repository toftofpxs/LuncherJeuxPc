import { useEffect, useRef } from 'react'
import { groupActions } from '../../../hooks/useGroups'
import { friendlyError } from '../../../services/friendsService'
import { isGroupMuted, type ChatGroup } from '../../../services/groupService'
import { muteLabel } from './groupFormat'

/** Durées de sourdine proposées (minutes ; -1 : jusqu'à réactivation). */
const MUTES = [
  { minutes: 60, label: 'Pendant 1 heure' },
  { minutes: 8 * 60, label: 'Pendant 8 heures' },
  { minutes: 24 * 60, label: 'Pendant 24 heures' },
  { minutes: -1, label: 'Jusqu’à réactivation' },
]

/**
 * Menu d'un groupe ou d'une conversation privée : épingler, archiver, notifications. Réglages propres au
 * joueur, invisibles des autres membres. Échap ou clic à côté ferme.
 */
export function GroupOptions({ group, onClose, onNotice }: { group: ChatGroup; onClose: () => void; onNotice?: (text: string) => void }) {
  const root = useRef<HTMLDivElement>(null)
  const muted = isGroupMuted(group)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopImmediatePropagation()
      onClose()
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null
      if (root.current && target && !root.current.contains(target) && !target.closest('[data-group-options]')) onClose()
    }
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('pointerdown', onPointerDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('pointerdown', onPointerDown, true)
    }
  }, [onClose])

  // Conversation privée : « Conversation … » (féminin), sinon « Groupe … ».
  const direct = group.kind === 'direct'
  const noun = direct ? 'Conversation' : 'Groupe'
  const e = direct ? 'e' : ''
  const run = (action: Promise<void>, done: string) => {
    onClose()
    action.then(() => onNotice?.(done)).catch((error) => onNotice?.(friendlyError(error)))
  }

  return (
    <div className="group-options" ref={root} role="menu" aria-label={`Options de ${group.name}`}>
      <button
        type="button"
        role="menuitem"
        onClick={() => run(groupActions.pin(group.id, !group.pinnedAt), group.pinnedAt ? `${noun} désépinglé${e}.` : `${noun} épinglé${e} en haut de la liste.`)}
      >
        {group.pinnedAt ? 'Désépingler' : 'Épingler en haut'}
      </button>
      <button
        type="button"
        role="menuitem"
        onClick={() =>
          run(
            groupActions.archive(group.id, !group.archivedAt),
            group.archivedAt ? `${noun} sorti${e} des archives.` : `${noun} archivé${e} : ${direct ? 'elle revient dès que votre ami écrit' : 'il revient dès qu’un membre écrit'} (sauf notifications coupées).`,
          )
        }
      >
        {group.archivedAt ? 'Sortir des archives' : 'Archiver'}
      </button>
      <p className="group-options__title">
        Notifications {muted ? <span className="is-muted">· coupées {muteLabel(group)}</span> : <span className="is-muted">· activées</span>}
      </p>
      {muted ? (
        <button type="button" role="menuitem" onClick={() => run(groupActions.mute(group.id, 0), 'Notifications réactivées.')}>
          Réactiver
        </button>
      ) : (
        MUTES.map((item) => (
          <button key={item.minutes} type="button" role="menuitem" onClick={() => run(groupActions.mute(group.id, item.minutes), `Notifications coupées pour ${direct ? 'cette conversation' : 'ce groupe'}.`)}>
            Couper · {item.label.toLowerCase()}
          </button>
        ))
      )}
    </div>
  )
}
