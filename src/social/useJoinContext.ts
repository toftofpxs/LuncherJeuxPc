/**
 * Contexte des adaptateurs « Rejoindre » : jeux installés sur ce PC, relus
 * depuis la bibliothèque (SQLite locale) au plus toutes les 2 minutes.
 */
import { useEffect, useState } from 'react'
import { libraryService } from '../services/libraryService'
import type { JoinContext } from './joinAdapters'

const MAX_AGE_MS = 120_000

let cache: { at: number; keys: Set<string> } | null = null
let pending: Promise<Set<string>> | null = null

function loadInstalled(): Promise<Set<string>> {
  if (cache && Date.now() - cache.at < MAX_AGE_MS) return Promise.resolve(cache.keys)
  pending ??= libraryService
    .getGames()
    .then((games) => {
      const keys = new Set(games.filter((game) => game.platformId).map((game) => `${game.platform}:${game.platformId}`))
      cache = { at: Date.now(), keys }
      return keys
    })
    .catch(() => cache?.keys ?? new Set<string>())
    .finally(() => {
      pending = null
    })
  return pending
}

const contextFor = (keys: Set<string>): JoinContext => ({
  installed: (platform, platformId) => keys.has(`${platform}:${platformId}`),
})

export function useJoinContext(): JoinContext {
  const [keys, setKeys] = useState<Set<string>>(() => cache?.keys ?? new Set())
  useEffect(() => {
    let alive = true
    const load = () => void loadInstalled().then((next) => alive && setKeys(next))
    load()
    const timer = window.setInterval(load, MAX_AGE_MS)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [])
  return contextFor(keys)
}
