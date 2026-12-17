/** Sections du Gaming Hub Store, dans l'ordre de navigation (LB / RB). */
export const GHSTORE_SECTIONS = [
  { id: 'shop', label: 'Boutique' },
  { id: 'collections', label: 'Collections' },
  { id: 'customize', label: 'Personnaliser' },
  { id: 'inventory', label: 'Mon inventaire' },
  { id: 'earn', label: 'Gagner des GH Coins' },
  { id: 'history', label: 'Historique' },
] as const

export type GhStoreSection = (typeof GHSTORE_SECTIONS)[number]['id']

export const isGhStoreSection = (value: string): value is GhStoreSection => GHSTORE_SECTIONS.some((item) => item.id === value)
