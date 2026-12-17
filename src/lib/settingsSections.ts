/** Catégories de la page Paramètres, dans l'ordre de navigation. Seules
 * celles dont les réglages fonctionnent réellement sont listées. */
export const SETTINGS_SECTIONS = [
  { id: 'profile', label: 'Profil', hint: 'Pseudo, avatar, statut, couleur' },
  { id: 'appearance', label: 'Apparence', hint: 'Thèmes, couleurs, verre, arrondi' },
  { id: 'wallpapers', label: 'Fonds d’écran', hint: 'Fond global, bibliothèque, flou' },
  { id: 'atmosphere', label: 'Dynamic Game Atmosphere', hint: 'Univers visuel et sonore par jeu' },
  { id: 'audio', label: 'Audio et sons', hint: 'Effets, musique, packs sonores' },
  { id: 'animations', label: 'Animations', hint: 'Transitions, micro-interactions' },
  { id: 'presets', label: 'Presets', hint: 'Configurations, export, import' },
  { id: 'library', label: 'Bibliothèque', hint: 'Analyse, mises à jour, jeux masqués' },
  { id: 'replay', label: 'Instant Replay', hint: 'Clips rétroactifs, raccourci, qualité' },
  { id: 'quickmenu', label: 'Quick Menu', hint: 'Touche PS / Xbox, raccourci, affichage' },
  { id: 'storage', label: 'Stockage', hint: 'Disques, espace, taille des jeux' },
  { id: 'performance', label: 'Performances', hint: 'Processeur, mémoire, GPU en direct' },
  { id: 'notifications', label: 'Notifications', hint: 'Types d’alertes, bannières' },
  { id: 'controller', label: 'Manette', hint: 'Test, boutons, sticks, profils par jeu' },
  { id: 'system', label: 'Préférences générales', hint: 'Démarrage avec Windows, guide, version' },
  { id: 'hubupdate', label: 'Mises à jour du Hub', hint: 'Version, recherche, installation' },
  { id: 'privacy', label: 'Confidentialité', hint: 'Données locales, historique' },
] as const

export type SettingsSection = (typeof SETTINGS_SECTIONS)[number]['id']

export type View = 'home' | 'settings' | 'profile' | 'updates' | 'clips' | 'store' | 'performance' | 'mods' | 'friends' | 'trophies' | 'ghstore' | 'wrapped'
