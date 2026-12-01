import type { FpsStatus, PerfSession } from '../../types/perf'

export const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error))

const number = (value: number, digits = 0) =>
  value.toLocaleString('fr-FR', { maximumFractionDigits: digits, minimumFractionDigits: digits })

export const fps = (value: number | null | undefined) => (value == null ? '—' : number(value))
export const percent = (value: number | null | undefined) => (value == null ? '—' : `${number(value)} %`)
export const celsius = (value: number | null | undefined) => (value == null ? '—' : `${number(value)} °C`)
export const watts = (value: number | null | undefined) => (value == null ? '—' : `${number(value)} W`)
export const milliseconds = (value: number | null | undefined) => (value == null ? '—' : `${number(value, 1)} ms`)
/** Mégaoctets → « 6,4 Go ». */
export const gigabytes = (mb: number | null | undefined) => (mb == null ? '—' : `${number(mb / 1024, 1)} Go`)
export const toGb = (mb: number | null) => (mb == null ? null : mb / 1024)

export const share = (part: number | null | undefined, total: number | null | undefined) =>
  part == null || !total ? null : (part / total) * 100


export const plural = (count: number, word: string) => `${count} ${word}${count > 1 ? 's' : ''}`

/** Temps écoulé : « 12:34 » ou « 1:02:03 ». */
export const formatElapsed = (seconds: number) => {
  const s = Math.max(0, Math.round(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const pad = (n: number) => String(n).padStart(2, '0')
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`
}

const clock = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
export const formatClockTime = (timestamp: number) => clock.format(new Date(timestamp * 1000))

/** Jeux qui ont des sessions, les plus récemment analysés d'abord. */
export function gamesWithSessions(sessions: PerfSession[]) {
  const seen = new Map<string, { id: string; title: string; count: number }>()
  for (const session of sessions) {
    const entry = seen.get(session.gameId)
    if (entry) entry.count++
    else seen.set(session.gameId, { id: session.gameId, title: session.title, count: 1 })
  }
  return [...seen.values()]
}

export const FPS_STATUS_TEXT: Record<FpsStatus, string> = {
  starting: 'Démarrage de la mesure des images…',
  ok: 'Images mesurées par PresentMon.',
  not_installed: 'Images non mesurées : PresentMon n’est pas installé (Configuration PC).',
  access_denied: 'Images non mesurées : Windows n’autorise pas ce compte à lire les événements d’affichage (Configuration PC).',
  no_frames: 'Aucune image détectée : le jeu n’a rien présenté que PresentMon ait pu suivre.',
  error: 'Images non mesurées : PresentMon a rencontré une erreur.',
}
