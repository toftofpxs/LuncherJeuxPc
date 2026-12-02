import { errorMessage } from '../../lib/quickMenuFormat'
import { quickMenuService } from '../../services/quickMenuService'
import { ActionButton, type SectionProps } from './QuickMenuParts'
import { CloseGameIcon, HomeIcon, MinimizeIcon, PowerIcon, RestartIcon } from './QuickMenuIcons'

/** Gestion de l'application : réduire, accueil, fermer le jeu, redémarrer, quitter. */
export function QuickMenuPower({ games, context, confirm, notify }: SectionProps) {
  const running = context?.games.find((game) => game.wasForeground) ?? context?.games[0] ?? null
  const runningGame = running ? games.find((game) => game.id === running.id) : undefined

  return (
    <div className="qm-section qm-power">
      <div className="qm-actions qm-actions--wide">
        <ActionButton
          icon={<HomeIcon />}
          label="Accueil du Hub"
          primary
          onClick={() => void quickMenuService.hub('home')}
        />
        <ActionButton
          icon={<MinimizeIcon />}
          label="Réduire le Gaming Hub"
          onClick={() => void quickMenuService.hub('minimize')}
        />
        {runningGame && (
          <ActionButton
            icon={<CloseGameIcon />}
            label={`Fermer ${runningGame.title}`}
            variant="danger"
            onClick={() =>
              confirm({
                title: `Fermer ${runningGame.title} ?`,
                message: 'Le jeu est prié de se fermer normalement. Toute progression non sauvegardée peut être perdue.',
                confirmLabel: 'Fermer le jeu',
                action: () =>
                  quickMenuService.closeGame(runningGame.id, false).then(
                    () => notify(`${runningGame.title} : fermeture demandée. Si le jeu ne se ferme pas, la section Jeu propose de forcer la fermeture.`),
                    (error) => notify(errorMessage(error)),
                  ),
              })
            }
          />
        )}
        <ActionButton
          icon={<RestartIcon />}
          label="Redémarrer le Hub"
          onClick={() =>
            confirm({
              title: 'Redémarrer Gaming Hub ?',
              message: 'L’application se ferme puis se relance. Les jeux en cours ne sont pas fermés.',
              confirmLabel: 'Redémarrer',
              action: () => quickMenuService.hub('restart'),
            })
          }
        />
        <ActionButton
          icon={<PowerIcon />}
          label="Quitter Gaming Hub"
          variant="danger"
          onClick={() =>
            confirm({
              title: 'Quitter Gaming Hub ?',
              message:
                'Le Hub et le Quick Menu se ferment. Les jeux en cours continuent ; la touche PS / Xbox n’ouvrira plus le menu jusqu’à la prochaine ouverture du Hub.',
              confirmLabel: 'Quitter',
              action: () => quickMenuService.hub('quit'),
            })
          }
        />
      </div>
    </div>
  )
}
