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
import { VirtualKeyboard, type KeyboardHandle } from '../VirtualKeyboard'
import type { KeyboardTarget } from '../../lib/textFields'
import { QuickMenuDownloads } from './QuickMenuDownloads'
import { QuickMenuGame } from './QuickMenuGame'
import { QuickMenuMusic } from './QuickMenuMusic'
import { QuickMenuNavigation } from './QuickMenuNavigation'
import { QuickMenuPerf } from './QuickMenuPerf'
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
  perf: QuickMenuPerf,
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

  // Clavier virtuel : champ en cours de saisie à la manette (message, recherche…).
  const [keyboardTarget, setKeyboardTarget] = useState<KeyboardTarget | null>(null)
  const keyboard = useRef<KeyboardHandle>(null)
  const closeKeyboard = useCallback(
    (submit: boolean) => {
      const target = keyboardTarget
      setKeyboardTarget(null)
      if (!target?.isConnected) return
      target.focus({ preventScroll: true })
      if (!submit) return
      // « OK » envoie : formulaire du champ (message), sinon Entrée dans le champ.
      if (target.form) target.form.requestSubmit()
      else target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    },
    [keyboardTarget],
  )
  // Menu refermé : le clavier aussi.
  useEffect(() => {
    if (!visible) setKeyboardTarget(null)
  }, [visible])
  // Ouverture : la manette est tout de suite sur une touche.
  useEffect(() => {
    if (!keyboardTarget) return
    const frame = requestAnimationFrame(() => {
      const root = rootRef.current?.querySelector('.vkeyboard')
      const key = root?.querySelector<HTMLElement>('.vkey[data-key="a"]') ?? root?.querySelector<HTMLElement>('.vkey')
      key?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [keyboardTarget])

  const close = useCallback(() => {
    if (!isDesktop) return
    void quickMenuService.close()
  }, [])

  const onBack = useCallback(() => {
    if (keyboardTarget) {
      closeKeyboard(false)
      return
    }
    const root = rootRef.current
    const active = document.activeElement
    // Dans une section : retour à son icône ; sur les icônes : fermeture.
    if (root && active instanceof HTMLElement && root.querySelector('.qm__content')?.contains(active)) {
      root.querySelector<HTMLElement>(`[data-qm-tab="${section}"]`)?.focus()
      return
    }
    close()
  }, [close, section, keyboardTarget, closeKeyboard])

  // Musique à la manette, depuis n'importe quelle section.
  const changeTrack = useCallback((offset: -1 | 1) => {
    void quickMenuService
      .mediaControl(offset > 0 ? 'next' : 'previous')
      .then((accepted) => setNotice({ text: accepted ? (offset > 0 ? 'Morceau suivant' : 'Morceau précédent') : 'Aucune musique à piloter', id: Date.now() }))
      .catch(() => setNotice({ text: 'Aucune musique à piloter', id: Date.now() }))
  }, [])
  // Volume du lecteur (Spotify…) dans le mélangeur, sinon volume général.
  // Le niveau lu est gardé un instant : le stick tenu enchaîne les pas.
  const volumeCache = useRef<{ target: 'player' | 'master'; appId: string | null; name: string; level: number; at: number } | null>(null)
  const nudgeVolume = useCallback(async (step: 1 | -1) => {
    let current = volumeCache.current
    if (!current || Date.now() - current.at > 1500) {
      const media = await quickMenuService.media().catch(() => null)
      const audio = await quickMenuService.audio(null, media?.appId ?? null).catch(() => null)
      const level = audio?.player ?? audio?.master
      if (!level) {
        setNotice({ text: 'Volume indisponible', id: Date.now() })
        return
      }
      current = {
        target: audio?.player ? 'player' : 'master',
        appId: media?.appId ?? null,
        name: audio?.player && media ? media.player : 'Volume général',
        level: level.volume,
        at: Date.now(),
      }
    }
    const level = Math.min(1, Math.max(0, Math.round((current.level + step * 0.05) * 100) / 100))
    volumeCache.current = { ...current, level, at: Date.now() }
    setNotice({ text: `${current.name} : ${Math.round(level * 100)} %`, id: Date.now() })
    await quickMenuService.setVolume(current.target, { volume: level, muted: false }, { player: current.appId }).catch(() => {})
  }, [])

  useQuickMenuNav(rootRef, visible, {
    onBack,
    onSwitchSection: switchSection,
    onNorth: () => void quickMenuService.mediaControl('toggle').catch(() => {}),
    onTrack: changeTrack,
    onVolume: (step) => void nudgeVolume(step),
    onPadKind: (kind) => setPadKind(kind),
    onTextField: setKeyboardTarget,
    onPadButton: (button) => {
      const handle = keyboard.current
      if (!keyboardTarget || !handle) return false
      const actions: Record<string, () => void> = {
        west: handle.backspace,
        north: handle.space,
        lb: () => handle.moveCaret(-1),
        rb: () => handle.moveCaret(1),
        start: handle.submit,
        select: handle.toggleShift,
      }
      const action = actions[button]
      action?.()
      return !!action
    },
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
  const keyboardHints = useMemo(
    () => [
      { buttons: ['south' as const], label: 'Touche' },
      { buttons: ['west' as const], label: 'Effacer' },
      { buttons: ['north' as const], label: 'Espace' },
      { buttons: ['lb' as const, 'rb' as const], label: 'Curseur' },
      { buttons: ['select' as const], label: 'Majuscule' },
      { buttons: ['start' as const], label: 'Envoyer' },
      { buttons: ['east' as const], label: 'Fermer' },
    ],
    [],
  )
  const hints = useMemo(
    () => [
      { buttons: ['south' as const], label: 'Valider' },
      { buttons: ['east' as const], label: 'Retour' },
      { buttons: ['lb' as const, 'rb' as const], label: 'Sections' },
      { buttons: ['north' as const], label: 'Lecture / pause' },
      { buttons: ['lt' as const, 'rt' as const], label: 'Morceau' },
      { buttons: ['rs' as const], label: 'Volume musique' },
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
              {context.data?.gamePaused && <span className="qm-pill">Jeu en pause</span>}
              {context.data?.pauseNote === 'anti_cheat' && (
                <span className="qm-pill qm-pill--warning" title="Un anti-triche tourne : suspendre le jeu pourrait vous exclure de la partie.">
                  Jeu non suspendu (anti-triche)
                </span>
              )}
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
      {input.input === 'pad' && visible && <HintBar hints={keyboardTarget ? keyboardHints : hints} kind={kind} />}
      {confirmation && <ConfirmDialog confirmation={confirmation} onClose={() => setConfirmation(null)} />}
      {keyboardTarget && (
        <VirtualKeyboard ref={keyboard} target={keyboardTarget} onClose={closeKeyboard} container={rootRef.current} />
      )}
    </div>
  )
}
