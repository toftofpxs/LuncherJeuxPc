import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { systemService } from '../services/libraryService'
import { usePreferences } from '../settings/store'
import type { Preferences } from '../settings/types'
import type { AppNotification, NotificationKind } from '../types/system'

/** Réglage qui active chaque type de notification. */
export const KIND_PREFERENCE: Record<NotificationKind, keyof Preferences> = {
  new_game: 'notifyNewGames',
  update: 'notifyUpdates',
  patch: 'notifyNews',
  news: 'notifyNews',
  session: 'notifySessions',
  performance: 'notifyPerformance',
  hub_update: 'hubUpdateCheck',
  social: 'notifySocial',
}

/**
 * Notifications enregistrées par le backend, filtrées selon les réglages.
 * `onArrival` est appelé pour chaque nouvelle notification reçue pendant
 * que l'application est ouverte (pas pour celles déjà là au démarrage).
 */
export function useNotifications(onArrival: (notification: AppNotification) => void) {
  const preferences = usePreferences()
  const [all, setAll] = useState<AppNotification[]>([])
  const knownIds = useRef<Set<number> | null>(null)
  const arrival = useRef(onArrival)
  useEffect(() => {
    arrival.current = onArrival
  })

  const enabled = useCallback(
    (notification: AppNotification) => preferences[KIND_PREFERENCE[notification.kind]] !== false,
    [preferences],
  )
  const enabledRef = useRef(enabled)
  useEffect(() => {
    enabledRef.current = enabled
  })

  const reload = useCallback(async () => {
    try {
      const list = await systemService.notifications()
      if (knownIds.current) {
        const fresh = list.filter((n) => !knownIds.current!.has(n.id) && !n.read && enabledRef.current(n))
        // Une seule bannière à la fois : la plus récente.
        if (fresh[0]) arrival.current(fresh[0])
      }
      knownIds.current = new Set(list.map((n) => n.id))
      setAll(list)
    } catch (error) {
      console.error('Notifications indisponibles', error)
    }
  }, [])

  useEffect(() => {
    // Après le rendu : la liste arrive de façon asynchrone.
    void Promise.resolve().then(reload)
    let unlisten: (() => void) | undefined
    let cancelled = false
    void systemService.onNotificationsUpdated(() => void reload()).then((stop) => {
      if (cancelled) stop()
      else unlisten = stop
    })
    return () => {
      cancelled = true
      unlisten?.()
    }
  }, [reload])

  const items = useMemo(() => all.filter(enabled), [all, enabled])
  const unread = items.filter((n) => !n.read).length

  const markRead = useCallback(
    async (id?: number) => {
      setAll((list) => list.map((n) => (id === undefined || n.id === id ? { ...n, read: true } : n)))
      await systemService.markRead(id).catch(() => reload())
    },
    [reload],
  )
  const clear = useCallback(async () => {
    setAll([])
    await systemService.clearNotifications().catch(() => reload())
  }, [reload])

  return { items, unread, markRead, clear }
}
