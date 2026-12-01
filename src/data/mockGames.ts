import type { Game, Platform } from '../types/game'

// Bibliothèque de démonstration, utilisée uniquement quand l'interface tourne
// dans un navigateur (`npm run dev`) sans le backend Tauri.

const photo = (id: string, width: number) =>
  `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&w=${width}&q=80`

const demo = (
  id: string,
  title: string,
  platform: Platform,
  genres: string[],
  cover: string,
  backdrop: string,
  favorite = false,
): Game => ({
  id: `demo:${id}`,
  title,
  platform,
  platformId: id,
  installPath: null,
  executable: null,
  launchUri: null,
  coverUrl: photo(cover, 600),
  backdropUrl: photo(backdrop, 1600),
  steamAppId: null,
  headerUrl: null,
  description: 'Jeu de démonstration : lancez l’application desktop pour voir vos jeux installés.',
  publisher: 'Demo Studio',
  releaseYear: 2024,
  genres,
  favorite,
  lastPlayed: null,
  playCount: 0,
  playtimeMinutes: 0,
  achievements: null,
  averageFps: null,
  developer: 'Demo Studio',
  releaseDate: '2024-03-14',
  sizeBytes: null,
  installedVersion: null,
  lastUpdated: null,
  addedAt: 0,
})

export const mockGames: Game[] = [
  demo('ghost', 'Ghost of Tsushima', 'steam', ['Action', 'Adventure'], '1542751371-adc38448a05e', '1511512578047-dfb367046420', true),
  demo('chrono', 'Chrono Cross', 'xbox', ['RPG', 'Racing'], '1528819622761-e6bcf7dfe2c5', '1509198397868-475647b2a1e5'),
  demo('shadow', 'Shadow of the Colossus', 'custom', ['Adventure', 'RPG'], '1511884642898-4c92249e20b6', '1500530855697-b586d89ba3ee'),
  demo('resident', 'Resident Evil 2', 'steam', ['Action', 'FPS'], '1593305841991-05c297ba1e1d', '1578301978693-85fa9c0320b9', true),
  demo('rayman', 'Rayman Legends', 'ubisoft', ['Sports', 'Adventure'], '1550745165-9bc0b252726f', '1542273917363-3b1817f69a2d'),
  demo('call', 'Call of Duty', 'epic', ['Action', 'FPS'], '1518770660439-4636190af475', '1534423861386-85a16f5d13fd', true),
  demo('modern', 'Modern Warfare', 'steam', ['FPS', 'Strategy'], '1516594915697-87eb3b1c14ea', '1493711662062-fa541adb3fc8'),
]
