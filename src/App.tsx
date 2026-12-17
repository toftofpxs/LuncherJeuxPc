import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import './App.css'
import { AchievementsPanel } from './components/AchievementsPanel'
import { Avatar } from './components/Avatar'
import { BackdropImage } from './components/BackdropImage'
import { GameCenter } from './components/GameCenter'
import { NotificationsPanel } from './components/NotificationsPanel'
import { HintBar, type Hint } from './components/PadGlyph'
import { ProfilePage } from './components/ProfilePage'
import { SettingsPage } from './components/SettingsPage'
import { UpdatesPage } from './components/UpdatesPage'
import { ClipsPage } from './components/ClipsPage'
import { StorePage } from './components/store/StorePage'
import { PerformancePage } from './components/perf/PerformancePage'
import { ModsPage } from './components/mods/ModsPage'
import { MOD_TOOL_ORDER, type ModToolId } from './services/modsService'
import { PERF_SECTIONS, type PerfSection, type PerfTarget } from './types/perf'
import { VirtualKeyboard, type KeyboardHandle } from './components/VirtualKeyboard'
import { isTextField, type KeyboardTarget } from './lib/textFields'
import { STORE_GAME_ATTR } from './components/store/StoreParts'
import { wishlistActions } from './hooks/useStore'
import { STORE_SECTIONS, type StoreSection } from './types/store'
import { UPDATE_FILTERS, type UpdateFilter } from './types/updates'
import { summarize, useUpdates, useUpdateScheduler } from './hooks/useUpdates'
import { WelcomeIntro, type IntroPhase } from './components/WelcomeIntro'
import { HubUpdatePrompt } from './components/HubUpdatePrompt'
import { FpsAccessPrompt } from './components/perf/FpsAccessPrompt'
import { GamingGuide } from './components/onboarding/Onboarding'
import { SocialGuide } from './components/onboarding/SocialGuide'
import type { GuideResult, OnboardingControls } from './components/onboarding/GuideShell'
import { UniverseTransition } from './components/UniverseTransition'
import { onboardingService, type Guide } from './services/onboardingService'
import {
  BackIcon,
  BagIcon,
  BellIcon,
  ChevronDownIcon,
  DownloadIcon,
  FilmIcon,
  GaugeIcon,
  PuzzleIcon,
  MoreIcon,
  SearchIcon,
  SettingsIcon,
  StarIcon,
  TrophyIcon,
  WrappedIcon,
  UsersIcon,
} from './components/Icons'
import { FriendsPage } from './components/friends/FriendsPage'
import { PlayerProfilePage } from './components/friends/PlayerProfilePage'
import { ComparePage } from './components/friends/ComparePage'
import { TrophiesPage } from './components/trophies/TrophiesPage'
import { TrophyToast } from './components/trophies/TrophyToast'
import { CoinPill, GhStorePage } from './components/coins/GhStorePage'
import { GHSTORE_SECTIONS, isGhStoreSection, type GhStoreSection } from './types/coins'
import { trophyActions } from './hooks/useTrophies'
import { TROPHY_SECTIONS, type TrophySection } from './types/trophies'
import { WrappedPage } from './components/wrapped/WrappedPage'
import { storyPad } from './components/wrapped/storyPad'
import { useWrapped } from './hooks/useWrapped'
import { HUB_SECTIONS, type HubSection } from './services/trophyService'
import { WRAPPED_SECTIONS, type WrappedSection } from './types/wrapped'
import { FRIENDS_SECTIONS, PROFILE_SECTIONS, type FriendsSection, type ProfileSection } from './types/friends'
import { useFriends } from './hooks/useFriends'
import { chatActions, unreadTotal, useChat } from './hooks/useChat'
import { groupActions, groupUnreadTotal, useGroups } from './hooks/useGroups'
import { startSocialEvents } from './social/socialEvents'
import { useFullscreen } from './hooks/useFullscreen'
import { rumble, type HapticEvent } from './lib/haptics'
import { useGamepad, type PadButton } from './hooks/useGamepad'
import { useLibrary } from './hooks/useLibrary'
import { useNotifications } from './hooks/useNotifications'
import { useRunningGames } from './hooks/useRunningGames'
import { useInputModeTracking, useInputState } from './lib/inputState'
import {
  candidates,
  centerInRow,
  findInDirection,
  HSCROLL,
  isFarAway,
  isNavigable,
  navRoots,
  neighborInRow,
  refineTarget,
  reveal,
  scrollerOf,
  wheelRow,
  type Direction,
} from './lib/spatialNav'
import type { AppNotification } from './types/system'
import { shellAppearance } from './customization/themes'
import { useGameAtmosphere } from './customization/atmosphere'
import type { BackdropVisual } from './customization/wallpapers'
import { playSfx } from './audio/sfx'
import { useAudioEngine, useUiSounds } from './audio/useAudio'
import { GameAtmosphereDialog } from './components/custom/GameAtmosphereDialog'
import { HubNotices } from './components/HubNotices'
import { nudgeRange } from './lib/rangeInput'
import './components/custom/custom.css'
import {
  decodeEntities,
  fallbackGradient,
  formatLastPlayed,
  formatPlaytime,
  initials,
  logoUrl,
  matchesCategory,
  tileImage,
} from './lib/gamePresentation'
import { CENTER_TABS, type CenterTab } from './lib/centerTabs'
import { SETTINGS_SECTIONS, type SettingsSection, type View } from './lib/settingsSections'
import { getPreferences, loadSettings, updatePreferences, usePreferences, useProfile } from './settings/store'
import type { Preferences } from './settings/types'
import { isDesktop, libraryService } from './services/libraryService'
import { quickMenuService } from './services/quickMenuService'
import { GamepadIcon } from './components/quickmenu/QuickMenuIcons'
import {
  CATEGORIES,
  CATEGORY_LABELS,
  isPlatformCategory,
  PLATFORM_LABELS,
  type Category,
  type Game,
} from './types/game'

/** Vibration de chaque bouton (Paramètres › Manette › Vibrations). */
const PAD_FEEDBACK: Partial<Record<PadButton, HapticEvent>> = {
  south: 'select',
  north: 'select',
  west: 'select',
  east: 'back',
  lb: 'tab',
  rb: 'tab',
  lt: 'tab',
  start: 'tab',
  select: 'tab',
}

/** Issue d'un déplacement : focus déplacé, contenu défilé, bord atteint. */
type NavResult = 'move' | 'scroll' | 'edge' | 'none'

const ARROWS: Record<string, Direction> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
}

/** Zone de navigation d'un élément, pour y revenir sur le dernier focus. */
function scopeKey(element: Element): string | null {
  const scope = element.closest('.dialog, .menu, .panel, .page, .stage')
  if (!scope) return null
  if (scope.matches('.stage')) return element.closest('.center') ? 'center' : 'home'
  if (scope.matches('.panel')) return `panel:${scope.getAttribute('aria-label')}`
  if (scope.matches('.page')) return `page:${scope.className}`
  return scope.matches('.menu') ? 'menu' : 'dialog'
}

const formatClock = (date: Date) =>
  new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' }).format(date)

type BackdropLayer = { id: number; visual: BackdropVisual | null; signature: string; from: number; index: number }

const signatureOf = (visual: BackdropVisual | null) =>
  visual ? `${visual.key}|${visual.background ?? ''}|${visual.video ?? ''}|${visual.images?.join('|') ?? ''}` : 'theme'

/**
 * Fond plein écran (Dynamic Game Atmosphere). Le nouveau visuel apparaît en
 * fondu par-dessus le précédent, qui reste en place dessous : jamais de
 * passage par le noir. Il arrive légèrement du côté vers lequel on se
 * déplace dans la rangée (effet de profondeur).
 */
function Backdrop({ visual, index }: { visual: BackdropVisual | null; index: number }) {
  const [stack, setStack] = useState<BackdropLayer[]>([])
  const top = stack[stack.length - 1]
  const signature = signatureOf(visual)
  if (top?.signature !== signature) {
    const from = top ? Math.sign(index - top.index) : 0
    setStack([...stack.slice(-1), { id: (top?.id ?? 0) + 1, visual, signature, from, index }])
  }
  return (
    <div className="backdrop" aria-hidden="true">
      {stack.map((layer) => (
        <div
          key={layer.id}
          className={`backdrop__layer ${layer.visual?.animated ? 'is-animated' : ''} ${layer.visual ? '' : 'backdrop__layer--theme'}`}
          style={{ '--from': layer.from } as React.CSSProperties}
        >
          {layer.visual?.video ? (
            <video className="backdrop__media" src={layer.visual.video} autoPlay muted loop playsInline />
          ) : layer.visual?.images?.length ? (
            <BackdropImage
              images={layer.visual.images}
              fallback={layer.visual.background?.startsWith('url(') ? undefined : layer.visual.background}
            />
          ) : layer.visual ? (
            <div className="backdrop__media" style={{ backgroundImage: layer.visual.background }} />
          ) : null}
        </div>
      ))}
      <div className="backdrop__glow" />
      <div className="backdrop__shade" />
    </div>
  )
}

/** Logo détouré du jeu s'il existe, sinon son titre en toutes lettres. */
function GameTitle({ game }: { game: Game }) {
  const logo = logoUrl(game)
  const [failed, setFailed] = useState(false)
  if (logo && !failed) {
    return (
      <h1 className="hero__logo">
        <img src={logo} alt={game.title} draggable={false} onError={() => setFailed(true)} />
      </h1>
    )
  }
  return <h1 className="hero__title">{game.title}</h1>
}

type Menu = 'game' | null

const SORTERS: Record<Preferences['homeOrder'], (a: Game, b: Game) => number> = {
  // Dernier lancement d'abord (le jeu qu'on vient de lancer passe en tête),
  // jamais lancés à la fin, puis par nom.
  recent: (a, b) =>
    (b.lastPlayed ?? -Infinity) - (a.lastPlayed ?? -Infinity) ||
    a.title.localeCompare(b.title, 'fr', { sensitivity: 'base' }),
  name: (a, b) => a.title.localeCompare(b.title, 'fr', { sensitivity: 'base' }),
  playtime: (a, b) => b.playtimeMinutes - a.playtimeMinutes,
  added: (a, b) => b.addedAt - a.addedAt,
}

/** Un jeu installé reste mis en avant 14 jours, tant qu'il n'a pas été lancé. */
const NEW_GAME_SECONDS = 14 * 86_400

function App() {
  const library = useLibrary()
  const { games, status, notice, dismissNotice, play, toggleFavorite } = library
  const preferences = usePreferences()
  useInputModeTracking()
  useFullscreen()
  const input = useInputState()
  const padKind = preferences.padGlyphs === 'auto' ? input.kind : preferences.padGlyphs
  const [notificationsOpen, setNotificationsOpen] = useState(false)

  // Animation d'accueil : décidée une fois les réglages lus (pseudo,
  // préférence, animations désactivées), puis jouée une seule fois.
  const [intro, setIntro] = useState<IntroPhase>('wait')
  useEffect(() => {
    let cancelled = false
    const decide = () => {
      if (cancelled) return
      const prefs = getPreferences()
      setIntro((phase) => (phase !== 'wait' ? phase : prefs.welcomeIntro && prefs.motion !== 'off' ? 'show' : 'done'))
    }
    void loadSettings().then(decide)
    // Réglages illisibles : on n'attend pas indéfiniment.
    const fallback = window.setTimeout(decide, 2500)
    return () => {
      cancelled = true
      window.clearTimeout(fallback)
    }
  }, [])
  useEffect(() => {
    if (intro !== 'show' && intro !== 'leave') return
    const timer = window.setTimeout(
      () => setIntro(intro === 'show' ? 'leave' : 'done'),
      intro === 'show' ? 2400 : 750,
    )
    return () => window.clearTimeout(timer)
  }, [intro])
  const skipIntro = useCallback(() => setIntro((phase) => (phase === 'show' ? 'leave' : phase)), [])
  // Les jeux n'apparaissent qu'au moment où l'accueil s'efface : leur
  // cascade d'entrée se joue alors sous les yeux.
  const showHome = intro === 'leave' || intro === 'done'
  const bannersRef = useRef(preferences.notifyBanners)
  useEffect(() => {
    bannersRef.current = preferences.notifyBanners
  })
  const notifications = useNotifications((notification) => {
    playSfx('notify')
    if (bannersRef.current) library.showNotice(notification.title)
  })
  const profile = useProfile()
  // Accueil, ou page plein écran (Paramètres, Profil) par-dessus.
  const [view, setView] = useState<View>('home')
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('profile')
  const openSettings = useCallback((section?: SettingsSection) => {
    if (section) setSettingsSection(section)
    setView('settings')
  }, [])
  const switchSettingsSection = useCallback((offset: number) => {
    setSettingsSection((current) => {
      const index = SETTINGS_SECTIONS.findIndex((item) => item.id === current)
      return SETTINGS_SECTIONS[index + offset]?.id ?? current
    })
  }, [])

  const [category, setCategory] = useState<Category>('ALL')
  // Sens du dernier changement d'onglet : les jeux arrivent du côté de l'onglet choisi.
  const [direction, setDirection] = useState(1)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [menu, setMenu] = useState<Menu>(null)
  // Jeu dont le panneau des succès est ouvert : il se referme de lui-même
  // dès qu'on sélectionne un autre jeu.
  const [achievementsFor, setAchievementsFor] = useState<string | null>(null)
  const [searching, setSearching] = useState(false)
  const [query, setQuery] = useState('')
  const [time, setTime] = useState(() => formatClock(new Date()))
  const searchRef = useRef<HTMLInputElement>(null)
  const lastWheel = useRef(0)
  // Dernier élément focalisé par zone, et dernier élément focalisé tout court.
  const lastFocus = useRef(new Map<string, HTMLElement>())
  const lastFocused = useRef<HTMLElement | null>(null)
  // Game Center : second écran sous l'accueil, atteint en défilant.
  const [centerTab, setCenterTab] = useState<CenterTab>('overview')
  const [inCenter, setInCenter] = useState(false)
  const shellRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)

  const smooth: ScrollBehavior = preferences.motion === 'off' ? 'auto' : 'smooth'
  // Jeux en cours d'exécution : « Jouer » devient « En cours d'exécution »
  // et un second lancement est évité.
  const { running, watchLaunch } = useRunningGames()
  const showNotice = library.showNotice
  const playGame = useCallback(
    async (game: Game) => {
      if (running.has(game.id)) {
        showNotice(`${game.title} est déjà en cours d’exécution.`)
        return
      }
      playSfx('launch')
      await play(game)
      watchLaunch()
    },
    [running, play, watchLaunch, showNotice],
  )
  const smoothRef = useRef(smooth)
  useEffect(() => {
    smoothRef.current = smooth
  })
  const [updatesFilter, setUpdatesFilter] = useState<UpdateFilter>('all')
  /** Vidéo ouverte dans la galerie (Retour la ferme avant la page). */
  const [playingClip, setPlayingClip] = useState<string | null>(null)
  // Store : section courante et fiche ouverte (Retour ferme la fiche d'abord).
  const [storeSection, setStoreSection] = useState<StoreSection>('home')
  const [storeGameId, setStoreGameId] = useState<string | null>(null)
  /** Incrémenté par / ou Ctrl+F dans le Store : focalise la recherche. */
  const [storeSearchFocus, setStoreSearchFocus] = useState(0)
  const openStoreGame = useCallback((id: string | null) => setStoreGameId(id), [])
  // Performances : section courante, rapport ouvert (Retour le ferme
  // d'abord) et jeu affiché dans Optimisations et Historique.
  const [perfSection, setPerfSection] = useState<PerfSection>('live')
  const [perfSessionId, setPerfSessionId] = useState<number | null>(null)
  const [perfGameId, setPerfGameId] = useState<string | null>(null)
  // Mods et outils : outil affiché.
  const [modsTool, setModsTool] = useState<ModToolId>('content_manager')
  // Amis : section affichée, demandes reçues (pastille et annonce).
  const [friendsSection, setFriendsSection] = useState<FriendsSection>('friends')
  // Profil de joueur ouvert dans la page Amis (Retour revient à la liste).
  const [playerProfile, setPlayerProfile] = useState<{ id: string; section: ProfileSection; compare?: boolean; compareTab?: 'hub' } | null>(null)
  // Trophées : section affichée et trophée à montrer (notification).
  const [trophiesSection, setTrophiesSection] = useState<TrophySection>('overview')
  const [trophyFocus, setTrophyFocus] = useState<string | null>(null)
  // Gaming Hub Store : section affichée.
  const [ghstoreSection, setGhstoreSection] = useState<GhStoreSection>('shop')
  // Gaming Wrapped : section affichée et bilan à ouvrir (notification).
  const [wrappedSection, setWrappedSection] = useState<WrappedSection>('overview')
  const [wrappedFocus, setWrappedFocus] = useState<string | null>(null)
  const clearWrappedFocus = useCallback(() => setWrappedFocus(null), [])
  const wrapped = useWrapped()
  const openPlayerProfile = useCallback((id: string) => {
    setPlayerProfile({ id, section: 'overview' })
    setView('friends')
  }, [])
  const friends = useFriends()
  // Guides de découverte, aux états indépendants (enregistrés sur le
  // serveur) : Gaming à la première connexion d'un compte, Social à sa
  // première visite de l'espace Social. Rouverts depuis les Paramètres ou
  // l'espace Social (`replay` : rien n'est enregistré).
  const [onboarding, setOnboarding] = useState<{ guide: Guide; step: number; replay: boolean } | null>(null)
  const onboardingControls = useRef<OnboardingControls | null>(null)
  const gamingChecked = useRef<string | null>(null)
  const socialChecked = useRef<string | null>(null)
  // Compte dont l'état du guide Gaming est connu : le Social passe après.
  const [gamingResolved, setGamingResolved] = useState<string | null>(null)
  const currentUser = useRef(friends.userId)
  useEffect(() => {
    currentUser.current = friends.userId
  })
  useEffect(() => {
    const userId = friends.userId
    // Après l'animation d'accueil, une seule vérification par compte et par lancement.
    if (!userId || intro !== 'done' || gamingChecked.current === userId) return
    gamingChecked.current = userId
    void onboardingService.status('gaming', userId).then((state) => {
      if (currentUser.current !== userId) return
      if (state && !state.completed) setOnboarding((open) => open ?? { guide: 'gaming', step: state.step, replay: false })
      setGamingResolved(userId)
    })
  }, [friends.userId, intro])
  useEffect(() => {
    const userId = friends.userId
    // Première visite de l'espace Social, connecté, aucun guide ouvert.
    if (!userId || view !== 'friends' || onboarding || gamingResolved !== userId || socialChecked.current === userId) return
    socialChecked.current = userId
    void onboardingService.status('social', userId).then((state) => {
      if (!state || state.completed || currentUser.current !== userId) return
      setOnboarding((open) => open ?? { guide: 'social', step: state.step, replay: false })
    })
  }, [friends.userId, view, onboarding, gamingResolved])
  const incomingRequests = useMemo(() => friends.requests.filter((request) => request.direction === 'incoming'), [friends.requests])
  // Connexions, jeux lancés, demandes reçues ou acceptées → notifications.
  useEffect(() => startSocialEvents(), [])
  // Trophée Explorateur : chaque section ouverte est déclarée (une fois par section et par lancement).
  useEffect(() => {
    if (friends.userId && (HUB_SECTIONS as readonly string[]).includes(view)) trophyActions.discover(view as HubSection)
  }, [view, friends.userId])
  /** Ouvre la page Amis sur « messages/<id> », « groups/<id> », « requests » ou « friends ». */
  const openSocialTarget = useCallback((target: string | null) => {
    // « wrapped », « wrapped/<AAAA-MM> », « wrapped/<AAAA> » (Gaming Wrapped).
    if (target === 'wrapped' || target?.startsWith('wrapped/')) {
      const period = target.slice('wrapped/'.length)
      setWrappedSection('overview')
      setWrappedFocus(/^\d{4}(-\d{2})?$/.test(period) ? period : null)
      setView('wrapped')
      return
    }
    // « ghstore », « ghstore/<section> » (Gaming Hub Store).
    if (target === 'ghstore' || target?.startsWith('ghstore/')) {
      const rest = target.slice('ghstore/'.length)
      setGhstoreSection(isGhStoreSection(rest) ? rest : 'shop')
      setView('ghstore')
      return
    }
    // « trophies », « trophies/challenges », « trophies/rewards », « trophies/trophies », « trophies/<id> » (trophées).
    if (target === 'trophies' || target?.startsWith('trophies/')) {
      const rest = target.slice('trophies/'.length)
      const named = rest === 'challenges' || rest === 'rewards' || rest === 'trophies'
      setTrophyFocus(rest && !named ? rest : null)
      setTrophiesSection(rest === 'challenges' ? 'challenges' : rest === 'rewards' ? 'rewards' : rest ? 'trophies' : 'overview')
      setView('trophies')
      return
    }
    if (target?.startsWith('profile/')) {
      setPlayerProfile({ id: target.slice('profile/'.length), section: 'overview' })
      setView('friends')
      return
    }
    setPlayerProfile(null)
    if (target?.startsWith('messages/')) {
      groupActions.open(null)
      chatActions.open(target.slice('messages/'.length))
      setFriendsSection('messages')
    } else if (target?.startsWith('groups/')) {
      groupActions.open(target.slice('groups/'.length))
      setFriendsSection('messages')
    } else if (target === 'requests' || target === 'add' || target === 'messages') {
      setFriendsSection(target)
    } else {
      setFriendsSection('friends')
    }
    setView('friends')
  }, [])
  const unreadMessages = unreadTotal(useChat())
  const groupsState = useGroups()
  const groupInvitations = groupsState.invitations.length + groupUnreadTotal(groupsState)
  const friendsBadge = incomingRequests.length + unreadMessages + groupInvitations
  const openMods = useCallback((tool: ModToolId) => {
    setModsTool(tool)
    setView('mods')
  }, [])
  const openPerformance = useCallback((target: PerfTarget) => {
    setPerfSection(target.section)
    setPerfSessionId(target.sessionId ?? null)
    if (target.gameId) setPerfGameId(target.gameId)
    setView('performance')
  }, [])
  // Clavier virtuel : champ en cours de saisie à la manette.
  const [keyboardTarget, setKeyboardTarget] = useState<KeyboardTarget | null>(null)
  const keyboard = useRef<KeyboardHandle>(null)
  const closeKeyboard = useCallback(
    (submit: boolean) => {
      const target = keyboardTarget
      setKeyboardTarget(null)
      if (!target?.isConnected) return
      target.focus({ preventScroll: true })
      // « OK » vaut Entrée dans le champ (recherche lancée, etc.).
      if (submit) target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    },
    [keyboardTarget],
  )
  useUpdateScheduler(games, status === 'ready')
  const updates = useUpdates()
  const pendingUpdates = useMemo(() => summarize(updates.items, games).available, [updates.items, games])
  const scrollToCenter = useCallback(() => {
    const stage = stageRef.current
    stage?.scrollTo({ top: stage.clientHeight, behavior: smooth })
  }, [smooth])
  const scrollToTop = useCallback(() => {
    stageRef.current?.scrollTo({ top: 0, behavior: smooth })
  }, [smooth])
  const scrollBy = useCallback((delta: number) => {
    const stage = stageRef.current
    if (!stage) return
    // Remonter depuis le haut du Game Center ramène à l'accueil.
    if (delta < 0 && stage.scrollTop <= stage.clientHeight + 4) scrollToTop()
    else stage.scrollBy({ top: delta, behavior: smooth })
  }, [scrollToTop, smooth])
  const switchCenterTab = useCallback((offset: number) => {
    setCenterTab((current) => {
      const index = CENTER_TABS.findIndex((tab) => tab.id === current)
      const next = CENTER_TABS[index + offset]
      return next ? next.id : current
    })
  }, [])

  // Profondeur de défilement (0 = accueil, 1 = Game Center) : pilote
  // l'assombrissement du fond en CSS, sans re-rendu React à chaque pixel.
  const onStageScroll = () => {
    const stage = stageRef.current
    if (!stage) return
    const depth = Math.min(stage.scrollTop / Math.max(stage.clientHeight, 1), 1)
    shellRef.current?.style.setProperty('--depth', depth.toFixed(3))
    const next = depth > 0.5
    setInCenter((current) => (current === next ? current : next))
  }

  // Quick Menu : « Accueil », « Paramètres », « Infos du jeu »… ramènent
  // le Hub au premier plan sur la bonne page.
  useEffect(() => {
    const stop = quickMenuService.onNavigate((request) => {
      if (request.action === 'toggle-fullscreen') {
        updatePreferences({ fullscreen: !getPreferences().fullscreen })
        return
      }
      setNotificationsOpen(false)
      setAchievementsFor(null)
      if (request.view === 'settings') {
        const section = SETTINGS_SECTIONS.find((item) => item.id === request.section)?.id
        openSettings(section)
      } else if (request.view === 'home' && request.gameId) {
        const gameId = request.gameId
        setView('home')
        setCategory('ALL')
        setSelectedId(gameId)
        if (request.section === 'options') {
          scrollToTop()
          setMenu('game')
        } else {
          setMenu(null)
          setCenterTab('overview')
          requestAnimationFrame(() => requestAnimationFrame(scrollToCenter))
        }
      } else if (request.view === 'home') {
        setMenu(null)
        setView('home')
        scrollToTop()
      } else if (request.view === 'friends') {
        openSocialTarget(request.section)
      } else if (request.view && ['updates', 'profile', 'performance'].includes(request.view)) {
        setView(request.view as View)
      }
    })
    return () => void stop.then((unlisten) => unlisten())
  }, [openSettings, openSocialTarget, scrollToCenter, scrollToTop])

  // Ferme les menus au clic en dehors (remplace l'ancien calque invisible).
  useEffect(() => {
    if (!menu) return
    const onPointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest('.menu-anchor')) setMenu(null)
    }
    window.addEventListener('pointerdown', onPointerDown)
    return () => window.removeEventListener('pointerdown', onPointerDown)
  }, [menu])

  useEffect(() => {
    const timer = window.setInterval(() => setTime(formatClock(new Date())), 15000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(dismissNotice, 6000)
    return () => window.clearTimeout(timer)
  }, [notice, dismissNotice])

  useEffect(() => {
    if (searching) searchRef.current?.focus()
  }, [searching])

  // Seules les catégories qui contiennent au moins un jeu sont proposées.
  const tabs = useMemo(
    () =>
      CATEGORIES.filter(
        (tab) => tab === 'ALL' || games.some((game) => matchesCategory(game, tab)),
      ).sort((a, b) => Number(b === 'ALL' || b === 'FAVORITES') - Number(a === 'ALL' || a === 'FAVORITES')),
    [games],
  )
  const activeCategory = tabs.includes(category) ? category : 'ALL'

  const visibleGames = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const filtered = games.filter(
      (game) =>
        matchesCategory(game, activeCategory) &&
        (!needle || game.title.toLowerCase().includes(needle)),
    )
    const sorter = SORTERS[preferences.homeOrder]
    if (preferences.homeOrder !== 'recent') return [...filtered].sort(sorter)
    // Jeux installés récemment et pas encore lancés : en tête, pour voir
    // tout de suite ce qui vient d'arriver. Les jeux de la première analyse
    // (même date d'ajout que le plus ancien) ne sont pas concernés.
    const firstScan = Math.min(...games.map((game) => game.addedAt))
    const now = Date.now() / 1000
    const fresh = (game: Game) =>
      game.addedAt > firstScan + 60 && now - game.addedAt < NEW_GAME_SECONDS && (game.lastPlayed ?? 0) < game.addedAt
    return [...filtered].sort(
      (a, b) => Number(fresh(b)) - Number(fresh(a)) || (fresh(a) && fresh(b) ? b.addedAt - a.addedAt : sorter(a, b)),
    )
  }, [games, activeCategory, query, preferences.homeOrder])

  // La sélection suit l'identifiant du jeu : elle survit aux rafraîchissements
  // de la bibliothèque (scan, métadonnées) et retombe sur le premier sinon.
  const activeIndex = Math.max(
    visibleGames.findIndex((game) => game.id === selectedId),
    0,
  )
  const activeGame = visibleGames[activeIndex]

  // Dynamic Game Atmosphere : fond et couleurs du jeu sélectionné.
  const activeRunning = !!activeGame && running.has(activeGame.id)
  const atmosphere = useGameAtmosphere(activeGame, preferences, activeRunning)
  const appearance = shellAppearance(preferences, atmosphere.dynamic)
  useAudioEngine(preferences)
  useUiSounds()
  // Ouverture et fermeture des menus et panneaux.
  const overlayOpen = !!menu || notificationsOpen || !!achievementsFor
  const overlayRef = useRef(overlayOpen)
  useEffect(() => {
    if (overlayRef.current === overlayOpen) return
    overlayRef.current = overlayOpen
    playSfx(overlayOpen ? 'open' : 'close')
  }, [overlayOpen])
  /** Jeu dont l'ambiance est en cours de personnalisation. */
  const [atmosphereFor, setAtmosphereFor] = useState<string | null>(null)

  /** Jeu voisin dans la rangée ; `false` au bout de la rangée. */
  const move = useCallback(
    (offset: number) => {
      const next = visibleGames[activeIndex + offset]
      if (next) setSelectedId(next.id)
      return !!next
    },
    [visibleGames, activeIndex],
  )

  const closeSearch = useCallback(() => {
    setSearching(false)
    setQuery('')
  }, [])

  const switchCategory = useCallback(
    (offset: number) => {
      const next = tabs[tabs.indexOf(activeCategory) + offset]
      if (!next) return
      setDirection(offset < 0 ? -1 : 1)
      setCategory(next)
    },
    [tabs, activeCategory],
  )

  // Molette au-dessus de la rangée : elle fait défiler les jeux, et seulement
  // eux (la page ne descend pas vers le Game Center). Écouteur natif non
  // passif, seul moyen d'empêcher le défilement de la page.
  const moveRef = useRef(move)
  useEffect(() => {
    moveRef.current = move
  })
  // Ref « callback » : l'écouteur s'attache à chaque montage de la rangée
  // (elle n'apparaît qu'après l'animation d'accueil, ou quand des jeux
  // arrivent), et se détache à son démontage.
  const railRef = useCallback((rail: HTMLDivElement | null) => {
    if (!rail) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      event.stopPropagation()
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY
      if (Math.abs(delta) < 8 || event.timeStamp - lastWheel.current < 110) return
      lastWheel.current = event.timeStamp
      moveRef.current(delta > 0 ? 1 : -1)
    }
    rail.addEventListener('wheel', onWheel, { passive: false })
    return () => rail.removeEventListener('wheel', onWheel)
  }, [])

  /* ---------------- Navigation clavier / manette ---------------- */

  // La barre du haut n'est atteignable que depuis l'accueil et les pages ;
  // dans le Game Center, on remonte d'abord à l'accueil.
  const includeTopbar = view !== 'home' || !inCenter

  useEffect(() => {
    const onFocusIn = (event: FocusEvent) => {
      if (!(event.target instanceof HTMLElement)) return
      // Élément d'une rangée horizontale (clic, flèches, manette) : centré.
      centerInRow(event.target, smoothRef.current)
      lastFocused.current = event.target
      const key = scopeKey(event.target)
      if (key) lastFocus.current.set(key, event.target)
    }
    document.addEventListener('focusin', onFocusIn)
    return () => document.removeEventListener('focusin', onFocusIn)
  }, [])

  /** Élément à focaliser quand rien ne l'est dans la zone active. */
  const primaryTarget = useCallback((): HTMLElement | null => {
    const roots = navRoots(includeTopbar)
    const root = roots[roots.length - 1]
    if (!root) return null
    const key = root.matches('.stage') ? (inCenter ? 'center' : 'home') : scopeKey(root.firstElementChild ?? root)
    const remembered = key ? lastFocus.current.get(key) : undefined
    if (remembered?.isConnected && isNavigable(remembered) && root.contains(remembered)) return remembered
    const find = (selector: string) => {
      const element = root.querySelector<HTMLElement>(selector)
      return element && isNavigable(element) ? element : null
    }
    if (root.matches('.stage')) {
      return inCenter ? find('.center__tabs .is-active') : (find('.tile.is-active') ?? find('.play-button'))
    }
    if (root.matches('.vkeyboard')) return find('.vkey[data-key="a"]') ?? find('.vkey[data-key="5"]') ?? find('.vkey')
    if (root.matches('.settings')) return find('.settings__link.is-active')
    // Fiche du Store : son action principale (acheter / ouvrir dans la bibliothèque).
    if (root.matches('.store--detail')) return find('.sbuy .button') ?? find('.store__nav .is-active')
    if (root.matches('.store')) return find('.store__nav .is-active')
    if (root.matches('.perf')) return find('.perf__nav .is-active')
    if (root.matches('.panel')) return find('.notice') ?? candidates([root])[0] ?? null
    return candidates([root])[0] ?? null
  }, [includeTopbar, inCenter])

  const focusTarget = useCallback(
    (element: HTMLElement) => {
      element.focus({ preventScroll: true })
      if (view === 'home' && element.closest('.stage')) {
        const target = element.closest('.center') ? 'center' : 'home'
        if (target === 'center' && !inCenter) return scrollToCenter()
        if (target === 'home' && inCenter) return scrollToTop()
      }
      if (!element.classList.contains('tile')) reveal(element, smooth)
    },
    [view, inCenter, scrollToCenter, scrollToTop, smooth],
  )

  const focusActiveTile = useCallback(() => {
    document.querySelector<HTMLElement>('.tile.is-active')?.focus({ preventScroll: true })
  }, [])

  /** Déplacement du focus ; renvoie ce qui s'est passé (retour haptique). */
  const navigate = useCallback(
    (direction: Direction): NavResult => {
      const roots = navRoots(includeTopbar)
      const current = document.activeElement
      const valid =
        current instanceof HTMLElement &&
        roots.some((root) => root.contains(current)) &&
        isNavigable(current)
      if (!valid) {
        const target = primaryTarget()
        if (target) focusTarget(target)
        return target ? 'move' : 'none'
      }
      // Curseur (volume, flou…) : ←/→ le règlent au lieu de quitter la ligne.
      if (current instanceof HTMLInputElement && current.type === 'range' && (direction === 'left' || direction === 'right')) {
        nudgeRange(current, direction === 'left' ? -1 : 1)
        return 'move'
      }
      // Dans la rangée, ←/→ changent de jeu (le focus suit la sélection).
      if (current.classList.contains('tile') && (direction === 'left' || direction === 'right')) {
        return move(direction === 'left' ? -1 : 1) ? 'move' : 'edge'
      }
      const scroller = scrollerOf(current)
      // ←/→ restent dans la zone courante (page, accueil, barre du haut)
      // tant qu'il y a une cible ; ↑/↓ passent d'une zone à l'autre.
      const horizontal = direction === 'left' || direction === 'right'
      const ownRoot = roots.find((root) => root.contains(current))
      // Rangée défilante (catégories, onglets, filtres) : élément suivant dans
      // l'ordre, même s'il est hors de la zone visible ; à l'extrémité, on en
      // sort vers l'élément voisin de la même zone (icônes système), ou on reste.
      const row = horizontal ? current.closest<HTMLElement>(HSCROLL) : null
      if (row && horizontal) {
        const next =
          neighborInRow(current, row, direction) ??
          (ownRoot
            ? findInDirection(current, direction, candidates([ownRoot]).filter((element) => !row.contains(element)))
            : null)
        if (next) focusTarget(next)
        return next ? 'move' : 'edge'
      }
      const found =
        (horizontal && ownRoot ? findInDirection(current, direction, candidates([ownRoot])) : null) ??
        findInDirection(current, direction, candidates(roots))
      const target = refineTarget(current, direction, found)
      const step = (scroller?.clientHeight ?? 600) * 0.45
      if (target && isFarAway(target, direction, scroller)) {
        // Long contenu sans élément focalisable : on le fait défiler d'abord.
        scroller?.scrollBy({ top: direction === 'down' ? step : -step, behavior: smooth })
        return 'scroll'
      }
      if (target) {
        focusTarget(target)
        return 'move'
      }
      if (direction === 'up' && view === 'home' && inCenter) {
        const stage = stageRef.current
        if (stage && stage.scrollTop <= stage.clientHeight + 4) {
          scrollToTop()
          focusActiveTile()
          return 'move'
        }
        scrollBy(-step)
        return 'scroll'
      }
      if ((direction === 'up' || direction === 'down') && scroller) {
        const canScroll =
          direction === 'down'
            ? scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 2
            : scroller.scrollTop > 2
        if (canScroll) {
          scroller.scrollBy({ top: direction === 'down' ? step : -step, behavior: smooth })
          return 'scroll'
        }
      }
      return 'edge'
    },
    [includeTopbar, primaryTarget, focusTarget, move, smooth, view, inCenter, scrollToTop, focusActiveTile, scrollBy],
  )

  /** Onglets de l'écran courant (LB / RB, L1 / R1). */
  const switchTabs = useCallback(
    (offset: number) => {
      playSfx('tab')
      const focusIn = (selector: string) =>
        requestAnimationFrame(() => {
          if (document.activeElement?.matches(`${selector} *, ${selector}`) || document.activeElement === document.body) {
            document.querySelector<HTMLElement>(`${selector} .is-active`)?.focus({ preventScroll: true })
          }
        })
      if (view === 'settings') {
        switchSettingsSection(offset)
        focusIn('.settings__nav')
      } else if (view === 'store') {
        const index = STORE_SECTIONS.findIndex((item) => item.id === storeSection)
        const next = STORE_SECTIONS[index + offset]
        if (next) {
          setStoreGameId(null)
          setStoreSection(next.id)
        }
        focusIn('.store__nav')
      } else if (view === 'trophies') {
        const index = TROPHY_SECTIONS.findIndex((item) => item.id === trophiesSection)
        const next = TROPHY_SECTIONS[index + offset]
        if (next) setTrophiesSection(next.id)
        focusIn('.trophies__nav')
      } else if (view === 'ghstore') {
        const index = GHSTORE_SECTIONS.findIndex((item) => item.id === ghstoreSection)
        const next = GHSTORE_SECTIONS[index + offset]
        if (next) setGhstoreSection(next.id)
        focusIn('.ghstore__nav')
      } else if (view === 'wrapped') {
        const index = WRAPPED_SECTIONS.findIndex((item) => item.id === wrappedSection)
        const next = WRAPPED_SECTIONS[index + offset]
        if (next) setWrappedSection(next.id)
        focusIn('.wrapped__nav')
      } else if (view === 'friends' && playerProfile && !playerProfile.compare) {
        const index = PROFILE_SECTIONS.findIndex((item) => item.id === playerProfile.section)
        const next = PROFILE_SECTIONS[index + offset]
        if (next) setPlayerProfile({ ...playerProfile, section: next.id })
        focusIn('.player-nav')
      } else if (view === 'friends') {
        const index = FRIENDS_SECTIONS.findIndex((item) => item.id === friendsSection)
        const next = FRIENDS_SECTIONS[index + offset]
        if (next) setFriendsSection(next.id)
        focusIn('.friends__nav')
      } else if (view === 'mods') {
        const index = MOD_TOOL_ORDER.indexOf(modsTool)
        const next = MOD_TOOL_ORDER[index + offset]
        if (next) setModsTool(next)
        focusIn('.perf__nav')
      } else if (view === 'performance') {
        const index = PERF_SECTIONS.findIndex((item) => item.id === perfSection)
        const next = PERF_SECTIONS[index + offset]
        if (next) {
          setPerfSessionId(null)
          setPerfSection(next.id)
        }
        focusIn('.perf__nav')
      } else if (view === 'updates') {
        setUpdatesFilter((current) => {
          const index = UPDATE_FILTERS.findIndex((item) => item.id === current)
          return UPDATE_FILTERS[index + offset]?.id ?? current
        })
        focusIn('.updates__filters')
      } else if (view === 'home' && inCenter) {
        switchCenterTab(offset)
        focusIn('.center__tabs')
      } else if (view === 'home') {
        switchCategory(offset)
      }
    },
    [view, inCenter, storeSection, perfSection, modsTool, friendsSection, playerProfile, trophiesSection, ghstoreSection, wrappedSection, switchSettingsSection, switchCenterTab, switchCategory],
  )

  // La sélection change (←/→, LB/RB, molette) : si le focus était dans la
  // rangée, il suit le jeu actif.
  useEffect(() => {
    const active = document.activeElement
    const wasInRail =
      active?.classList.contains('tile') ||
      ((!active || active === document.body) && lastFocused.current?.classList.contains('tile'))
    if (wasInRail) focusActiveTile()
  }, [activeGame?.id, activeCategory, focusActiveTile])

  // Au démarrage, le jeu sélectionné a le focus : ←/→ et Entrée marchent
  // tout de suite.
  const hasActiveGame = !!activeGame
  useEffect(() => {
    if (showHome && hasActiveGame && (document.activeElement === document.body || !document.activeElement)) {
      focusActiveTile()
    }
  }, [showHome, hasActiveGame, focusActiveTile])

  // Changement de zone (page, menu, panneau) au clavier ou à la manette :
  // le focus entre dans la nouvelle zone.
  const inputRef = useRef(input.input)
  useEffect(() => {
    inputRef.current = input.input
  })
  useEffect(() => {
    if (inputRef.current === 'mouse') return
    const frame = requestAnimationFrame(() => {
      const roots = navRoots(includeTopbar)
      const active = document.activeElement
      if (active instanceof HTMLElement && roots.some((root) => root.contains(active)) && isNavigable(active)) return
      const target = primaryTarget()
      if (target) focusTarget(target)
    })
    return () => cancelAnimationFrame(frame)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, menu, achievementsFor, notificationsOpen, storeSection, storeGameId, perfSection, perfSessionId, modsTool, friendsSection, keyboardTarget])

  // Le champ saisi disparaît avec sa page : le clavier se referme.
  useEffect(() => {
    setKeyboardTarget(null)
  }, [view, storeSection, storeGameId])

  // L'onglet actif de chaque rangée est centré (catégories, sections du
  // Game Center, filtres), y compris après un redimensionnement.
  useEffect(() => {
    const centerActive = (behavior: ScrollBehavior) =>
      document.querySelectorAll<HTMLElement>(`${HSCROLL} .is-active`).forEach((tab) => centerInRow(tab, behavior))
    centerActive(smooth)
    const onResize = () => centerActive('auto')
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [activeCategory, centerTab, updatesFilter, smooth, view, storeSection, perfSection, modsTool])

  // Molette au-dessus d'une rangée horizontale : elle seule défile (la page
  // et le Game Center restent en place).
  useEffect(() => {
    const onWheel = (event: WheelEvent) => {
      if (wheelRow(event, smooth)) {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    window.addEventListener('wheel', onWheel, { passive: false, capture: true })
    return () => window.removeEventListener('wheel', onWheel, { capture: true })
  }, [smooth])

  /** Retour : un seul niveau à la fois (Échap, B / Rond). */
  const goBack = useCallback(() => {
    if (keyboardTarget || notificationsOpen || view !== 'home' || menu || achievementsFor || searching || inCenter) {
      playSfx('back')
    }
    if (keyboardTarget) closeKeyboard(false)
    else if (notificationsOpen) setNotificationsOpen(false)
    else if (view === 'clips' && playingClip) setPlayingClip(null)
    else if (view === 'store' && storeGameId) setStoreGameId(null)
    else if (view === 'performance' && perfSessionId !== null) setPerfSessionId(null)
    else if (view === 'friends' && playerProfile?.compare) setPlayerProfile({ ...playerProfile, compare: false })
    else if (view === 'friends' && playerProfile) setPlayerProfile(null)
    else if (view !== 'home') setView('home')
    else if (menu) setMenu(null)
    else if (achievementsFor) setAchievementsFor(null)
    else if (searching) closeSearch()
    else if (inCenter) {
      scrollToTop()
      focusActiveTile()
    }
  }, [keyboardTarget, closeKeyboard, notificationsOpen, view, playingClip, storeGameId, perfSessionId, playerProfile, menu, achievementsFor, searching, inCenter, closeSearch, scrollToTop, focusActiveTile])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (onboarding) return
      if (intro !== 'done') {
        if (event.key !== 'F11') {
          event.preventDefault()
          skipIntro()
        }
        return
      }
      if (event.defaultPrevented) return
      const target = event.target
      const typing = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement
      // Boîte de dialogue ouverte : seules les flèches y déplacent le focus
      // (Échap est traité par la boîte elle-même).
      if (document.querySelector('.dialog')) {
        const arrow = ARROWS[event.key]
        const nativeArrow = typing && (arrow === 'left' || arrow === 'right' || target instanceof HTMLTextAreaElement)
        if (arrow && !nativeArrow) {
          event.preventDefault()
          navigate(arrow)
        }
        return
      }
      if (event.key === 'Escape') {
        if (typing) {
          ;(target as HTMLElement).blur()
          if (target === searchRef.current) closeSearch()
        } else goBack()
        return
      }
      const direction = ARROWS[event.key]
      // Dans un champ, ←/→ déplacent le curseur ; ↑/↓ en sortent (sauf texte multiligne).
      if (direction && (!typing || ((direction === 'up' || direction === 'down') && !(target instanceof HTMLTextAreaElement)))) {
        event.preventDefault()
        if (navigate(direction) === 'edge' && !event.repeat) playSfx('edge')
        return
      }
      if (typing) {
        // Entrée valide la recherche et rend la main à la navigation.
        if (event.key === 'Enter' && target === searchRef.current) {
          searchRef.current?.blur()
          focusActiveTile()
        }
        return
      }
      // Store : / ou Ctrl+F ouvrent la recherche du Store.
      if (view === 'store' && !notificationsOpen && (event.key === '/' || (event.ctrlKey && event.key.toLowerCase() === 'f'))) {
        event.preventDefault()
        setStoreGameId(null)
        setStoreSection('search')
        setStoreSearchFocus((n) => n + 1)
        return
      }
      if (view !== 'home' || menu || notificationsOpen) return
      if (event.key === '/' || (event.ctrlKey && event.key.toLowerCase() === 'f')) {
        event.preventDefault()
        setSearching(true)
        return
      }
      if (event.key === 'Enter' && target instanceof HTMLElement && target.classList.contains('tile')) {
        event.preventDefault()
        if (activeGame) void playGame(activeGame)
        return
      }
      if ((event.key === 'f' || event.key === 'F') && !event.ctrlKey && activeGame) {
        event.preventDefault()
        void toggleFavorite(activeGame)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onboarding, intro, skipIntro, view, menu, notificationsOpen, activeGame, navigate, goBack, closeSearch, focusActiveTile, playGame, toggleFavorite])

  const modalOpen = () => !!document.querySelector('.dialog')
  const lastEdge = useRef<{ direction: Direction | null; at: number }>({ direction: null, at: 0 })
  const onPadButton = (button: PadButton) => {
    const onHome = view === 'home' && !notificationsOpen
    // Clavier virtuel ouvert : raccourcis de saisie (A et B gardent leur rôle).
    if (keyboardTarget && keyboard.current) {
      const actions: Partial<Record<PadButton, () => void>> = {
        west: keyboard.current.backspace,
        north: keyboard.current.space,
        lb: () => keyboard.current?.moveCaret(-1),
        rb: () => keyboard.current?.moveCaret(1),
        lt: keyboard.current.toggleShift,
        start: keyboard.current.submit,
        select: () => {},
      }
      const action = actions[button]
      if (action) {
        action()
        return
      }
    }
    // Présentation Gaming Wrapped ouverte : elle passe avant tout.
    if (storyPad.handle?.(button)) return
    switch (button) {
      case 'south': {
        const active = document.activeElement
        const roots = navRoots(includeTopbar)
        if (active instanceof HTMLElement && roots.some((root) => root.contains(active)) && isNavigable(active)) {
          // Champ de texte : A ouvre le clavier virtuel.
          if (isTextField(active)) setKeyboardTarget(active)
          else if (active.classList.contains('tile')) {
            if (activeGame) void playGame(activeGame)
          } else active.click()
        } else {
          const target = primaryTarget()
          if (target) focusTarget(target)
        }
        break
      }
      case 'east':
        // Même chemin qu'Échap : la boîte de dialogue l'intercepte si elle est ouverte.
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
        break
      case 'north':
        if (view === 'store' && !notificationsOpen && !modalOpen()) {
          // Jeu focalisé (carte, ligne de wishlist), sinon la fiche ouverte.
          const holder =
            document.activeElement?.closest(`[${STORE_GAME_ATTR}]`) ??
            (storeGameId ? document.querySelector(`.sdetail [${STORE_GAME_ATTR}]`) : null)
          const id = holder?.getAttribute(STORE_GAME_ATTR)
          if (id) {
            void wishlistActions
              .toggle(id)
              .then((added) => showNotice(added ? 'Ajouté à la wishlist' : 'Retiré de la wishlist'))
              .catch((error) => showNotice(String(error)))
          }
          break
        }
        if (onHome && !menu && !modalOpen() && activeGame) void toggleFavorite(activeGame)
        break
      case 'west':
        if (onHome && !modalOpen() && activeGame) {
          if (inCenter) scrollToTop()
          setMenu(menu ? null : 'game')
        }
        break
      case 'lb':
      case 'rb':
        if (!menu && !modalOpen() && !notificationsOpen) switchTabs(button === 'lb' ? -1 : 1)
        break
      case 'start':
        if (modalOpen()) break
        setMenu(null)
        setNotificationsOpen(false)
        if (view === 'settings') setView('home')
        else openSettings()
        break
      case 'select':
        if (modalOpen()) break
        setMenu(null)
        setAchievementsFor(null)
        setNotificationsOpen((open) => !open)
        break
      default:
        break
    }
  }

  useGamepad({
    onDirection: (direction) => {
      if (onboarding) return onboardingControls.current?.direction(direction)
      if (intro !== 'done') return skipIntro()
      if (storyPad.handle?.(direction)) return
      const result = navigate(direction)
      // Bord atteint : une seule secousse tant qu'on pousse dans la même
      // direction (pas une par répétition du stick).
      const now = performance.now()
      const repeatedEdge = lastEdge.current.direction === direction && now - lastEdge.current.at < 700
      if (result === 'edge') {
        if (!repeatedEdge) {
          void rumble('edge')
          playSfx('edge')
        }
        lastEdge.current = { direction, at: now }
      } else {
        lastEdge.current = { direction: null, at: 0 }
        if (result === 'move') void rumble('move')
      }
    },
    onButton: (button) => {
      if (onboarding) return onboardingControls.current?.button(button)
      if (intro !== 'done') return skipIntro()
      const feedback = PAD_FEEDBACK[button]
      if (feedback) void rumble(feedback)
      onPadButton(button)
    },
    onScroll: (pixels) => {
      if (onboarding) return
      const roots = navRoots(includeTopbar)
      const root = roots[roots.length - 1]
      const active = document.activeElement
      const scroller =
        (active && root?.contains(active) ? scrollerOf(active) : null) ??
        root?.querySelector<HTMLElement>('.panel__list') ??
        (root?.matches('.page, .stage') ? root : null)
      scroller?.scrollBy({ top: pixels })
    },
  })

  /** Ouvre le jeu concerné par une notification, sur la bonne section. */
  const openNotification = (notification: AppNotification) => {
    void notifications.markRead(notification.id)
    if (notification.kind === 'performance') {
      setNotificationsOpen(false)
      openPerformance({ section: 'reports', gameId: notification.gameId ?? undefined })
      return
    }
    if (notification.kind === 'social') {
      // « hub:messages/<id> », « hub:requests »… (voir social.rs).
      setNotificationsOpen(false)
      openSocialTarget(notification.url?.replace(/^hub:/, '') ?? null)
      return
    }
    if (notification.kind === 'hub_update') {
      setNotificationsOpen(false)
      openSettings('hubupdate')
      return
    }
    const game = notification.gameId ? games.find((g) => g.id === notification.gameId) : undefined
    if (!game) {
      if (notification.kind === 'update' && !notification.gameId) {
        setNotificationsOpen(false)
        setView('updates')
        return
      }
      if (notification.url) void libraryService.openExternal(notification.url).catch(() => {})
      return
    }
    setNotificationsOpen(false)
    goToGame(game.id)
    const tab: CenterTab =
      notification.kind === 'news' ? 'news' : notification.kind === 'patch' || notification.kind === 'update' ? 'updates' : 'overview'
    setCenterTab(tab)
    if (tab !== 'overview') requestAnimationFrame(scrollToCenter)
  }

  const hints: Hint[] = keyboardTarget
    ? [
        { buttons: ['south'], label: 'Touche' },
        { buttons: ['west'], label: 'Effacer' },
        { buttons: ['north'], label: 'Espace' },
        { buttons: ['lb', 'rb'], label: 'Curseur' },
        { buttons: ['lt'], label: 'Majuscule' },
        { buttons: ['start'], label: 'Valider' },
        { buttons: ['east'], label: 'Fermer' },
      ]
    : notificationsOpen || achievementsFor
    ? [
        { buttons: ['south'], label: 'Choisir' },
        { buttons: ['rs'], label: 'Défiler' },
        { buttons: ['east'], label: 'Fermer' },
      ]
    : menu
      ? [
          { buttons: ['south'], label: 'Choisir' },
          { buttons: ['east'], label: 'Fermer' },
        ]
      : view === 'settings'
        ? [
            { buttons: ['lb', 'rb'], label: 'Catégorie' },
            { buttons: ['south'], label: 'Choisir' },
            { buttons: ['east'], label: 'Retour' },
          ]
        : view === 'updates'
          ? [
              { buttons: ['lb', 'rb'], label: 'Filtres' },
              { buttons: ['south'], label: 'Choisir' },
              { buttons: ['east'], label: 'Retour' },
            ]
        : view === 'store'
          ? [
              { buttons: ['lb', 'rb'], label: 'Sections' },
              { buttons: ['south'], label: 'Ouvrir' },
              { buttons: ['north'], label: 'Wishlist' },
              { buttons: ['east'], label: storeGameId ? 'Fermer la fiche' : 'Retour' },
            ]
        : view === 'wrapped'
          ? [
              { buttons: ['lb', 'rb'], label: 'Sections' },
              { buttons: ['south'], label: 'Choisir' },
              { buttons: ['east'], label: 'Retour' },
            ]
        : view === 'trophies' || view === 'ghstore'
          ? [
              { buttons: ['lb', 'rb'], label: 'Sections' },
              { buttons: ['south'], label: 'Choisir' },
              { buttons: ['east'], label: 'Retour' },
            ]
        : view === 'friends'
          ? [
              { buttons: ['lb', 'rb'], label: 'Sections' },
              { buttons: ['south'], label: 'Choisir' },
              { buttons: ['east'], label: 'Retour' },
            ]
        : view === 'mods'
          ? [
              { buttons: ['lb', 'rb'], label: 'Outils' },
              { buttons: ['south'], label: 'Choisir' },
              { buttons: ['east'], label: 'Retour' },
            ]
        : view === 'performance'
          ? [
              { buttons: ['lb', 'rb'], label: 'Sections' },
              { buttons: ['south'], label: 'Choisir' },
              { buttons: ['rs'], label: 'Défiler' },
              { buttons: ['east'], label: perfSessionId !== null ? 'Fermer le rapport' : 'Retour' },
            ]
        : view === 'clips'
          ? [
              { buttons: ['south'], label: playingClip ? 'Choisir' : 'Lire' },
              { buttons: ['east'], label: playingClip ? 'Fermer la vidéo' : 'Retour' },
            ]
        : view === 'profile'
          ? [
              { buttons: ['south'], label: 'Ouvrir' },
              { buttons: ['east'], label: 'Retour' },
            ]
          : inCenter
            ? [
                { buttons: ['lb', 'rb'], label: 'Sections' },
                { buttons: ['rs'], label: 'Défiler' },
                { buttons: ['east'], label: 'Retour' },
              ]
            : [
                { buttons: ['south'], label: 'Valider' },
                { buttons: ['north'], label: 'Favori' },
                { buttons: ['west'], label: 'Options' },
                { buttons: ['lb', 'rb'], label: 'Catégories' },
                { buttons: ['start'], label: 'Paramètres' },
              ]
  const showHints = input.connected && preferences.padHints && input.input === 'pad'

  /** Sélectionne un jeu depuis une autre page et revient à l'accueil. */
  const goToGame = (id: string) => {
    if (!visibleGames.some((game) => game.id === id)) {
      setCategory('ALL')
      closeSearch()
    }
    setSelectedId(id)
    setView('home')
    scrollToTop()
  }

  /** Réglages communs aux deux guides ; fin : état enregistré, puis bon espace. */
  const guideHost = onboarding && {
    startStep: onboarding.step,
    motion: preferences.motion,
    padKind,
    showHints,
    controlsRef: onboardingControls,
    onStep: (step: number) => {
      if (!onboarding.replay && friends.userId) void onboardingService.save(onboarding.guide, friends.userId, step, false)
    },
    onFinish: ({ skipped, step, action }: GuideResult) => {
      if (!onboarding.replay && friends.userId) void onboardingService.save(onboarding.guide, friends.userId, step, true, skipped)
      setOnboarding(null)
      setMenu(null)
      setNotificationsOpen(false)
      setAchievementsFor(null)
      if (onboarding.guide === 'social') {
        // Guide passé : on reste où l'on était.
        if (skipped) return
        if (action === 'primary') {
          // « Accéder au Social ».
          setPlayerProfile(null)
          setFriendsSection('friends')
          setView('friends')
          return
        }
        // « Retour à mon espace Gaming » : suite ci-dessous.
      }
      // Arrivée sur l'espace Gaming : l'accueil, jeu sélectionné.
      setView('home')
      scrollToTop()
      requestAnimationFrame(focusActiveTile)
    },
  }

  const runMenuAction = (action: () => unknown) => {
    setMenu(null)
    void action()
  }

  const meta = activeGame
    ? [activeGame.publisher, activeGame.releaseYear, activeGame.genres.slice(0, 3).join(', ')]
        .filter(Boolean)
        .join('  ·  ')
    : ''

  return (
    <div
      className={`shell ${inCenter ? 'is-in-center' : ''} ${view !== 'home' ? 'is-on-page' : ''}`}
      ref={shellRef}
      data-input={input.input}
      {...appearance.attributes}
      style={appearance.style}
    >
      <Backdrop visual={atmosphere.visual} index={activeIndex} />

      <header className="topbar">
        {view !== 'home' ? (
          <button type="button" className="back-button" onClick={() => setView('home')}>
            <BackIcon />
            Accueil
          </button>
        ) : (
        <nav className="tabs" aria-label="Catégories" data-hscroll="">
          {tabs.map((tab, index) => (
            <span key={tab} className="tabs__item">
              {isPlatformCategory(tab) && !isPlatformCategory(tabs[index - 1] ?? 'ALL') && (
                <span className="tabs__divider" aria-hidden="true" />
              )}
              <button
                type="button"
                className={`tab ${tab === activeCategory ? 'is-active' : ''}`}
                aria-current={tab === activeCategory ? 'true' : undefined}
                onClick={() => {
                  setDirection(index < tabs.indexOf(activeCategory) ? -1 : 1)
                  setCategory(tab)
                }}
              >
                {CATEGORY_LABELS[tab]}
              </button>
            </span>
          ))}
        </nav>
        )}

        <div className="system">
          {status !== 'ready' && <span className="system__status">Analyse en cours…</span>}
          {!isDesktop && <span className="system__status">Mode démo</span>}

          {view === 'home' && (
          <div className={`search ${searching ? 'is-open' : ''}`}>
            <button
              type="button"
              className="icon-button"
              aria-label="Rechercher"
              onClick={() => (searching ? closeSearch() : setSearching(true))}
            >
              <SearchIcon />
            </button>
            {searching && (
              <input
                ref={searchRef}
                className="search__input"
                type="text"
                placeholder="Rechercher un jeu"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            )}
          </div>
          )}

          <button
            type="button"
            className={`store-button ${view === 'store' ? 'is-current' : ''}`}
            aria-current={view === 'store' ? 'page' : undefined}
            onClick={() => setView(view === 'store' ? 'home' : 'store')}
          >
            <BagIcon />
            Store
          </button>

          <button
            type="button"
            className={`icon-button bell ${view === 'friends' ? 'is-current' : ''}`}
            aria-label={
              friendsBadge
                ? `Amis, ${[
                    incomingRequests.length && `${incomingRequests.length} demande${incomingRequests.length > 1 ? 's' : ''}`,
                    unreadMessages && `${unreadMessages} message${unreadMessages > 1 ? 's' : ''} non lu${unreadMessages > 1 ? 's' : ''}`,
                  ]
                    .filter(Boolean)
                    .join(', ')}`
                : 'Amis'
            }
            title="Amis"
            aria-current={view === 'friends' ? 'page' : undefined}
            onClick={() => {
              setPlayerProfile(null)
              if (view !== 'friends' && unreadMessages > 0) setFriendsSection('messages')
              else if (view !== 'friends' && incomingRequests.length > 0) setFriendsSection('requests')
              setView(view === 'friends' ? 'home' : 'friends')
            }}
          >
            <UsersIcon />
            {friendsBadge > 0 && <span className="bell__badge">{friendsBadge > 99 ? '99+' : friendsBadge}</span>}
          </button>

          <CoinPill active={view === 'ghstore'} onOpen={() => setView(view === 'ghstore' ? 'home' : 'ghstore')} />

          <button
            type="button"
            className={`icon-button ${view === 'trophies' ? 'is-current' : ''}`}
            aria-label="Trophées"
            title="Trophées"
            aria-current={view === 'trophies' ? 'page' : undefined}
            onClick={() => {
              setTrophyFocus(null)
              setView(view === 'trophies' ? 'home' : 'trophies')
            }}
          >
            <TrophyIcon />
          </button>

          <button
            type="button"
            className={`icon-button ${view === 'wrapped' ? 'is-current' : ''}`}
            aria-label={wrapped.unseen.length ? 'Gaming Wrapped, nouveau bilan prêt' : 'Gaming Wrapped'}
            title="Gaming Wrapped"
            aria-current={view === 'wrapped' ? 'page' : undefined}
            onClick={() => {
              setWrappedFocus(null)
              setView(view === 'wrapped' ? 'home' : 'wrapped')
            }}
          >
            <WrappedIcon />
            {wrapped.unseen.length > 0 && <span className="bell__badge bell__badge--dot" />}
          </button>

          <button
            type="button"
            className={`icon-button ${view === 'clips' ? 'is-current' : ''}`}
            aria-label="Clips"
            aria-current={view === 'clips' ? 'page' : undefined}
            onClick={() => setView(view === 'clips' ? 'home' : 'clips')}
          >
            <FilmIcon />
          </button>

          <button
            type="button"
            className={`icon-button ${view === 'performance' ? 'is-current' : ''}`}
            aria-label="Performances"
            aria-current={view === 'performance' ? 'page' : undefined}
            onClick={() => setView(view === 'performance' ? 'home' : 'performance')}
          >
            <GaugeIcon />
          </button>

          <button
            type="button"
            className={`icon-button ${view === 'mods' ? 'is-current' : ''}`}
            aria-label="Mods et outils"
            aria-current={view === 'mods' ? 'page' : undefined}
            onClick={() => setView(view === 'mods' ? 'home' : 'mods')}
          >
            <PuzzleIcon />
          </button>

          <button
            type="button"
            className={`icon-button bell ${view === 'updates' ? 'is-current' : ''}`}
            aria-label={
              pendingUpdates
                ? `Mises à jour, ${pendingUpdates} disponible${pendingUpdates > 1 ? 's' : ''}`
                : 'Mises à jour'
            }
            aria-current={view === 'updates' ? 'page' : undefined}
            onClick={() => setView(view === 'updates' ? 'home' : 'updates')}
          >
            <DownloadIcon />
            {pendingUpdates > 0 && <span className="bell__badge">{pendingUpdates > 99 ? '99+' : pendingUpdates}</span>}
          </button>

          <button
            type="button"
            className={`icon-button bell ${notificationsOpen ? 'is-current' : ''}`}
            aria-label={
              notifications.unread
                ? `Notifications, ${notifications.unread} non lue${notifications.unread > 1 ? 's' : ''}`
                : 'Notifications'
            }
            aria-expanded={notificationsOpen}
            onClick={() => {
              setAchievementsFor(null)
              setNotificationsOpen(!notificationsOpen)
            }}
          >
            <BellIcon />
            {notifications.unread > 0 && (
              <span className="bell__badge">{notifications.unread > 99 ? '99+' : notifications.unread}</span>
            )}
          </button>

          <button
            type="button"
            className="icon-button"
            aria-label="Menu rapide"
            title="Menu rapide (touche PS / Xbox)"
            onClick={() => void quickMenuService.toggle().catch((error) => library.showNotice(String(error)))}
          >
            <GamepadIcon />
          </button>

          <button
            type="button"
            className={`icon-button ${view === 'settings' ? 'is-current' : ''}`}
            aria-label="Paramètres"
            aria-current={view === 'settings' ? 'page' : undefined}
            onClick={() => (view === 'settings' ? setView('home') : openSettings())}
          >
            <SettingsIcon />
          </button>

          <button
            type="button"
            className={`profile-button ${view === 'profile' ? 'is-current' : ''}`}
            aria-label={`Profil de ${profile.name}`}
            aria-current={view === 'profile' ? 'page' : undefined}
            onClick={() => setView(view === 'profile' ? 'home' : 'profile')}
          >
            <Avatar profile={profile} />
          </button>
          <time className="clock">{time}</time>
        </div>
      </header>

      <main className="stage" ref={stageRef} onScroll={onStageScroll} inert={view !== 'home'}>
      <div className="stage__home">
      {showHome && visibleGames.length > 0 && (
        <div className="rail" ref={railRef}>
          <div
            // Nouvelle clé à chaque catégorie : la rangée est recréée et rejoue
            // son animation d'entrée.
            key={activeCategory}
            className="rail__track"
            // Le jeu actif est centré dès que possible (bornes : premier jeu à
            // gauche, dernier à droite) ; la rangée glisse par transform (fluide).
            style={
              { '--index': activeIndex, '--count': visibleGames.length, '--dir': direction } as React.CSSProperties
            }
          >
            {visibleGames.map((game, index) => {
              const active = index === activeIndex
              const image = tileImage(game)
              return (
                <button
                  key={game.id}
                  type="button"
                  className={`tile ${active ? 'is-active' : ''}`}
                  style={{ '--i': Math.min(index, 14) } as React.CSSProperties}
                  onClick={() => setSelectedId(game.id)}
                  onFocus={() => setSelectedId(game.id)}
                  onDoubleClick={() => void playGame(game)}
                  aria-label={game.title}
                  aria-current={active}
                >
                  <span className="tile__art" style={{ backgroundImage: fallbackGradient(game) }}>
                    <span className="tile__initials">{initials(game.title)}</span>
                    {image && (
                      <span className="tile__image" style={{ backgroundImage: image }} />
                    )}
                  </span>
                  {game.favorite && (
                    <span className="tile__favorite">
                      <StarIcon filled />
                    </span>
                  )}
                  {active && <span className="tile__name">{game.title}</span>}
                </button>
              )
            })}
          </div>
        </div>
      )}

      {!showHome ? null : activeGame ? (
        <section className="hero" key={`${activeCategory}:${activeGame.id}`} aria-live="polite">
          <GameTitle game={activeGame} />
          {meta && <p className="hero__meta">{meta}</p>}
          {activeGame.description && (
            <p className="hero__description">{decodeEntities(activeGame.description)}</p>
          )}

          <div className="hero__actions">
            {running.has(activeGame.id) ? (
              <button
                type="button"
                className="play-button is-running"
                aria-disabled="true"
                onClick={() => void playGame(activeGame)}
              >
                <span className="play-button__dot" aria-hidden="true" />
                En cours d’exécution
              </button>
            ) : (
              <button type="button" className="play-button" data-sound="none" onClick={() => void playGame(activeGame)}>
                Jouer
              </button>
            )}
            <div className="menu-anchor">
              <button
                type="button"
                className="round-button"
                aria-label="Options du jeu"
                aria-expanded={menu === 'game'}
                onClick={() => setMenu(menu === 'game' ? null : 'game')}
              >
                <MoreIcon />
              </button>
              {menu === 'game' && (
                <div className="menu menu--up" role="menu">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => runMenuAction(() => toggleFavorite(activeGame))}
                  >
                    {activeGame.favorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}
                  </button>
                  <button type="button" role="menuitem" onClick={() => runMenuAction(() => setAtmosphereFor(activeGame.id))}>
                    Personnaliser l’ambiance
                  </button>
                  {activeGame.platform !== 'custom' && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => runMenuAction(() => library.setHidden(activeGame.id, true))}
                    >
                      Masquer de la bibliothèque
                    </button>
                  )}
                  {activeGame.platform === 'custom' && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => runMenuAction(() => library.removeGame(activeGame))}
                    >
                      Retirer de la bibliothèque
                    </button>
                  )}
                </div>
              )}
            </div>
            {activeGame.achievements && (
              <button
                type="button"
                className="trophy-button"
                aria-label="Voir les succès"
                onClick={() =>
                  setAchievementsFor(achievementsFor === activeGame.id ? null : activeGame.id)
                }
              >
                <TrophyIcon />
                <span>
                  {activeGame.achievements.unlocked} / {activeGame.achievements.total}
                </span>
                <span className="meter">
                  <span
                    className="meter__fill"
                    style={{
                      width: `${Math.min(100, (activeGame.achievements.unlocked / Math.max(1, activeGame.achievements.total)) * 100)}%`,
                    }}
                  />
                </span>
              </button>
            )}
            <p className="hero__info">
              {PLATFORM_LABELS[activeGame.platform]}
              <span>
                {[
                  formatPlaytime(activeGame.playtimeMinutes),
                  formatLastPlayed(activeGame.lastPlayed),
                  activeGame.averageFps && `${Math.round(activeGame.averageFps)} FPS en moyenne`,
                ]
                  .filter(Boolean)
                  .join('  ·  ')}
              </span>
            </p>
          </div>
        </section>
      ) : (
        <section className="hero hero--empty">
          {status !== 'ready' ? (
            <h1 className="hero__title">Chargement de la bibliothèque…</h1>
          ) : query ? (
            <h1 className="hero__title">Aucun jeu ne correspond à « {query} »</h1>
          ) : (
            <>
              <h1 className="hero__title">Aucun jeu détecté</h1>
              <p className="hero__description">
                Aucun jeu installé n’a été trouvé sur ce PC. Vous pouvez en ajouter un à la main.
              </p>
              <div className="hero__actions">
                <button
                  type="button"
                  className="play-button"
                  onClick={() => void library.addCustomGame()}
                >
                  Ajouter un jeu
                </button>
              </div>
            </>
          )}
        </section>
      )}

      {activeGame && (
        <button
          type="button"
          className="scroll-hint"
          // Raccourci souris : au clavier et à la manette, ↓ y mène déjà.
          data-nav-skip=""
          onClick={scrollToCenter}
          tabIndex={inCenter ? -1 : 0}
        >
          Infos du jeu
          <ChevronDownIcon />
        </button>
      )}
      </div>

      {activeGame && (
        <GameCenter
          game={activeGame}
          games={games}
          tab={centerTab}
          onTabChange={setCenterTab}
          onSelectGame={(id) => {
            // Le jeu peut être hors de la catégorie ou de la recherche en cours.
            if (!visibleGames.some((game) => game.id === id)) {
              setCategory('ALL')
              closeSearch()
            }
            setSelectedId(id)
          }}
          onError={library.showNotice}
          running={running.has(activeGame.id)}
          onOpenPerformance={openPerformance}
          onSetPlaytime={library.setPlaytime}
          onOpenMods={openMods}
        />
      )}
      </main>

      {view === 'settings' && (
        <SettingsPage
          section={settingsSection}
          onSectionChange={setSettingsSection}
          libraryStatus={status}
          gameCount={games.length}
          libraryVersion={games.length}
          onRescan={library.rescan}
          games={games}
          onClearNotifications={notifications.clear}
          onAddGame={library.addCustomGame}
          onSetHidden={library.setHidden}
          onResetStatistics={library.resetHubStatistics}
          onNotice={library.showNotice}
          onOpenUpdates={() => setView('updates')}
          onOpenClips={() => setView('clips')}
          onOpenPerformance={() => openPerformance({ section: 'live' })}
          onReplayGuide={(guide) => setOnboarding({ guide, step: 0, replay: true })}
        />
      )}
      {view === 'clips' && (
        <ClipsPage
          playing={playingClip}
          onPlay={setPlayingClip}
          onNotice={library.showNotice}
          onOpenSettings={() => openSettings('replay')}
        />
      )}
      {view === 'store' && (
        <StorePage
          library={games}
          section={storeSection}
          onSectionChange={setStoreSection}
          gameId={storeGameId}
          onOpenGame={openStoreGame}
          searchFocus={storeSearchFocus}
          onNotice={library.showNotice}
          onOpenExternal={(url) => void libraryService.openExternal(url).catch((error) => library.showNotice(String(error)))}
          onOpenInLibrary={goToGame}
        />
      )}
      {view === 'mods' && (
        <ModsPage
          games={games}
          tool={modsTool}
          onToolChange={setModsTool}
          onNotice={library.showNotice}
          onOpenGame={goToGame}
        />
      )}
      {view === 'performance' && (
        <PerformancePage
          games={games}
          running={running}
          section={perfSection}
          onSectionChange={setPerfSection}
          sessionId={perfSessionId}
          onOpenSession={setPerfSessionId}
          gameId={perfGameId}
          onGameChange={setPerfGameId}
          onNotice={library.showNotice}
        />
      )}
      {view === 'friends' &&
        (playerProfile?.compare ? (
          <ComparePage
            key={`compare-${playerProfile.id}`}
            playerId={playerProfile.id}
            games={games}
            initialTab={playerProfile.compareTab}
            onBack={() => setPlayerProfile({ ...playerProfile, compare: false, compareTab: undefined })}
          />
        ) : playerProfile ? (
          <PlayerProfilePage
            key={playerProfile.id}
            playerId={playerProfile.id}
            section={playerProfile.section}
            onSectionChange={(section) => setPlayerProfile({ ...playerProfile, section })}
            games={games}
            onNotice={library.showNotice}
            onMessage={(id) => openSocialTarget(`messages/${id}`)}
            onSelectGame={goToGame}
            onCompare={() => setPlayerProfile({ ...playerProfile, compare: true })}
            onBack={() => setPlayerProfile(null)}
          />
        ) : (
          <FriendsPage
            section={friendsSection}
            onSectionChange={setFriendsSection}
            onNotice={library.showNotice}
            onOpenProfile={openPlayerProfile}
            onReplayGuide={() => setOnboarding({ guide: 'social', step: 0, replay: true })}
          />
        ))}
      {view === 'updates' && (
        <UpdatesPage
          games={games}
          filter={updatesFilter}
          onFilterChange={setUpdatesFilter}
          onSelectGame={goToGame}
          onNotice={library.showNotice}
        />
      )}
      {view === 'profile' && (
        <ProfilePage
          games={games}
          onSelectGame={goToGame}
          onEdit={() => openSettings('profile')}
          onOpenOnlineProfile={friends.userId ? () => openPlayerProfile(friends.userId!) : undefined}
          onOpenTrophies={() => openSocialTarget('trophies')}
          onNotice={library.showNotice}
        />
      )}
      {view === 'trophies' && (
        <TrophiesPage
          section={trophiesSection}
          onSectionChange={setTrophiesSection}
          focus={trophyFocus}
          onOpenProfile={(id) => {
            setPlayerProfile({ id, section: 'trophies' })
            setView('friends')
          }}
          onCompare={(id) => {
            setPlayerProfile({ id, section: 'trophies', compare: true, compareTab: 'hub' })
            setView('friends')
          }}
          onNotice={library.showNotice}
          onOpenFriends={() => openSocialTarget('friends')}
          onFocusTrophy={(id) => openSocialTarget(`trophies/${id}`)}
          onOpenStore={(section) => openSocialTarget(section ? `ghstore/${section}` : 'ghstore')}
        />
      )}
      {view === 'ghstore' && (
        <GhStorePage
          section={ghstoreSection}
          onSectionChange={setGhstoreSection}
          onNotice={library.showNotice}
          onOpenFriends={() => openSocialTarget('friends')}
          onOpenTrophies={(target) => openSocialTarget(target ?? 'trophies')}
        />
      )}
      {view === 'wrapped' && (
        <WrappedPage section={wrappedSection} onSectionChange={setWrappedSection} focus={wrappedFocus} onFocusConsumed={clearWrappedFocus} onNotice={library.showNotice} />
      )}
      {intro === 'done' && !onboarding && <TrophyToast onOpen={openSocialTarget} />}

      {activeGame && achievementsFor === activeGame.id && (
        <AchievementsPanel game={activeGame} onClose={() => setAchievementsFor(null)} />
      )}

      {notificationsOpen && (
        <NotificationsPanel
          items={notifications.items}
          unread={notifications.unread}
          onOpen={openNotification}
          onMarkAllRead={() => void notifications.markRead()}
          onClear={notifications.clear}
          onClose={() => setNotificationsOpen(false)}
        />
      )}

      {atmosphereFor && games.some((game) => game.id === atmosphereFor) && (
        <GameAtmosphereDialog
          game={games.find((game) => game.id === atmosphereFor)!}
          onClose={() => setAtmosphereFor(null)}
          onNotice={library.showNotice}
        />
      )}


      {keyboardTarget && <VirtualKeyboard ref={keyboard} target={keyboardTarget} onClose={closeKeyboard} />}

      {showHints && !onboarding && <HintBar hints={hints} kind={padKind} />}

      {intro !== 'done' && <WelcomeIntro phase={intro} profile={profile} onSkip={skipIntro} />}

      {onboarding?.guide === 'gaming' && guideHost && (
        <GamingGuide
          games={games}
          scanning={status !== 'ready'}
          profile={profile}
          {...guideHost}
        />
      )}
      {onboarding?.guide === 'social' && guideHost && <SocialGuide {...guideHost} />}

      <UniverseTransition view={view} enabled={!onboarding && preferences.motion !== 'off' && preferences.transitions} />

      {/* Nouvelle version au lancement : proposée une fois l'intro (et le guide) terminés. */}
      <HubUpdatePrompt enabled={isDesktop && intro === 'done' && !onboarding && preferences.hubUpdateCheck} />
      {/* Maintenance, annonces et état du compte publiés par l'équipe Gaming Hub. */}
      <HubNotices enabled={intro === 'done' && !onboarding} />
      {/* NVIDIA, Intel… : autorisation Windows de mesurer les FPS, proposée une fois par lancement. */}
      <FpsAccessPrompt enabled={isDesktop && intro === 'done' && !onboarding && preferences.perfAuto && preferences.fpsAccessPrompt} />

      {notice && (
        <button type="button" className="toast" role="status" onClick={dismissNotice}>
          {notice}
        </button>
      )}
    </div>
  )
}

export default App
