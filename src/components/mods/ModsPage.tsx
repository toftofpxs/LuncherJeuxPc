import { useCallback, useEffect, useMemo, useState } from 'react'
import { useModTools } from '../../hooks/useModTools'
import { formatBytes, formatDate } from '../../lib/gamePresentation'
import { isDesktop } from '../../services/libraryService'
import {
  MOD_TOOL_ORDER,
  modsService,
  type AcContent,
  type AcItem,
  type BeamContent,
  type FiveMInfo,
  type ModTool,
  type ModToolId,
} from '../../services/modsService'
import { updatePreferences, usePreferences } from '../../settings/store'
import type { Game } from '../../types/game'
import { ConfirmDialog, type Confirmation } from '../ConfirmDialog'
import { Button, SettingRow, Toggle } from '../Controls'
import { FolderIcon } from '../Icons'
import '../perf/perf.css'
import './mods.css'

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error))

type Props = {
  games: Game[]
  tool: ModToolId
  onToolChange: (tool: ModToolId) => void
  onNotice: (message: string) => void
  onOpenGame: (id: string) => void
}


/* ------------------------------------------------------------------ */
/* En-tête commun à chaque outil                                        */
/* ------------------------------------------------------------------ */

function ToolHeader({ tool, games, onNotice, onOpenGame }: { tool: ModTool; games: Game[]; onNotice: (m: string) => void; onOpenGame: (id: string) => void }) {
  const preferences = usePreferences()
  const game = games.find((item) => item.id === tool.gameId)
  const via = !!tool.gameId && preferences.launchVia[tool.gameId] === tool.id
  const run = (action: Promise<unknown>) => void action.catch((e) => onNotice(errorMessage(e)))

  return (
    <section className="perf-card mods-tool">
      <div className="mods-tool__head">
        <div>
          <h2 className="center__title">{tool.name}</h2>
          <p className="is-muted">{tool.description}</p>
        </div>
        <div className="mods-tool__actions">
          <Button variant="primary" disabled={!tool.installed} onClick={() => run(modsService.launch(tool.id))}>
            Ouvrir {tool.name}
          </Button>
          {(tool.modsDir || tool.gameDir) && (
            <Button onClick={() => run(modsService.openFolder(tool.id))}>
              <FolderIcon /> Dossier
            </Button>
          )}
        </div>
      </div>
      <dl className="facts facts--inline mods-tool__facts">
        <div className="facts__row">
          <dt>Programme</dt>
          <dd className={tool.installed ? '' : 'is-muted'}>{tool.exe ?? 'Non installé sur ce PC'}</dd>
        </div>
        <div className="facts__row">
          <dt>Jeu</dt>
          <dd>
            {game ? (
              <button type="button" className="link-button" onClick={() => onOpenGame(game.id)}>
                {game.title}
              </button>
            ) : (
              <span className="is-muted">{tool.gameName} {tool.gameDir ? `(${tool.gameDir}, hors bibliothèque)` : '(introuvable)'}</span>
            )}
          </dd>
        </div>
      </dl>
      {tool.gameId && tool.installed && (
        <SettingRow
          label={`Lancer ${game?.title ?? tool.gameName} avec ${tool.name}`}
          description={`Le bouton « Jouer » du Hub ouvre ${tool.name} au lieu de lancer le jeu directement. Le temps de jeu et l’analyse des performances continuent de fonctionner.`}
        >
          <Toggle
            label={`Lancer avec ${tool.name}`}
            checked={via}
            onChange={(checked) => {
              const next = { ...preferences.launchVia }
              if (checked) next[tool.gameId!] = tool.id
              else delete next[tool.gameId!]
              updatePreferences({ launchVia: next })
            }}
          />
        </SettingRow>
      )}
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* Content Manager : contenu d'Assetto Corsa                            */
/* ------------------------------------------------------------------ */

type AcFilter = 'all' | 'mods' | 'official'

function AssettoContent({ onNotice }: { onNotice: (m: string) => void }) {
  const [content, setContent] = useState<AcContent | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [kind, setKind] = useState<'cars' | 'tracks'>('cars')
  const [filter, setFilter] = useState<AcFilter>('mods')
  const [query, setQuery] = useState('')

  const load = useCallback(() => {
    setError(null)
    modsService.assetto().then(setContent).catch((e) => setError(errorMessage(e)))
  }, [])
  useEffect(() => {
    void Promise.resolve().then(load)
  }, [load])

  const items = useMemo(() => {
    const list = content?.[kind] ?? []
    const needle = query.trim().toLowerCase()
    return list.filter(
      (item) =>
        (filter === 'all' || (filter === 'mods') !== item.official) &&
        (!needle || [item.name, item.id, item.detail, item.author].some((v) => v?.toLowerCase().includes(needle))),
    )
  }, [content, kind, filter, query])

  if (error) return <p className="settings__note is-error">{error}</p>
  if (!content) return <p className="is-muted">Lecture du contenu d’Assetto Corsa…</p>

  const count = (list: AcItem[]) => [list.length, list.filter((item) => !item.official).length]
  const [cars, carMods] = count(content.cars)
  const [tracks, trackMods] = count(content.tracks)

  return (
    <section className="perf-card">
      <h3 className="center__subtitle">Contenu installé</h3>
      <div className="perf-tiles">
        <div className="perf-tile">
          <span className="perf-tile__value">{cars}</span>
          <span className="perf-tile__label">Voitures</span>
          <span className="perf-tile__hint">dont {carMods} mods</span>
        </div>
        <div className="perf-tile">
          <span className="perf-tile__value">{tracks}</span>
          <span className="perf-tile__label">Circuits</span>
          <span className="perf-tile__hint">dont {trackMods} mods</span>
        </div>
      </div>
      <div className="mods-toolbar">
        <div className="perf-filter" role="radiogroup" aria-label="Type de contenu">
          {(
            [
              ['cars', 'Voitures'],
              ['tracks', 'Circuits'],
            ] as const
          ).map(([value, label]) => (
            <button key={value} type="button" role="radio" aria-checked={kind === value} className={`pill ${kind === value ? 'is-selected' : ''}`} onClick={() => setKind(value)}>
              {label}
            </button>
          ))}
          <span className="mods-toolbar__divider" aria-hidden="true" />
          {(
            [
              ['mods', 'Mods'],
              ['official', 'Officiels'],
              ['all', 'Tout'],
            ] as const
          ).map(([value, label]) => (
            <button key={value} type="button" role="radio" aria-checked={filter === value} className={`pill ${filter === value ? 'is-selected' : ''}`} onClick={() => setFilter(value)}>
              {label}
            </button>
          ))}
        </div>
        <input
          className="mods-search"
          type="search"
          placeholder={kind === 'cars' ? 'Rechercher une voiture, une marque, un auteur' : 'Rechercher un circuit, un pays, un auteur'}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      {items.length === 0 ? (
        <p className="is-muted">Aucun élément ne correspond.</p>
      ) : (
        <ul className="sizes mods-list">
          {items.map((item) => (
            <li key={item.id} className="sizes__row">
              <span className="sizes__title">
                {item.name}
                <small>
                  {[
                    item.detail,
                    item.official ? 'Kunos (officiel)' : item.author ? `par ${item.author}` : 'mod',
                    item.layouts > 1 && `${item.layouts} configurations`,
                    item.id,
                  ]
                    .filter(Boolean)
                    .join('  ·  ')}
                </small>
              </span>
              {!item.official && <span className="chip chip--light">Mod</span>}
              <button
                type="button"
                className="icon-button"
                aria-label={`Ouvrir le dossier de ${item.name}`}
                title="Ouvrir le dossier"
                onClick={() => void modsService.openFolder('content_manager', item.path).catch((e) => onNotice(errorMessage(e)))}
              >
                <FolderIcon />
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="settings__note">
        Installation, mise à jour et suppression des mods : dans Content Manager (glisser-déposer d’une archive,
        onglet Contenu). Le Hub affiche ce qui est installé et lance le jeu par Content Manager si vous l’activez
        ci-dessus.
      </p>
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* BeamMP : mods de BeamNG.drive                                        */
/* ------------------------------------------------------------------ */

const ORIGIN_LABELS = { manual: 'Installé à la main', repository: 'Dépôt officiel', multiplayer: 'Serveur BeamMP' }

function BeamContentPanel({ onNotice }: { onNotice: (m: string) => void }) {
  const [content, setContent] = useState<BeamContent | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(() => {
    modsService.beamng().then(setContent).catch((e) => setError(errorMessage(e)))
  }, [])
  useEffect(() => {
    void Promise.resolve().then(load)
  }, [load])

  if (error) return <p className="settings__note is-error">{error}</p>
  if (!content) return <p className="is-muted">Lecture des mods de BeamNG.drive…</p>

  const own = content.mods.filter((mod) => mod.origin !== 'multiplayer')
  const server = content.mods.filter((mod) => mod.origin === 'multiplayer')

  const toggle = async (key: string, active: boolean) => {
    setBusy(key)
    try {
      setContent(await modsService.setBeamActive(key, active))
      onNotice(active ? 'Mod activé : il sera chargé au prochain lancement.' : 'Mod désactivé au prochain lancement.')
    } catch (e) {
      onNotice(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  return (
    <section className="perf-card">
      <h3 className="center__subtitle">Mods de BeamNG.drive · {own.length}</h3>
      {content.gameRunning && (
        <p className="settings__note perf__notice">BeamNG.drive est ouvert : fermez-le pour activer ou désactiver des mods.</p>
      )}
      {own.length === 0 ? (
        <p className="is-muted">
          Aucun mod installé hors BeamMP. Placez une archive .zip dans le dossier des mods, ou utilisez le dépôt
          dans le jeu : elle apparaîtra ici après le prochain lancement de BeamNG.drive.
        </p>
      ) : (
        <ul className="sizes mods-list">
          {own.map((mod) => (
            <li key={mod.key} className="sizes__row">
              <span className="sizes__title">
                {mod.name}
                <small>
                  {[ORIGIN_LABELS[mod.origin], mod.kind !== 'unknown' && mod.kind, mod.size > 0 && formatBytes(mod.size), mod.addedAt && `ajouté le ${formatDate(mod.addedAt)}`]
                    .filter(Boolean)
                    .join('  ·  ')}
                </small>
              </span>
              <Toggle label={`Activer ${mod.name}`} checked={mod.active} onChange={(checked) => !busy && !content.gameRunning && void toggle(mod.key, checked)} />
            </li>
          ))}
        </ul>
      )}
      <h3 className="center__subtitle mods-subtitle">Multijoueur BeamMP</h3>
      <p className="is-muted">
        {server.length > 0 ? `${server.map((mod) => mod.name).join(', ')} : chargé par BeamMP au lancement. ` : ''}
        {content.beammpCache} mod{content.beammpCache > 1 ? 's' : ''} de serveurs en cache (téléchargés par BeamMP en
        rejoignant un serveur, gérés par lui). Pour jouer en ligne : « Ouvrir BeamMP », puis choisissez un serveur.
      </p>
      <p className="settings__note">
        L’activation est enregistrée dans le fichier de mods du jeu (une copie est gardée à côté) et prise en compte
        au prochain lancement de BeamNG.drive.
      </p>
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* FiveM                                                               */
/* ------------------------------------------------------------------ */

function FiveMPanel({ onNotice, confirm }: { onNotice: (m: string) => void; confirm: (c: Confirmation) => void }) {
  const preferences = usePreferences()
  const [info, setInfo] = useState<FiveMInfo | null>(null)
  const [name, setName] = useState('')
  const [address, setAddress] = useState('')
  const load = useCallback(() => {
    modsService.fivem().then(setInfo).catch((e) => onNotice(errorMessage(e)))
  }, [onNotice])
  useEffect(() => {
    void Promise.resolve().then(load)
  }, [load])

  const servers = preferences.fivemServers
  const connect = (target: string) =>
    void modsService
      .fivemConnect(target)
      .then(() => onNotice('FiveM démarre et rejoint le serveur.'))
      .catch((e) => onNotice(errorMessage(e)))
  const add = () => {
    const trimmed = address.trim()
    if (!trimmed) return
    updatePreferences({ fivemServers: [...servers.filter((s) => s.address !== trimmed), { name: name.trim() || trimmed, address: trimmed }] })
    setName('')
    setAddress('')
  }

  return (
    <>
      <section className="perf-card">
        <h3 className="center__subtitle">Serveurs</h3>
        {servers.length === 0 ? (
          <p className="is-muted">Enregistrez vos serveurs pour les rejoindre en un clic, sans passer par la liste de FiveM.</p>
        ) : (
          <ul className="sizes mods-list">
            {servers.map((server) => (
              <li key={server.address} className="sizes__row">
                <span className="sizes__title">
                  {server.name}
                  <small>{server.address}</small>
                </span>
                <Button variant="primary" onClick={() => connect(server.address)}>
                  Rejoindre
                </Button>
                <Button onClick={() => updatePreferences({ fivemServers: servers.filter((s) => s.address !== server.address) })}>Retirer</Button>
              </li>
            ))}
          </ul>
        )}
        <form
          className="mods-form"
          onSubmit={(event) => {
            event.preventDefault()
            add()
          }}
        >
          <input type="text" placeholder="Nom (facultatif)" value={name} onChange={(e) => setName(e.target.value)} />
          <input type="text" placeholder="Adresse : 51.75.12.3:30120 ou cfx.re/join/abc123" value={address} onChange={(e) => setAddress(e.target.value)} />
          <button type="submit" className="button button--secondary" disabled={!address.trim()}>
            Enregistrer
          </button>
          <button type="button" className="button button--secondary" disabled={!address.trim()} onClick={() => connect(address.trim())}>
            Rejoindre directement
          </button>
        </form>
      </section>

      <section className="perf-card">
        <h3 className="center__subtitle">Installation et dépannage</h3>
        <dl className="facts facts--inline mods-tool__facts">
          <div className="facts__row">
            <dt>GTA V utilisé</dt>
            <dd className={info?.gameDirFound ? '' : 'is-muted'}>
              {info?.gameDir ?? 'Non configuré'} {info && !info.gameDirFound && info.gameDir && '(dossier introuvable)'}
            </dd>
          </div>
          <div className="facts__row">
            <dt>Version du jeu</dt>
            <dd className={info?.gameBuild ? '' : 'is-muted'}>{info?.gameBuild ? `build ${info.gameBuild}` : 'Non communiquée'}</dd>
          </div>
        </dl>
        <SettingRow
          label="Vider le cache de FiveM"
          description="Supprime les fichiers téléchargés depuis les serveurs (ils sont retéléchargés au besoin). Remède courant aux plantages ou chargements bloqués. FiveM doit être fermé."
        >
          <Button
            variant="danger"
            disabled={info?.running}
            onClick={() =>
              confirm({
                title: 'Vider le cache de FiveM ?',
                message: 'Les dossiers cache, server-cache et server-cache-priv de FiveM seront supprimés. La prochaine connexion à un serveur sera plus longue, le temps de retélécharger ses fichiers.',
                confirmLabel: 'Vider',
                action: () =>
                  modsService
                    .fivemClearCache()
                    .then(() => onNotice('Cache de FiveM vidé.'))
                    .catch((e) => onNotice(errorMessage(e))),
              })
            }
          >
            {info?.running ? 'FiveM est ouvert' : 'Vider'}
          </Button>
        </SettingRow>
        <p className="settings__note">
          FiveM fonctionne avec la version Legacy de GTA V. Les ressources des serveurs sont gérées par FiveM ; le Hub
          ne modifie aucun fichier du jeu.
        </p>
      </section>
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export function ModsPage({ games, tool: toolId, onToolChange, onNotice, onOpenGame }: Props) {
  const { tools } = useModTools()
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)
  const list = MOD_TOOL_ORDER.map((id) => tools?.find((item) => item.id === id)).filter((item): item is ModTool => !!item)
  const tool = list.find((item) => item.id === toolId)

  return (
    <div className="page perf mods">
      <header className="perf__head">
        <h1 className="page__title">Mods et outils</h1>
      </header>
      <nav className="perf__nav updates__filters" aria-label="Outils" data-hscroll="">
        {MOD_TOOL_ORDER.map((id) => {
          const item = list.find((entry) => entry.id === id)
          return (
            <button
              key={id}
              type="button"
              className={`tab ${id === toolId ? 'is-active' : ''}`}
              aria-current={id === toolId ? 'true' : undefined}
              onClick={() => onToolChange(id)}
            >
              {item?.name ?? id}
              {item && !item.installed && <span className="is-muted"> · absent</span>}
            </button>
          )
        })}
      </nav>
      <div className="perf__body" key={toolId}>
        {!isDesktop ? (
          <p className="settings__note perf__notice">Mode démo : la gestion des mods demande l’application de bureau.</p>
        ) : !tools ? (
          <p className="is-muted">Recherche des outils installés…</p>
        ) : !tool ? null : (
          <>
            <ToolHeader tool={tool} games={games} onNotice={onNotice} onOpenGame={onOpenGame} />
            {!tool.installed ? (
              <p className="settings__note perf__notice">
                {tool.name} n’a pas été trouvé sur ce PC. Une fois installé depuis son site officiel, il apparaîtra ici
                automatiquement.
              </p>
            ) : tool.id === 'content_manager' ? (
              <AssettoContent onNotice={onNotice} />
            ) : tool.id === 'beammp' ? (
              <BeamContentPanel onNotice={onNotice} />
            ) : (
              <FiveMPanel onNotice={onNotice} confirm={setConfirmation} />
            )}
          </>
        )}
      </div>
      {confirmation && <ConfirmDialog confirmation={confirmation} onClose={() => setConfirmation(null)} />}
    </div>
  )
}
