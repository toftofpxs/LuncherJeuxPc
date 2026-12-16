import { useEffect, useMemo, useState } from 'react'
import { galleryService, libraryService } from '../services/libraryService'
import { QuitDialog } from './custom/QuitDialog'
import {
  fallbackGradient,
  formatLastPlayed,
  formatPlaytime,
  initials,
  tileImage,
  toSrc,
} from '../lib/gamePresentation'
import { useProfile } from '../settings/store'
import { STATUS_LABELS } from '../settings/types'
import type { Game } from '../types/game'
import { Avatar } from './Avatar'
import { Button } from './Controls'
import { PowerIcon, StarIcon, TrophyIcon } from './Icons'
import { useTrophies } from '../hooks/useTrophies'

type Props = {
  games: Game[]
  onSelectGame: (id: string) => void
  onEdit: () => void
  onNotice: (message: string) => void
  /** Profil en ligne (compte Gaming Hub connecté), absent sinon. */
  onOpenOnlineProfile?: () => void
  /** Trophées, niveau et récompenses du compte. */
  onOpenTrophies?: () => void
}

function Cover({ game, className }: { game: Game; className: string }) {
  const image = tileImage(game)
  return (
    <span className={`cover-art ${className}`} style={{ backgroundImage: fallbackGradient(game) }}>
      <span className="cover-art__initials">{initials(game.title)}</span>
      {image && <span className="cover-art__image" style={{ backgroundImage: image }} />}
    </span>
  )
}

/** Profil : identité, statistiques calculées sur la bibliothèque, activité. */
export function ProfilePage({ games, onSelectGame, onEdit, onNotice, onOpenOnlineProfile, onOpenTrophies }: Props) {
  const trophies = useTrophies()
  const profile = useProfile()
  const bannerSrc = toSrc(profile.bannerPath)
  const [quitting, setQuitting] = useState(false)
  // Jeux masqués (toujours dans la bibliothèque) et clips enregistrés.
  const [hiddenCount, setHiddenCount] = useState(0)
  const [clipCount, setClipCount] = useState<number | null>(null)
  useEffect(() => {
    let active = true
    libraryService
      .getHiddenGames()
      .then((list) => active && setHiddenCount(list.length))
      .catch(() => {})
    galleryService
      .list()
      .then((library) => active && setClipCount(library.items.length))
      .catch(() => active && setClipCount(null))
    return () => {
      active = false
    }
  }, [games.length])

  const { totalMinutes, mostPlayed, recent, favorites } = useMemo(() => {
    const played = games.filter((game) => game.playtimeMinutes > 0)
    return {
      totalMinutes: games.reduce((sum, game) => sum + game.playtimeMinutes, 0),
      mostPlayed: played.reduce<Game | null>(
        (best, game) => (!best || game.playtimeMinutes > best.playtimeMinutes ? game : best),
        null,
      ),
      recent: games
        .filter((game) => game.lastPlayed)
        .sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0))
        .slice(0, 6),
      favorites: games.filter((game) => game.favorite),
    }
  }, [games])

  const installed = games.filter((game) => game.installPath || game.executable).length
  const lastGame = recent[0]
  const stats: [string, string, string?][] = [
    ['Jeux installés', String(installed)],
    ['Dans la bibliothèque', String(games.length + hiddenCount), hiddenCount ? `dont ${hiddenCount} masqué${hiddenCount > 1 ? 's' : ''}` : undefined],
    ['Heures jouées', formatPlaytime(totalMinutes)?.replace(' de jeu', '') ?? '0 h'],
    ['Dernier jeu lancé', lastGame?.title ?? '—', lastGame ? formatLastPlayed(lastGame.lastPlayed) : undefined],
    ['Clips enregistrés', clipCount === null ? '—' : String(clipCount)],
    ['Favoris', String(favorites.length)],
  ]

  return (
    <div
      className="page profile"
      style={profile.color ? ({ '--accent': profile.color } as React.CSSProperties) : undefined}
    >
      <div
        className="profile__banner"
        style={bannerSrc ? { backgroundImage: `url("${bannerSrc}")` } : undefined}
      />

      <header className="profile__head">
        <Avatar profile={profile} size="large" />
        <div className="profile__identity">
          <h1 className="page__title">{profile.name}</h1>
          <p className="profile__status">
            <span className={`status-dot status-dot--${profile.status}`} />
            {STATUS_LABELS[profile.status]}
            {profile.statusText && <span className="profile__status-text"> · {profile.statusText}</span>}
          </p>
          {profile.bio && <p className="profile__bio">{profile.bio}</p>}
        </div>
        <div className="profile__actions">
          {onOpenOnlineProfile && (
            <Button variant="primary" onClick={onOpenOnlineProfile}>
              Profil Gaming Hub
            </Button>
          )}
          {onOpenOnlineProfile && onOpenTrophies && (
            <Button onClick={onOpenTrophies}>
              <TrophyIcon /> {trophies.profile ? `Trophées · niveau ${trophies.profile.level}` : 'Trophées'}
            </Button>
          )}
          <Button onClick={onEdit}>Modifier le profil</Button>
          <Button variant="danger" onClick={() => setQuitting(true)}>
            <PowerIcon /> Quitter Gaming Hub
          </Button>
        </div>
      </header>

      <div className="stats stats--profile">
        {stats.map(([label, value, hint]) => (
          <div key={label} className="stat">
            <span className="stat__value" title={value}>{value}</span>
            <span className="stat__label">{label}</span>
            {hint && <span className="stat__hint">{hint}</span>}
          </div>
        ))}
      </div>
      {quitting && <QuitDialog onClose={() => setQuitting(false)} onError={onNotice} />}

      <div className="profile__columns">
        <section>
          <h2 className="center__subtitle">Jeu le plus joué</h2>
          {mostPlayed ? (
            <button type="button" className="feature" onClick={() => onSelectGame(mostPlayed.id)}>
              <Cover game={mostPlayed} className="feature__art" />
              <span className="feature__text">
                <strong>{mostPlayed.title}</strong>
                <span>{formatPlaytime(mostPlayed.playtimeMinutes)}</span>
                <small>{formatLastPlayed(mostPlayed.lastPlayed)}</small>
              </span>
            </button>
          ) : (
            <p className="is-muted">Aucun temps de jeu enregistré pour l’instant.</p>
          )}

          <h2 className="center__subtitle profile__subtitle">Derniers jeux</h2>
          {recent.length === 0 ? (
            <p className="is-muted">Aucun jeu lancé récemment.</p>
          ) : (
            <ul className="recent">
              {recent.map((game) => (
                <li key={game.id}>
                  <button type="button" className="recent__item" onClick={() => onSelectGame(game.id)}>
                    <Cover game={game} className="recent__art" />
                    <span className="recent__text">
                      <strong>{game.title}</strong>
                      <small>
                        {[formatLastPlayed(game.lastPlayed), formatPlaytime(game.playtimeMinutes)]
                          .filter(Boolean)
                          .join(' · ')}
                      </small>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section>
          <h2 className="center__subtitle">Favoris</h2>
          {favorites.length === 0 ? (
            <p className="is-muted">
              Aucun favori. Ajoutez-en depuis le menu « ⋯ » d’un jeu, ou avec la touche F.
            </p>
          ) : (
            <ul className="favorites">
              {favorites.map((game) => (
                <li key={game.id}>
                  <button
                    type="button"
                    className="favorites__item"
                    title={game.title}
                    onClick={() => onSelectGame(game.id)}
                  >
                    <Cover game={game} className="favorites__art" />
                    <span className="favorites__star">
                      <StarIcon filled />
                    </span>
                    <span className="favorites__name">{game.title}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  )
}
