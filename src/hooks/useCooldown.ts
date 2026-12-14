import { useEffect, useState } from 'react'

/** Compte à rebours en secondes (ex. délai avant de renvoyer un e-mail). */
export function useCooldown(initialSeconds = 0): [remaining: number, start: (seconds: number) => void] {
  const [until, setUntil] = useState(() => (initialSeconds > 0 ? Date.now() + initialSeconds * 1000 : 0))
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (until <= now) return
    const timer = window.setTimeout(() => setNow(Date.now()), 1000)
    return () => window.clearTimeout(timer)
  }, [until, now])
  const remaining = Math.max(0, Math.ceil((until - now) / 1000))
  const start = (seconds: number) => {
    const current = Date.now()
    setNow(current)
    setUntil(current + seconds * 1000)
  }
  return [remaining, start]
}
