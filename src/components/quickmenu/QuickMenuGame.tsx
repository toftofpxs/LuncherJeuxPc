import { useQuickMenuGame } from '../../hooks/useQuickMenuGame'
import { backdropImage, fallbackGradient, formatPlaytime, tileImage } from '../../lib/gamePresentation'
import { errorMessage, formatSession } from '../../lib/quickMenuFormat'
import { quickMenuService } from '../../services/quickMenuService'
import { PLATFORM_LABELS } from '../../types/game'
import { ActionButton, Card, Empty, type SectionProps } from './QuickMenuParts'
import { CloseGameIcon, GamepadIcon, InfoIcon, PlayIcon, ReturnIcon, SlidersIcon } from './QuickMenuIcons'

/** Jeu en cours (ou derniers jeux joués quand aucun ne tourne). */
export function QuickMenuGame({ games, context, refreshContext, confirm, notify }: SectionProps) {
  const game = useQuickMenuGame(games, context, refreshContext)
  const current = game.current

  if (!current) {
    return (
      <div className="qm-section qm-game">
        <Card title="Aucun jeu en cours" icon={<GamepadIcon />} className="qm-card--wide">
          {game.recent.length === 0 ? (
            <Empty title="Aucun jeu joué récemment">Lancez un jeu depuis la bibliothèque du Gaming Hub.</Empty>
          ) : (
            <div className="qm-recent" data-hscroll>
              {game.recent.map((item, index) => (
                <button
                  key={item.id}
                  type="button"
                  className="qm-recent__tile"
                  data-qm-primary={index === 0 || undefined}
                  onClick={async () => {
                    const error = await game.launch(item)
                    if (error) notify(error)
                  }}
                >
                  <span className="qm-recent__art" style={{ backgroundImage: `${tileImage(item) || ''}${tileImage(item) ? ', ' : ''}${fallbackGradient(item)}` }} />
                  <span className="qm-recent__title">{item.title}</span>
                  <span className="qm-recent__meta">
                    <PlayIcon /> Jouer
                  </span>
                </button>
              ))}
            </div>
          )}
        </Card>
        <div className="qm-actions">
          <ActionButton
            icon={<GamepadIcon />}
            label="Bibliothèque"
            primary={game.recent.length === 0}
            onClick={() => void quickMenuService.hub('home')}
          />
        </div>
      </div>
    )
  }

  const { game: item, info } = current
  const exclusive = context?.exclusiveFullscreen && info.wasForeground
  const status = !info.hasWindow
    ? 'Démarrage ou arrière-plan'
    : !info.responding
      ? 'Ne répond pas'
      : game.closingId === item.id
        ? 'Fermeture demandée…'
        : 'En cours d’exécution'

  const askClose = () =>
    confirm({
      title: `Fermer ${item.title} ?`,
      message: 'Le jeu est prié de se fermer normalement. Toute progression non sauvegardée peut être perdue.',
      confirmLabel: 'Fermer le jeu',
      action: async () => {
        const error = await game.closeGame(item.id, false)
        notify(error ?? `${item.title} : fermeture demandée.`)
      },
    })
  const askForce = () =>
    confirm({
      title: `Forcer la fermeture de ${item.title} ?`,
      message: 'Le jeu ne s’est pas fermé. Ses processus seront arrêtés immédiatement, sans sauvegarde.',
      confirmLabel: 'Forcer la fermeture',
      action: async () => {
        const error = await game.closeGame(item.id, true)
        notify(error ?? `${item.title} a été arrêté.`)
      },
    })

  return (
    <div className="qm-section qm-game">
      <article className="qm-now" style={{ backgroundImage: backdropImage(item) }}>
        <div className="qm-now__shade" />
        <span className="qm-now__cover" style={{ backgroundImage: `${tileImage(item) || ''}${tileImage(item) ? ', ' : ''}${fallbackGradient(item)}` }} />
        <div className="qm-now__text">
          <span className="qm-now__eyebrow">{PLATFORM_LABELS[item.platform]}</span>
          <h2>{item.title}</h2>
          <dl className="qm-now__facts">
            <div>
              <dt>Session</dt>
              <dd>{game.sessionSeconds != null ? formatSession(game.sessionSeconds) : '—'}</dd>
            </div>
            <div>
              <dt>Statut</dt>
              <dd className={!info.responding ? 'is-warning' : undefined}>{status}</dd>
            </div>
            {formatPlaytime(item.playtimeMinutes) && (
              <div>
                <dt>Temps total</dt>
                <dd>{formatPlaytime(item.playtimeMinutes)}</dd>
              </div>
            )}
          </dl>
          {exclusive && (
            <p className="qm-note">
              Plein écran exclusif : Windows a réduit le jeu le temps du menu. « Revenir au jeu » le restaure. Le mode
              « plein écran fenêtré » du jeu permet d’afficher le menu par-dessus sans le réduire.
            </p>
          )}
        </div>
      </article>

      <div className="qm-actions">
        <ActionButton
          icon={<ReturnIcon />}
          label="Revenir au jeu"
          variant="accent"
          primary
          onClick={async () => {
            try {
              await game.returnToGame(item.id)
            } catch (error) {
              notify(errorMessage(error))
            }
          }}
        />
        <ActionButton
          icon={<InfoIcon />}
          label="Infos du jeu"
          onClick={() => void quickMenuService.hub('game', { gameId: item.id })}
        />
        <ActionButton
          icon={<SlidersIcon />}
          label="Paramètres du jeu"
          onClick={() => void quickMenuService.hub('game', { gameId: item.id, section: 'options' })}
        />
        {game.canForce && game.closingId === item.id ? (
          <ActionButton icon={<CloseGameIcon />} label="Forcer la fermeture" variant="danger" onClick={askForce} />
        ) : (
          <ActionButton
            icon={<CloseGameIcon />}
            label={game.closingId === item.id ? 'Fermeture…' : 'Fermer le jeu'}
            variant="danger"
            disabled={game.closingId === item.id}
            onClick={askClose}
          />
        )}
      </div>

      {game.running.length > 1 && (
        <div className="qm-chips" role="group" aria-label="Autres jeux en cours">
          {game.running.map((entry) => (
            <button
              key={entry.game.id}
              type="button"
              className={`qm-chip ${entry.game.id === item.id ? 'is-active' : ''}`}
              onClick={() => game.choose(entry.game.id)}
            >
              {entry.game.title}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
