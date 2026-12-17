import { useEffect } from 'react'
import { trophyActions, useTrophies, type TrophyAnnouncement } from '../../hooks/useTrophies'
import { formatCoins } from '../../services/coinService'
import { RARITY_LABEL } from '../../services/trophyService'
import { GhCoin } from '../coins/CoinArt'
import { Glyph, LevelBadge, Medal } from './TrophyArt'
import './trophies.css'

const DURATION_MS: Record<TrophyAnnouncement['kind'], number> = { trophy: 6500, challenge: 5000, level: 5000, summary: 5000, coins: 4500 }

/** « +25 GH Coins », avec une pièce qui se retourne une fois. */
function CoinGain({ amount }: { amount: number }) {
  if (!amount) return null
  return (
    <span className="trophy-toast__coins">
      <GhCoin size="tiny" spin />+{formatCoins(amount)} GHC
    </span>
  )
}

/**
 * Annonce d'un trophée, d'un défi, d'un niveau ou d'un gain de GH Coins, en
 * haut à droite du Hub : la médaille (ou la pièce) se frappe, un reflet la
 * traverse, puis le texte arrive. Une à la fois ; un clic (ou « Voir »)
 * ouvre le trophée, ou l'historique des GH Coins.
 */
export function TrophyToast({ onOpen }: { onOpen: (target: string) => void }) {
  const { queue } = useTrophies()
  const current = queue[0]

  useEffect(() => {
    if (!current) return
    const timer = setTimeout(() => trophyActions.dismiss(current.key), DURATION_MS[current.kind])
    return () => clearTimeout(timer)
  }, [current])

  if (!current) return null
  const target =
    current.kind === 'trophy'
      ? `trophies/${current.id}`
      : current.kind === 'challenge'
        ? 'trophies/challenges'
        : current.kind === 'coins'
          ? 'ghstore/history'
          : 'trophies'
  const open = () => {
    trophyActions.dismiss(current.key)
    onOpen(target)
  }

  const eyebrow =
    current.kind === 'trophy'
      ? `Trophée ${RARITY_LABEL[current.rarity].toLowerCase()} débloqué`
      : current.kind === 'challenge'
        ? 'Défi hebdomadaire réussi'
        : current.kind === 'level'
          ? 'Nouveau niveau'
          : current.kind === 'coins'
            ? 'GH Coins gagnés'
            : 'Et ce n’est pas tout'
  const title =
    current.kind === 'level'
      ? `Niveau ${current.level} atteint`
      : current.kind === 'summary'
        ? `${current.count} autre${current.count > 1 ? 's' : ''} succès débloqué${current.count > 1 ? 's' : ''}`
        : current.kind === 'coins'
          ? `+${formatCoins(current.amount)} GH Coins`
          : current.name

  return (
    <div className="trophy-toast-layer" role="status" aria-live="polite">
      <button type="button" key={current.key} className={`trophy-toast trophy-toast--${current.kind === 'trophy' ? current.rarity : current.kind}`} data-nav-skip="" onClick={open}>
        <span className="trophy-toast__art">
          {current.kind === 'trophy' ? (
            <Medal rarity={current.rarity} icon={current.icon} size="large" className="is-struck" />
          ) : current.kind === 'level' ? (
            <LevelBadge level={current.level} size="large" />
          ) : current.kind === 'coins' ? (
            <GhCoin size="large" spin />
          ) : (
            <span className="trophy-toast__glyph">
              <Glyph name={current.kind === 'challenge' ? 'target' : 'sparkle'} />
            </span>
          )}
        </span>
        <span className="trophy-toast__text">
          <small>{eyebrow}</small>
          <strong>{title}</strong>
          <span className="trophy-toast__xp">
            {current.kind === 'level' ? (
              'Votre niveau Gaming Hub progresse'
            ) : current.kind === 'coins' ? (
              <span className="trophy-toast__reason">{current.reason}</span>
            ) : (
              <span className="trophy-toast__gains">
                +{current.xp} XP
                <CoinGain amount={current.coins} />
              </span>
            )}
            <em>Voir</em>
          </span>
        </span>
        <span className="trophy-toast__timer" style={{ animationDuration: `${DURATION_MS[current.kind]}ms` }} />
      </button>
    </div>
  )
}
