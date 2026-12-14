/** Dates de la messagerie (conversations privées et groupes). */

export const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString()
export const time = (date: Date) => date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })

export function dayLabel(date: Date) {
  const today = new Date()
  const yesterday = new Date(today)
  yesterday.setDate(today.getDate() - 1)
  if (sameDay(date, today)) return 'Aujourd’hui'
  if (sameDay(date, yesterday)) return 'Hier'
  return date.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
}

/** Heure du jour, sinon « Hier » ou la date courte (liste des conversations). */
export function shortWhen(iso: string) {
  const date = new Date(iso)
  const today = new Date()
  if (sameDay(date, today)) return time(date)
  const yesterday = new Date(today)
  yesterday.setDate(today.getDate() - 1)
  if (sameDay(date, yesterday)) return 'Hier'
  return date.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: date.getFullYear() === today.getFullYear() ? undefined : '2-digit' })
}

export const fullWhen = (iso: string) =>
  new Date(iso).toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })
