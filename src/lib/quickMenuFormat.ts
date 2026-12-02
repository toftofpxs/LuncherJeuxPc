import { formatBytes } from './gamePresentation'

/** Durée de session « 1:05:12 » / « 12:04 ». */
export function formatSession(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`
}

/** Position d'un morceau « 3:07 ». */
export function formatTrackTime(ms: number): string {
  return formatSession(ms / 1000)
}

export function formatSpeed(bytesPerSecond: number): string {
  return `${formatBytes(bytesPerSecond)}/s`
}

/** Temps restant arrondi, « 12 min », « 1 h 05 », « < 1 min ». */
export function formatRemaining(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '—'
  if (seconds < 60) return 'moins d’une minute'
  const minutes = Math.ceil(seconds / 60)
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  return `${hours} h ${String(minutes % 60).padStart(2, '0')}`
}

export const percent = (value: number) => `${Math.round(Math.min(Math.max(value, 0), 1) * 100)} %`

export const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error))
