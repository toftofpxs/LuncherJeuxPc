import { useState } from 'react'
import { useQuickMenuDownloads, type DownloadRow } from '../../hooks/useQuickMenuDownloads'
import { fallbackGradient, formatBytes, tileImage } from '../../lib/gamePresentation'
import { errorMessage, formatRemaining, formatSpeed, percent } from '../../lib/quickMenuFormat'
import { updateService } from '../../services/libraryService'
import { quickMenuService } from '../../services/quickMenuService'
import { LAUNCHER_NAMES, UPDATE_STATUS_LABELS } from '../../types/updates'
import { ActionButton, Card, Empty, type SectionProps } from './QuickMenuParts'
import { DownloadsIcon, ExternalIcon, SlidersIcon } from './QuickMenuIcons'

function Row({ row, onAction, busy }: { row: DownloadRow; onAction: (row: DownloadRow) => void; busy: boolean }) {
  const { game, info, transfer, progress, remaining } = row
  const launcher = LAUNCHER_NAMES[game.platform]
  const label = transfer?.phase === 'install' ? 'Installation' : info ? UPDATE_STATUS_LABELS[info.status] : 'Téléchargement en cours'
  const details: string[] = []
  if (transfer) {
    details.push(`${formatBytes(transfer.done)} sur ${formatBytes(transfer.total)}`)
    details.push(transfer.speed ? formatSpeed(transfer.speed) : `vitesse non communiquée par ${launcher ?? 'le launcher'}`)
    if (remaining != null) details.push(`${formatRemaining(remaining)} restantes`)
  } else if (info?.availableVersion) {
    details.push(`${info.installedVersion ?? 'Version actuelle'} → ${info.availableVersion}`)
  } else if (info?.detail) {
    details.push(info.detail)
  }
  const action =
    info?.status === 'available' && info.action === 'request'
      ? 'Mettre à jour'
      : launcher && info?.action !== 'none'
        ? `Ouvrir ${launcher}`
        : null

  return (
    <li className="qm-download">
      <span
        className="qm-download__art"
        style={{ backgroundImage: `${tileImage(game) || ''}${tileImage(game) ? ', ' : ''}${fallbackGradient(game)}` }}
      />
      <div className="qm-download__body">
        <div className="qm-download__line">
          <strong>{game.title}</strong>
          <span className={`qm-badge qm-badge--${info?.status ?? 'downloading'}`}>{label}</span>
        </div>
        {progress != null && (
          <div className="qm-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
            <span style={{ width: percent(progress).replace(' ', '') }} />
          </div>
        )}
        <span className="qm-download__details">
          {progress != null && <b>{percent(progress)}</b>}
          {details.join(' · ')}
        </span>
      </div>
      {action && (
        <button type="button" className="qm-link" disabled={busy} onClick={() => onAction(row)}>
          {action}
        </button>
      )}
    </li>
  )
}

/** Téléchargements en cours, en attente, mises à jour disponibles, historique. */
export function QuickMenuDownloads({ games, active, notify }: SectionProps) {
  const downloads = useQuickMenuDownloads(games, active)
  const [busy, setBusy] = useState<string | null>(null)

  const onAction = async (row: DownloadRow) => {
    // Steam : sa file de téléchargements ; ailleurs, le Hub sollicite le
    // launcher officiel (il n'agit jamais lui-même sur les fichiers du jeu).
    if (row.game.platform === 'steam' && row.info?.status !== 'available') {
      await quickMenuService.openSystem('steam-downloads').catch((error) => notify(errorMessage(error)))
      return
    }
    setBusy(row.game.id)
    try {
      await updateService.request(row.game.id)
      notify(`${LAUNCHER_NAMES[row.game.platform] ?? 'Le launcher'} a été sollicité pour ${row.game.title}.`)
      downloads.refresh()
    } catch (error) {
      notify(errorMessage(error))
    } finally {
      setBusy(null)
    }
  }

  const groups = [
    { title: 'En cours', rows: downloads.active },
    { title: 'En attente', rows: downloads.waiting },
    { title: 'Mises à jour disponibles', rows: downloads.available },
    { title: 'Historique récent', rows: downloads.history },
  ].filter((group) => group.rows.length > 0)

  return (
    <div className="qm-section qm-downloads">
      <Card
        title="Téléchargements et mises à jour"
        icon={<DownloadsIcon />}
        className="qm-card--wide qm-card--scroll"
        aside={downloads.active.length ? `${downloads.active.length} en cours` : undefined}
      >
        {downloads.loading ? (
          <Empty title="Lecture des launchers…" />
        ) : groups.length === 0 ? (
          <Empty title="Aucun téléchargement">
            Tous les jeux dont le launcher publie son état sont à jour. Les mises à jour du Microsoft Store, d’Ubisoft
            Connect, d’EA app et de Rockstar ne sont pas visibles depuis une autre application.
          </Empty>
        ) : (
          groups.map((group) => (
            <div key={group.title} className="qm-group">
              <h4>{group.title}</h4>
              <ul className="qm-downloads__list">
                {group.rows.map((row) => (
                  <Row key={row.game.id} row={row} busy={busy === row.game.id} onAction={(r) => void onAction(r)} />
                ))}
              </ul>
            </div>
          ))
        )}
        {downloads.active.length > 0 && (
          <p className="qm-hint">
            Pause, reprise et annulation se font dans le launcher : Steam et les autres launchers ne laissent pas une
            autre application piloter leurs téléchargements.
          </p>
        )}
      </Card>
      <div className="qm-actions qm-actions--column">
        <ActionButton
          icon={<SlidersIcon />}
          label="Gestion des mises à jour"
          primary={groups.length === 0}
          onClick={() => void quickMenuService.hub('updates')}
        />
        {games.some((game) => game.platform === 'steam') && (
          <ActionButton
            icon={<ExternalIcon />}
            label="File Steam"
            onClick={() => void quickMenuService.openSystem('steam-downloads').catch((error) => notify(errorMessage(error)))}
          />
        )}
      </div>
    </div>
  )
}
