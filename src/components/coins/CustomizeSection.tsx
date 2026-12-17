/**
 * Éditeur de profil : un emplacement à la fois (bannière, avatar, cadre,
 * fond, thème, titre, badge, effet, couleur, icône de niveau, trophées mis en
 * avant), aperçu en direct, enregistrement en une fois. Les objets de la
 * boutique peuvent être essayés avant d'être achetés ; seuls les objets
 * possédés s'enregistrent (le serveur le vérifie aussi).
 */
import { useMemo, useState } from 'react'
import { useRemote } from '../../hooks/useRemote'
import { coinService, formatCoins, SLOT_ORDER, type StoreItem } from '../../services/coinService'
import { friendlyError } from '../../services/friendsService'
import { KIND_LABEL, KIND_SINGULAR, trophyService, type CosmeticKind, type Loadout, type Trophy } from '../../services/trophyService'
import { Button, Toggle } from '../Controls'
import { Glyph, Medal } from '../trophies/TrophyArt'
import { CoinAmount } from './CoinArt'
import type { StoreCtx } from './GhStorePage'
import { ItemVisual, RarityTag } from './ItemVisual'
import { ProfilePreview } from './ProfilePreview'

type Slot = CosmeticKind | 'featured'

const VISIBILITY_TEXT = { public: 'tout le monde', friends: 'vos amis', private: 'vous seul' } as const

const sameList = (a: string[] | undefined, b: string[] | undefined) => (a ?? []).join() === (b ?? []).join()

export function CustomizeSection({
  ctx,
  trial,
  onSaved,
  onNotice,
  onOpenTrophies,
}: {
  ctx: StoreCtx
  /** Objet à essayer en ouvrant l'éditeur (depuis une fiche). */
  trial: { kind: CosmeticKind; id: string } | null
  onSaved: (message: string) => void
  onNotice: (message: string) => void
  onOpenTrophies: () => void
}) {
  const server = ctx.me.loadout
  const [draft, setDraft] = useState<Loadout>(() => ({ ...server, ...(trial ? { [trial.kind]: trial.id } : {}) }))
  const [slot, setSlot] = useState<Slot>(trial?.kind ?? 'banner')
  const [showShop, setShowShop] = useState(!!trial)
  const [saving, setSaving] = useState(false)
  const settings = useRemote(() => trophyService.settings(), [])

  const byId = useMemo(() => new Map(ctx.items.map((item) => [item.id, item])), [ctx.items])
  const trophies = useMemo(() => new Map(ctx.catalog.map((trophy) => [trophy.id, trophy])), [ctx.catalog])
  const unlocked = ctx.catalog.filter((trophy) => trophy.unlockedAt).sort((a, b) => b.unlockedAt!.localeCompare(a.unlockedAt!))

  const changedSlots = SLOT_ORDER.filter((kind) => (draft[kind] ?? null) !== (server[kind] ?? null))
  const featuredChanged = !sameList(draft.featured, server.featured)
  const dirty = changedSlots.length > 0 || featuredChanged
  const trying = SLOT_ORDER.map((kind) => draft[kind]).filter((id): id is string => !!id && !byId.get(id)?.owned).map((id) => byId.get(id)!).filter(Boolean)

  const pick = (kind: CosmeticKind, id: string | null) => setDraft((current) => ({ ...current, [kind]: id }))
  const toggleTrophy = (id: string) =>
    setDraft((current) => {
      const list = current.featured ?? []
      if (list.includes(id)) return { ...current, featured: list.filter((item) => item !== id) }
      if (list.length >= 3) {
        onNotice('3 trophées mis en avant au plus : retirez-en un d’abord.')
        return current
      }
      return { ...current, featured: [...list, id] }
    })

  const save = async () => {
    const changes: Loadout = {}
    for (const kind of changedSlots) changes[kind] = draft[kind] ?? null
    if (featuredChanged) changes.featured = draft.featured ?? []
    setSaving(true)
    try {
      const saved = await coinService.saveLoadout(changes)
      setDraft(saved)
      onSaved('Profil enregistré : les autres joueurs voient vos changements.')
    } catch (failure) {
      onNotice(friendlyError(failure))
    } finally {
      setSaving(false)
    }
  }

  const options: StoreItem[] =
    slot === 'featured'
      ? []
      : ctx.items
          .filter((item) => item.kind === slot && (item.owned || (showShop && item.unlock === 'shop' && item.onSale)))
          .sort((a, b) => Number(b.owned) - Number(a.owned) || a.sort - b.sort)
  const current = slot === 'featured' ? null : draft[slot] ? byId.get(draft[slot]!) : null
  const featured = (draft.featured ?? []).map((id) => trophies.get(id)).filter((trophy): trophy is Trophy => !!trophy)

  return (
    <div className="editor">
      <nav className="editor__slots" aria-label="Emplacements">
        {SLOT_ORDER.map((kind) => {
          const id = draft[kind]
          const item = id ? byId.get(id) : null
          return (
            <button key={kind} type="button" className={`editor__slot ${slot === kind ? 'is-active' : ''} ${changedSlots.includes(kind) ? 'is-changed' : ''}`} onClick={() => setSlot(kind)}>
              <span className="editor__slot-label">{KIND_SINGULAR[kind]}</span>
              <span className="editor__slot-value">{item ? item.name : 'Aucun'}</span>
              {item && !item.owned && <span className="iflag iflag--trial">Essai</span>}
            </button>
          )
        })}
        <button type="button" className={`editor__slot ${slot === 'featured' ? 'is-active' : ''} ${featuredChanged ? 'is-changed' : ''}`} onClick={() => setSlot('featured')}>
          <span className="editor__slot-label">Trophées mis en avant</span>
          <span className="editor__slot-value">{featured.length ? `${featured.length} / 3` : 'Aucun'}</span>
        </button>
      </nav>

      <section className="editor__picker">
        {slot === 'featured' ? (
          <>
            <header className="editor__picker-head">
              <div>
                <h2 className="center__subtitle">Trophées mis en avant</h2>
                <p className="is-muted">Jusqu’à 3 trophées obtenus, affichés sur votre profil dans l’ordre choisi.</p>
              </div>
            </header>
            {unlocked.length === 0 ? (
              <p className="is-muted">Débloquez un premier trophée pour le mettre en avant.</p>
            ) : (
              <div className="editor__trophies">
                {unlocked.map((trophy) => {
                  const position = (draft.featured ?? []).indexOf(trophy.id)
                  return (
                    <button key={trophy.id} type="button" aria-pressed={position >= 0} className={`editor__trophy ${position >= 0 ? 'is-picked' : ''}`} onClick={() => toggleTrophy(trophy.id)}>
                      <Medal rarity={trophy.rarity} icon={trophy.icon} size="small" />
                      <span>{trophy.name}</span>
                      {position >= 0 && <span className="editor__trophy-rank">{position + 1}</span>}
                    </button>
                  )
                })}
              </div>
            )}
          </>
        ) : (
          <>
            <header className="editor__picker-head">
              <div>
                <h2 className="center__subtitle">{KIND_LABEL[slot]}</h2>
                <p className="is-muted">{current ? `${current.name} · ${current.description}` : 'Rien d’équipé dans cet emplacement.'}</p>
              </div>
              <span className="catalog__toggle">
                Essayer les objets de la boutique
                <Toggle checked={showShop} onChange={setShowShop} label="Essayer les objets de la boutique" />
              </span>
            </header>
            <div className="editor__options">
              <button type="button" aria-pressed={!draft[slot]} className={`editor__option editor__option--none ${!draft[slot] ? 'is-picked' : ''}`} onClick={() => pick(slot, null)}>
                <span className="editor__none">
                  <Glyph name="lock" />
                </span>
                <span className="editor__option-name">Aucun</span>
              </button>
              {options.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={draft[slot] === item.id}
                  className={`editor__option rarity--${item.rarity} ${draft[slot] === item.id ? 'is-picked' : ''} ${item.owned ? '' : 'is-trial'}`}
                  onClick={() => pick(slot, item.id)}
                >
                  <ItemVisual item={item} avatarUrl={ctx.me.avatarUrl} username={ctx.me.username} />
                  <span className="editor__option-name">
                    <RarityTag rarity={item.rarity} short /> {item.name}
                  </span>
                  {!item.owned && (
                    <span className="editor__option-price">
                      <CoinAmount value={item.cost} label="none" size="tiny" />
                    </span>
                  )}
                </button>
              ))}
            </div>
            {options.length === 0 && (
              <p className="is-muted">
                Aucun objet de ce type dans votre inventaire.{' '}
                {!showShop && (
                  <button type="button" className="text-button" onClick={() => setShowShop(true)}>
                    Essayer ceux de la boutique
                  </button>
                )}
              </p>
            )}
          </>
        )}
      </section>

      <aside className="editor__preview">
        <ProfilePreview
          username={ctx.me.username}
          avatarUrl={ctx.me.avatarUrl}
          bannerUrl={ctx.me.bannerUrl}
          level={ctx.me.level}
          loadout={draft}
          titleName={draft.title ? (ctx.me.titles.get(draft.title) ?? null) : null}
          featured={featured}
        />
        {trying.length > 0 && (
          <div className="editor__trying">
            <strong>En essai, pas encore dans votre inventaire</strong>
            {trying.map((item) => (
              <div key={item.id} className="editor__trying-row">
                <span>{item.name}</span>
                <Button variant="primary" disabled={ctx.busy !== null || ctx.me.balance < item.cost} onClick={() => void ctx.buy(item)}>
                  {ctx.me.balance < item.cost ? `Il manque ${formatCoins(item.cost - ctx.me.balance)}` : `Acheter · ${formatCoins(item.cost)}`}
                </Button>
              </div>
            ))}
          </div>
        )}
        <div className="editor__actions">
          <Button variant="primary" disabled={!dirty || saving || trying.length > 0} onClick={() => void save()}>
            {saving ? 'Enregistrement…' : 'Enregistrer'}
          </Button>
          <Button disabled={!dirty || saving} onClick={() => setDraft(server)}>
            Annuler les changements
          </Button>
        </div>
        <p className="is-muted editor__note">
          {trying.length > 0
            ? 'Achetez les objets en essai, ou retirez-les, pour enregistrer.'
            : dirty
              ? 'Modifications non enregistrées.'
              : 'Votre profil est à jour.'}{' '}
          {settings.data && (
            <>
              Visible par {VISIBILITY_TEXT[settings.data.visibility]}.{' '}
              <button type="button" className="text-button" onClick={onOpenTrophies}>
                Confidentialité
              </button>
            </>
          )}
        </p>
      </aside>
    </div>
  )
}
