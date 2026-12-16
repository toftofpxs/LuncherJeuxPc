import type { LibraryVisibility } from '../services/friendsService'

/** Sections de la page Amis, dans l'ordre de navigation (LB / RB). */
export const FRIENDS_SECTIONS = [
  { id: 'friends', label: 'Amis' },
  { id: 'messages', label: 'Messages' },
  { id: 'requests', label: 'Demandes' },
  { id: 'add', label: 'Ajouter un ami' },
] as const

export type FriendsSection = (typeof FRIENDS_SECTIONS)[number]['id']

/** Sections du profil d'un joueur (LB / RB). */
export const PROFILE_SECTIONS = [
  { id: 'overview', label: 'Vue d’ensemble' },
  { id: 'library', label: 'Bibliothèque' },
  { id: 'activity', label: 'Activité' },
  { id: 'achievements', label: 'Succès des jeux' },
  { id: 'trophies', label: 'Trophées Hub' },
  { id: 'stats', label: 'Statistiques' },
] as const

export type ProfileSection = (typeof PROFILE_SECTIONS)[number]['id']

/** Qui voit la bibliothèque d'un joueur. */
export const VISIBILITY_TEXT: Record<LibraryVisibility, string> = {
  public: 'Tous les joueurs',
  friends: 'Mes amis',
  private: 'Moi seul',
}
