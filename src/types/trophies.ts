/** Sections de la page Trophées, dans l'ordre de navigation (LB / RB). */
export const TROPHY_SECTIONS = [
  { id: 'overview', label: 'Vue d’ensemble' },
  { id: 'trophies', label: 'Trophées' },
  { id: 'challenges', label: 'Défis' },
  { id: 'rewards', label: 'Récompenses' },
  { id: 'leaderboard', label: 'Classement' },
] as const

export type TrophySection = (typeof TROPHY_SECTIONS)[number]['id']
