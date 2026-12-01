/**
 * ⚠ DONNÉES DE DÉMONSTRATION DU STORE ⚠
 *
 * Catalogue servant uniquement à construire et valider l'interface avant le
 * branchement des API (Steam, IsThereAnyDeal, CheapShark). Les titres et
 * visuels sont réels, mais les PRIX, RÉDUCTIONS, NOTES, OFFRES ET HISTORIQUES
 * SONT FICTIFS. L'interface affiche en permanence un badge « Démo » tant que
 * ce catalogue est utilisé.
 */
import type {
  PricePoint,
  PriceSummary,
  Rating,
  Requirements,
  StoreGame,
  StoreOffer,
} from '../types/store'

const ART = 'https://cdn.cloudflare.steamstatic.com/steam/apps'

type Row = {
  appId: string | null
  title: string
  developer: string
  publisher: string
  genres: string[]
  /** AAAA-MM-JJ, `null` : non annoncée. */
  release: string | null
  /** Prix fictif hors promotion ; 0 = gratuit, `null` = pas encore en vente. */
  regular: number | null
  cut: number
  tagline: string
}

// prettier-ignore
const ROWS: Row[] = [
  { appId: '1245620', title: 'Elden Ring', developer: 'FromSoftware', publisher: 'Bandai Namco', genres: ['Action', 'RPG', 'Monde ouvert'], release: '2022-02-25', regular: 59.99, cut: 40, tagline: 'Levez-vous, Sans-éclat, et parcourez l’Entre-terre, un monde ouvert immense façonné par George R. R. Martin et FromSoftware.' },
  { appId: '1086940', title: 'Baldur’s Gate 3', developer: 'Larian Studios', publisher: 'Larian Studios', genres: ['RPG', 'Stratégie', 'Aventure'], release: '2023-08-03', regular: 59.99, cut: 0, tagline: 'Rassemblez votre groupe et retournez aux Royaumes oubliés dans une histoire d’amitié, de trahison et de sacrifice.' },
  { appId: '1091500', title: 'Cyberpunk 2077', developer: 'CD PROJEKT RED', publisher: 'CD PROJEKT RED', genres: ['RPG', 'Action', 'Monde ouvert'], release: '2020-12-10', regular: 59.99, cut: 65, tagline: 'Mercenaire hors-la-loi en quête d’un implant unique, plongez dans la mégalopole de Night City.' },
  { appId: '1174180', title: 'Red Dead Redemption 2', developer: 'Rockstar Games', publisher: 'Rockstar Games', genres: ['Action', 'Aventure', 'Monde ouvert'], release: '2019-12-05', regular: 59.99, cut: 75, tagline: 'Amérique, 1899. Arthur Morgan et la bande de Van der Linde fuient à travers un Ouest sauvage qui touche à sa fin.' },
  { appId: '292030', title: 'The Witcher 3: Wild Hunt', developer: 'CD PROJEKT RED', publisher: 'CD PROJEKT RED', genres: ['RPG', 'Monde ouvert', 'Aventure'], release: '2015-05-18', regular: 29.99, cut: 80, tagline: 'Geralt de Riv, chasseur de monstres, part à la recherche de l’enfant de la prophétie.' },
  { appId: '1145360', title: 'Hades', developer: 'Supergiant Games', publisher: 'Supergiant Games', genres: ['Action', 'Rogue-like', 'Indé'], release: '2020-09-17', regular: 24.5, cut: 70, tagline: 'Défiez le dieu des morts et frayez-vous un chemin hors des Enfers dans ce rogue-like nerveux.' },
  { appId: '1145350', title: 'Hades II', developer: 'Supergiant Games', publisher: 'Supergiant Games', genres: ['Action', 'Rogue-like', 'Indé'], release: '2025-09-25', regular: 29.5, cut: 10, tagline: 'Princesse des Enfers, Melinoë affronte les Titans du temps avec la magie de la sorcellerie.' },
  { appId: '367520', title: 'Hollow Knight', developer: 'Team Cherry', publisher: 'Team Cherry', genres: ['Metroidvania', 'Action', 'Indé'], release: '2017-02-24', regular: 14.79, cut: 50, tagline: 'Explorez un vaste royaume d’insectes en ruine et découvrez ses secrets oubliés.' },
  { appId: '1030300', title: 'Hollow Knight: Silksong', developer: 'Team Cherry', publisher: 'Team Cherry', genres: ['Metroidvania', 'Action', 'Indé'], release: '2025-09-04', regular: 19.5, cut: 0, tagline: 'Hornet, princesse protectrice, est capturée et emmenée dans un royaume inconnu gouverné par la soie.' },
  { appId: '413150', title: 'Stardew Valley', developer: 'ConcernedApe', publisher: 'ConcernedApe', genres: ['Simulation', 'Détente', 'Indé'], release: '2016-02-26', regular: 13.99, cut: 0, tagline: 'Héritez de la vieille ferme de votre grand-père et bâtissez une nouvelle vie à la campagne.' },
  { appId: '2379780', title: 'Balatro', developer: 'LocalThunk', publisher: 'Playstack', genres: ['Stratégie', 'Rogue-like', 'Indé'], release: '2024-02-20', regular: 13.99, cut: 25, tagline: 'Un rogue-like de deck-building autour du poker, où chaque main peut tout faire basculer.' },
  { appId: '1903340', title: 'Clair Obscur: Expedition 33', developer: 'Sandfall Interactive', publisher: 'Kepler Interactive', genres: ['RPG', 'Aventure'], release: '2025-04-24', regular: 49.99, cut: 20, tagline: 'Menez l’Expédition 33 pour détruire la Peintresse avant qu’elle ne peigne à nouveau la mort.' },
  { appId: '1771300', title: 'Kingdom Come: Deliverance II', developer: 'Warhorse Studios', publisher: 'Deep Silver', genres: ['RPG', 'Action', 'Monde ouvert'], release: '2025-02-04', regular: 59.99, cut: 30, tagline: 'Bohême, 1403. Henry se lance dans une quête de vengeance au cœur d’une guerre civile.' },
  { appId: '2001120', title: 'Split Fiction', developer: 'Hazelight Studios', publisher: 'Electronic Arts', genres: ['Aventure', 'Coopération', 'Action'], release: '2025-03-06', regular: 49.99, cut: 0, tagline: 'Deux autrices prisonnières de leurs propres histoires, entre science-fiction et fantasy, à deux.' },
  { appId: '2358720', title: 'Black Myth: Wukong', developer: 'Game Science', publisher: 'Game Science', genres: ['Action', 'RPG'], release: '2024-08-20', regular: 59.99, cut: 15, tagline: 'Incarnez le Destiné et suivez les traces du Roi singe dans une Chine mythologique.' },
  { appId: '553850', title: 'HELLDIVERS 2', developer: 'Arrowhead Game Studios', publisher: 'PlayStation Publishing', genres: ['Action', 'FPS', 'Coopération'], release: '2024-02-08', regular: 39.99, cut: 0, tagline: 'Rejoignez les Helldivers et répandez la démocratie dirigée dans toute la galaxie, à quatre.' },
  { appId: '1623730', title: 'Palworld', developer: 'Pocketpair', publisher: 'Pocketpair', genres: ['Survie', 'Monde ouvert', 'Accès anticipé'], release: '2024-01-19', regular: 28.99, cut: 0, tagline: 'Capturez d’étranges créatures, bâtissez votre base et survivez dans un monde ouvert.' },
  { appId: '1627720', title: 'Lies of P', developer: 'NEOWIZ', publisher: 'NEOWIZ', genres: ['Action', 'RPG'], release: '2023-09-18', regular: 59.99, cut: 50, tagline: 'Un souls-like sombre inspiré de Pinocchio, dans la ville déchue de Krat à la Belle Époque.' },
  { appId: '1551360', title: 'Forza Horizon 5', developer: 'Playground Games', publisher: 'Xbox Game Studios', genres: ['Course', 'Sport', 'Monde ouvert'], release: '2021-11-08', regular: 59.99, cut: 50, tagline: 'Pilotez des centaines de voitures parmi les meilleures au monde dans les paysages du Mexique.' },
  { appId: '1716740', title: 'Starfield', developer: 'Bethesda Game Studios', publisher: 'Bethesda Softworks', genres: ['RPG', 'Science-fiction', 'Monde ouvert'], release: '2023-09-06', regular: 69.99, cut: 50, tagline: 'Le premier nouvel univers de Bethesda depuis 25 ans : explorez les étoiles.' },
  { appId: '526870', title: 'Satisfactory', developer: 'Coffee Stain Studios', publisher: 'Coffee Stain Publishing', genres: ['Simulation', 'Coopération', 'Stratégie'], release: '2024-09-10', regular: 38.99, cut: 30, tagline: 'Construisez des usines tentaculaires sur une planète extraterrestre, seul ou entre amis.' },
  { appId: '1363080', title: 'Manor Lords', developer: 'Slavic Magic', publisher: 'Hooded Horse', genres: ['Stratégie', 'Simulation', 'Accès anticipé'], release: '2024-04-26', regular: 39.99, cut: 25, tagline: 'Bâtissez une ville médiévale organique et défendez-la sur le champ de bataille.' },
  { appId: '588650', title: 'Dead Cells', developer: 'Motion Twin', publisher: 'Motion Twin', genres: ['Action', 'Rogue-like', 'Indé'], release: '2018-08-07', regular: 24.99, cut: 60, tagline: 'Un rogue-lite métroidvania où l’on explore un château en perpétuel changement.' },
  { appId: '504230', title: 'Celeste', developer: 'Maddy Makes Games', publisher: 'Maddy Makes Games', genres: ['Plateforme', 'Indé'], release: '2018-01-25', regular: 19.99, cut: 75, tagline: 'Aidez Madeline à survivre à ses démons intérieurs pendant l’ascension du mont Celeste.' },
  { appId: '632470', title: 'Disco Elysium', developer: 'ZA/UM', publisher: 'ZA/UM', genres: ['RPG', 'Indé', 'Aventure'], release: '2019-10-15', regular: 39.99, cut: 75, tagline: 'Un RPG d’enquête révolutionnaire : vous êtes un détective au système de compétences unique.' },
  { appId: '2246340', title: 'Monster Hunter Wilds', developer: 'CAPCOM', publisher: 'CAPCOM', genres: ['Action', 'RPG', 'Coopération'], release: '2025-02-28', regular: 69.99, cut: 35, tagline: 'Chassez des monstres colossaux dans les Terres interdites, des étendues en constante mutation.' },
  { appId: '730', title: 'Counter-Strike 2', developer: 'Valve', publisher: 'Valve', genres: ['FPS', 'Action', 'Free-to-play'], release: '2023-09-27', regular: 0, cut: 0, tagline: 'La nouvelle ère de Counter-Strike, la référence du jeu de tir tactique en compétition.' },
  { appId: '570', title: 'Dota 2', developer: 'Valve', publisher: 'Valve', genres: ['Stratégie', 'MOBA', 'Free-to-play'], release: '2013-07-09', regular: 0, cut: 0, tagline: 'Chaque jour, des millions de joueurs s’affrontent dans plus d’une centaine de héros.' },
  { appId: '2767030', title: 'Marvel Rivals', developer: 'NetEase Games', publisher: 'NetEase Games', genres: ['Action', 'FPS', 'Free-to-play'], release: '2024-12-06', regular: 0, cut: 0, tagline: 'Un jeu de tir en équipe avec les super-héros et super-vilains de l’univers Marvel.' },
  { appId: '2694490', title: 'Path of Exile 2', developer: 'Grinding Gear Games', publisher: 'Grinding Gear Games', genres: ['RPG', 'Action', 'Free-to-play'], release: '2024-12-06', regular: 0, cut: 0, tagline: 'Un action-RPG sombre et exigeant, suite du célèbre Path of Exile, gratuit.' },
  { appId: '230410', title: 'Warframe', developer: 'Digital Extremes', publisher: 'Digital Extremes', genres: ['Action', 'Coopération', 'Free-to-play'], release: '2013-03-25', regular: 0, cut: 0, tagline: 'Réveillez-vous en Tenno, guerrier ninja de l’espace, dans ce jeu d’action coopératif gratuit.' },
  { appId: '1172620', title: 'Sea of Thieves', developer: 'Rare Ltd', publisher: 'Xbox Game Studios', genres: ['Aventure', 'Coopération', 'Action'], release: '2020-06-03', regular: 39.99, cut: 50, tagline: 'L’expérience pirate ultime : naviguez, combattez et pillez en équipage.' },
  { appId: '2677660', title: 'Indiana Jones et le Cercle Ancien', developer: 'MachineGames', publisher: 'Bethesda Softworks', genres: ['Aventure', 'Action'], release: '2024-12-09', regular: 69.99, cut: 40, tagline: 'Percez l’un des plus grands mystères de l’histoire dans une aventure à travers le globe.' },
  { appId: null, title: 'The Elder Scrolls VI', developer: 'Bethesda Game Studios', publisher: 'Bethesda Softworks', genres: ['RPG', 'Monde ouvert'], release: null, regular: null, cut: 0, tagline: 'Le prochain chapitre de la saga The Elder Scrolls. Date de sortie non annoncée.' },
  { appId: null, title: 'The Witcher IV', developer: 'CD PROJEKT RED', publisher: 'CD PROJEKT RED', genres: ['RPG', 'Action', 'Monde ouvert'], release: null, regular: null, cut: 0, tagline: 'Une nouvelle saga du Sorceleur commence, avec Ciri en héroïne. Date de sortie non annoncée.' },
]

const slug = (title: string) =>
  title
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

/** Générateur pseudo-aléatoire stable (mêmes valeurs à chaque lancement). */
function seeded(seed: string) {
  let h = 2166136261
  for (const char of seed) h = Math.imul(h ^ char.charCodeAt(0), 16777619)
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507)
    h = Math.imul(h ^ (h >>> 13), 3266489909)
    return ((h ^= h >>> 16) >>> 0) / 4294967296
  }
}

const eur = (amount: number) => ({ amount: Math.round(amount * 100) / 100, currency: 'EUR' })
const round99 = (value: number) => Math.max(0.99, Math.floor(value) + 0.99)

const DEMO_REQUIREMENTS: Requirements = {
  minimum: [
    ['Système', 'Windows 10 64 bits'],
    ['Processeur', 'Intel Core i5-8400 / AMD Ryzen 3 3300X'],
    ['Mémoire', '12 Go de RAM'],
    ['Graphismes', 'NVIDIA GeForce GTX 1060 3 Go / AMD Radeon RX 580 4 Go'],
    ['DirectX', 'Version 12'],
    ['Stockage', '60 Go d’espace disponible'],
  ],
  recommended: [
    ['Système', 'Windows 11 64 bits'],
    ['Processeur', 'Intel Core i7-8700K / AMD Ryzen 5 3600X'],
    ['Mémoire', '16 Go de RAM'],
    ['Graphismes', 'NVIDIA GeForce RTX 3060 / AMD Radeon RX 6650 XT'],
    ['DirectX', 'Version 12'],
    ['Stockage', '60 Go d’espace disponible (SSD)'],
  ],
}

const STEAM_LABELS: [number, string][] = [
  [95, 'Extrêmement positives'],
  [85, 'Très positives'],
  [75, 'Plutôt positives'],
  [60, 'Moyennes'],
]

function buildGame(row: Row, index: number): StoreGame {
  const random = seeded(row.title)
  const comingSoon = !row.release || row.release > '2026-11-14'
  const art = (file: string) => (row.appId ? `${ART}/${row.appId}/${file}` : null)
  const free = row.regular === 0
  let price: PriceSummary | null = null
  if (row.regular !== null && !free) {
    const current = row.cut ? round99(row.regular * (1 - row.cut / 100)) : row.regular
    price = {
      current: eur(current),
      regular: eur(row.regular),
      cut: row.cut,
      store: ['Steam', 'GOG', 'Epic Games Store', 'Fanatical'][Math.floor(random() * 4)],
      // Complété par `withLowest` à partir de l'historique de démo.
      lowest: null,
      dealEndsAt: row.cut ? '2026-11-27' : null,
    }
  }
  const score = 72 + Math.round(random() * 26)
  const ratings: Rating[] = comingSoon
    ? []
    : [
        {
          source: 'Steam',
          label: STEAM_LABELS.find(([min]) => score >= min)?.[1] ?? 'Moyennes',
          score,
          count: Math.round(5000 + random() * 400000),
          url: row.appId ? `https://store.steampowered.com/app/${row.appId}/#app_reviews_hash` : null,
        },
        { source: 'Metacritic', label: `${Math.min(97, score - 4)} / 100`, score: Math.min(97, score - 4), count: null, url: null },
      ]
  return {
    id: row.appId ? `steam:${row.appId}` : `demo:${slug(row.title)}`,
    title: row.title,
    steamAppId: row.appId,
    shortDescription: row.tagline,
    description: `${row.tagline}\n\nCe texte est un résumé de démonstration : la description complète, les captures et la bande-annonce seront fournies par la fiche officielle du jeu une fois les sources de données branchées.`,
    developer: row.developer,
    publisher: row.publisher,
    genres: row.genres,
    releaseDate: row.release,
    comingSoon,
    coverUrl: art('library_600x900.jpg'),
    heroUrl: art('library_hero.jpg'),
    headerUrl: art('header.jpg'),
    logoUrl: art('logo.png'),
    screenshots: [art('library_hero.jpg'), art('header.jpg'), art('capsule_616x353.jpg')].filter((u): u is string => !!u),
    trailerUrl: null,
    platforms: ['Windows'],
    stores: row.appId ? ['Steam', 'GOG', 'Epic Games Store'].slice(0, 1 + Math.floor(random() * 3)) : [],
    free,
    price,
    ratings,
    requirements: comingSoon ? null : DEMO_REQUIREMENTS,
    popularity: index + 1,
  }
}

/** Le plus bas historique affiché partout est celui de l'historique de démo. */
function withLowest(game: StoreGame): StoreGame {
  const history = demoHistory(game)
  if (!game.price || history.length === 0) return game
  const low = history.reduce((best, point) => (point.price < best.price ? point : best))
  return { ...game, price: { ...game.price, lowest: { price: eur(low.price), store: 'Steam', date: low.date } } }
}

export const DEMO_CATALOG: StoreGame[] = ROWS.map(buildGame).map(withLowest)

/** Offres fictives : une ou plusieurs boutiques, et parfois une édition Deluxe
 * (affichée séparément, jamais mélangée à l'édition standard). */
export function demoOffers(game: StoreGame): StoreOffer[] {
  if (!game.price) return []
  const random = seeded(`${game.id}:offers`)
  const now = Math.floor(Date.now() / 1000)
  const base = game.price.regular?.amount ?? game.price.current.amount
  const stores: [string, string | null, string][] = [
    ['Steam', 'Steam', `https://store.steampowered.com/app/${game.steamAppId}/`],
    ['GOG', 'DRM-free', `https://www.gog.com/fr/game/${slug(game.title).replace(/-/g, '_')}`],
    ['Epic Games Store', 'Epic', `https://store.epicgames.com/fr/p/${slug(game.title)}`],
    ['Fanatical', 'Steam', `https://www.fanatical.com/fr/game/${slug(game.title)}`],
    ['Humble Store', 'Steam', `https://www.humblebundle.com/store/${slug(game.title)}`],
  ]
  const offers: StoreOffer[] = stores
    // Steam et la boutique de la meilleure offre sont toujours présentes.
    .filter(([store], i) => i === 0 || store === game.price!.store || random() > 0.35)
    .map(([store, drm, url]) => {
      const cut = store === game.price!.store ? game.price!.cut : Math.max(0, game.price!.cut - Math.round(random() * 20))
      return {
        store,
        edition: 'Standard',
        price: eur(cut ? round99(base * (1 - cut / 100)) : base),
        regular: eur(base),
        cut,
        region: 'FR',
        url,
        checkedAt: now - Math.round(random() * 5400),
        drm,
      }
    })
  if (random() > 0.45) {
    const deluxe = round99(base * 1.35)
    offers.push({
      store: 'Steam',
      edition: 'Deluxe',
      price: eur(game.price.cut ? round99(deluxe * (1 - game.price.cut / 100)) : deluxe),
      regular: eur(deluxe),
      cut: game.price.cut,
      region: 'FR',
      url: `https://store.steampowered.com/app/${game.steamAppId}/`,
      checkedAt: now - 1200,
      drm: 'Steam',
    })
  }
  return offers.sort((a, b) => a.price.amount - b.price.amount)
}

/** Historique fictif sur 12 mois : prix plein, avec des soldes ponctuelles. */
export function demoHistory(game: StoreGame): PricePoint[] {
  if (!game.price?.regular) return []
  const random = seeded(`${game.id}:history`)
  const regular = game.price.regular.amount
  const points: PricePoint[] = []
  const start = new Date('2025-11-14')
  for (let week = 0; week <= 52; week += 2) {
    const date = new Date(start.getTime() + week * 7 * 86400000)
    const onSale = random() > 0.72
    const cut = onSale ? [20, 33, 40, 50, 60, 75][Math.floor(random() * 6)] : 0
    points.push({ date: date.toISOString().slice(0, 10), price: cut ? round99(regular * (1 - cut / 100)) : regular })
  }
  points[points.length - 1] = { date: '2026-11-14', price: game.price.current.amount }
  return points
}
