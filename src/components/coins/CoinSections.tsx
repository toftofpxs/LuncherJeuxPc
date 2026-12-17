/**
 * « Gagner des GH Coins » (barème des trophées, défis de la semaine, défis
 * saisonniers, événements, objectifs communautaires, récompenses spéciales)
 * et « Historique » (chaque mouvement, avec le solde après opération).
 */
import { useEffect, useMemo, useState } from 'react'
import { useNow } from '../../hooks/useNow'
import { useRemote } from '../../hooks/useRemote'
import { CAMPAIGN_LABEL, COIN_KIND_LABEL, coinService, formatCoins, timeLeft, type Campaign, type CoinEntry, type Wallet } from '../../services/coinService'
import { friendlyError } from '../../services/friendsService'
import { DIFFICULTY_LABEL, duration, progressText, RARITIES, RARITY_LABEL, TROPHY_COINS, trophyService } from '../../services/trophyService'
import { Button, Segmented } from '../Controls'
import { Glyph, Medal } from '../trophies/TrophyArt'
import { Progress } from '../trophies/TrophyParts'
import { CoinAmount, GhCoin } from './CoinArt'

/* ------------------------------------------------------------------ */
/* Gagner                                                              */
/* ------------------------------------------------------------------ */

function CampaignCard({ campaign, now }: { campaign: Campaign; now: number }) {
  const started = Date.parse(campaign.startsAt) <= now
  const ended = Date.parse(campaign.endsAt) <= now
  const claimed = !!campaign.claimedAt
  const personal = campaign.kind === 'special' ? null : campaign.progress / campaign.threshold
  const collective = campaign.communityTarget ? Math.min(1, (campaign.communityProgress ?? 0) / campaign.communityTarget) : null
  const amount = (value: number) => (campaign.unit === 'minutes' ? duration(value) : value.toLocaleString('fr-FR'))
  return (
    <article className={`campaign campaign--${campaign.kind} ${claimed ? 'is-claimed' : ''} ${!started ? 'is-upcoming' : ''}`}>
      <span className="campaign__icon">
        <Glyph name={claimed ? 'check' : campaign.icon} />
      </span>
      <div className="campaign__body">
        <span className="campaign__kind">{CAMPAIGN_LABEL[campaign.kind]}</span>
        <h3>{campaign.name}</h3>
        <p className="is-muted">{campaign.description}</p>
        {collective !== null && started && (
          <div className="campaign__meter">
            <span>
              Communauté : {amount(campaign.communityProgress ?? 0)} / {amount(campaign.communityTarget!)}
            </span>
            <Progress value={collective} tone="accent" label="Progression de la communauté" />
          </div>
        )}
        {personal !== null && started && !claimed && (
          <div className="campaign__meter">
            <span>{campaign.kind === 'community' ? 'Votre participation' : 'Votre progression'} : {progressText(campaign.progress, campaign.threshold, campaign.unit)}</span>
            <Progress value={personal} tone="accent" label={`Progression : ${campaign.name}`} />
          </div>
        )}
        <span className="campaign__when">
          {claimed
            ? `Reçu le ${new Date(campaign.claimedAt!).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}`
            : !started
              ? `Commence le ${new Date(campaign.startsAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}`
              : ended
                ? 'Terminé : la récompense se réclame encore quelques jours, automatiquement'
                : `Se termine dans ${timeLeft(campaign.endsAt, now)}`}
        </span>
      </div>
      <div className="campaign__reward">
        <CoinAmount value={campaign.coins} sign label="short" size="medium" />
        {campaign.rewardItemName && <small>+ « {campaign.rewardItemName} »</small>}
      </div>
    </article>
  )
}

export function EarnSection({ version, onOpenTrophies }: { version: number; onOpenTrophies: (target?: string) => void }) {
  const campaigns = useRemote(() => coinService.campaigns(), [version])
  const challenges = useRemote(() => trophyService.challenges(), [version])
  const now = useNow()
  const list = campaigns.data ?? []
  const live = list.filter((item) => Date.parse(item.startsAt) <= now)
  const upcoming = list.filter((item) => Date.parse(item.startsAt) > now)
  return (
    <div className="earn">
      <section className="earn-intro">
        <GhCoin size="hero" />
        <div>
          <h2>Les GH Coins se gagnent, ils ne s’achètent pas</h2>
          <p className="is-muted">
            Chaque trophée débloqué, chaque défi réussi et chaque événement terminé vous en rapporte, une seule fois. Ils ne s’échangent pas contre de l’argent réel et ne
            donnent aucun avantage en jeu : ils servent à habiller votre profil.
          </p>
        </div>
      </section>

      <section className="perf-card trophy-panel">
        <header className="trophy-panel__head">
          <h2 className="center__subtitle">Trophées</h2>
          <button type="button" className="text-button" onClick={() => onOpenTrophies('trophies')}>
            Voir mes trophées
          </button>
        </header>
        <ul className="earn-scale">
          {RARITIES.map((rarity) => (
            <li key={rarity}>
              <Medal rarity={rarity} icon="trophy" />
              <span>{RARITY_LABEL[rarity]}</span>
              <CoinAmount value={TROPHY_COINS[rarity]} sign label="short" />
            </li>
          ))}
        </ul>
        <p className="is-muted player-foot">Versé automatiquement au déblocage, une seule fois par trophée et par compte. Les trophées obtenus avant l’arrivée des GH Coins sont aussi payés.</p>
      </section>

      <section className="perf-card trophy-panel">
        <header className="trophy-panel__head">
          <h2 className="center__subtitle">Défis de la semaine</h2>
          <button type="button" className="text-button" onClick={() => onOpenTrophies('trophies/challenges')}>
            Tous les défis
          </button>
        </header>
        {!challenges.data ? (
          <p className="is-muted">{challenges.error ?? 'Chargement…'}</p>
        ) : (
          <ul className="earn-challenges">
            {challenges.data.map((challenge) => (
              <li key={challenge.id} className={challenge.completedAt ? 'is-done' : ''}>
                <Glyph name={challenge.completedAt ? 'check' : challenge.icon} />
                <span className="earn-challenges__text">
                  <strong>{challenge.name}</strong>
                  <small>
                    {DIFFICULTY_LABEL[challenge.difficulty]} · {challenge.completedAt ? 'Réussi' : progressText(challenge.progress, challenge.target, challenge.unit)}
                  </small>
                </span>
                <CoinAmount value={challenge.coins} sign label="short" />
              </li>
            ))}
          </ul>
        )}
        <p className="is-muted player-foot">Facile : 15 GHC · Intermédiaire : 35 GHC · Difficile : 75 GHC. Nouveaux défis chaque lundi.</p>
      </section>

      <section className="earn-campaigns">
        <h2 className="center__subtitle">Saisons, événements et objectifs communautaires</h2>
        {campaigns.error ? (
          <p className="settings__note is-error">{campaigns.error}</p>
        ) : !campaigns.data ? (
          <p className="is-muted">Chargement…</p>
        ) : live.length === 0 && upcoming.length === 0 ? (
          <p className="is-muted">Aucun événement en ce moment : revenez bientôt.</p>
        ) : (
          <>
            {live.map((campaign) => (
              <CampaignCard key={campaign.id} campaign={campaign} now={now} />
            ))}
            {upcoming.length > 0 && <h3 className="earn-campaigns__later">Bientôt</h3>}
            {upcoming.map((campaign) => (
              <CampaignCard key={campaign.id} campaign={campaign} now={now} />
            ))}
          </>
        )}
        <p className="is-muted player-foot">Les récompenses sont versées automatiquement dès que l’objectif est atteint, lors de la synchronisation suivante du Hub.</p>
      </section>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Historique                                                          */
/* ------------------------------------------------------------------ */

const KIND_GLYPH: Record<CoinEntry['kind'], string> = {
  trophy: 'trophy',
  challenge: 'target',
  season: 'hourglass',
  event: 'calendar',
  community: 'crowd',
  special: 'sparkle',
  purchase: 'coin',
  admin: 'shield',
}

const PAGE = 40

export function HistorySection({ version, wallet }: { version: number; wallet: Wallet | null }) {
  const [entries, setEntries] = useState<CoinEntry[] | null>(null)
  const [more, setMore] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<'all' | 'earned' | 'spent'>('all')

  useEffect(() => {
    let alive = true
    coinService.history(null, PAGE).then(
      (list) => {
        if (!alive) return
        setEntries(list)
        setMore(list.length === PAGE)
        setError(null)
      },
      (failure) => alive && setError(friendlyError(failure)),
    )
    return () => {
      alive = false
    }
  }, [version])

  const loadMore = async () => {
    if (!entries?.length) return
    setLoading(true)
    try {
      const next = await coinService.history(entries[entries.length - 1].id, PAGE)
      setEntries([...entries, ...next])
      setMore(next.length === PAGE)
    } catch (failure) {
      setError(friendlyError(failure))
    } finally {
      setLoading(false)
    }
  }

  const days = useMemo(() => {
    const shown = (entries ?? []).filter((entry) => filter === 'all' || (filter === 'earned' ? entry.amount > 0 : entry.amount < 0))
    const groups = new Map<string, CoinEntry[]>()
    for (const entry of shown) {
      const day = new Date(entry.createdAt).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
      groups.set(day, [...(groups.get(day) ?? []), entry])
    }
    return [...groups.entries()]
  }, [entries, filter])

  return (
    <>
      {wallet && (
        <div className="inv-head">
          <div className="inv-stat">
            <strong>
              <GhCoin size="small" /> {formatCoins(wallet.balance)}
            </strong>
            <span>solde actuel</span>
          </div>
          <div className="inv-stat">
            <strong className="is-gain">+{formatCoins(wallet.earned)}</strong>
            <span>gagnés au total</span>
          </div>
          <div className="inv-stat">
            <strong>−{formatCoins(wallet.spent)}</strong>
            <span>dépensés dans la boutique</span>
          </div>
        </div>
      )}
      <div className="player-toolbar">
        <Segmented
          label="Opérations"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: 'Tout' },
            { value: 'earned', label: 'Gains' },
            { value: 'spent', label: 'Achats' },
          ]}
        />
      </div>
      {error ? (
        <p className="settings__note is-error">{error}</p>
      ) : !entries ? (
        <p className="is-muted">Chargement de l’historique…</p>
      ) : days.length === 0 ? (
        <p className="is-muted">Aucune opération pour l’instant : vos premiers GH Coins arrivent avec vos trophées et vos défis.</p>
      ) : (
        <div className="ledger">
          {days.map(([day, list]) => (
            <section key={day} className="ledger__day">
              <h3>{day}</h3>
              <ol>
                {list.map((entry) => (
                  <li key={entry.id} className={`ledger__row ${entry.amount < 0 ? 'is-spent' : 'is-gain'}`}>
                    <span className="ledger__icon">
                      <Glyph name={KIND_GLYPH[entry.kind] ?? 'coin'} />
                    </span>
                    <span className="ledger__text">
                      <strong>{entry.reason}</strong>
                      <small>
                        {COIN_KIND_LABEL[entry.kind] ?? entry.kind} · {new Date(entry.createdAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}
                      </small>
                    </span>
                    <span className="ledger__amount">
                      <CoinAmount value={entry.amount} sign label="short" />
                    </span>
                    <span className="ledger__after">
                      Solde <strong>{formatCoins(entry.balanceAfter)}</strong>
                    </span>
                  </li>
                ))}
              </ol>
            </section>
          ))}
          {more && (
            <Button disabled={loading} onClick={() => void loadMore()}>
              {loading ? 'Chargement…' : 'Afficher les opérations plus anciennes'}
            </Button>
          )}
        </div>
      )}
    </>
  )
}
