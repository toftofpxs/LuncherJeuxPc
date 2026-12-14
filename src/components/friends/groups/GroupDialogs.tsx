import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useFriends } from '../../../hooks/useFriends'
import { groupActions } from '../../../hooks/useGroups'
import { friendlyError, STATUS_TEXT, type FriendEntry } from '../../../services/friendsService'
import { GROUP_MEMBERS_MAX, GROUP_NAME_MAX } from '../../../services/groupService'
import { fold, skippedSummary } from './groupFormat'
import { CheckIcon, CloseIcon, ImageIcon, SearchIcon } from '../../Icons'
import { PlayerAvatar } from '../PlayerAvatar'
import { GroupAvatar } from './GroupAvatar'
import './groups.css'

/* ------------------------------------------------------------------ */
/* Boîte de dialogue                                                   */
/* ------------------------------------------------------------------ */

function Modal({ title, onClose, children, labelledBy }: { title: string; onClose: () => void; children: ReactNode; labelledBy: string }) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        // L'Échap ferme la boîte, pas la page en dessous.
        event.preventDefault()
        event.stopImmediatePropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [onClose])
  return (
    <div className="dialog-backdrop" onPointerDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="dialog group-dialog" role="dialog" aria-modal="true" aria-labelledby={labelledBy}>
        <header className="group-dialog__head">
          <h2 id={labelledBy}>{title}</h2>
          <button type="button" className="group-dialog__close" aria-label="Fermer" onClick={onClose}>
            <CloseIcon />
          </button>
        </header>
        {children}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Choix des amis                                                      */
/* ------------------------------------------------------------------ */

/**
 * Liste des amis à cocher, avec recherche et puces des amis choisis.
 * `unavailable` : amis déjà membres ou invités (affichés, non cochables).
 */
function FriendPicker({
  friends,
  selected,
  onToggle,
  unavailable = new Map(),
  capacity,
}: {
  friends: FriendEntry[]
  selected: string[]
  onToggle: (id: string) => void
  unavailable?: Map<string, string>
  /** Places restantes dans le groupe. */
  capacity: number
}) {
  const [query, setQuery] = useState('')
  const shown = useMemo(() => {
    const needle = fold(query.trim())
    const order = { online: 0, busy: 1, away: 2, offline: 3 } as const
    return friends
      .filter((friend) => !needle || fold(friend.username).includes(needle))
      .sort((a, b) => order[a.status] - order[b.status] || a.username.localeCompare(b.username, 'fr'))
  }, [friends, query])
  const chosen = friends.filter((friend) => selected.includes(friend.id))
  const full = selected.length >= capacity

  return (
    <div className="group-picker">
      <div className="group-picker__search">
        <SearchIcon />
        <input
          type="search"
          className="group-picker__input"
          placeholder="Rechercher un ami"
          aria-label="Rechercher un ami"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      {chosen.length > 0 && (
        <ul className="group-picker__chips" aria-label="Amis choisis">
          {chosen.map((friend) => (
            <li key={friend.id}>
              <button type="button" className="group-chip" onClick={() => onToggle(friend.id)} aria-label={`Retirer ${friend.username}`}>
                <PlayerAvatar url={friend.avatarUrl} name={friend.username} size="small" />
                {friend.username}
                <CloseIcon />
              </button>
            </li>
          ))}
        </ul>
      )}
      {friends.length === 0 ? (
        <p className="is-muted group-picker__empty">Ajoutez des amis pour les inviter dans un groupe.</p>
      ) : shown.length === 0 ? (
        <p className="is-muted group-picker__empty">Aucun ami ne correspond à « {query.trim()} ».</p>
      ) : (
        <ul className="group-picker__list" role="listbox" aria-multiselectable="true" aria-label="Amis">
          {shown.map((friend) => {
            const reason = unavailable.get(friend.id)
            const checked = selected.includes(friend.id)
            const disabled = Boolean(reason) || (!checked && full)
            return (
              <li key={friend.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={checked}
                  className={`group-pick ${checked ? 'is-checked' : ''}`}
                  disabled={disabled}
                  onClick={() => onToggle(friend.id)}
                >
                  <PlayerAvatar url={friend.avatarUrl} name={friend.username} status={friend.status} size="small" />
                  <span className="perf-row__text">
                    <strong>{friend.username}</strong>
                    <small>{reason ?? STATUS_TEXT[friend.status]}</small>
                  </span>
                  <span className="group-pick__box" aria-hidden="true">
                    {(checked || reason) && <CheckIcon />}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
      {full && <p className="is-muted group-picker__note">Le groupe est au complet ({GROUP_MEMBERS_MAX} places, invitations comprises).</p>}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Image choisie (aperçu local)                                        */
/* ------------------------------------------------------------------ */

function usePreview(file: File | null) {
  const url = useMemo(() => (file ? URL.createObjectURL(file) : null), [file])
  useEffect(() => () => {
    if (url) URL.revokeObjectURL(url)
  }, [url])
  return url
}

const IMAGE_TYPES = 'image/png,image/jpeg,image/webp,image/gif'
const IMAGE_MAX = 15 * 1024 * 1024

/** Fichier image accepté (réduit ensuite à 256 px), sinon message d'erreur. */
function checkImage(file: File): string | null {
  if (!IMAGE_TYPES.split(',').includes(file.type)) return 'Format non pris en charge : PNG, JPEG, WebP ou GIF.'
  if (file.size > IMAGE_MAX) return 'Image trop lourde (15 Mo au plus).'
  return null
}

export function ImagePicker({
  id,
  name,
  current,
  file,
  onFile,
  onRemove,
}: {
  id: string
  name: string
  /** Image actuelle (lien signé), à défaut les initiales. */
  current: string | null
  file: File | null
  onFile: (file: File) => void
  onRemove?: () => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const preview = usePreview(file)
  const [error, setError] = useState<string | null>(null)
  return (
    <div className="group-image">
      <button type="button" className="group-image__button" onClick={() => input.current?.click()} aria-label="Choisir l’image du groupe">
        <GroupAvatar id={id} name={name || '?'} url={preview ?? current} size="large" />
        <span className="group-image__badge" aria-hidden="true">
          <ImageIcon />
        </span>
      </button>
      <input
        ref={input}
        type="file"
        accept={IMAGE_TYPES}
        hidden
        onChange={(event) => {
          const picked = event.target.files?.[0]
          event.target.value = ''
          if (!picked) return
          const problem = checkImage(picked)
          setError(problem)
          if (!problem) onFile(picked)
        }}
      />
      <span className="group-image__actions">
        <button type="button" className="chat-link" onClick={() => input.current?.click()}>
          {preview || current ? 'Changer l’image' : 'Ajouter une image'}
        </button>
        {onRemove && (preview || current) && (
          <button type="button" className="chat-link" onClick={onRemove}>
            Retirer
          </button>
        )}
      </span>
      {error && <small className="is-error">{error}</small>}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Créer un groupe                                                     */
/* ------------------------------------------------------------------ */

export function CreateGroupDialog({ onClose, onNotice }: { onClose: () => void; onNotice?: (text: string) => void }) {
  const friends = useFriends()
  const [name, setName] = useState('')
  const [avatar, setAvatar] = useState<File | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const previewId = useMemo(() => crypto.randomUUID(), [])
  const trimmed = name.trim().replace(/\s+/g, ' ')

  const toggle = (id: string) => setSelected((list) => (list.includes(id) ? list.filter((item) => item !== id) : [...list, id]))

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!trimmed || busy) return
    setBusy(true)
    setError(null)
    try {
      const created = await groupActions.create(trimmed, selected, avatar)
      const skipped = skippedSummary(created.results, friends.friends)
      const invited = created.results.filter((result) => result.outcome === 'invited').length
      onNotice?.(
        [
          `Groupe « ${trimmed} » créé${invited > 0 ? ` : ${invited} invitation${invited > 1 ? 's' : ''} envoyée${invited > 1 ? 's' : ''}` : ''}.`,
          skipped,
          created.avatarError ? `Image non enregistrée : ${created.avatarError}` : null,
        ]
          .filter(Boolean)
          .join(' '),
      )
      onClose()
    } catch (problem) {
      setError(friendlyError(problem))
      setBusy(false)
    }
  }

  return (
    <Modal title="Créer un groupe" labelledBy="create-group-title" onClose={onClose}>
      <form className="group-form" onSubmit={submit}>
        <div className="group-form__identity">
          <ImagePicker id={previewId} name={trimmed} current={null} file={avatar} onFile={setAvatar} onRemove={() => setAvatar(null)} />
          <label className="friends-auth__field group-form__name">
            <span>Nom du groupe</span>
            <input
              className="field"
              type="text"
              maxLength={GROUP_NAME_MAX}
              placeholder="Ex. Squad du vendredi"
              value={name}
              onChange={(event) => setName(event.target.value)}
              autoFocus
              required
            />
            <small className="is-muted">
              {trimmed.length} / {GROUP_NAME_MAX}
            </small>
          </label>
        </div>

        <h3 className="group-form__title">
          Inviter des amis
          <small className="is-muted">
            {selected.length > 0 ? `${selected.length} sélectionné${selected.length > 1 ? 's' : ''} · ` : ''}
            {selected.length + 1} / {GROUP_MEMBERS_MAX}
          </small>
        </h3>
        <FriendPicker friends={friends.friends} selected={selected} onToggle={toggle} capacity={GROUP_MEMBERS_MAX - 1} />
        <p className="is-muted group-form__hint">Chaque ami reçoit une invitation et rejoint le groupe s’il l’accepte.</p>

        {error && <p className="settings__note is-error">{error}</p>}
        <div className="dialog__actions">
          <button type="button" className="button button--secondary" onClick={onClose}>
            Annuler
          </button>
          <button type="submit" className="button button--primary" disabled={!trimmed || busy}>
            {busy ? 'Création…' : 'Créer le groupe'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

/* ------------------------------------------------------------------ */
/* Inviter dans un groupe existant                                     */
/* ------------------------------------------------------------------ */

export function InviteDialog({
  groupId,
  groupName,
  unavailable,
  capacity,
  onClose,
  onNotice,
}: {
  groupId: string
  groupName: string
  unavailable: Map<string, string>
  capacity: number
  onClose: () => void
  onNotice?: (text: string) => void
}) {
  const friends = useFriends()
  const [selected, setSelected] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const toggle = (id: string) => setSelected((list) => (list.includes(id) ? list.filter((item) => item !== id) : [...list, id]))

  const submit = async () => {
    if (selected.length === 0 || busy) return
    setBusy(true)
    setError(null)
    try {
      const results = await groupActions.invite(groupId, selected)
      const invited = results.filter((result) => result.outcome === 'invited').length
      const skipped = skippedSummary(results, friends.friends)
      onNotice?.([invited > 0 ? `${invited} invitation${invited > 1 ? 's' : ''} envoyée${invited > 1 ? 's' : ''}.` : null, skipped].filter(Boolean).join(' ') || 'Aucune invitation envoyée.')
      onClose()
    } catch (problem) {
      setError(friendlyError(problem))
      setBusy(false)
    }
  }

  return (
    <Modal title={`Inviter dans « ${groupName} »`} labelledBy="invite-group-title" onClose={onClose}>
      <FriendPicker friends={friends.friends} selected={selected} onToggle={toggle} unavailable={unavailable} capacity={capacity} />
      {error && <p className="settings__note is-error">{error}</p>}
      <div className="dialog__actions">
        <button type="button" className="button button--secondary" onClick={onClose}>
          Annuler
        </button>
        <button type="button" className="button button--primary" disabled={selected.length === 0 || busy} onClick={() => void submit()}>
          {busy ? 'Envoi…' : selected.length > 1 ? `Inviter ${selected.length} amis` : 'Inviter'}
        </button>
      </div>
    </Modal>
  )
}
