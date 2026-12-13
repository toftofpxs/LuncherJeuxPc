import { useState } from 'react'
import type { FriendActivity } from '../../services/friendsService'
import { joinOption, type JoinContext } from '../../social/joinAdapters'
import { Button } from '../Controls'

/**
 * « Rejoindre la partie » quand la plateforme le permet réellement, sinon
 * l'indication de son adaptateur (voir `social/joinAdapters.ts`).
 */
export function JoinControl({
  activity,
  context,
  onNotice,
  onJoined,
  className,
  hintClassName = 'friends-hint',
  only,
}: {
  activity: FriendActivity | null
  context: JoinContext
  onNotice: (message: string) => void
  onJoined?: () => void
  /** Bouton simple avec cette classe (Quick Menu) au lieu du bouton du Hub. */
  className?: string
  hintClassName?: string
  /** N'afficher que le bouton, ou que l'indication. */
  only?: 'join' | 'hint'
}) {
  const [busy, setBusy] = useState(false)
  const option = joinOption(activity, context)
  if (!option || (only && option.kind !== only)) return null
  if (option.kind === 'hint') return <small className={hintClassName}>{option.detail}</small>
  const join = async () => {
    setBusy(true)
    try {
      await option.run()
      onNotice(`Steam rejoint la partie de ${activity?.game}…`)
      onJoined?.()
    } catch (error) {
      onNotice(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }
  return !className ? (
    <Button variant="primary" disabled={busy} onClick={() => void join()}>
      <span title={option.detail}>{option.label}</span>
    </Button>
  ) : (
    <button type="button" className={className} disabled={busy} title={option.detail} onClick={() => void join()}>
      {option.label}
    </button>
  )
}
