import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useControllerLive, useControllerStatus } from '../../hooks/useController'
import { changeCount, defaultSettings, GLOBAL_PROFILE_ID, isNeutral, sortProfiles } from '../../lib/controller/pad'
import { controllerService } from '../../services/controllerService'
import type { ControllerProfile, DeviceInfo, EngineConfig, Family, PadSettings } from '../../types/controller'
import type { Game } from '../../types/game'
import type { Confirmation } from '../ConfirmDialog'
import { Button } from '../Controls'
import { StickPanel, TriggerPanel } from './AnalogPanels'
import { EngineSettings } from './EngineSettings'
import { ProfileLibrary } from './ProfileLibrary'
import { RemapPanel } from './RemapPanel'
import { TestPanel } from './TestPanel'
import './controller.css'

const TABS = [
  { id: 'test', label: 'Test' },
  { id: 'buttons', label: 'Boutons' },
  { id: 'sticks', label: 'Sticks' },
  { id: 'triggers', label: 'Gâchettes' },
  { id: 'profiles', label: 'Profils' },
  { id: 'settings', label: 'Réglages' },
] as const
type Tab = (typeof TABS)[number]['id']

/** Délai avant l'enregistrement automatique d'une modification. */
const SAVE_DELAY = 450
const HISTORY_LIMIT = 50

const CONNECTION_LABELS: Record<DeviceInfo['connection'], string | null> = {
  usb: 'USB',
  bluetooth: 'Bluetooth',
  wireless: 'Sans fil',
  unknown: null,
}

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error))

function battery(device: DeviceInfo): string | null {
  if (device.batteryPercent !== null) return `${device.batteryPercent} %${device.charging ? ' · en charge' : ''}`
  if (device.batteryLevel) return `Batterie : ${device.batteryLevel}`
  return null
}

function DeviceIcon({ kind }: { kind: DeviceInfo['kind'] | null }) {
  return (
    <svg className={`pad-device__icon pad-device__icon--${kind ?? 'none'}`} viewBox="0 0 48 32" aria-hidden="true">
      <path d="M14 4h20c6 0 9 3 11 10 2 8 2 14-2 15-3 1-5-2-8-6H13c-3 4-5 7-8 6-4-1-4-7-2-15C5 7 8 4 14 4Z" />
      <circle cx="14" cy="14" r="3" />
      <circle cx="34" cy="12" r="1.6" />
      <circle cx="37.5" cy="15.5" r="1.6" />
    </svg>
  )
}

type Props = {
  games: Game[]
  confirm: (confirmation: Confirmation) => void
  onNotice: (message: string) => void
}

export function ControllerCenter({ games, confirm, onNotice }: Props) {
  const [tab, setTab] = useState<Tab>('test')
  const [profiles, setProfiles] = useState<ControllerProfile[]>([])
  const [config, setConfig] = useState<EngineConfig | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState<PadSettings>(defaultSettings)
  const [history, setHistory] = useState<PadSettings[]>([])
  const [saving, setSaving] = useState<'idle' | 'pending' | 'saved'>('idle')
  /** Incrémenté quand la bibliothèque recharge les profils : le brouillon
   * reprend alors la version enregistrée (réinitialisation, import…). */
  const [synced, setSynced] = useState(0)
  const saveTimer = useRef<number | undefined>(undefined)
  const { status } = useControllerStatus()
  const live = useControllerLive(true)

  const reload = useCallback(
    (select?: string) =>
      controllerService
        .profiles()
        .then((list) => {
          setProfiles(list)
          setSynced((value) => value + 1)
          if (select && list.some((p) => p.id === select)) setEditingId(select)
          else setEditingId((current) => (current && list.some((p) => p.id === current) ? current : GLOBAL_PROFILE_ID))
        })
        .catch((error) => onNotice(errorMessage(error))),
    [onNotice],
  )

  // Ouverture : on modifie le profil appliqué en ce moment (sinon le global).
  useEffect(() => {
    controllerService
      .status()
      .then((current) => reload(current.engine.profileId ?? undefined))
      .catch(() => reload())
    controllerService.config().then(setConfig).catch((error) => onNotice(errorMessage(error)))
  }, [reload, onNotice])

  const editing = profiles.find((profile) => profile.id === editingId) ?? null

  // Changement de profil modifié, ou profils rechargés : brouillon repris,
  // historique vidé (état dérivé, recalculé pendant le rendu). Un
  // enregistrement automatique ne recharge rien.
  const draftKey = editing ? `${editing.id}:${synced}` : ''
  const [loadedKey, setLoadedKey] = useState('')
  if (editing && draftKey !== loadedKey) {
    setLoadedKey(draftKey)
    setDraft(editing.settings)
    setHistory([])
  }

  // Aperçu en direct du profil modifié, effacé en quittant la page.
  useEffect(() => {
    void controllerService.setPreview(draft).catch(() => undefined)
  }, [draft])
  useEffect(() => () => void controllerService.setPreview(null).catch(() => undefined), [])

  const persist = useCallback(
    (settings: PadSettings, profile: ControllerProfile) => {
      window.clearTimeout(saveTimer.current)
      setSaving('pending')
      saveTimer.current = window.setTimeout(() => {
        controllerService
          .saveProfile({ ...profile, settings })
          .then((saved) => {
            setProfiles((list) => list.map((item) => (item.id === saved.id ? saved : item)))
            setSaving('saved')
          })
          .catch((error) => {
            setSaving('idle')
            onNotice(errorMessage(error))
          })
      }, SAVE_DELAY)
    },
    [onNotice],
  )
  useEffect(() => () => window.clearTimeout(saveTimer.current), [])

  const change = useCallback(
    (next: PadSettings) => {
      if (!editing) return
      setHistory((list) => [...list.slice(-(HISTORY_LIMIT - 1)), draft])
      setDraft(next)
      persist(next, editing)
    },
    [draft, editing, persist],
  )

  const undo = () => {
    if (!editing || history.length === 0) return
    const previous = history[history.length - 1]
    setHistory((list) => list.slice(0, -1))
    setDraft(previous)
    persist(previous, editing)
  }

  // Ctrl+Z : annuler la dernière modification (hors champs de saisie).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'z') return
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return
      event.preventDefault()
      undo()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const saveConfig = (next: EngineConfig) => {
    setConfig(next)
    controllerService.setConfig(next).catch((error) => onNotice(errorMessage(error)))
  }

  const devices: DeviceInfo[] = useMemo(() => {
    const list = status?.devices ?? []
    return live.generic && !list.length ? [live.generic] : list
  }, [status, live.generic])
  const device = devices.find((item) => item.id === live.deviceId) ?? devices.find((item) => item.active) ?? devices[0] ?? null
  const remappable = !!device && device.model !== 'web'
  // Symboles affichés : ceux de la manette branchée, sinon ceux du profil.
  const family: Family =
    device?.kind === 'playstation' || (!device && editing?.family === 'playstation') ? 'playstation' : 'xbox'
  const engine = status?.engine
  const sorted = sortProfiles(profiles)
  const gameTitle = (id: string | null) => games.find((game) => game.id === id)?.title ?? null

  // Ligne d'état : ce qui se passe réellement dans les jeux.
  const engineLine = (() => {
    if (!controllerService.native) return { tone: 'off', text: 'Mode démo : rien n’est appliqué aux jeux.' }
    if (!config?.enabled) return { tone: 'off', text: 'Remapping en jeu désactivé : vos profils sont enregistrés mais pas appliqués.' }
    if (!status?.drivers.vigem) return { tone: 'warn', text: 'Pilote ViGEmBus absent : impossible d’appliquer les profils en jeu (voir Réglages).' }
    if (engine?.error) return { tone: 'warn', text: engine.error }
    if (!device) return { tone: 'off', text: 'En attente d’une manette.' }
    if (!remappable) return { tone: 'off', text: 'Cette manette ne peut pas être réaffectée (test seulement).' }
    const where = engine?.gameTitle ? ` · ${engine.gameTitle}` : ''
    if (engine?.virtualActive) return { tone: 'live', text: `Appliqué en jeu : ${engine.profileName ?? 'profil'}${where}` }
    if (engine?.profileNeutral) return { tone: 'idle', text: `Profil « ${engine.profileName ?? ''} » neutre : la manette est transmise telle quelle${where}.` }
    return { tone: 'idle', text: 'Préparation de la manette virtuelle…' }
  })()

  const neutral = isNeutral(draft)
  const editingGame = gameTitle(editing?.gameId ?? null)

  return (
    <div className="pad-center">
      <header className="pad-center__head">
        <div className="pad-device">
          <DeviceIcon kind={device?.kind ?? null} />
          <div className="pad-device__text">
            <strong>{device ? device.name : 'Aucune manette'}</strong>
            <span className="pad-device__meta">
              {device ? (
                <>
                  <span className="pad-dot pad-dot--on" aria-hidden="true" />
                  Connectée
                  {CONNECTION_LABELS[device.connection] && <> · {CONNECTION_LABELS[device.connection]}</>}
                  {battery(device) && <> · {battery(device)}</>}
                  {device.model === 'web' && <> · test seulement</>}
                </>
              ) : (
                'Branchez-la en USB ou connectez-la en Bluetooth.'
              )}
            </span>
          </div>
          {devices.length > 1 && (
            <select
              className="field pad-device__switch"
              aria-label="Manette à configurer"
              value={device?.id ?? ''}
              onChange={(event) => void controllerService.pinDevice(event.target.value || null)}
            >
              {devices.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="pad-profile">
          <label className="pad-profile__label" htmlFor="pad-profile-select">
            Profil modifié
          </label>
          <div className="pad-profile__row">
            <select
              id="pad-profile-select"
              className="field"
              value={editingId ?? ''}
              onChange={(event) => setEditingId(event.target.value)}
            >
              {sorted.map((profile) => (
                <option key={profile.id} value={profile.id}>
                  {profile.favorite ? '★ ' : ''}
                  {profile.name}
                  {profile.gameId ? ` — ${gameTitle(profile.gameId) ?? 'jeu'}` : ''}
                </option>
              ))}
            </select>
            <Button onClick={undo} disabled={history.length === 0}>
              Annuler
            </Button>
            <Button
              variant="danger"
              disabled={neutral || !editing}
              onClick={() =>
                confirm({
                  title: `Réinitialiser « ${editing?.name ?? ''} » ?`,
                  message: 'Boutons, sticks et gâchettes reviendront aux réglages d’origine. « Annuler » permet de revenir en arrière.',
                  confirmLabel: 'Réinitialiser',
                  action: () => change(defaultSettings()),
                })
              }
            >
              Réinitialiser
            </Button>
          </div>
          <span className="pad-profile__meta" aria-live="polite">
            {editingGame ? `S’applique à ${editingGame}` : editing?.id === GLOBAL_PROFILE_ID ? 'S’applique partout par défaut' : 'Profil personnel'}
            {' · '}
            {neutral ? 'réglages d’origine' : `${changeCount(draft)} modification${changeCount(draft) > 1 ? 's' : ''}`}
            {saving === 'pending' ? ' · enregistrement…' : saving === 'saved' ? ' · enregistré' : ''}
          </span>
        </div>
      </header>

      <p className={`pad-engine pad-engine--${engineLine.tone}`} role="status">
        <span className="pad-dot" aria-hidden="true" />
        {engineLine.text}
        {!config?.enabled && controllerService.native && config && (
          <button type="button" className="pad-engine__action" onClick={() => saveConfig({ ...config, enabled: true })}>
            Activer
          </button>
        )}
      </p>

      <nav className="center__tabs pad-center__tabs" role="tablist" aria-label="Sections de la manette" data-hscroll="">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            className={`tab ${tab === item.id ? 'is-active' : ''}`}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </nav>

      <div className="pad-center__body" key={tab} role="tabpanel">
        {tab === 'test' && (
          <TestPanel
            live={live}
            family={family}
            settings={draft}
            connected={!!device}
            onApplyDeadzone={(stick, value) => change({ ...draft, [stick]: { ...draft[stick], innerDeadzone: value } })}
          />
        )}
        {tab === 'buttons' && <RemapPanel settings={draft} family={family} live={live} remappable={remappable || !device} onChange={change} />}
        {tab === 'sticks' && <StickPanel settings={draft} live={live} onChange={change} />}
        {tab === 'triggers' && <TriggerPanel settings={draft} family={family} live={live} onChange={change} />}
        {tab === 'profiles' && editingId && (
          <ProfileLibrary
            profiles={profiles}
            games={games}
            editingId={editingId}
            activeId={config?.enabled ? (engine?.profileId ?? null) : null}
            defaultId={config?.defaultProfileId ?? GLOBAL_PROFILE_ID}
            onEdit={(id) => {
              setEditingId(id)
              setTab('buttons')
            }}
            onSetDefault={(id) => config && saveConfig({ ...config, defaultProfileId: id })}
            onChanged={(select) => void reload(select)}
            confirm={confirm}
            onNotice={onNotice}
          />
        )}
        {tab === 'settings' && config && (
          <EngineSettings
            config={config}
            status={status}
            device={device}
            profiles={profiles}
            native={controllerService.native}
            onChange={saveConfig}
          />
        )}
      </div>
    </div>
  )
}
