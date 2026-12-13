/** Sections de la page Amis, dans l'ordre de navigation (LB / RB). */
export const FRIENDS_SECTIONS = [
  { id: 'friends', label: 'Amis' },
  { id: 'messages', label: 'Messages' },
  { id: 'requests', label: 'Demandes' },
  { id: 'add', label: 'Ajouter un ami' },
] as const

export type FriendsSection = (typeof FRIENDS_SECTIONS)[number]['id']
