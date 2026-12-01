/** Sections du Game Center, dans l'ordre de navigation (flèches, manette). */
export const CENTER_TABS = [
  { id: 'overview', label: 'Vue d’ensemble' },
  { id: 'news', label: 'Actualités' },
  { id: 'updates', label: 'Mises à jour' },
  { id: 'activity', label: 'Activité' },
  { id: 'performance', label: 'Performances' },
] as const

export type CenterTab = (typeof CENTER_TABS)[number]['id']
