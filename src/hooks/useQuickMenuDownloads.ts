import { useMemo } from 'react'
import { updateService } from '../services/libraryService'
import { quickMenuService } from '../services/quickMenuService'
import type { Game } from '../types/game'
import type { Transfer } from '../types/quickMenu'
import { ACTIVE_STATUSES, type UpdateInfo } from '../types/updates'
import { usePolling } from './usePolling'

export type DownloadRow = {
  game: Game
  info: UpdateInfo | null
  transfer: Transfer | null
  /** 0–1, quand le launcher le publie. */
  progress: number | null
  /** Secondes, seulement si la vitesse est connue. */
  remaining: number | null
}

/** États des mises à jour (ceux du Hub), relus localement pour les jeux en
 * cours de téléchargement. Aucune requête réseau. */
async function loadStates(): Promise<UpdateInfo[]> {
  const states = await updateService.states()
  return Promise.all(
    states.map((info) => (ACTIVE_STATUSES.includes(info.status) ? updateService.check(info.gameId).catch(() => info) : info)),
  )
}

/**
 * Téléchargements et mises à jour : regroupe les états connus du Hub et les
 * octets publiés par les launchers (Steam), sans rien inventer : vitesse et
 * temps restant n'apparaissent que s'ils ont été mesurés.
 */
export function useQuickMenuDownloads(games: Game[], active: boolean) {
  const states = usePolling(loadStates, 3000, active)
  const transfers = usePolling(() => quickMenuService.downloads(), 2000, active)

  return useMemo(() => {
    const byId = new Map(games.map((game) => [game.id, game]))
    const infos = new Map((states.data ?? []).map((info) => [info.gameId, info]))
    const moving = new Map((transfers.data ?? []).map((transfer) => [transfer.gameId, transfer]))
    const ids = new Set([...infos.keys(), ...moving.keys()])
    const rows: DownloadRow[] = []
    for (const id of ids) {
      const game = byId.get(id)
      if (!game) continue
      const info = infos.get(id) ?? null
      const transfer = moving.get(id) ?? null
      const progress = transfer && transfer.total > 0 ? transfer.done / transfer.total : info?.progress ?? null
      const remaining =
        transfer?.speed && transfer.speed > 0 ? Math.max(0, transfer.total - transfer.done) / transfer.speed : null
      rows.push({ game, info, transfer, progress, remaining })
    }
    const status = (row: DownloadRow) => row.info?.status
    // En pause dans Steam (« intervention nécessaire ») : en attente, même
    // si des octets restent à télécharger.
    const isMoving = (row: DownloadRow) =>
      (!!row.transfer && status(row) !== 'action_required') ||
      status(row) === 'downloading' ||
      status(row) === 'installing'
    const byTitle = (a: DownloadRow, b: DownloadRow) => a.game.title.localeCompare(b.game.title, 'fr')
    return {
      loading: states.data === undefined && !states.error,
      error: states.error,
      active: rows.filter(isMoving).sort(byTitle),
      waiting: rows.filter((row) => !isMoving(row) && (status(row) === 'pending' || status(row) === 'action_required')).sort(byTitle),
      available: rows.filter((row) => !isMoving(row) && status(row) === 'available').sort(byTitle),
      history: rows
        .filter((row) => status(row) === 'done' || status(row) === 'failed')
        .sort((a, b) => (b.info?.checkedAt ?? 0) - (a.info?.checkedAt ?? 0)),
      refresh: () => {
        void states.refresh()
        void transfers.refresh()
      },
    }
  }, [games, states, transfers])
}
