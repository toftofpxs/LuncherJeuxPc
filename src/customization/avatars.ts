/** Avatars prédéfinis : dégradé et pictogramme dessinés pour le Hub. */
export type AvatarPreset = {
  id: string
  label: string
  gradient: string
  /** Tracé SVG (viewBox 0 0 24 24). */
  path: string
}

export const AVATARS: AvatarPreset[] = [
  {
    id: 'pad',
    label: 'Manette',
    gradient: 'linear-gradient(135deg, #3d8bff, #0b2a7a)',
    path: 'M7 8h10a4 4 0 0 1 4 4l.5 3.5a2.5 2.5 0 0 1-4.3 2L15 15H9l-2.2 2.5a2.5 2.5 0 0 1-4.3-2L3 12a4 4 0 0 1 4-4Zm0 2.5v1.5H5.5v1H7v1.5h1V13h1.5v-1H8v-1.5H7Zm9.5.2a.9.9 0 1 0 0 1.8.9.9 0 0 0 0-1.8Zm-2 1.9a.9.9 0 1 0 0 1.8.9.9 0 0 0 0-1.8Z',
  },
  {
    id: 'bolt',
    label: 'Éclair',
    gradient: 'linear-gradient(135deg, #ffcf3d, #ff6a3d)',
    path: 'M13.5 2 5 13.5h5.5L9.5 22 19 9.5h-5.6L13.5 2Z',
  },
  {
    id: 'flame',
    label: 'Flamme',
    gradient: 'linear-gradient(135deg, #ff5a5a, #7a0b2a)',
    path: 'M12 2c1 3.5 5 5.6 5 10.5A5 5 0 0 1 7 12.5c0-2 1-3.4 2-4.5.2 1.8 1 3 2.2 3.5C11 8.4 11 5 12 2Z',
  },
  {
    id: 'crown',
    label: 'Couronne',
    gradient: 'linear-gradient(135deg, #ffd27a, #a2670b)',
    path: 'M3 7.5 7.5 11 12 4l4.5 7L21 7.5 19 18H5L3 7.5ZM5 19.5h14V21H5v-1.5Z',
  },
  {
    id: 'ghost',
    label: 'Fantôme',
    gradient: 'linear-gradient(135deg, #a57cff, #2b1166)',
    path: 'M12 3a7 7 0 0 1 7 7v10l-2.3-1.6L14.4 20 12 18.4 9.6 20l-2.3-1.6L5 20V10a7 7 0 0 1 7-7Zm-2.5 6a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6Zm5 0a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6Z',
  },
  {
    id: 'rocket',
    label: 'Fusée',
    gradient: 'linear-gradient(135deg, #2fd2e0, #0b4a6b)',
    path: 'M14.5 3.5c3 0 5.5 0 6 .5.5.5.5 3 .5 6l-6.5 6.5-4.5-4.5L14.5 3.5Zm1.7 3.3a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3ZM8.5 12l3.5 3.5-2 2L6.5 14l2-2ZM5 16.5l2.5 2.5L4 21l1-4.5Z',
  },
  {
    id: 'leaf',
    label: 'Feuille',
    gradient: 'linear-gradient(135deg, #43d17a, #0b5a2a)',
    path: 'M20 4c0 9-5 15-12 15-1 0-2-.2-2.8-.5L3.5 20.5 2.4 19.4l2-2C4 16.6 4 15.8 4 15 4 8.5 10 4 20 4Zm-4 3c-4 1.5-7 4.5-8.5 8.5 3-3.5 5.5-6 8.5-8.5Z',
  },
  {
    id: 'star',
    label: 'Étoile',
    gradient: 'linear-gradient(135deg, #ff6fb5, #5b1a7a)',
    path: 'm12 2.5 2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5-4.8-4.6 6.6-.9L12 2.5Z',
  },
]

export const avatarPreset = (id: string) => AVATARS.find((avatar) => avatar.id === id)
