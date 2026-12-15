/**
 * Derniers emojis et stickers utilisés, gardés sur cet appareil
 * (préférence d'affichage, rien n'est envoyé).
 */
const KEY = (kind: 'emoji' | 'sticker') => `gaming-hub:recent-${kind}`

export function readRecents(kind: 'emoji' | 'sticker'): string[] {
  try {
    const value = JSON.parse(window.localStorage.getItem(KEY(kind)) ?? '[]')
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').slice(0, 24) : []
  } catch {
    return []
  }
}

export function pushRecent(kind: 'emoji' | 'sticker', value: string): string[] {
  const next = [value, ...readRecents(kind).filter((item) => item !== value)].slice(0, 24)
  try {
    window.localStorage.setItem(KEY(kind), JSON.stringify(next))
  } catch {
    // Stockage plein ou désactivé : sans conséquence.
  }
  return next
}
