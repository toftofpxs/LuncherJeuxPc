import { decodeEntities, formatDate } from '../lib/gamePresentation'
import type { Game } from '../types/game'
import { CloseIcon, TrophyIcon } from './Icons'

/** Panneau latéral listant les succès d'un jeu. */
export function AchievementsPanel({ game, onClose }: { game: Game; onClose: () => void }) {
  const achievements = game.achievements
  if (!achievements) return null
  const { total, unlocked, items } = achievements
  const percent = (unlocked / total) * 100

  return (
    <aside className="panel" aria-label={`Succès de ${game.title}`}>
      <header className="panel__header">
        <div>
          <h2>Succès</h2>
          <p>{game.title}</p>
        </div>
        <button type="button" className="icon-button" aria-label="Fermer" onClick={onClose}>
          <CloseIcon />
        </button>
      </header>

      <div className="panel__progress">
        <span>
          {unlocked} / {total}
        </span>
        <span>{Math.round(percent)} %</span>
        <div className="meter">
          <div className="meter__fill" style={{ width: `${percent}%` }} />
        </div>
      </div>

      <ul className="panel__list">
        {items.map((item) => (
          <li key={item.name} className={`achievement ${item.achieved ? '' : 'is-locked'}`}>
            {item.icon ? (
              <img src={item.icon} alt="" loading="lazy" draggable={false} />
            ) : (
              <span className="achievement__placeholder">
                <TrophyIcon />
              </span>
            )}
            <div>
              <strong>{item.name}</strong>
              {item.description && <p>{decodeEntities(item.description)}</p>}
              <small>
                {item.achieved
                  ? item.unlockedAt
                    ? `Débloqué le ${formatDate(item.unlockedAt)}`
                    : 'Débloqué'
                  : 'Verrouillé'}
              </small>
            </div>
          </li>
        ))}
      </ul>

      {items.length < total && (
        <p className="panel__note">
          {total - items.length} autres succès ne sont pas détaillés par Steam.
        </p>
      )}
    </aside>
  )
}
