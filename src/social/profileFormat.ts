/** Mise en forme partagée par le profil joueur et la comparaison. */
import type { GameSource, LibraryEntry } from './librarySnapshot'

export const hours = (minutes: number) => {
  if (minutes < 60) return `${minutes} min`
  const value = minutes / 60
  return `${value < 10 ? value.toFixed(1).replace('.0', '').replace('.', ',') : Math.round(value).toLocaleString('fr-FR')} h`
}

export const longDate = (iso: string) => new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso))
export const shortDate = (iso: string) => new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso))
export const dateTime = (iso: string) =>
  new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso))

export function ago(iso: string): string {
  const days = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000)
  if (days <= 0) return 'aujourd’hui'
  if (days === 1) return 'hier'
  if (days < 30) return `il y a ${days} jours`
  return `le ${shortDate(iso)}`
}

export const percent = (unlocked: number, total: number) => (total > 0 ? Math.round((unlocked / total) * 100) : 0)

export const rarityText = (rarity: number) => `${rarity < 1 ? rarity.toFixed(1).replace('.', ',') : Math.round(rarity)} % des joueurs`

/** Noms courts (tuiles). */
export const SHORT_PLATFORM: Record<LibraryEntry['platform'], string> = {
  steam: 'Steam',
  epic: 'Epic Games',
  ubisoft: 'Ubisoft',
  ea: 'EA',
  xbox: 'Xbox',
  rockstar: 'Rockstar',
  other: 'Autre',
  custom: 'Ajouté',
}

export const SOURCE_TEXT: Record<GameSource, string> = {
  installed: 'Installé',
  detected: 'Détecté',
  account: 'Compte Steam',
}

/** « 97 h · 6/709 succès » (vide si rien n'est connu). */
export const numbers = (entry: LibraryEntry) =>
  [entry.playtimeMinutes !== null ? hours(entry.playtimeMinutes) : null, entry.total !== null ? `${entry.unlocked}/${entry.total} succès` : null]
    .filter(Boolean)
    .join(' · ')
