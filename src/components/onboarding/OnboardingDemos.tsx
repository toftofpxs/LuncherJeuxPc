import { useEffect, useMemo, useState } from 'react'
import { THEMES } from '../../customization/themes'
import { withViewTransition } from '../../customization/viewTransition'
import { backdropImage, fallbackGradient, formatPlaytime, initials, tileImage } from '../../lib/gamePresentation'
import { quickMenuService } from '../../services/quickMenuService'
import { updatePreferences, usePreferences } from '../../settings/store'
import { PLATFORM_LABELS, type Game, type Platform } from '../../types/game'
import { RARITY_LABEL, TROPHY_COINS, type CosmeticKind, type ItemRarity, type Rarity } from '../../services/trophyService'
import { GhCoin } from '../coins/CoinArt'
import { ItemVisual, RarityTag } from '../coins/ItemVisual'
import { BagIcon, BellIcon, DownloadIcon, FilmIcon, GaugeIcon, NewsIcon, StarIcon, TrophyIcon, UsersIcon, WrappedIcon } from '../Icons'
import { GamepadIcon, MusicIcon, PowerIcon, SlidersIcon, UserIcon } from '../quickmenu/QuickMenuIcons'
import { LevelBadge, Medal } from '../trophies/TrophyArt'
import '../trophies/trophies.css'
import '../coins/coins.css'

/*
 * Démonstrations des étapes du guide. Elles montrent la bibliothèque réelle
 * du joueur quand elle existe ; sinon des emplacements neutres, jamais de
 * faux jeux. Rien n'est lancé ni modifié, sauf le thème de l'étape
 * « Personnalisez », qui s'applique réellement (comme dans Paramètres).
 */

/** Plateformes détectées automatiquement (src-tauri/src/scanners). */
const SCANNED: Platform[] = ['steam', 'epic', 'xbox', 'ubisoft', 'ea', 'rockstar']

const recentFirst = (a: Game, b: Game) =>
  (b.lastPlayed ?? -Infinity) - (a.lastPlayed ?? -Infinity) || a.title.localeCompare(b.title, 'fr')

/** Jeux à montrer : ceux qui ont un visuel d'abord, derniers lancés en tête. */
function showcaseGames(games: Game[]): Game[] {
  return [...games].sort((a, b) => Number(!!tileImage(b)) - Number(!!tileImage(a)) || recentFirst(a, b))
}

/** Jaquette d'un jeu réel, ou emplacement neutre coloré. */
export function Cover({ game, hue, className = '' }: { game?: Game; hue?: number; className?: string }) {
  if (!game) {
    return <span className={`onb-cover is-empty ${className}`} style={{ '--h': hue ?? 220 } as React.CSSProperties} />
  }
  const image = tileImage(game)
  return (
    <span className={`onb-cover ${className}`} style={{ backgroundImage: fallbackGradient(game) }}>
      <span className="onb-cover__initials">{initials(game.title)}</span>
      {image && <span className="onb-cover__image" style={{ backgroundImage: image }} />}
    </span>
  )
}

/* ------------------------------------------------------------------ */
/* Mur de jaquettes (bienvenue, arrivée)                                */
/* ------------------------------------------------------------------ */

const WALL_COLUMNS = 7
const WALL_ROWS = 5

/** Colonnes de jaquettes inclinées qui défilent lentement, en profondeur. */
export function CoverWall({ games, converge = false }: { games: Game[]; converge?: boolean }) {
  const pool = useMemo(() => showcaseGames(games).slice(0, 24), [games])
  return (
    <div className={`onb-wall ${converge ? 'is-converging' : ''}`} aria-hidden="true">
      <div className="onb-wall__plane">
        {Array.from({ length: WALL_COLUMNS }, (_, column) => (
          <div key={column} className="onb-wall__column" style={{ '--c': column } as React.CSSProperties}>
            {/* Deux fois la même série : la boucle de défilement est invisible. */}
            {[0, 1].map((copy) =>
              Array.from({ length: WALL_ROWS }, (_, row) => {
                const index = (column * WALL_ROWS + row) % Math.max(pool.length, 1)
                return (
                  <Cover
                    key={`${copy}-${row}`}
                    game={pool.length ? pool[(index + column) % pool.length] : undefined}
                    hue={200 + ((column * 37 + row * 23) % 120)}
                  />
                )
              }),
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Bibliothèque                                                         */
/* ------------------------------------------------------------------ */

export function LibraryDemo({ games, scanning }: { games: Game[]; scanning: boolean }) {
  const [platform, setPlatform] = useState<Platform | 'all'>('all')
  const counts = useMemo(() => {
    const map = new Map<Platform, number>()
    for (const game of games) map.set(game.platform, (map.get(game.platform) ?? 0) + 1)
    return map
  }, [games])
  const manual = (counts.get('custom') ?? 0) + (counts.get('other') ?? 0)
  const shown = useMemo(
    () => showcaseGames(games.filter((game) => platform === 'all' || game.platform === platform)).slice(0, 10),
    [games, platform],
  )
  const total = games.length

  return (
    <div className="onb-library">
      <p className="onb-library__count" aria-live="polite">
        {scanning && total === 0 ? (
          'Analyse de votre PC en cours…'
        ) : total > 0 ? (
          <>
            <strong>{total}</strong> jeu{total > 1 ? 'x' : ''} détecté{total > 1 ? 's' : ''} sur ce PC
          </>
        ) : (
          'Aucun jeu détecté pour l’instant : ajoutez-en un à la main depuis l’accueil.'
        )}
      </p>
      <div className="onb-chips" role="group" aria-label="Filtrer par plateforme">
        <button
          type="button"
          className={`onb-chip ${platform === 'all' ? 'is-active' : ''}`}
          aria-pressed={platform === 'all'}
          onClick={() => setPlatform('all')}
        >
          Tous
        </button>
        {SCANNED.map((id) => (
          <button
            key={id}
            type="button"
            className={`onb-chip ${platform === id ? 'is-active' : ''}`}
            aria-pressed={platform === id}
            onClick={() => setPlatform(id)}
          >
            {PLATFORM_LABELS[id]}
            <span className="onb-chip__count">{counts.get(id) ?? 0}</span>
          </button>
        ))}
        {manual > 0 && <span className="onb-chip is-static">Ajoutés à la main · {manual}</span>}
      </div>
      <div className="onb-library__grid" key={platform}>
        {shown.length > 0
          ? shown.map((game, index) => (
              <figure key={game.id} className="onb-library__item" style={{ '--i': index } as React.CSSProperties}>
                <Cover game={game} />
                <figcaption>
                  <span>{game.title}</span>
                  <small>{PLATFORM_LABELS[game.platform]}</small>
                </figcaption>
              </figure>
            ))
          : Array.from({ length: 5 }, (_, index) => (
              <figure key={index} className="onb-library__item is-placeholder" style={{ '--i': index } as React.CSSProperties}>
                <Cover hue={210 + index * 18} />
              </figure>
            ))}
      </div>
      {platform !== 'all' && shown.length === 0 && (
        <p className="onb-note">
          Aucun jeu {PLATFORM_LABELS[platform]} sur ce PC pour le moment. Il apparaîtra ici dès son installation.
        </p>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Accueil                                                              */
/* ------------------------------------------------------------------ */

const CENTER_PREVIEW = ['Vue d’ensemble', 'Actualités', 'Mises à jour', 'Activité', 'Performances']

export function HomeDemo({ games }: { games: Game[] }) {
  const rail = useMemo(() => [...games].sort(recentFirst).slice(0, 6), [games])
  const [selected, setSelected] = useState(0)
  const game = rail[selected]
  return (
    <div className="onb-screen onb-home">
      <div className="onb-home__backdrop" key={game?.id ?? 'empty'} style={{ backgroundImage: game ? backdropImage(game) : undefined }} />
      <div className="onb-home__shade" />
      <div className="onb-home__rail" role="group" aria-label="Jeux de démonstration">
        {(rail.length ? rail : Array.from({ length: 5 }, () => undefined)).map((item, index) => (
          <button
            key={item?.id ?? index}
            type="button"
            className={`onb-home__tile ${index === selected ? 'is-active' : ''}`}
            aria-label={item ? `Sélectionner ${item.title}` : `Emplacement ${index + 1}`}
            aria-pressed={index === selected}
            onClick={() => setSelected(index)}
            onFocus={() => setSelected(index)}
          >
            <Cover game={item} hue={200 + index * 25} />
            {item?.favorite && (
              <span className="onb-home__star">
                <StarIcon filled />
              </span>
            )}
          </button>
        ))}
      </div>
      <div className="onb-home__hero" key={`hero-${selected}`}>
        <strong>{game?.title ?? 'Votre prochain jeu'}</strong>
        <small>
          {game
            ? [PLATFORM_LABELS[game.platform], formatPlaytime(game.playtimeMinutes)].filter(Boolean).join('  ·  ')
            : 'Les jeux détectés s’afficheront ici'}
        </small>
        <span className="onb-home__play" aria-hidden="true">
          Jouer
        </span>
      </div>
      <div className="onb-home__center" aria-hidden="true">
        {CENTER_PREVIEW.map((label, index) => (
          <span key={label} className={index === 0 ? 'is-active' : ''}>
            {label}
          </span>
        ))}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Expérience gaming                                                    */
/* ------------------------------------------------------------------ */

type Feature = 'performance' | 'stats' | 'info' | 'clips'

const FEATURES: { id: Feature; label: string; icon: React.ReactNode; text: string }[] = [
  {
    id: 'performance',
    label: 'Performances',
    icon: <GaugeIcon />,
    text: 'FPS mesurés pendant vos parties, charge et température du PC (AMD, NVIDIA selon votre matériel), rapport après chaque session et conseils d’optimisation.',
  },
  {
    id: 'stats',
    label: 'Statistiques',
    icon: <TrophyIcon />,
    text: 'Temps de jeu, sessions et succès, réunis pour chaque jeu et dans votre profil.',
  },
  {
    id: 'info',
    label: 'Infos des jeux',
    icon: <NewsIcon />,
    text: 'Sous chaque jeu : actualités, notes de mise à jour, votre activité et ses performances.',
  },
  {
    id: 'clips',
    label: 'Clips',
    icon: <FilmIcon />,
    text: 'Instant Replay enregistre les derniers instants de jeu sur demande et les range dans votre galerie.',
  },
]

/** Courbe de FPS d'illustration (valeurs fixes, pas une mesure). */
const FPS_PATH = 'M0,58 C30,52 50,30 80,34 S130,52 160,40 S210,18 240,26 S290,46 320,30 S370,14 400,22'

export function ExperienceDemo({ games }: { games: Game[] }) {
  const [feature, setFeature] = useState<Feature>('performance')
  const current = FEATURES.find((item) => item.id === feature)!
  const minutes = games.reduce((sum, game) => sum + game.playtimeMinutes, 0)
  const achievements = games.reduce((sum, game) => sum + (game.achievements?.unlocked ?? 0), 0)
  const played = games.filter((game) => game.lastPlayed).length

  return (
    <div className="onb-experience">
      <div className="onb-tabs" role="tablist" aria-label="Fonctionnalités">
        {FEATURES.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={item.id === feature}
            className={`onb-tab ${item.id === feature ? 'is-active' : ''}`}
            onClick={() => setFeature(item.id)}
            onFocus={() => setFeature(item.id)}
          >
            {item.icon}
            {item.label}
          </button>
        ))}
      </div>
      <div className="onb-screen onb-experience__panel" key={feature} role="tabpanel">
        {feature === 'performance' && (
          <div className="onb-perf">
            <span className="onb-badge">Aperçu</span>
            <svg className="onb-perf__chart" viewBox="0 0 400 70" preserveAspectRatio="none" aria-hidden="true">
              <path className="onb-perf__area" d={`${FPS_PATH} L400,70 L0,70 Z`} />
              <path className="onb-perf__line" d={FPS_PATH} pathLength={1} />
            </svg>
            <div className="onb-perf__gauges">
              {[
                ['FPS', 0.72],
                ['GPU', 0.86],
                ['CPU', 0.48],
              ].map(([label, value], index) => (
                <span key={label as string} className="onb-gauge" style={{ '--v': value, '--i': index } as React.CSSProperties}>
                  <span className="onb-gauge__ring" />
                  <small>{label}</small>
                </span>
              ))}
            </div>
          </div>
        )}
        {feature === 'stats' && (
          <div className="onb-stats">
            <div className="onb-stat">
              <strong>{minutes > 0 ? formatPlaytime(minutes)?.replace(' de jeu', '') : '—'}</strong>
              <small>de jeu suivi</small>
            </div>
            <div className="onb-stat">
              <strong>{achievements > 0 ? achievements : '—'}</strong>
              <small>succès débloqués</small>
            </div>
            <div className="onb-stat">
              <strong>{played > 0 ? played : '—'}</strong>
              <small>jeux lancés</small>
            </div>
            {minutes === 0 && achievements === 0 && <p className="onb-note">Ces chiffres se remplissent au fil de vos parties.</p>}
          </div>
        )}
        {feature === 'info' && (
          <div className="onb-info">
            {[
              { icon: <NewsIcon />, title: 'Actualités', line: 0.8 },
              { icon: <DownloadIcon />, title: 'Mises à jour', line: 0.62 },
              { icon: <BellIcon />, title: 'Activité', line: 0.7 },
            ].map((row, index) => (
              <div key={row.title} className="onb-info__row" style={{ '--i': index, '--w': row.line } as React.CSSProperties}>
                {row.icon}
                <span>{row.title}</span>
                <i />
              </div>
            ))}
          </div>
        )}
        {feature === 'clips' && (
          <div className="onb-clips">
            {[0, 1, 2].map((index) => (
              <span key={index} className="onb-clips__item" style={{ '--i': index } as React.CSSProperties}>
                <Cover game={showcaseGames(games)[index]} hue={250 + index * 30} />
                <FilmIcon />
              </span>
            ))}
          </div>
        )}
        <p className="onb-experience__text" key={`text-${feature}`}>
          {current.text}
        </p>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Progression : trophées, niveaux et défis, GH Coins, Wrapped          */
/* ------------------------------------------------------------------ */

type ProgressTab = 'trophies' | 'level' | 'store' | 'wrapped'

const PROGRESS_TABS: { id: ProgressTab; label: string; icon: React.ReactNode; text: string }[] = [
  {
    id: 'trophies',
    label: 'Trophées',
    icon: <TrophyIcon />,
    text: 'Des trophées Gaming Hub, du Bronze au Légendaire, se débloquent en jouant, en explorant le Hub et avec vos amis. Chacun rapporte de l’XP et des GH Coins, une seule fois.',
  },
  {
    id: 'level',
    label: 'Niveau et défis',
    icon: <StarIcon />,
    text: 'L’XP fait monter votre niveau. Chaque semaine, de nouveaux défis faciles, moyens et difficiles vous attendent, avec leurs récompenses.',
  },
  {
    id: 'store',
    label: 'GH Coins et Store',
    icon: <BagIcon />,
    text: 'Les GH Coins se gagnent uniquement en jouant, jamais avec de l’argent réel. Dépensez-les dans le Gaming Hub Store : bannières, avatars, cadres, thèmes, effets…',
  },
  {
    id: 'wrapped',
    label: 'Gaming Wrapped',
    icon: <WrappedIcon />,
    text: 'Chaque mois et chaque année, un bilan de vos parties : temps de jeu, jeux préférés, moments forts, à revoir et à partager.',
  },
]

const DEMO_MEDALS: { rarity: Rarity; icon: string }[] = [
  { rarity: 'bronze', icon: 'play' },
  { rarity: 'silver', icon: 'handshake' },
  { rarity: 'gold', icon: 'target' },
  { rarity: 'platinum', icon: 'crown' },
  { rarity: 'legendary', icon: 'infinity' },
]

const DEMO_CHALLENGES = [
  { name: 'Jouer 3 jours cette semaine', level: 'Facile', progress: 2 / 3, coins: 15 },
  { name: 'Lancer 5 jeux différents', level: 'Moyen', progress: 0.4, coins: 35 },
  { name: 'Débloquer un trophée Or', level: 'Difficile', progress: 0, coins: 75 },
]

const DEMO_ITEMS: { id: string; kind: CosmeticKind; name: string; rarity: ItemRarity; cost: number }[] = [
  { id: 'banner_nebula', kind: 'banner', name: 'Nébuleuse', rarity: 'epic', cost: 900 },
  { id: 'badge_chip', kind: 'badge', name: 'Puce', rarity: 'rare', cost: 300 },
  { id: 'avatar_fox', kind: 'avatar', name: 'Renard', rarity: 'common', cost: 200 },
]

export function ProgressDemo({ games }: { games: Game[] }) {
  const [tab, setTab] = useState<ProgressTab>('trophies')
  const current = PROGRESS_TABS.find((item) => item.id === tab)!
  const minutes = games.reduce((sum, game) => sum + game.playtimeMinutes, 0)
  const top = [...games].sort((a, b) => b.playtimeMinutes - a.playtimeMinutes)[0]

  return (
    <div className="onb-experience onb-progress">
      <div className="onb-tabs" role="tablist" aria-label="Progression">
        {PROGRESS_TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={item.id === tab}
            className={`onb-tab ${item.id === tab ? 'is-active' : ''}`}
            onClick={() => setTab(item.id)}
            onFocus={() => setTab(item.id)}
          >
            {item.icon}
            {item.label}
          </button>
        ))}
      </div>
      <div className="onb-screen onb-experience__panel" key={tab} role="tabpanel">
        <span className="onb-badge">Aperçu</span>
        {tab === 'trophies' && (
          <div className="onb-medals">
            {DEMO_MEDALS.map((medal, index) => (
              <span key={medal.rarity} className="onb-medals__item" style={{ '--i': index } as React.CSSProperties}>
                <Medal rarity={medal.rarity} icon={medal.icon} size="large" />
                <strong>{RARITY_LABEL[medal.rarity]}</strong>
                <small>
                  +{TROPHY_COINS[medal.rarity]} <GhCoin size="tiny" />
                </small>
              </span>
            ))}
          </div>
        )}
        {tab === 'level' && (
          <div className="onb-level">
            <div className="onb-level__head">
              <LevelBadge level={12} size="large" />
              <div>
                <strong>Niveau 12</strong>
                <span className="onb-level__bar" style={{ '--v': 0.64 } as React.CSSProperties}>
                  <i />
                </span>
                <small>Encore 340 XP avant le niveau 13</small>
              </div>
            </div>
            <ul className="onb-level__challenges">
              {DEMO_CHALLENGES.map((challenge, index) => (
                <li key={challenge.name} style={{ '--i': index, '--v': challenge.progress } as React.CSSProperties}>
                  <span>
                    {challenge.name}
                    <small>{challenge.level}</small>
                  </span>
                  <i className="onb-level__progress" />
                  <em>
                    +{challenge.coins} <GhCoin size="tiny" />
                  </em>
                </li>
              ))}
            </ul>
          </div>
        )}
        {tab === 'store' && (
          <div className="onb-store">
            <div className="onb-store__wallet">
              <GhCoin size="large" spin />
              <div>
                <small>Votre solde</small>
                <strong>1 250 GHC</strong>
              </div>
            </div>
            <div className="onb-store__items">
              {DEMO_ITEMS.map((item, index) => (
                <span key={item.id} className={`onb-store__item rarity--${item.rarity}`} style={{ '--i': index } as React.CSSProperties}>
                  <span className="onb-store__stage">
                    <ItemVisual item={item} />
                  </span>
                  <span className="onb-store__name">
                    <RarityTag rarity={item.rarity} short />
                    {item.name}
                  </span>
                  <small>
                    <GhCoin size="tiny" /> {item.cost.toLocaleString('fr-FR')}
                  </small>
                </span>
              ))}
            </div>
          </div>
        )}
        {tab === 'wrapped' && (
          <div className="onb-stats">
            <div className="onb-stat">
              <strong>{minutes > 0 ? formatPlaytime(minutes)?.replace(' de jeu', '') : '—'}</strong>
              <small>de jeu suivi</small>
            </div>
            <div className="onb-stat">
              <strong className="onb-stat__game">{top && top.playtimeMinutes > 0 ? top.title : '—'}</strong>
              <small>votre jeu le plus joué</small>
            </div>
            <div className="onb-stat">
              <strong>
                <WrappedIcon />
              </strong>
              <small>bilan à partager</small>
            </div>
            {minutes === 0 && <p className="onb-note">Votre premier bilan se remplira au fil de vos parties.</p>}
          </div>
        )}
        <p className="onb-experience__text" key={`text-${tab}`}>
          {current.text}
        </p>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Overlay (Quick Menu)                                                 */
/* ------------------------------------------------------------------ */

const OVERLAY_SECTIONS = [
  { id: 'game', label: 'Jeu', icon: <GamepadIcon />, text: 'Revenir au jeu, ouvrir ses infos ou forcer sa fermeture.' },
  { id: 'profile', label: 'Profil et notifications', icon: <UserIcon />, text: 'Votre profil, vos messages et vos dernières notifications.' },
  { id: 'social', label: 'Amis', icon: <UsersIcon />, text: 'Amis en ligne, messages et demandes d’amis, sans quitter la partie.' },
  { id: 'music', label: 'Musique', icon: <MusicIcon />, text: 'Lecture, pause, morceau suivant (LT / RT) et volume du lecteur (stick droit), même depuis une autre section.' },
  { id: 'perf', label: 'Performances', icon: <GaugeIcon />, text: 'FPS, temps d’image, processeur, carte graphique et mémoire, en direct.' },
  { id: 'downloads', label: 'Téléchargements', icon: <DownloadIcon />, text: 'Les téléchargements en cours dans vos launchers.' },
  { id: 'settings', label: 'Paramètres rapides', icon: <SlidersIcon />, text: 'Volume général et du jeu, manettes connectées.' },
  { id: 'power', label: 'Alimentation', icon: <PowerIcon />, text: 'Revenir à l’accueil du Hub, le réduire, le redémarrer ou le quitter.' },
] as const

export function OverlayDemo({ games, motion }: { games: Game[]; motion: boolean }) {
  const [open, setOpen] = useState(false)
  const [section, setSection] = useState(0)
  const [hotkey, setHotkey] = useState<string | null>(null)
  const scene = showcaseGames(games)[0]

  // L'overlay s'ouvre de lui-même peu après l'arrivée sur l'étape.
  useEffect(() => {
    const timer = window.setTimeout(() => setOpen(true), motion ? 900 : 0)
    return () => window.clearTimeout(timer)
  }, [motion])
  useEffect(() => {
    void quickMenuService
      .config()
      .then((config) => setHotkey(config.hotkey.trim() || null))
      .catch(() => {})
  }, [])

  const current = OVERLAY_SECTIONS[section]
  return (
    <div className="onb-overlay">
      <div className={`onb-screen onb-overlay__scene ${open ? 'is-open' : ''}`}>
        <div className="onb-overlay__game" style={{ backgroundImage: scene ? backdropImage(scene) : undefined }} />
        <div className="onb-overlay__hud" aria-hidden="true">
          <span />
          <span />
        </div>
        <div className="onb-overlay__panel" inert={!open}>
          <div className="onb-overlay__bar" role="group" aria-label="Sections de l’overlay">
            {OVERLAY_SECTIONS.map((item, index) => (
              <button
                key={item.id}
                type="button"
                className={`onb-overlay__item ${index === section ? 'is-active' : ''}`}
                aria-label={item.label}
                aria-pressed={index === section}
                title={item.label}
                onClick={() => setSection(index)}
                onFocus={() => setSection(index)}
              >
                {item.icon}
              </button>
            ))}
          </div>
          <div className="onb-overlay__card" key={current.id}>
            <strong>{current.label}</strong>
            <span>{current.text}</span>
          </div>
        </div>
      </div>
      <div className="onb-overlay__controls">
        <button type="button" className="onb-button onb-button--ghost" onClick={() => setOpen(!open)}>
          {open ? 'Refermer l’overlay' : 'Ouvrir l’overlay'}
        </button>
        <span className="onb-keys">
          En jeu : touche <kbd>PS</kbd> / <kbd>Xbox</kbd> de la manette
          {hotkey && (
            <>
              {' '}
              ou <kbd>{hotkey.replaceAll('+', ' + ')}</kbd>
            </>
          )}
        </span>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Personnalisation                                                     */
/* ------------------------------------------------------------------ */

const CUSTOM_AREAS = [
  'Fonds d’écran',
  'Dynamic Game Atmosphere',
  'Sons et musique',
  'Animations',
  'Manette et profils par jeu',
  'Presets',
]

export function CustomizeDemo() {
  const preferences = usePreferences()
  const themes = THEMES.filter((theme) => theme.id !== 'custom')
  return (
    <div className="onb-customize">
      <div className="onb-themes" role="radiogroup" aria-label="Thème">
        {themes.map((theme, index) => {
          const active = preferences.theme === theme.id
          return (
            <button
              key={theme.id}
              type="button"
              role="radio"
              aria-checked={active}
              className={`onb-theme ${active ? 'is-active' : ''}`}
              style={
                {
                  '--t-bg': theme.bg,
                  '--t-surface': theme.surface,
                  '--t-accent': theme.accent,
                  '--t-glow': theme.glow[0],
                  '--i': index,
                } as React.CSSProperties
              }
              onClick={() => withViewTransition(() => updatePreferences({ theme: theme.id, accent: theme.accent }))}
            >
              <span className="onb-theme__preview" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              <span className="onb-theme__label">{theme.label}</span>
            </button>
          )
        })}
      </div>
      <p className="onb-note">Le thème choisi s’applique tout de suite. Vous pourrez le changer à tout moment.</p>
      <div className="onb-areas" aria-label="Autres réglages">
        {CUSTOM_AREAS.map((area, index) => (
          <span key={area} className="onb-area" style={{ '--i': index } as React.CSSProperties}>
            {area}
          </span>
        ))}
      </div>
    </div>
  )
}
