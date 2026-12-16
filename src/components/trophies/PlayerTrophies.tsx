import { useEffect, useMemo, useState } from 'react'
import { friendlyError } from '../../services/friendsService'
import { CATEGORY_LABEL, ownersText, trophyService, type Cosmetic, type Trophy, type TrophyCategory, type TrophyProfile } from '../../services/trophyService'
import { Segmented } from '../Controls'
import { Medal } from './TrophyArt'
import { titleOf } from './trophyLook'
import { Panel, TrophyCard, TrophyDetail, TrophyHero } from './TrophyParts'
import './trophies.css'

/**
 * Trophées Gaming Hub d'un autre joueur (section de son profil), selon ce
 * qu'il partage : niveau, collection (ses dates d'obtention), les plus rares.
 */
export function PlayerTrophies({ playerId, name, onCompare }: { playerId: string; name: string; onCompare?: () => void }) {
  const [profile, setProfile] = useState<TrophyProfile | null | undefined>(undefined)
  const [catalog, setCatalog] = useState<Trophy[]>([])
  const [titles, setTitles] = useState<Map<string, string>>(new Map())
  const [error, setError] = useState<string | null>(null)
  const [category, setCategory] = useState<TrophyCategory | 'all'>('all')
  const [selected, setSelected] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    Promise.all([trophyService.profile(playerId), trophyService.catalog(), trophyService.cosmetics().catch(() => [] as Cosmetic[])]).then(
      ([next, list, items]) => {
        if (!alive) return
        setProfile(next)
        setCatalog(list)
        setTitles(new Map(items.filter((item) => item.kind === 'title').map((item) => [item.id, item.name])))
      },
      (failure) => alive && setError(friendlyError(failure)),
    )
    return () => {
      alive = false
    }
  }, [playerId])

  const theirs = useMemo(() => new Map(profile?.visible ? profile.unlocked.map((item) => [item.id, item.at]) : []), [profile])

  if (error) return <p className="settings__note is-error">{error}</p>
  if (profile === undefined) return <p className="is-muted">Chargement des trophées…</p>
  if (!profile || !profile.visible)
    return (
      <section className="perf-card player-locked">
        <span className="player-locked__icon" aria-hidden>
          🔒
        </span>
        <h2 className="center__subtitle">Trophées non partagés</h2>
        <p className="is-muted">{name} ne partage pas ses trophées Gaming Hub avec vous.</p>
      </section>
    )

  const shown = catalog.filter((item) => category === 'all' || item.category === category)
  const rarest = catalog.filter((item) => theirs.has(item.id)).sort((a, b) => a.ownersPercent - b.ownersPercent).slice(0, 3)
  const current = catalog.find((item) => item.id === selected)

  return (
    <div className="player-trophies">
      <TrophyHero
        profile={profile}
        title={titleOf(profile.loadout, titles)}
        aside={
          onCompare && (
            <button type="button" className="button button--secondary" onClick={onCompare}>
              Comparer avec moi
            </button>
          )
        }
      />
      {rarest.length > 0 && (
        <Panel title="Ses trophées les plus rares">
          <ul className="rarest">
            {rarest.map((trophy) => (
              <li key={trophy.id}>
                <button type="button" onClick={() => setSelected(trophy.id)}>
                  <Medal rarity={trophy.rarity} icon={trophy.icon} />
                  <strong>{trophy.name}</strong>
                  <small>{ownersText(trophy.ownersPercent)}</small>
                </button>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      <div className="player-toolbar">
        <Segmented
          label="Catégorie"
          value={category}
          onChange={setCategory}
          options={[{ value: 'all', label: 'Toutes' }, ...(Object.keys(CATEGORY_LABEL) as TrophyCategory[]).map((value) => ({ value, label: CATEGORY_LABEL[value] }))]}
        />
      </div>
      <div className={`trophy-collection ${current ? 'has-detail' : ''}`}>
        <div className="trophy-grid">
          {shown.map((trophy) => (
            <TrophyCard
              key={trophy.id}
              trophy={trophy}
              unlockedAt={theirs.get(trophy.id) ?? null}
              selected={trophy.id === selected}
              onSelect={() => setSelected(trophy.id === selected ? null : trophy.id)}
            />
          ))}
        </div>
        {current && <TrophyDetail trophy={current} unlockedAt={theirs.get(current.id) ?? null} />}
      </div>
      <p className="is-muted player-foot">Les trophées secrets que vous n’avez pas encore obtenus restent masqués.</p>
    </div>
  )
}
