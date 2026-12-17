import { useEffect, useState } from 'react'

/** Horloge relue toutes les `stepMs` ms (comptes à rebours, dates relatives). */
export function useNow(stepMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), stepMs)
    return () => clearInterval(timer)
  }, [stepMs])
  return now
}
