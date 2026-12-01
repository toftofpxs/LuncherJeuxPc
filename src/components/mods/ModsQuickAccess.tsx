import { useModTools } from '../../hooks/useModTools'
import { modsService, type ModToolId } from '../../services/modsService'
import type { Game } from '../../types/game'
import { Button } from '../Controls'
import './mods.css'

/** Raccourci vers l'outil de mods d'un jeu (Content Manager, BeamMP…), sur sa fiche. */
export function ModsQuickAccess({
  game,
  onOpenMods,
  onNotice,
}: {
  game: Game
  onOpenMods: (tool: ModToolId) => void
  onNotice: (message: string) => void
}) {
  const { tools } = useModTools()
  const tool = tools?.find((item) => item.gameId === game.id && item.installed)
  if (!tool) return null
  return (
    <div className="mods-quick">
      <p>
        <strong>{tool.name}</strong>
        <span className="is-muted">{tool.description}</span>
      </p>
      <Button
        onClick={() =>
          void modsService.launch(tool.id).catch((error) => onNotice(error instanceof Error ? error.message : String(error)))
        }
      >
        Ouvrir {tool.name}
      </Button>
      <Button onClick={() => onOpenMods(tool.id)}>Gérer les mods</Button>
    </div>
  )
}
