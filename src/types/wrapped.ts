/** Sections de la page Gaming Wrapped, dans l'ordre de navigation (LB / RB). */
export const WRAPPED_SECTIONS = [
  { id: 'overview', label: 'Mon Wrapped' },
  { id: 'history', label: 'Historique' },
  { id: 'evolution', label: 'Évolution' },
  { id: 'compare', label: 'Comparer' },
  { id: 'data', label: 'Données' },
] as const

export type WrappedSection = (typeof WRAPPED_SECTIONS)[number]['id']
