/**
 * Catalogue des stickers des discussions : dessins originaux livrés avec le
 * launcher (rendus en SVG par `StickerArt`). Les identifiants autorisés sont
 * aussi en base (table `stickers`, migration …_group_stickers.sql) : la liste
 * doit rester identique (vérifié par supabase/tests/hub.test.mjs).
 *
 * Fichier sans JSX ni import : lu aussi par les tests Node.
 */

export type StickerPack = 'classiques' | 'emotions' | 'partie'

export type StickerIcon =
  | 'crown'
  | 'handshake'
  | 'bolt'
  | 'rocket'
  | 'baby'
  | 'zzz'
  | 'clock'
  | 'signal'
  | 'flame'
  | 'spiral'
  | 'target'
  | 'oops'
  | 'skull'
  | 'laugh'
  | 'pray'
  | 'star'
  | 'crosshair'
  | 'trophy'
  | 'broken'
  | 'controller'
  | 'replay'
  | 'arrows'
  | 'chest'
  | 'shield'

export type Sticker = {
  id: string
  pack: StickerPack
  label: string
  /** Texte dessiné sur le sticker. */
  text: string
  icon: StickerIcon
  /** Dégradé du fond (haut → bas) et couleur du texte. */
  colors: [string, string]
  ink: string
  /** Inclinaison en degrés (aspect « collé à la main »). */
  tilt: number
}

export const STICKER_PACKS: { id: StickerPack; label: string }[] = [
  { id: 'classiques', label: 'Classiques' },
  { id: 'emotions', label: 'Émotions' },
  { id: 'partie', label: 'En partie' },
]

export const STICKERS: Sticker[] = [
  // Classiques
  { id: 'gg', pack: 'classiques', label: 'GG', text: 'GG', icon: 'crown', colors: ['#ffd84d', '#ff9f1c'], ink: '#3b1d00', tilt: -4 },
  { id: 'gg-wp', pack: 'classiques', label: 'GG WP', text: 'GG WP', icon: 'handshake', colors: ['#7ef0c5', '#1fb5a0'], ink: '#05302a', tilt: 3 },
  { id: 'ez', pack: 'classiques', label: 'EZ', text: 'EZ', icon: 'bolt', colors: ['#a5f3ff', '#3a8dff'], ink: '#07224d', tilt: -6 },
  { id: 'lets-go', pack: 'classiques', label: "Let's go", text: "LET'S GO", icon: 'rocket', colors: ['#ff8fd8', '#a646ff'], ink: '#2a0645', tilt: 4 },
  { id: 'noob', pack: 'classiques', label: 'Noob', text: 'NOOB', icon: 'baby', colors: ['#c9f27a', '#6cc04a'], ink: '#1b3a07', tilt: -3 },
  { id: 'afk', pack: 'classiques', label: 'AFK', text: 'AFK', icon: 'zzz', colors: ['#c8c3ff', '#6f66d9'], ink: '#18124a', tilt: 5 },
  { id: 'brb', pack: 'classiques', label: 'Je reviens', text: 'JE REVIENS', icon: 'clock', colors: ['#ffe2a8', '#f2a541'], ink: '#3d2300', tilt: -2 },
  { id: 'lag', pack: 'classiques', label: 'Lag', text: 'LAG', icon: 'signal', colors: ['#ffb3a7', '#ef4f4f'], ink: '#3d0808', tilt: 6 },
  // Émotions
  { id: 'rage', pack: 'emotions', label: 'Rage', text: 'RAGE', icon: 'flame', colors: ['#ffb056', '#e8222e'], ink: '#3a0303', tilt: -5 },
  { id: 'tilt', pack: 'emotions', label: 'Tilt', text: 'TILT', icon: 'spiral', colors: ['#f0a6ff', '#c23fd1'], ink: '#33053a', tilt: 8 },
  { id: 'clutch', pack: 'emotions', label: 'Clutch', text: 'CLUTCH', icon: 'target', colors: ['#9ff7ff', '#14b8c9'], ink: '#03303a', tilt: -3 },
  { id: 'oups', pack: 'emotions', label: 'Oups', text: 'OUPS', icon: 'oops', colors: ['#fff19a', '#f6c90e'], ink: '#3a2f00', tilt: 4 },
  { id: 'f', pack: 'emotions', label: 'F', text: 'F', icon: 'skull', colors: ['#d7dde8', '#7d8799'], ink: '#14181f', tilt: -2 },
  { id: 'mdr', pack: 'emotions', label: 'MDR', text: 'MDR', icon: 'laugh', colors: ['#ffe066', '#ff8c42'], ink: '#3a1600', tilt: 5 },
  { id: 'pitie', pack: 'emotions', label: 'Pitié', text: 'PITIÉ', icon: 'pray', colors: ['#bfe3ff', '#5aa9e6'], ink: '#0a2740', tilt: -4 },
  { id: 'hype', pack: 'emotions', label: 'Hype', text: 'HYPE', icon: 'star', colors: ['#ff9ad5', '#ff4f8b'], ink: '#3d0420', tilt: 3 },
  // En partie
  { id: 'headshot', pack: 'partie', label: 'Headshot', text: 'HEADSHOT', icon: 'crosshair', colors: ['#ff9a8b', '#d7263d'], ink: '#33030b', tilt: -3 },
  { id: 'victoire', pack: 'partie', label: 'Victoire', text: 'VICTOIRE', icon: 'trophy', colors: ['#fff07a', '#f5b700'], ink: '#3a2a00', tilt: 4 },
  { id: 'defaite', pack: 'partie', label: 'Défaite', text: 'DÉFAITE', icon: 'broken', colors: ['#b8c1d1', '#56607a'], ink: '#0f131c', tilt: -6 },
  { id: 'pret', pack: 'partie', label: 'Prêt ?', text: 'PRÊT ?', icon: 'controller', colors: ['#a0ffb5', '#26c165'], ink: '#05331a', tilt: 3 },
  { id: 'on-relance', pack: 'partie', label: 'On relance', text: 'ON RELANCE', icon: 'replay', colors: ['#9fd3ff', '#4361ee'], ink: '#0b1745', tilt: -2 },
  { id: 'go', pack: 'partie', label: 'Go go go', text: 'GO GO GO', icon: 'arrows', colors: ['#c3ff73', '#2bd96b'], ink: '#0a3312', tilt: 5 },
  { id: 'loot', pack: 'partie', label: 'Loot', text: 'LOOT', icon: 'chest', colors: ['#ffd37a', '#c7782a'], ink: '#331b02', tilt: -4 },
  { id: 'carry', pack: 'partie', label: 'Carry', text: 'CARRY', icon: 'shield', colors: ['#b9a6ff', '#7048e8'], ink: '#1b0d4a', tilt: 3 },
]

export const stickerById = (id: string | null | undefined): Sticker | undefined => (id ? STICKERS.find((sticker) => sticker.id === id) : undefined)
