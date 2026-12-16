import type { Platform } from '../types/game'

/** Thèmes prédéfinis (Paramètres › Apparence). `dark` et `light` gardent
 * les valeurs enregistrées avant leur arrivée. */
export type ThemeId = 'dark' | 'playstation' | 'midnight' | 'cyberpunk' | 'amoled' | 'light' | 'custom'

/** Pack sonore des effets de l'interface. */
export type SoundPackId = 'classic' | 'playstation' | 'futuristic' | 'minimal' | 'cyberpunk'

/** Préférences d'affichage, persistées sous la clé « preferences ». */
export type Preferences = {
  theme: ThemeId
  /** Couleur d'accentuation (hexadécimal). */
  accent: string
  /** Couleur des éléments sélectionnés (vide : l'accentuation). */
  selectionColor: string
  /** Couleur des boutons principaux (vide : celle du thème). */
  buttonColor: string
  /** Thème personnalisé : fond et panneaux. */
  customBg: string
  customSurface: string
  /** Opacité des panneaux, intensité du verre, du flou et arrondi (0–100, 50 = d'origine). */
  panelOpacity: number
  glass: number
  blur: number
  radius: number
  /** Style de l'onglet actif dans les barres de navigation. */
  navStyle: 'underline' | 'pill' | 'minimal'
  /** Fond d'écran global : vide, `preset:<id>` ou chemin d'un fichier importé. */
  wallpaper: string
  /** Réglages du fond (tous fonds confondus). */
  wallpaperBlur: number
  wallpaperBrightness: number
  wallpaperOpacity: number
  /** Dégradé de lisibilité par-dessus le fond. */
  wallpaperGradient: boolean
  /** Fonds animés et effet de profondeur. */
  wallpaperMotion: boolean
  /** Dynamic Game Atmosphere : interrupteur global. */
  atmosphere: boolean
  /** Couleurs tirées du visuel du jeu sélectionné. */
  atmosphereColors: boolean
  /** Pendant qu'un jeu tourne : garder le visuel du jeu, ou revenir à l'interface neutre. */
  atmosphereWhilePlaying: 'visual' | 'off'
  /** Sons de l'interface. */
  sfxEnabled: boolean
  masterVolume: number
  sfxVolume: number
  soundPack: SoundPackId
  /** Survol et pression des cartes et boutons (micro-interactions). */
  microInteractions: boolean
  /** Intensité des animations. */
  motion: 'full' | 'reduced' | 'off'
  /** Transitions entre jeux et écrans (fondus, cascade des tuiles). */
  transitions: boolean
  /** Flous, reflets et ombres portées. */
  effects: boolean
  /** Fond de l'accueil : visuel du jeu sélectionné, fond global ou uni
   * (`dimmed`, ancienne valeur, équivaut au visuel du jeu assombri). */
  backdrop: 'artwork' | 'wallpaper' | 'dimmed' | 'solid'
  /** Taille des jaquettes dans la rangée. */
  density: 'compact' | 'standard' | 'large'
  /** Ordre des jeux de la rangée d'accueil (anciennement `sort`, renommé en 0.2.9 pour repartir sur « Dernière utilisation »). */
  homeOrder: 'recent' | 'name' | 'playtime' | 'added'
  /** Analyser la bibliothèque au démarrage. */
  scanOnStartup: boolean
  /** Types de notifications affichés. */
  notifyNewGames: boolean
  notifyUpdates: boolean
  notifyNews: boolean
  notifySessions: boolean
  notifyPerformance: boolean
  /** Activité sociale du compte Gaming Hub (interrupteur général)… */
  notifySocial: boolean
  /** … et ses catégories. */
  notifyFriendOnline: boolean
  notifyFriendOffline: boolean
  notifyFriendGame: boolean
  notifyMessages: boolean
  notifyFriendRequests: boolean
  notifyRequestAccepted: boolean
  /** Invitations de groupe et arrivées dans mes groupes. */
  notifyGroups: boolean
  /** Trophée débloqué, défi réussi, niveau atteint (compte Gaming Hub). */
  notifyTrophies: boolean
  /** Son joué au déblocage d’un trophée. */
  trophySound: boolean
  /** Gaming Wrapped : annonce du bilan du mois (et de l’année) écoulé. */
  notifyWrapped: boolean
  /** Jeu en cours partagé avec les amis. */
  shareActivity: boolean
  /** Bannière à l'arrivée d'une notification. */
  notifyBanners: boolean
  /** Recherche automatique des nouvelles versions du Hub (notification). */
  hubUpdateCheck: boolean
  /** Symboles des boutons de la manette. */
  padGlyphs: 'auto' | 'xbox' | 'playstation' | 'generic'
  /** Retour haptique de la manette dans l'interface. */
  haptics: boolean
  /** Intensité des vibrations, de 1 (très légère) à 5 (maximale). */
  hapticsIntensity: 1 | 2 | 3 | 4 | 5
  /** Barre d'aide des boutons en bas de l'écran. */
  padHints: boolean
  /** Fenêtre en plein écran (rétabli au démarrage). */
  fullscreen: boolean
  /** Animation « Bon retour » à l'ouverture. */
  welcomeIntro: boolean
  /** Au démarrage de Windows, demander avant d'ouvrir le Hub (lu par le
   * backend au lancement). */
  autostartPrompt: boolean
  /** Demander automatiquement les mises à jour aux launchers qui le permettent. */
  autoUpdate: boolean
  /** Mise à jour automatique, plateforme par plateforme. */
  autoUpdatePlatforms: Partial<Record<Platform, boolean>>
  /** Rechercher les mises à jour au démarrage. */
  updateCheckOnStart: boolean
  /** Recherche périodique (heures, « 0 » : jamais). */
  updateCheckHours: '0' | '1' | '6' | '12' | '24'
  /** Analyser les performances de chaque jeu lancé depuis le Hub (lu par le
   * backend au lancement). */
  perfAuto: boolean
  /** Proposer au lancement l'autorisation Windows de mesurer les FPS
   * (cartes NVIDIA / Intel) ; « Ne plus demander » la désactive. */
  fpsAccessPrompt: boolean
  /** Outil qui lance chaque jeu depuis « Jouer » (identifiant du jeu → outil). */
  launchVia: Record<string, string>
  /** Serveurs FiveM enregistrés. */
  fivemServers: { name: string; address: string }[]
}

export type ProfileStatus = 'online' | 'busy' | 'away'

/** Profil local, persisté sous la clé « profile ». */
export type Profile = {
  name: string
  bio: string
  status: ProfileStatus
  /** Statut personnalisé (« En pleine course », « AFK 10 min »…). */
  statusText: string
  /** Couleur personnelle (vide : couleur d'accentuation). */
  color: string
  /** Avatar prédéfini (vide : photo importée ou initiales). */
  avatarPreset: string
  /** Chemins locaux des images importées. */
  avatarPath: string | null
  bannerPath: string | null
}

/** Ambiance d'un jeu (Personnaliser l'ambiance), persistée sous « atmospheres ». */
export type GameAtmosphere = {
  /** Dynamic Game Atmosphere pour ce jeu. */
  enabled: boolean
  /** Fonds choisis (URL, chemin importé ou `preset:<id>`) ; vide : visuel du jeu. */
  backgrounds: string[]
  /** Alterner entre les fonds choisis. */
  rotate: boolean
  /** Couleurs extraites du visuel. */
  autoColors: boolean
  /** Couleur imposée (si `autoColors` est désactivé). */
  accent: string
}

export const DEFAULT_ATMOSPHERE: GameAtmosphere = {
  enabled: true,
  backgrounds: [],
  rotate: false,
  autoColors: true,
  accent: '',
}

/** Configuration complète enregistrée (Paramètres › Presets). */
export type Preset = {
  id: string
  name: string
  updatedAt: number
  values: Partial<Preferences>
}

/** Préférences enregistrées dans un preset, exportées et réinitialisées
 * par « Réinitialiser la personnalisation ». */
export const CUSTOMIZATION_KEYS = [
  'theme',
  'accent',
  'selectionColor',
  'buttonColor',
  'customBg',
  'customSurface',
  'panelOpacity',
  'glass',
  'blur',
  'radius',
  'navStyle',
  'backdrop',
  'wallpaper',
  'wallpaperBlur',
  'wallpaperBrightness',
  'wallpaperOpacity',
  'wallpaperGradient',
  'wallpaperMotion',
  'atmosphere',
  'atmosphereColors',
  'atmosphereWhilePlaying',
  'sfxEnabled',
  'masterVolume',
  'sfxVolume',
  'soundPack',
  'motion',
  'transitions',
  'effects',
  'microInteractions',
] as const satisfies readonly (keyof Preferences)[]

export const DEFAULT_PREFERENCES: Preferences = {
  theme: 'dark',
  accent: '#ffffff',
  selectionColor: '',
  buttonColor: '',
  customBg: '#0b1020',
  customSurface: '#1a2238',
  panelOpacity: 50,
  glass: 50,
  blur: 50,
  radius: 50,
  navStyle: 'underline',
  wallpaper: '',
  wallpaperBlur: 0,
  wallpaperBrightness: 100,
  wallpaperOpacity: 100,
  wallpaperGradient: true,
  wallpaperMotion: true,
  atmosphere: true,
  atmosphereColors: true,
  atmosphereWhilePlaying: 'visual',
  sfxEnabled: true,
  masterVolume: 80,
  sfxVolume: 55,
  soundPack: 'playstation',
  microInteractions: true,
  motion: 'full',
  transitions: true,
  effects: true,
  backdrop: 'artwork',
  density: 'standard',
  homeOrder: 'recent',
  scanOnStartup: true,
  notifyNewGames: true,
  notifyUpdates: true,
  notifyNews: true,
  notifySessions: true,
  notifyPerformance: true,
  notifySocial: true,
  notifyFriendOnline: true,
  notifyFriendOffline: false,
  notifyFriendGame: true,
  notifyMessages: true,
  notifyFriendRequests: true,
  notifyRequestAccepted: true,
  notifyGroups: true,
  notifyTrophies: true,
  trophySound: true,
  notifyWrapped: true,
  shareActivity: true,
  perfAuto: true,
  fpsAccessPrompt: true,
  launchVia: {},
  fivemServers: [],
  notifyBanners: true,
  hubUpdateCheck: true,
  padGlyphs: 'auto',
  padHints: true,
  haptics: true,
  hapticsIntensity: 3,
  fullscreen: false,
  welcomeIntro: true,
  autostartPrompt: true,
  autoUpdate: false,
  autoUpdatePlatforms: { steam: true },
  updateCheckOnStart: true,
  updateCheckHours: '6',
}

export const DEFAULT_PROFILE: Profile = {
  name: 'Joueur',
  bio: '',
  status: 'online',
  statusText: '',
  color: '',
  avatarPreset: '',
  avatarPath: null,
  bannerPath: null,
}

export const ACCENTS = [
  { value: '#ffffff', label: 'Blanc' },
  { value: '#5b9bff', label: 'Bleu' },
  { value: '#2fd2e0', label: 'Cyan' },
  { value: '#43d17a', label: 'Vert' },
  { value: '#ffb547', label: 'Ambre' },
  { value: '#ff6b6b', label: 'Rouge' },
  { value: '#ff6fb5', label: 'Rose' },
  { value: '#a57cff', label: 'Violet' },
] as const

export const STATUS_LABELS: Record<ProfileStatus, string> = {
  online: 'En ligne',
  busy: 'Occupé',
  away: 'Absent',
}

export const SORT_LABELS: Record<Preferences['homeOrder'], string> = {
  recent: 'Dernière utilisation',
  name: 'Nom',
  playtime: 'Temps de jeu',
  added: 'Date d’ajout',
}
