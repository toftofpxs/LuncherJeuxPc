import { useState } from 'react'
import { AVATARS } from '../../customization/avatars'
import { toSrc } from '../../lib/gamePresentation'
import { settingsService } from '../../services/libraryService'
import { updateProfile, useProfile } from '../../settings/store'
import { ACCENTS, STATUS_LABELS, type ProfileStatus } from '../../settings/types'
import { Avatar } from '../Avatar'
import { Button, ColorField, Group, Segmented, SettingRow } from '../Controls'
import { QuitDialog } from './QuitDialog'

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error))

const STATUS_SUGGESTIONS = ['En pleine partie', 'Dispo pour jouer', 'AFK quelques minutes', 'Ne pas déranger']

export function ProfileSettings({ onNotice }: { onNotice: (message: string) => void }) {
  const profile = useProfile()
  const bannerSrc = toSrc(profile.bannerPath)
  const [quitting, setQuitting] = useState(false)

  const importImage = async (kind: 'avatar' | 'banner') => {
    try {
      const path = await settingsService.importImage(kind)
      if (path) updateProfile(kind === 'avatar' ? { avatarPath: path, avatarPreset: '' } : { bannerPath: path })
    } catch (error) {
      onNotice(errorMessage(error))
    }
  }

  return (
    <>
      <Group>
        <div
          className="profile-preview"
          style={{
            ...(bannerSrc ? { backgroundImage: `url("${bannerSrc}")` } : null),
            ...(profile.color ? ({ '--accent': profile.color } as React.CSSProperties) : null),
          }}
        >
          <Avatar profile={profile} size="large" />
          <span className="profile-preview__text">
            <strong>{profile.name}</strong>
            <small>{profile.statusText || STATUS_LABELS[profile.status]}</small>
          </span>
        </div>
      </Group>

      <Group title="Avatar">
        <div className="avatar-grid" role="radiogroup" aria-label="Avatars prédéfinis">
          {AVATARS.map((avatar) => {
            const selected = !profile.avatarPath && profile.avatarPreset === avatar.id
            return (
              <button
                key={avatar.id}
                type="button"
                role="radio"
                aria-checked={selected}
                aria-label={avatar.label}
                title={avatar.label}
                className={`avatar-choice ${selected ? 'is-selected' : ''}`}
                style={{ background: avatar.gradient }}
                onClick={() => updateProfile({ avatarPreset: avatar.id, avatarPath: null })}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d={avatar.path} fill="currentColor" />
                </svg>
              </button>
            )
          })}
          <button
            type="button"
            role="radio"
            aria-checked={!profile.avatarPath && !profile.avatarPreset}
            className={`avatar-choice avatar-choice--initials ${!profile.avatarPath && !profile.avatarPreset ? 'is-selected' : ''}`}
            title="Initiales du pseudo"
            onClick={() => updateProfile({ avatarPreset: '', avatarPath: null })}
          >
            Aa
          </button>
        </div>
        <SettingRow label="Photo de profil" description="Importée depuis votre PC : PNG, JPG, WEBP ou GIF, 20 Mo maximum.">
          <Button onClick={() => void importImage('avatar')}>Importer…</Button>
          {profile.avatarPath && <Button onClick={() => updateProfile({ avatarPath: null })}>Retirer</Button>}
        </SettingRow>
        <SettingRow label="Bannière" description="Affichée en haut de votre profil. Format large conseillé.">
          <Button onClick={() => void importImage('banner')}>Importer…</Button>
          {profile.bannerPath && <Button onClick={() => updateProfile({ bannerPath: null })}>Retirer</Button>}
        </SettingRow>
      </Group>

      <Group title="Identité">
        <SettingRow label="Pseudo" stacked>
          <input
            className="field"
            type="text"
            maxLength={24}
            value={profile.name}
            onChange={(event) => updateProfile({ name: event.target.value })}
            onBlur={() => !profile.name.trim() && updateProfile({ name: 'Joueur' })}
          />
        </SettingRow>
        <SettingRow label="Statut" description="Pastille affichée sur votre avatar.">
          <Segmented<ProfileStatus>
            label="Statut"
            value={profile.status}
            onChange={(status) => updateProfile({ status })}
            options={(Object.keys(STATUS_LABELS) as ProfileStatus[]).map((status) => ({
              value: status,
              label: (
                <>
                  <span className={`status-dot status-dot--${status}`} />
                  {STATUS_LABELS[status]}
                </>
              ),
            }))}
          />
        </SettingRow>
        <SettingRow label="Statut personnalisé" description={`${profile.statusText.length} / 40`} stacked>
          <input
            className="field"
            type="text"
            maxLength={40}
            placeholder="Ce que vous faites en ce moment…"
            value={profile.statusText}
            onChange={(event) => updateProfile({ statusText: event.target.value })}
          />
          <div className="choice-chips">
            {STATUS_SUGGESTIONS.map((text) => (
              <button key={text} type="button" className={`choice-chip ${profile.statusText === text ? 'is-selected' : ''}`} onClick={() => updateProfile({ statusText: text })}>
                {text}
              </button>
            ))}
          </div>
        </SettingRow>
        <SettingRow label="Description" description={`${profile.bio.length} / 160`} stacked>
          <textarea
            className="field field--area"
            maxLength={160}
            rows={3}
            placeholder="Quelques mots sur vous, vos jeux du moment…"
            value={profile.bio}
            onChange={(event) => updateProfile({ bio: event.target.value })}
          />
        </SettingRow>
        <SettingRow label="Couleur du profil" description="Anneau de l’avatar et dégradé de la bannière." stacked>
          <ColorField label="Couleur du profil" value={profile.color} onChange={(color) => updateProfile({ color })} swatches={ACCENTS} emptyLabel="Accent" />
        </SettingRow>
      </Group>

      <Group title="Session">
        <SettingRow label="Quitter Gaming Hub" description="Ferme complètement l’application, ou la réduit dans la barre des tâches.">
          <Button variant="danger" onClick={() => setQuitting(true)}>
            Quitter Gaming Hub…
          </Button>
        </SettingRow>
      </Group>

      {quitting && <QuitDialog onClose={() => setQuitting(false)} onError={onNotice} />}
    </>
  )
}
