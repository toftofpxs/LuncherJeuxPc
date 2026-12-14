import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { shellAppearance } from '../../customization/themes'
import { useFriends } from '../../hooks/useFriends'
import { usePolling } from '../../hooks/usePolling'
import { useQuickMenuNav } from '../../hooks/useQuickMenuNav'
import { useInputModeTracking, useInputState, type PadKind } from '../../lib/inputState'
import { isDesktop, libraryService, systemService, updateService } from '../../services/libraryService'
import { quickMenuService } from '../../services/quickMenuService'
import { reloadSettings, usePreferences, useProfile } from '../../settings/store'
import type { Game } from '../../types/game'
import { QUICK_MENU_SECTIONS, type QuickMenuOpened, type QuickMenuSection } from '../../types/quickMenu'
import { Avatar } from '../Avatar'
import { ConfirmDialog, type Confirmation } from '../ConfirmDialog'
import { HintBar } from '../PadGlyph'
import { QuickMenuDownloads } from './QuickMenuDownloads'
import { QuickMenuGame } from './QuickMenuGame'
import { QuickMenuMusic } from './QuickMenuMusic'
import { QuickMenuNavigation } from './QuickMenuNavigation'
import type { SectionProps } from './QuickMenuParts'
import { QuickMenuPower } from './QuickMenuPower'
import { QuickMenuProfile } from './QuickMenuProfile'
import { QuickMenuSettings } from './QuickMenuSettings'
import { QuickMenuSocial } from './QuickMenuSocial'
import { socialService } from '../../services/socialService'
import './quickmenu.css'

const SECTION_COMPONENTS: Record<QuickMenuSection, (props: SectionProps) => React.ReactNode> = {
  game: QuickMenuGame,
  profile: QuickMenuProfile,
  social: QuickMenuSocial,
  music: QuickMenuMusic,
  downloads: QuickMenuDownloads,
  settings: QuickMenuSettings,
  power: QuickMenuPower,
}

const clock = () => new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' }).format(new Date())

/** Met le focus sur l'action principale de la section (ou sur son icône). */
function focusEntry(root: HTMLElement | null, section: QuickMenuSection) {
  if (!root) return
  const primary = root.querySelector<HTMLElement>('.qm__content [data-qm-primary]:not([disabled])')
  const fallback = root.querySelector<HTMLElement>(`[data-qm-tab="${section}"]`)
  ;(primary ?? fallback)?.focus({ preventScroll: true })
}

/**
 * Quick Menu : panneau flottant en bas de l'écran, au-dessus du jeu (ou du
 * Hub). Contenu de sa propre fenêtre (`quick-menu`), ouverte et fermée par
 * le backend ; il partage la bibliothèque, les réglages et les services du
 * Hub.
 */
export function QuickMenu() {
  useInputModeTracking()
  const input = useInputState()
  const preferences = usePreferences()
  const profile = useProfile()
  const appearance = shellAppearance(preferences)
  const rootRef = useRef<HTMLDivElement>(null)

  // Hors application (démo), le menu est visible d'emblée.
  const [visible, setVisible] = useState(!isDesktop)
  const [opened, setOpened] = useState<QuickMenuOpened | null>(null)
  const [openCount, setOpenCount] = useState(0)
  // Démo : `?quick-menu&section=music` ouvre directement une section.
  const [section, setSection] = useState<QuickMenuSection>(() => {
    const asked = new URLSearchParams(window.location.search).get('section')
    return QUICK_MENU_SECTIONS.find((item) => item.id === asked)?.id ?? 'game'
  })
  const [games, setGames] = useState<Game[]>([])
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)
  const [notice, setNotice] = useState<{ text: string; id: number } | null>(null)
  const [padKind, setPadKind] = useState<PadKind | null>(null)
  const [time, setTime] = useState(clock)
  const [badges, setBadges] = useState<Partial<Record<QuickMenuSection, number>>>({})
  // Amis connectés (présence en direct) : le nombre à côté de l'icône Amis.
  const friends = useFriends()
  const onlineFriends = friends.userId ? friends.friends.filter((friend) => friend.status !== 'offline').length : 0

  const context = usePolling(() => quickMenuService.context(), 2000, visible)
  const refreshContext = context.refresh

  const loadShared = useCallback(() => {
    void reloadSettings()
    void libraryService.getGames().then(setGames, () => {})
    void Promise.all([
      systemService.notifications().catch(() => []),
      updateService.states().catch(() => []),
      socialService.snapshot().catch(() => null),
    ]).then(([notifications, updates, social]) =>
      setBadges({
        profile: notifications.filter((item) => !item.read).length,
        // Demandes reçues + conversations non lues.
        social: social ? social.invitations.length + social.conversations.filter((message) => !message.read).length : 0,
        downloads: updates.filter((info) => ['available', 'downloading', 'installing', 'pending'].includes(info.status)).length,
      }),
    )
  }, [])

  // Ouverture / fermeture pilotées par le backend.
  useEffect(() => {
    const stopOpened = quickMenuService.onOpened((payload) => {
      setOpened(payload)
      setSection(payload.section)
      setConfirmation(null)
      setNotice(null)
      setOpenCount((count) => count + 1)
      setVisible(true)
      setTime(clock())
      loadShared()
      void refreshContext()
    })
    const stopClosing = quickMenuService.onClosing(() => {
      setVisible(false)
      setConfirmation(null)
    })
    // Démo : données chargées tout de suite.
    if (!isDesktop) loadShared()
    return () => {
      void stopOpened.then((stop) => stop())
      void stopClosing.then((stop) => stop())
    }
  }, [loadShared, refreshContext])

  // Focus sur l'action principale à chaque ouverture (après le rendu).
  useEffect(() => {
    if (!visible) return
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => focusEntry(rootRef.current, section))
    })
    return () => cancelAnimationFrame(frame)
    // Seulement à l'ouverture : la section suit ensuite le focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, openCount])

  useEffect(() => {
    if (!visible) return
    const timer = window.setInterval(() => setTime(clock()), 10000)
    return () => window.clearInterval(timer)
  }, [visible])

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(null), 4500)
    return () => window.clearTimeout(timer)
  }, [notice])

  // Section mémorisée (côté backend : aucune écriture des préférences du Hub).
  const saveTimer = useRef(0)
  const selectSection = useCallback((next: QuickMenuSection) => {
    setSection(next)
    window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => void quickMenuService.setSection(next).catch(() => {}), 400)
  }, [])

  const switchSection = useCallback(
    (offset: -1 | 1) => {
      const index = QUICK_MENU_SECTIONS.findIndex((item) => item.id === section)
      const next = QUICK_MENU_SECTIONS[(index + offset + QUICK_MENU_SECTIONS.length) % QUICK_MENU_SECTIONS.length].id
      selectSection(next)
      requestAnimationFrame(() => requestAnimationFrame(() => focusEntry(rootRef.current, next)))
    },
    [section, selectSection],
  )

  const close = useCallback(() => {
    if (!isDesktop) return
    void quickMenuService.close()
  }, [])

  const onBack = useCallback(() => {
    const root = rootRef.current
    const active = document.activeElement
    // Dans une section : retour à son icône ; sur les icônes : fermeture.
    if (root && active instanceof HTMLElement && root.querySelector('.qm__content')?.contains(active)) {
      root.querySelector<HTMLElement>(`[data-qm-tab="${section}"]`)?.focus()
      return
    }
    close()
  }, [close, section])

  useQuickMenuNav(rootRef, visible, {
    onBack,
    onSwitchSection: switchSection,
    onNorth: () => void quickMenuService.mediaControl('toggle').catch(() => {}),
    onPadKind: (kind) => setPadKind(kind),
  })

  const notify = useCallback((text: string) => setNotice({ text, id: Date.now() }), [])
  const sectionProps: SectionProps = {
    active: visible,
    games,
    context: context.data,
    refreshContext: () => void refreshContext(),
    confirm: setConfirmation,
    notify,
  }
  const Section = SECTION_COMPONENTS[section]
  const label = QUICK_MENU_SECTIONS.find((item) => item.id === section)?.label
  const kind: PadKind =
    preferences.padGlyphs !== 'auto' ? preferences.padGlyphs : padKind ?? (input.connected ? input.kind : 'xbox')
  const hints = useMemo(
    () => [
      { buttons: ['south' as const], label: 'Valider' },
      { buttons: ['east' as const], label: 'Retour' },
      { buttons: ['lb' as const, 'rb' as const], label: 'Sections' },
      { buttons: ['north' as const], label: 'Lecture / pause' },
    ],
    [],
  )

  return (
    <div
      ref={rootRef}
      className={`qm ${visible ? 'is-open' : 'is-closed'}`}
      data-input={input.input}
      {...appearance.attributes}
      style={appearance.style}
    >
      <div className="qm__scrim" onPointerDown={close} />

      <div className="qm__panel" role="dialog" aria-modal="true" aria-label="Menu rapide">
        <div className="qm__sheet">
          <div className="qm__content" key={`${section}-${openCount}`}>
            <Section {...sectionProps} />
          </div>
        </div>

        <div className="qm-dock">
          <header className="qm-dock__top">
            <h1 className="qm-dock__title">{label}</h1>
            <div className="qm__status">
              {opened?.exclusiveFullscreen && <span className="qm-pill qm-pill--warning">Plein écran exclusif</span>}
              {!isDesktop && <span className="qm-pill">Mode démo</span>}
              <time>{time}</time>
            </div>
          </header>
          <QuickMenuNavigation
            section={section}
            onSelect={selectSection}
            badges={{ ...badges, social: onlineFriends }}
            // Demandes reçues ou messages non lus : point d'alerte sur l'icône Amis.
            alerts={{ social: (badges.social ?? 0) > 0 }}
            avatar={<Avatar profile={profile} size="small" />}
          />
        </div>
      </div>

      {notice && (
        <div key={notice.id} className="qm-toast" role="status">
          {notice.text}
        </div>
      )}
      {input.input === 'pad' && visible && <HintBar hints={hints} kind={kind} />}
      {confirmation && <ConfirmDialog confirmation={confirmation} onClose={() => setConfirmation(null)} />}
    </div>
  )
}
