/**
 * Gaming Hub Store : boutique de cosmétiques payés en GH Coins, collections,
 * personnalisation du profil, inventaire, gains et historique. Tout est lu
 * sur le serveur et y est décidé (solde, achats, équipement) ; la page relit
 * après chaque action et quand le Hub revient au premier plan.
 */
import { useMemo, useState, type CSSProperties } from 'react'
import { playSfx } from '../../audio/sfx'
import { useFriends } from '../../hooks/useFriends'
import { useNow } from '../../hooks/useNow'
import { useRemote } from '../../hooks/useRemote'
import { trophyActions, useTrophies } from '../../hooks/useTrophies'
import { coinService, formatCoins, isLimited, isNew, isUpcoming, timeLeft, type StoreCollection, type StoreItem } from '../../services/coinService'
import { avatarUrl, friendlyError } from '../../services/friendsService'
import { ITEM_RARITIES, ITEM_RARITY_LABEL, KIND_LABEL, KIND_SINGULAR, trophyService, type CosmeticKind, type ItemRarity, type Trophy } from '../../services/trophyService'
import { GHSTORE_SECTIONS, type GhStoreSection } from '../../types/coins'
import { Button, Segmented, Toggle } from '../Controls'
import { Medal } from '../trophies/TrophyArt'
import { shortDate } from '../trophies/trophyLook'
import { CoinAmount, GhCoin } from './CoinArt'
import { CustomizeSection } from './CustomizeSection'
import { EarnSection, HistorySection } from './CoinSections'
import { ItemDialog, type Me } from './ItemDialog'
import { ItemVisual, RarityTag } from './ItemVisual'
import { ProfilePreview } from './ProfilePreview'
import '../perf/perf.css'
import '../friends/player.css'
import '../trophies/trophies.css'
import './coins.css'

type Props = {
  section: GhStoreSection
  onSectionChange: (section: GhStoreSection) => void
  onNotice: (message: string) => void
  onOpenFriends: () => void
  onOpenTrophies: (target?: string) => void
}

/** Catégories de la boutique (filtres). */
const CATEGORIES: CosmeticKind[] = ['banner', 'avatar', 'frame', 'background', 'badge', 'title', 'effect', 'theme', 'color', 'icon']
const RARITY_RANK: Record<ItemRarity, number> = { common: 0, rare: 1, epic: 2, legendary: 3 }

/** Ce qu'il faut à toutes les sections. */
export type StoreCtx = {
  items: StoreItem[]
  collections: StoreCollection[]
  me: Me
  catalog: Trophy[]
  busy: string | null
  open: (item: StoreItem) => void
  buy: (item: StoreItem) => Promise<boolean>
  equip: (item: StoreItem, on: boolean) => Promise<void>
}

/* ------------------------------------------------------------------ */
/* Vignette d'objet                                                    */
/* ------------------------------------------------------------------ */

export function ItemTile({ item, ctx, showDate = false }: { item: StoreItem; ctx: StoreCtx; showDate?: boolean }) {
  const collection = item.collection ? ctx.collections.find((entry) => entry.id === item.collection) : null
  const affordable = item.unlock === 'shop' && item.onSale && ctx.me.balance >= item.cost && ctx.me.level >= item.levelRequired
  return (
    <button
      type="button"
      className={`itile rarity--${item.rarity} ${item.owned ? 'is-owned' : ''} ${item.equipped ? 'is-equipped' : ''}`}
      style={collection ? ({ '--collection': collection.accent } as CSSProperties) : undefined}
      onClick={() => ctx.open(item)}
    >
      <span className="itile__stage">
        <ItemVisual item={item} avatarUrl={ctx.me.avatarUrl} username={ctx.me.username} />
        <span className="itile__flags">
          {item.equipped ? (
            <span className="iflag iflag--equipped">Porté</span>
          ) : item.owned ? (
            <span className="iflag iflag--owned">Possédé</span>
          ) : isLimited(item) ? (
            <span className="iflag iflag--limited">Encore {timeLeft(item.availableUntil!)}</span>
          ) : isNew(item) ? (
            <span className="iflag iflag--new">Nouveau</span>
          ) : null}
        </span>
      </span>
      <span className="itile__plate">
        <span className="itile__kind">
          <RarityTag rarity={item.rarity} short />
          {KIND_SINGULAR[item.kind]}
          {collection && <em>{collection.name}</em>}
        </span>
        <strong className="itile__name">{item.name}</strong>
        <span className="itile__price">
          {item.owned ? (
            showDate && item.acquiredAt ? (
              <small>Obtenu le {shortDate(item.acquiredAt)}</small>
            ) : (
              <small>Dans votre inventaire</small>
            )
          ) : item.unlock === 'shop' && item.onSale ? (
            <span className={affordable ? '' : 'is-short'}>
              <CoinAmount value={item.cost} label="none" />
            </span>
          ) : item.unlock === 'shop' && isUpcoming(item) ? (
            <small>Bientôt</small>
          ) : item.unlock === 'shop' ? (
            <small>Plus en vente</small>
          ) : (
            <small>{item.unlock === 'event' ? 'Récompense d’événement' : item.unlock === 'level' ? `Niveau ${item.levelRequired}` : 'Récompense de trophée'}</small>
          )}
        </span>
      </span>
    </button>
  )
}

function Row({ title, hint, items, ctx }: { title: string; hint?: string; items: StoreItem[]; ctx: StoreCtx }) {
  if (!items.length) return null
  return (
    <section className="irow">
      <header className="irow__head">
        <h2 className="center__subtitle">{title}</h2>
        {hint && <span className="is-muted">{hint}</span>}
      </header>
      <div className="irow__track">
        {items.map((item) => (
          <ItemTile key={item.id} item={item} ctx={ctx} />
        ))}
      </div>
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* Boutique                                                            */
/* ------------------------------------------------------------------ */

function Spotlight({ items, ctx }: { items: StoreItem[]; ctx: StoreCtx }) {
  const [index, setIndex] = useState(0)
  const current = items[Math.min(index, items.length - 1)]
  if (!current) return null
  const collection = current.collection ? ctx.collections.find((entry) => entry.id === current.collection) : null
  const titleName = current.kind === 'title' ? current.name : ctx.me.loadout.title ? (ctx.me.titles.get(ctx.me.loadout.title) ?? null) : null
  return (
    <section className={`spot rarity--${current.rarity}`} style={collection ? ({ '--collection': collection.accent } as CSSProperties) : undefined}>
      <div className="spot__glow" aria-hidden />
      <div className="spot__info" key={current.id}>
        <span className="spot__eyebrow">À la une{collection ? ` · Collection ${collection.name}` : ''}</span>
        <h2 className="spot__name">{current.name}</h2>
        <RarityTag rarity={current.rarity} />
        <p className="spot__description">{current.description}</p>
        <div className="spot__buy">
          {current.owned ? <span className="spot__owned">Dans votre inventaire</span> : <CoinAmount value={current.cost} size="large" />}
          {isLimited(current) && <span className="iflag iflag--limited">Encore {timeLeft(current.availableUntil!)}</span>}
        </div>
        <div className="spot__actions">
          <Button variant="primary" onClick={() => ctx.open(current)}>
            {current.owned ? 'Voir l’objet' : 'Découvrir'}
          </Button>
        </div>
      </div>
      <div className="spot__stage" key={`stage-${current.id}`}>
        <ProfilePreview
          username={ctx.me.username}
          avatarUrl={ctx.me.avatarUrl}
          bannerUrl={ctx.me.bannerUrl}
          level={ctx.me.level}
          loadout={{ ...ctx.me.loadout, [current.kind]: current.id }}
          titleName={titleName}
          featured={ctx.me.featured}
        />
      </div>
      {items.length > 1 && (
        <div className="spot__picker" role="tablist" aria-label="Objets à la une">
          {items.map((item, position) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={position === index}
              className={`spot__thumb rarity--${item.rarity} ${position === index ? 'is-active' : ''}`}
              onClick={() => setIndex(position)}
              onFocus={() => setIndex(position)}
              title={item.name}
            >
              <ItemVisual item={item} avatarUrl={ctx.me.avatarUrl} username={ctx.me.username} />
            </button>
          ))}
        </div>
      )}
    </section>
  )
}

function LimitedStrip({ collection, items, ctx }: { collection: StoreCollection; items: StoreItem[]; ctx: StoreCtx }) {
  return (
    <section className="limited" style={{ '--collection': collection.accent } as CSSProperties}>
      <header className="limited__head">
        <div>
          <span className="limited__eyebrow">Collection temporaire</span>
          <h2>Collection {collection.name}</h2>
          <p className="is-muted">{collection.tagline}</p>
        </div>
        <span className="limited__clock">
          <small>Fin de la vente</small>
          <strong>{timeLeft(collection.endsAt!)}</strong>
        </span>
      </header>
      <div className="irow__track">
        {items.map((item) => (
          <ItemTile key={item.id} item={item} ctx={ctx} />
        ))}
      </div>
    </section>
  )
}

function Shop({ ctx }: { ctx: StoreCtx }) {
  const [kind, setKind] = useState<CosmeticKind | 'all'>('all')
  const [rarity, setRarity] = useState<ItemRarity | 'all'>('all')
  const [sort, setSort] = useState<'featured' | 'price_up' | 'price_down' | 'rarity'>('featured')
  const [hideOwned, setHideOwned] = useState(false)
  const now = useNow()

  const forSale = ctx.items.filter((item) => item.unlock === 'shop' && item.onSale)
  const featured = forSale.filter((item) => item.featured).slice(0, 6)
  const fresh = forSale.filter((item) => isNew(item, now) && !item.featured).sort((a, b) => (b.releasedAt ?? '').localeCompare(a.releasedAt ?? '')).slice(0, 12)
  const popular = forSale.filter((item) => item.popularity > 0).sort((a, b) => b.popularity - a.popularity).slice(0, 10)
  const limited = ctx.collections.filter((entry) => entry.endsAt && Date.parse(entry.endsAt) > now && (!entry.startsAt || Date.parse(entry.startsAt) <= now))

  const grid = forSale
    .filter((item) => (kind === 'all' || item.kind === kind) && (rarity === 'all' || item.rarity === rarity) && !(hideOwned && item.owned))
    .sort((a, b) =>
      sort === 'price_up'
        ? a.cost - b.cost
        : sort === 'price_down'
          ? b.cost - a.cost
          : sort === 'rarity'
            ? RARITY_RANK[b.rarity] - RARITY_RANK[a.rarity] || a.cost - b.cost
            : Number(b.featured) - Number(a.featured) || a.sort - b.sort,
    )

  return (
    <>
      <Spotlight items={featured} ctx={ctx} />
      {limited.map((collection) => (
        <LimitedStrip key={collection.id} collection={collection} items={forSale.filter((item) => item.collection === collection.id)} ctx={ctx} />
      ))}
      <Row title="Nouveautés" hint="Arrivés ces 30 derniers jours" items={fresh} ctx={ctx} />
      <Row title="Populaires" hint="Les plus achetés ce mois-ci" items={popular} ctx={ctx} />

      <section className="catalog">
        <header className="irow__head">
          <h2 className="center__subtitle">Tout le catalogue</h2>
          <span className="is-muted">
            {grid.length} objet{grid.length > 1 ? 's' : ''}
          </span>
        </header>
        <div className="ichips" role="radiogroup" aria-label="Catégorie">
          {(['all', ...CATEGORIES] as const).map((value) => (
            <button key={value} type="button" role="radio" aria-checked={kind === value} className={`ichip ${kind === value ? 'is-active' : ''}`} onClick={() => setKind(value)}>
              {value === 'all' ? 'Tout' : KIND_LABEL[value]}
            </button>
          ))}
        </div>
        <div className="player-toolbar">
          <Segmented
            label="Rareté"
            value={rarity}
            onChange={setRarity}
            options={[{ value: 'all', label: 'Toutes' }, ...ITEM_RARITIES.map((value) => ({ value, label: ITEM_RARITY_LABEL[value] }))]}
          />
          <Segmented
            label="Tri"
            value={sort}
            onChange={setSort}
            options={[
              { value: 'featured', label: 'Sélection' },
              { value: 'rarity', label: 'Rareté' },
              { value: 'price_up', label: 'Prix ↑' },
              { value: 'price_down', label: 'Prix ↓' },
            ]}
          />
          <span className="catalog__toggle">
            Masquer les objets possédés
            <Toggle checked={hideOwned} onChange={setHideOwned} label="Masquer les objets possédés" />
          </span>
        </div>
        {grid.length === 0 ? (
          <p className="is-muted">Rien dans cette sélection.</p>
        ) : (
          <div className="igrid">
            {grid.map((item) => (
              <ItemTile key={item.id} item={item} ctx={ctx} />
            ))}
          </div>
        )}
      </section>
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Collections                                                         */
/* ------------------------------------------------------------------ */

function collectionStatus(collection: StoreCollection, now = Date.now()): { label: string; tone: 'permanent' | 'limited' | 'upcoming' | 'ended' } {
  const long = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })
  if (collection.startsAt && Date.parse(collection.startsAt) > now) return { label: `Ouvre le ${long(collection.startsAt)}`, tone: 'upcoming' }
  if (collection.endsAt && Date.parse(collection.endsAt) <= now) return { label: 'Vente terminée', tone: 'ended' }
  if (collection.endsAt) return { label: `Jusqu’au ${long(collection.endsAt)} · encore ${timeLeft(collection.endsAt)}`, tone: 'limited' }
  return { label: 'Collection permanente', tone: 'permanent' }
}

function Collections({ ctx }: { ctx: StoreCtx }) {
  return (
    <div className="collections">
      {ctx.collections.map((collection) => {
        const items = ctx.items.filter((item) => item.collection === collection.id)
        const status = collectionStatus(collection)
        return (
          <section key={collection.id} className={`coll coll--${status.tone}`} style={{ '--collection': collection.accent } as CSSProperties}>
            <header className="coll__head">
              <div className="coll__text">
                <span className={`coll__status coll__status--${status.tone}`}>{status.label}</span>
                <h2>{collection.name}</h2>
                <p className="coll__tagline">{collection.tagline}</p>
                <p className="is-muted">{collection.description}</p>
              </div>
              <div className="coll__progress">
                <strong>
                  {collection.owned}
                  <small> / {items.length}</small>
                </strong>
                <span>objets possédés</span>
                <span className="coll__bar">
                  <span style={{ transform: `scaleX(${items.length ? collection.owned / items.length : 0})` }} />
                </span>
              </div>
            </header>
            <div className="irow__track">
              {items.map((item) => (
                <ItemTile key={item.id} item={item} ctx={ctx} />
              ))}
            </div>
          </section>
        )
      })}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Inventaire                                                          */
/* ------------------------------------------------------------------ */

function Inventory({ ctx, onShop }: { ctx: StoreCtx; onShop: () => void }) {
  const [kind, setKind] = useState<CosmeticKind | 'all'>('all')
  const [sort, setSort] = useState<'recent' | 'rarity' | 'name'>('recent')
  const owned = ctx.items.filter((item) => item.owned)
  const list = owned
    .filter((item) => kind === 'all' || item.kind === kind)
    .sort((a, b) =>
      sort === 'rarity'
        ? RARITY_RANK[b.rarity] - RARITY_RANK[a.rarity] || a.name.localeCompare(b.name, 'fr')
        : sort === 'name'
          ? a.name.localeCompare(b.name, 'fr')
          : (b.acquiredAt ?? '').localeCompare(a.acquiredAt ?? ''),
    )
  const counts = new Map<CosmeticKind, number>()
  for (const item of owned) counts.set(item.kind, (counts.get(item.kind) ?? 0) + 1)
  const equipped = owned.filter((item) => item.equipped).length

  return (
    <>
      <div className="inv-head">
        <div className="inv-stat">
          <strong>{owned.length}</strong>
          <span>objets possédés</span>
        </div>
        <div className="inv-stat">
          <strong>{equipped}</strong>
          <span>équipés en ce moment</span>
        </div>
        <div className="inv-stat">
          <strong>{owned.filter((item) => item.rarity === 'legendary').length}</strong>
          <span>légendaires</span>
        </div>
        <p className="is-muted inv-head__note">Vos objets sont liés à votre compte : ils restent à vous après une déconnexion, une réinstallation ou leur retrait de la boutique.</p>
      </div>
      <div className="ichips" role="radiogroup" aria-label="Catégorie">
        <button type="button" role="radio" aria-checked={kind === 'all'} className={`ichip ${kind === 'all' ? 'is-active' : ''}`} onClick={() => setKind('all')}>
          Tout <small>{owned.length}</small>
        </button>
        {CATEGORIES.filter((value) => counts.has(value)).map((value) => (
          <button key={value} type="button" role="radio" aria-checked={kind === value} className={`ichip ${kind === value ? 'is-active' : ''}`} onClick={() => setKind(value)}>
            {KIND_LABEL[value]} <small>{counts.get(value)}</small>
          </button>
        ))}
      </div>
      <div className="player-toolbar">
        <Segmented
          label="Tri"
          value={sort}
          onChange={setSort}
          options={[
            { value: 'recent', label: 'Plus récents' },
            { value: 'rarity', label: 'Rareté' },
            { value: 'name', label: 'Nom' },
          ]}
        />
      </div>
      {owned.length === 0 ? (
        <section className="perf-card inv-empty">
          <GhCoin size="large" />
          <p>Votre inventaire est vide pour l’instant. Gagnez des GH Coins avec vos trophées et vos défis, puis offrez-vous votre premier objet.</p>
          <Button variant="primary" onClick={onShop}>
            Parcourir la boutique
          </Button>
        </section>
      ) : (
        <div className="igrid">
          {list.map((item) => (
            <ItemTile key={item.id} item={item} ctx={ctx} showDate />
          ))}
        </div>
      )}
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export function GhStorePage({ section, onSectionChange, onNotice, onOpenFriends, onOpenTrophies }: Props) {
  const friends = useFriends()
  const trophies = useTrophies()
  const [reload, setReload] = useState(0)
  const [opened, setOpened] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [trial, setTrial] = useState<{ kind: CosmeticKind; id: string; at: number } | null>(null)
  const userId = friends.userId
  const items = useRemote(() => (userId ? coinService.catalog() : Promise.resolve([] as StoreItem[])), [userId, trophies.version, reload])
  const collections = useRemote(() => (userId ? coinService.collections() : Promise.resolve([] as StoreCollection[])), [userId, trophies.version, reload])
  const wallet = useRemote(() => (userId ? coinService.wallet() : Promise.resolve(null)), [userId, trophies.version, reload])
  const catalog = useRemote(() => (userId ? trophyService.catalog() : Promise.resolve([] as Trophy[])), [userId, trophies.version])

  const profile = trophies.profile
  const balance = trophies.coins ?? wallet.data?.balance ?? profile?.coins ?? 0
  const titles = useMemo(() => new Map((items.data ?? []).filter((item) => item.kind === 'title').map((item) => [item.id, item.name])), [items.data])
  const me: Me = useMemo(() => {
    const loadout = profile?.loadout ?? {}
    const byId = new Map((catalog.data ?? []).map((trophy) => [trophy.id, trophy]))
    return {
      username: profile?.username ?? friends.me?.username ?? '',
      avatarUrl: profile?.avatarUrl ?? null,
      bannerUrl: avatarUrl(friends.me?.bannerPath ?? null),
      level: profile?.level ?? 1,
      balance,
      loadout,
      titles,
      featured: (loadout.featured ?? []).map((id) => byId.get(id)).filter((trophy): trophy is Trophy => !!trophy),
    }
  }, [profile, friends.me, balance, titles, catalog.data])

  const refreshAll = () => {
    setReload((value) => value + 1)
    void trophyActions.reloadProfile()
  }

  const ctx: StoreCtx = {
    items: items.data ?? [],
    collections: collections.data ?? [],
    me,
    catalog: catalog.data ?? [],
    busy,
    open: (item) => setOpened(item.id),
    async buy(item) {
      setBusy(item.id)
      try {
        const left = await coinService.buy(item.id)
        trophyActions.setCoins(left)
        playSfx('confirm')
        onNotice(`${item.name} rejoint votre inventaire.`)
        refreshAll()
        // Un achat peut débloquer un trophée (« Première emplette »…).
        trophyActions.refresh()
        return true
      } catch (failure) {
        onNotice(friendlyError(failure))
        refreshAll()
        return false
      } finally {
        setBusy(null)
      }
    },
    async equip(item, on) {
      setBusy(item.id)
      try {
        await coinService.equip(item.kind, on ? item.id : null)
        onNotice(on ? `${item.name} équipé.` : `${item.name} retiré.`)
        refreshAll()
        trophyActions.refresh()
      } catch (failure) {
        onNotice(friendlyError(failure))
      } finally {
        setBusy(null)
      }
    },
  }

  if (!friends.configured || (friends.ready && !userId))
    return (
      <div className="page player ghstore">
        <div className="player-main player-main--alone">
          <section className="perf-card trophy-empty">
            <GhCoin size="hero" />
            <h1 className="page__title">Gaming Hub Store</h1>
            <p className="is-muted">
              {friends.configured
                ? 'Connectez-vous à votre compte Gaming Hub pour gagner des GH Coins, personnaliser votre profil et retrouver votre inventaire sur tous vos PC.'
                : 'Le service en ligne du Gaming Hub n’est pas configuré dans cette version.'}
            </p>
            {friends.configured && (
              <Button variant="primary" onClick={onOpenFriends}>
                Se connecter
              </Button>
            )}
          </section>
        </div>
      </div>
    )

  const current = opened ? ctx.items.find((item) => item.id === opened) : null
  const error = items.error ?? collections.error
  const ready = items.data && collections.data && profile

  let body
  if (error) body = <p className="settings__note is-error">{/Fonction pas encore disponible/.test(error) ? 'Le Gaming Hub Store n’est pas encore disponible : le service en ligne du Hub doit être mis à jour.' : error}</p>
  else if (!ready) body = <p className="is-muted">Chargement de la boutique…</p>
  else if (section === 'shop') body = <Shop ctx={ctx} />
  else if (section === 'collections') body = <Collections ctx={ctx} />
  else if (section === 'customize')
    body = (
      <CustomizeSection
        key={trial?.at ?? 'editor'}
        ctx={ctx}
        trial={trial}
        onSaved={(message) => {
          onNotice(message)
          refreshAll()
          trophyActions.refresh()
        }}
        onNotice={onNotice}
        onOpenTrophies={() => onOpenTrophies('trophies/rewards')}
      />
    )
  else if (section === 'inventory') body = <Inventory ctx={ctx} onShop={() => onSectionChange('shop')} />
  else if (section === 'earn') body = <EarnSection version={trophies.version} onOpenTrophies={onOpenTrophies} />
  else body = <HistorySection version={trophies.version + reload} wallet={wallet.data} />

  return (
    <div className="page player ghstore">
      <div className="player-main player-main--alone">
        <section className="ghstore-hero">
          <div className="ghstore-hero__title">
            <span className="ghstore-hero__eyebrow">Boutique officielle</span>
            <h1 className="page__title">Gaming Hub Store</h1>
            <p className="is-muted">Bannières, avatars, cadres, thèmes et effets pour habiller votre profil. Uniquement avec des GH Coins gagnés en jouant.</p>
          </div>
          <button type="button" className={`wallet ${trophies.coinPulse ? 'is-pulsing' : ''}`} onClick={() => onSectionChange('history')} title="Historique des GH Coins">
            <GhCoin size="large" />
            <span className="wallet__text">
              <span className="wallet__label">Votre solde</span>
              <strong className="wallet__value">{formatCoins(balance)}</strong>
              <span className="wallet__unit">GH Coins</span>
            </span>
            {wallet.data && (
              <span className="wallet__totals">
                <span>
                  Gagnés <strong>{formatCoins(wallet.data.earned)}</strong>
                </span>
                <span>
                  Dépensés <strong>{formatCoins(wallet.data.spent)}</strong>
                </span>
              </span>
            )}
          </button>
        </section>
        <nav className="player-nav ghstore__nav" aria-label="Sections du Gaming Hub Store">
          {GHSTORE_SECTIONS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`tab ${item.id === section ? 'is-active' : ''}`}
              aria-current={item.id === section ? 'true' : undefined}
              onClick={() => onSectionChange(item.id)}
            >
              {item.label}
            </button>
          ))}
        </nav>
        <div className="player-body" key={section}>
          {body}
        </div>
      </div>
      {current && (
        <ItemDialog
          item={current}
          me={me}
          collectionName={current.collection ? (ctx.collections.find((entry) => entry.id === current.collection)?.name ?? null) : null}
          busy={busy === current.id}
          onClose={() => setOpened(null)}
          onBuy={ctx.buy}
          onEquip={ctx.equip}
          onTry={(item) => {
            setOpened(null)
            setTrial({ kind: item.kind, id: item.id, at: Date.now() })
            onSectionChange('customize')
          }}
        />
      )}
    </div>
  )
}

/** Petite pastille de la barre du haut : solde et animation d'un gain. */
export function CoinPill({ onOpen, active }: { onOpen: () => void; active: boolean }) {
  const { coins, coinPulse } = useTrophies()
  if (coins === null) return null
  const fresh = coinPulse !== null
  return (
    <button type="button" className={`coin-pill ${active ? 'is-current' : ''} ${fresh ? 'is-pulsing' : ''}`} onClick={onOpen} title="Gaming Hub Store" aria-label={`Gaming Hub Store, ${formatCoins(coins)} GH Coins`}>
      <GhCoin size="small" spin={!!fresh} key={coinPulse?.at ?? 0} />
      <strong>{formatCoins(coins)}</strong>
      {fresh && (
        <span className="coin-pill__gain" key={`g-${coinPulse!.at}`}>
          +{formatCoins(coinPulse!.amount)}
        </span>
      )}
    </button>
  )
}

/** Médailles des trophées mis en avant (profil des autres joueurs). */
export function FeaturedTrophies({ ids, catalog }: { ids: string[] | undefined; catalog: Trophy[] }) {
  const byId = new Map(catalog.map((trophy) => [trophy.id, trophy]))
  const list = (ids ?? []).map((id) => byId.get(id)).filter((trophy): trophy is Trophy => !!trophy)
  if (!list.length) return null
  return (
    <ul className="featured-trophies" aria-label="Trophées mis en avant">
      {list.map((trophy) => (
        <li key={trophy.id} title={`${trophy.name} — ${trophy.description}`}>
          <Medal rarity={trophy.rarity} icon={trophy.icon} size="small" />
          <span>{trophy.name}</span>
        </li>
      ))}
    </ul>
  )
}
