import { useRef, useState } from 'react'
import { friendsActions } from '../../hooks/useFriends'
import { accountService, avatarUrl, friendlyError, USERNAME_RULE, type LibraryVisibility, type MyProfile } from '../../services/friendsService'
import { profileService } from '../../services/profileService'
import { ACCENTS } from '../../settings/types'
import { VISIBILITY_TEXT } from '../../types/friends'
import { libraryPublisher } from '../../social/libraryPublisher'
import { Button, ColorField, Segmented } from '../Controls'
import { PlayerAvatar } from './PlayerAvatar'

const BIO_MAX = 300

/** Édition du profil en ligne : identité, présentation et confidentialité. */
export function ProfileEditor({ me, onClose, onNotice }: { me: MyProfile; onClose: () => void; onNotice: (m: string) => void }) {
  const [username, setUsername] = useState(me.username)
  const [avatarPath, setAvatarPath] = useState(me.avatarPath)
  const [avatarPreview, setAvatarPreview] = useState(me.avatarUrl)
  const [bannerPath, setBannerPath] = useState(me.bannerPath)
  const [bannerPreview, setBannerPreview] = useState(avatarUrl(me.bannerPath))
  const [bio, setBio] = useState(me.bio)
  const [accent, setAccent] = useState(me.accentColor ?? '')
  const [visibility, setVisibility] = useState<LibraryVisibility>(me.libraryVisibility)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const avatarInput = useRef<HTMLInputElement>(null)
  const bannerInput = useRef<HTMLInputElement>(null)
  // Images envoyées pendant l'édition, à effacer si elles ne sont pas gardées.
  const uploaded = useRef<string[]>([])

  const pick = async (kind: 'avatar' | 'banner', file: File | undefined) => {
    if (!file) return
    setBusy(true)
    setError(null)
    try {
      const path = kind === 'avatar' ? await accountService.uploadAvatar(me.id, file) : await profileService.uploadBanner(me.id, file)
      uploaded.current.push(path)
      if (kind === 'avatar') {
        setAvatarPath(path)
        setAvatarPreview(URL.createObjectURL(file))
      } else {
        setBannerPath(path)
        setBannerPreview(URL.createObjectURL(file))
      }
    } catch (failure) {
      setError(friendlyError(failure))
    } finally {
      setBusy(false)
    }
  }

  /** Efface les images envoyées ou remplacées qui ne servent plus. */
  const cleanup = (keep: (string | null)[]) => {
    for (const path of [...uploaded.current, me.avatarPath, me.bannerPath]) {
      if (path && !keep.includes(path)) void accountService.removeAvatarFile(path).catch(() => {})
    }
  }

  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      if (username.trim() !== me.username || avatarPath !== me.avatarPath) {
        await accountService.updateProfile(username.trim(), avatarPath)
      }
      await profileService.updateDetails({ bio: bio.trim(), bannerPath, accentColor: accent || null, visibility })
      cleanup([avatarPath, bannerPath])
      await friendsActions.reloadMe()
      if (visibility !== 'private' && me.libraryVisibility === 'private') void libraryPublisher.publishNow()
      onNotice('Profil en ligne mis à jour.')
      onClose()
    } catch (failure) {
      setError(friendlyError(failure))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="perf-card friends-editor">
      <h2 className="center__subtitle">Modifier le profil en ligne</h2>

      <div
        className="friends-editor__banner"
        style={{
          ...(bannerPreview ? { backgroundImage: `url("${bannerPreview}")` } : null),
          ...(accent ? ({ '--accent': accent } as React.CSSProperties) : null),
        }}
      >
        <span className="friends-editor__banner-actions">
          <input ref={bannerInput} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(event) => void pick('banner', event.target.files?.[0])} />
          <Button disabled={busy} onClick={() => bannerInput.current?.click()}>
            {bannerPath ? 'Changer la bannière…' : 'Choisir une bannière…'}
          </Button>
          {bannerPath && (
            <Button
              disabled={busy}
              onClick={() => {
                setBannerPath(null)
                setBannerPreview(null)
              }}
            >
              Retirer
            </Button>
          )}
        </span>
      </div>

      <div className="friends-editor__body">
        <PlayerAvatar url={avatarPreview} name={username || me.username} size="large" />
        <div className="friends-editor__fields">
          <label className="friends-auth__field">
            <span>Pseudo</span>
            <input className="field" type="text" maxLength={20} value={username} onChange={(event) => setUsername(event.target.value)} />
            <small className={USERNAME_RULE.test(username.trim()) ? 'is-muted' : 'is-error'}>
              3 à 20 caractères : lettres, chiffres, « _ », « . » ou « - ».
            </small>
          </label>
          <div className="friends-auth__actions">
            <input ref={avatarInput} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(event) => void pick('avatar', event.target.files?.[0])} />
            <Button disabled={busy} onClick={() => avatarInput.current?.click()}>
              Choisir un avatar…
            </Button>
            {avatarPath && (
              <Button
                disabled={busy}
                onClick={() => {
                  setAvatarPath(null)
                  setAvatarPreview(null)
                }}
              >
                Retirer l’avatar
              </Button>
            )}
          </div>
          <small className="is-muted">Avatar recadré en carré (256 px), bannière en 1500 × 500 px.</small>

          <label className="friends-auth__field">
            <span>Description</span>
            <textarea
              className="field friends-editor__bio"
              rows={3}
              maxLength={BIO_MAX}
              value={bio}
              placeholder="Quelques mots sur vous, vos jeux du moment…"
              onChange={(event) => setBio(event.target.value)}
            />
            <small className="is-muted">
              {bio.length} / {BIO_MAX}
            </small>
          </label>

          <div className="friends-auth__field">
            <span>Couleur du profil</span>
            <ColorField label="Couleur du profil" value={accent} onChange={setAccent} swatches={ACCENTS} emptyLabel="Accent" />
          </div>

          <div className="friends-auth__field">
            <span>Bibliothèque, statistiques et nombre d’amis visibles par</span>
            <Segmented<LibraryVisibility>
              label="Visibilité de la bibliothèque"
              value={visibility}
              onChange={setVisibility}
              options={(['public', 'friends', 'private'] as const).map((value) => ({ value, label: VISIBILITY_TEXT[value] }))}
            />
            <small className="is-muted">
              {visibility === 'private'
                ? 'Rien n’est publié, et ce qui l’a été est effacé. Votre profil n’affiche que votre identité et votre description.'
                : 'Le launcher publie la liste de vos jeux détectés, leur temps de jeu et vos succès quand les plateformes les fournissent. Les jeux masqués ne sont jamais publiés.'}
            </small>
          </div>
        </div>
      </div>
      {error && <p className="settings__note is-error">{error}</p>}
      <div className="friends-auth__actions">
        <Button variant="primary" disabled={busy || !USERNAME_RULE.test(username.trim())} onClick={() => void save()}>
          Enregistrer
        </Button>
        <Button
          disabled={busy}
          onClick={() => {
            cleanup([me.avatarPath, me.bannerPath])
            onClose()
          }}
        >
          Annuler
        </Button>
      </div>
    </section>
  )
}
