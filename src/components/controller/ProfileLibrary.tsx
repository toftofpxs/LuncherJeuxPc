import { useMemo, useState } from 'react'
import {
  changeCount,
  defaultSettings,
  filterProfiles,
  GLOBAL_PROFILE_ID,
  sortProfiles,
  type LibraryFilter,
} from '../../lib/controller/pad'
import { controllerService } from '../../services/controllerService'
import type { ControllerProfile, Family } from '../../types/controller'
import type { Game } from '../../types/game'
import type { Confirmation } from '../ConfirmDialog'
import { Button, Segmented } from '../Controls'

const FAMILY_LABELS: Record<Family, string> = { any: 'Toutes manettes', xbox: 'Xbox', playstation: 'PlayStation' }

const FILTERS: { value: LibraryFilter; label: string }[] = [
  { value: 'all', label: 'Tous' },
  { value: 'personal', label: 'Personnels' },
  { value: 'games', label: 'Par jeu' },
  { value: 'xbox', label: 'Xbox' },
  { value: 'playstation', label: 'PlayStation' },
  { value: 'favorites', label: 'Favoris' },
]

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error))

type Props = {
  profiles: ControllerProfile[]
  games: Game[]
  editingId: string
  /** Profil appliqué en ce moment par le moteur. */
  activeId: string | null
  defaultId: string
  onEdit: (id: string) => void
  onSetDefault: (id: string) => void
  /** Après une création, modification ou suppression. */
  onChanged: (select?: string) => void
  confirm: (confirmation: Confirmation) => void
  onNotice: (message: string) => void
}

function summary(profile: ControllerProfile): string {
  const count = changeCount(profile.settings)
  return count === 0 ? 'Réglages d’origine' : `${count} réglage${count > 1 ? 's' : ''} modifié${count > 1 ? 's' : ''}`
}

function GameSelect({
  games,
  value,
  onChange,
  label,
}: {
  games: Game[]
  value: string | null
  onChange: (id: string | null) => void
  label: string
}) {
  const sorted = useMemo(() => [...games].sort((a, b) => a.title.localeCompare(b.title, 'fr')), [games])
  return (
    <select className="field profile-card__select" aria-label={label} value={value ?? ''} onChange={(event) => onChange(event.target.value || null)}>
      <option value="">Aucun jeu (profil personnel)</option>
      {sorted.map((game) => (
        <option key={game.id} value={game.id}>
          {game.title}
        </option>
      ))}
    </select>
  )
}

export function ProfileLibrary({
  profiles,
  games,
  editingId,
  activeId,
  defaultId,
  onEdit,
  onSetDefault,
  onChanged,
  confirm,
  onNotice,
}: Props) {
  const [filter, setFilter] = useState<LibraryFilter>('all')
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  const [creating, setCreating] = useState<{ name: string; gameId: string | null } | null>(null)
  const gameTitle = (id: string | null) => (id ? (games.find((game) => game.id === id)?.title ?? 'Jeu retiré de la bibliothèque') : null)
  const shown = sortProfiles(filterProfiles(profiles, filter))

  const save = (profile: ControllerProfile, notice?: string) =>
    controllerService
      .saveProfile(profile)
      .then((saved) => {
        onChanged(saved.id)
        if (notice) onNotice(notice)
      })
      .catch((error) => onNotice(errorMessage(error)))

  const assignGame = (profile: ControllerProfile, gameId: string | null) => {
    const owner = gameId ? profiles.find((other) => other.gameId === gameId && other.id !== profile.id) : null
    if (!owner) return void save({ ...profile, gameId })
    confirm({
      title: 'Remplacer le profil de ce jeu ?',
      message: `« ${owner.name} » est déjà associé à ${gameTitle(gameId)}. Il restera dans la bibliothèque, sans jeu associé.`,
      confirmLabel: 'Remplacer',
      action: () => save({ ...profile, gameId }),
    })
  }

  const create = () => {
    if (!creating) return
    const now = Math.floor(Date.now() / 1000)
    const title = gameTitle(creating.gameId)
    void save(
      {
        id: '',
        name: creating.name.trim() || title || 'Nouveau profil',
        gameId: creating.gameId,
        family: 'any',
        favorite: false,
        createdAt: now,
        updatedAt: now,
        settings: defaultSettings(),
      },
      'Profil créé : réglez-le dans les onglets Boutons, Sticks et Gâchettes.',
    ).then(() => setCreating(null))
  }

  return (
    <div className="profiles">
      <div className="profiles__toolbar">
        <Segmented label="Filtrer les profils" value={filter} onChange={setFilter} options={FILTERS} />
        <div className="profiles__actions">
          <Button variant="primary" onClick={() => setCreating({ name: '', gameId: null })}>
            Nouveau profil
          </Button>
          <Button
            onClick={() =>
              void controllerService
                .importProfile()
                .then((imported) => {
                  if (!imported) return
                  onChanged(imported.id)
                  onNotice(
                    imported.gameId
                      ? `Profil « ${imported.name} » importé et associé à ${gameTitle(imported.gameId)}.`
                      : `Profil « ${imported.name} » importé.`,
                  )
                })
                .catch((error) => onNotice(errorMessage(error)))
            }
          >
            Importer…
          </Button>
        </div>
      </div>

      {creating && (
        <div className="profile-card profile-card--new">
          <input
            className="field"
            aria-label="Nom du nouveau profil"
            placeholder="Nom du profil (ex. Rocket League)"
            value={creating.name}
            maxLength={60}
            onChange={(event) => setCreating({ ...creating, name: event.target.value })}
            onKeyDown={(event) => event.key === 'Enter' && create()}
          />
          <GameSelect games={games} value={creating.gameId} onChange={(gameId) => setCreating({ ...creating, gameId })} label="Jeu associé" />
          <div className="profile-card__buttons">
            <Button variant="primary" onClick={create}>
              Créer
            </Button>
            <Button onClick={() => setCreating(null)}>Annuler</Button>
          </div>
        </div>
      )}

      {shown.length === 0 && <p className="is-muted">Aucun profil dans cette catégorie.</p>}

      <ul className="profiles__list">
        {shown.map((profile) => {
          const isGlobal = profile.id === GLOBAL_PROFILE_ID
          const editing = profile.id === editingId
          return (
            <li key={profile.id} className={`profile-card ${editing ? 'is-editing' : ''}`}>
              <div className="profile-card__main">
                <button
                  type="button"
                  className={`profile-card__star ${profile.favorite ? 'is-on' : ''}`}
                  aria-pressed={profile.favorite}
                  aria-label={profile.favorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}
                  onClick={() => void save({ ...profile, favorite: !profile.favorite })}
                >
                  <svg viewBox="0 0 20 20" aria-hidden="true">
                    <path d="M10 2.8l2.2 4.6 5 .7-3.6 3.5.9 5-4.5-2.4-4.5 2.4.9-5L2.8 8.1l5-.7z" />
                  </svg>
                </button>
                <div className="profile-card__text">
                  {renaming?.id === profile.id ? (
                    <input
                      className="field"
                      aria-label="Nouveau nom"
                      autoFocus
                      value={renaming.name}
                      maxLength={60}
                      onChange={(event) => setRenaming({ ...renaming, name: event.target.value })}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') void save({ ...profile, name: renaming.name }).then(() => setRenaming(null))
                        if (event.key === 'Escape') setRenaming(null)
                      }}
                      onBlur={() => void save({ ...profile, name: renaming.name }).then(() => setRenaming(null))}
                    />
                  ) : (
                    <strong className="profile-card__name">{profile.name}</strong>
                  )}
                  <span className="profile-card__meta">
                    {isGlobal ? 'Utilisé partout sauf dans les jeux qui ont leur profil' : (gameTitle(profile.gameId) ?? 'Profil personnel')}
                    {' · '}
                    {summary(profile)}
                  </span>
                </div>
                <span className="profile-card__badges">
                  {profile.id === activeId && <span className="pad-chip pad-chip--live">Appliqué</span>}
                  {profile.id === defaultId && !isGlobal && <span className="pad-chip">Par défaut</span>}
                  {profile.family !== 'any' && <span className="pad-chip">{FAMILY_LABELS[profile.family]}</span>}
                </span>
              </div>

              <div className="profile-card__controls">
                {!isGlobal && (
                  <GameSelect games={games} value={profile.gameId} onChange={(gameId) => assignGame(profile, gameId)} label={`Jeu associé à ${profile.name}`} />
                )}
                <select
                  className="field profile-card__select"
                  aria-label={`Manettes visées par ${profile.name}`}
                  value={profile.family}
                  onChange={(event) => void save({ ...profile, family: event.target.value as Family })}
                >
                  {(Object.keys(FAMILY_LABELS) as Family[]).map((family) => (
                    <option key={family} value={family}>
                      {FAMILY_LABELS[family]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="profile-card__buttons">
                <Button variant={editing ? 'secondary' : 'primary'} onClick={() => onEdit(profile.id)} disabled={editing}>
                  {editing ? 'En cours de modification' : 'Modifier'}
                </Button>
                {!isGlobal && <Button onClick={() => setRenaming({ id: profile.id, name: profile.name })}>Renommer</Button>}
                <Button
                  onClick={() =>
                    void controllerService
                      .duplicateProfile(profile.id)
                      .then((copy) => {
                        onChanged(copy.id)
                        onNotice(`Copie créée : « ${copy.name} ».`)
                      })
                      .catch((error) => onNotice(errorMessage(error)))
                  }
                >
                  Dupliquer
                </Button>
                <Button
                  onClick={() =>
                    void controllerService
                      .exportProfile(profile)
                      .then((done) => done && onNotice(`Profil « ${profile.name} » exporté.`))
                      .catch((error) => onNotice(errorMessage(error)))
                  }
                >
                  Exporter…
                </Button>
                {!profile.gameId && profile.id !== defaultId && (
                  <Button onClick={() => onSetDefault(profile.id)}>Utiliser par défaut</Button>
                )}
                {isGlobal ? (
                  <Button
                    variant="danger"
                    disabled={changeCount(profile.settings) === 0}
                    onClick={() =>
                      confirm({
                        title: 'Réinitialiser le profil global ?',
                        message: 'Tous ses réglages reviendront à ceux d’origine de la manette.',
                        confirmLabel: 'Réinitialiser',
                        action: () => save({ ...profile, settings: defaultSettings() }, 'Profil global réinitialisé.'),
                      })
                    }
                  >
                    Réinitialiser
                  </Button>
                ) : (
                  <Button
                    variant="danger"
                    onClick={() =>
                      confirm({
                        title: `Supprimer « ${profile.name} » ?`,
                        message: profile.gameId
                          ? `${gameTitle(profile.gameId)} utilisera de nouveau le profil par défaut.`
                          : 'Cette action est définitive.',
                        confirmLabel: 'Supprimer',
                        action: () =>
                          controllerService
                            .deleteProfile(profile.id)
                            .then(() => onChanged(editing ? GLOBAL_PROFILE_ID : undefined))
                            .catch((error) => onNotice(errorMessage(error))),
                      })
                    }
                  >
                    Supprimer
                  </Button>
                )}
              </div>
            </li>
          )
        })}
      </ul>

      <p className="settings__note">
        Les profils sont enregistrés sur ce PC et conservés d’une session à l’autre. Un fichier exporté (.ghpad.json)
        s’importe sur un autre PC : le jeu associé y est retrouvé par sa fiche Steam ou son titre.
      </p>
    </div>
  )
}
