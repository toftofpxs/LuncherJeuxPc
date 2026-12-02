import { useMediaPlayer } from '../../hooks/useMediaPlayer'
import { formatTrackTime } from '../../lib/quickMenuFormat'
import { Card, Empty, VolumeSlider, type SectionProps } from './QuickMenuParts'
import { MusicIcon, NextIcon, PauseIcon, PlayIcon, PreviousIcon, VolumeIcon } from './QuickMenuIcons'

/** Lecteur multimédia rapide : morceau, pochette, commandes, progression, volume. */
export function QuickMenuMusic({ active }: SectionProps) {
  const player = useMediaPlayer(active)
  const state = player.state

  if (!state) {
    return (
      <div className="qm-section qm-music">
        <Card title="Musique" icon={<MusicIcon />} className="qm-card--wide">
          {player.loading ? (
            <Empty title="Recherche d’un lecteur…" />
          ) : player.unavailable ? (
            <Empty title="Contrôles multimédias indisponibles">{player.unavailable}</Empty>
          ) : (
            <Empty title="Aucune lecture en cours">
              Lancez Spotify, un navigateur ou tout lecteur compatible avec les contrôles multimédias de Windows : il
              apparaîtra ici et se pilotera sans quitter le jeu.
            </Empty>
          )}
        </Card>
      </div>
    )
  }

  const playing = state.status === 'playing'
  const duration = state.durationMs
  return (
    <div className="qm-section qm-music">
      <article className="qm-player">
        <div
          className={`qm-player__art ${state.artwork ? '' : 'is-empty'}`}
          style={state.artwork ? { backgroundImage: `url("${state.artwork}")` } : undefined}
        >
          {!state.artwork && <MusicIcon />}
        </div>
        <div className="qm-player__body">
          <span className="qm-player__source">{state.player}</span>
          <h2 className="qm-player__title">{state.title || 'Titre inconnu'}</h2>
          <span className="qm-player__artist">
            {[state.artist, state.album].filter(Boolean).join(' · ') || 'Artiste inconnu'}
          </span>

          {duration && player.position != null ? (
            <div className="qm-progress">
              <span>{formatTrackTime(player.position)}</span>
              <input
                className="qm-range qm-range--track"
                type="range"
                min={0}
                max={duration}
                step={1000}
                value={player.position}
                disabled={!state.canSeek}
                aria-label="Position dans le morceau"
                style={{ '--fill': `${(player.position / duration) * 100}%` } as React.CSSProperties}
                onChange={(event) => player.seek(Number(event.target.value))}
              />
              <span>{formatTrackTime(duration)}</span>
            </div>
          ) : (
            <div className="qm-progress qm-progress--none">Progression non communiquée par {state.player}</div>
          )}

          <div className="qm-player__controls">
            <button
              type="button"
              className="qm-round"
              aria-label="Morceau précédent"
              disabled={!state.canPrevious}
              onClick={() => void player.run('previous')}
            >
              <PreviousIcon />
            </button>
            <button
              type="button"
              className="qm-round qm-round--main"
              aria-label={playing ? 'Pause' : 'Lecture'}
              disabled={!state.canToggle}
              data-qm-primary
              onClick={() => void player.run('toggle')}
            >
              {playing ? <PauseIcon /> : <PlayIcon />}
            </button>
            <button
              type="button"
              className="qm-round"
              aria-label="Morceau suivant"
              disabled={!state.canNext}
              onClick={() => void player.run('next')}
            >
              <NextIcon />
            </button>
          </div>
          {player.error && <p className="qm-note">{player.error}</p>}
        </div>
      </article>

      <Card
        title={player.volumeTarget === 'player' ? `Volume de ${state.player}` : 'Volume général'}
        icon={<VolumeIcon />}
        className="qm-card--narrow"
      >
        {player.volume == null ? (
          <Empty title="Volume indisponible" />
        ) : (
          <div className="qm-volume">
            <VolumeSlider
              label={player.volumeTarget === 'player' ? `Volume de ${state.player}` : 'Volume général'}
              value={player.volume}
              onChange={(value) => void player.setVolume(value)}
            />
            <span className="qm-volume__value">{Math.round(player.volume)}</span>
          </div>
        )}
        {player.volumeTarget === 'master' && (
          <p className="qm-hint">Le lecteur n’a pas de volume propre dans le mélangeur de Windows : c’est le volume général.</p>
        )}
      </Card>
    </div>
  )
}
