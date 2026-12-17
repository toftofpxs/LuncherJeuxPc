/**
 * GH Coins et Gaming Hub Store (`supabase/migrations/20270103000000_gh_coins.sql`).
 * Le serveur tient le solde, l'inventaire et l'équipement : le launcher lit,
 * demande un achat ou une personnalisation, et affiche ce que le serveur a
 * accepté. Aucun solde n'est calculé ni modifié ici.
 */
import { rpc } from './friendsService'
import type { CoinGain, CosmeticKind, ItemRarity, Loadout } from './trophyService'

export type Wallet = { balance: number; earned: number; spent: number }

export type StoreItem = {
  id: string
  kind: CosmeticKind
  name: string
  description: string
  rarity: ItemRarity
  unlock: 'default' | 'level' | 'trophy' | 'shop' | 'event'
  levelRequired: number
  trophyRequired: string | null
  trophyName: string | null
  cost: number
  collection: string | null
  availableFrom: string | null
  availableUntil: string | null
  /** Mise en boutique (nulle : catalogue d'origine). */
  releasedAt: string | null
  featured: boolean
  sort: number
  /** Achats des 30 derniers jours, tous joueurs. */
  popularity: number
  /** Achetable à l'instant (hors niveau et solde). */
  onSale: boolean
  owned: boolean
  acquiredAt: string | null
  /** GH Coins (ou anciens crédits) payés ; 0 : gagné. */
  paid: number | null
  equipped: boolean
}

export type StoreCollection = {
  id: string
  name: string
  tagline: string
  description: string
  accent: string
  startsAt: string | null
  endsAt: string | null
  items: number
  owned: number
}

export type CoinEntry = {
  id: number
  /** `admin` : correction de l'équipe Gaming Hub (positive ou négative). */
  kind: CoinGain['kind'] | 'purchase' | 'admin'
  amount: number
  balanceAfter: number
  reason: string
  itemId: string | null
  createdAt: string
}

export type Campaign = {
  id: string
  kind: 'season' | 'event' | 'community' | 'special'
  name: string
  description: string
  icon: string
  coins: number
  unit: 'count' | 'minutes'
  threshold: number
  progress: number
  communityTarget: number | null
  communityProgress: number | null
  rewardItem: string | null
  rewardItemName: string | null
  collection: string | null
  startsAt: string
  endsAt: string
  claimedAt: string | null
}

/** Emplacements de personnalisation, dans l'ordre de l'éditeur. */
export const SLOT_ORDER: CosmeticKind[] = ['banner', 'avatar', 'frame', 'background', 'theme', 'title', 'badge', 'effect', 'color', 'icon']

export const CAMPAIGN_LABEL: Record<Campaign['kind'], string> = {
  season: 'Défi saisonnier',
  event: 'Événement',
  community: 'Objectif communautaire',
  special: 'Récompense spéciale',
}

export const COIN_KIND_LABEL: Record<CoinEntry['kind'], string> = {
  trophy: 'Trophée',
  challenge: 'Défi hebdomadaire',
  season: 'Défi saisonnier',
  event: 'Événement',
  community: 'Objectif communautaire',
  special: 'Récompense spéciale',
  purchase: 'Achat',
  admin: 'Correction Gaming Hub',
}

const num = (value: unknown) => Number(value ?? 0)
const str = (value: unknown) => (value === null || value === undefined ? null : String(value))

export const coinService = {
  async wallet(): Promise<Wallet> {
    const raw = await rpc<Record<string, unknown>>('my_wallet')
    return { balance: num(raw?.balance), earned: num(raw?.earned), spent: num(raw?.spent) }
  },

  async catalog(): Promise<StoreItem[]> {
    const rows = await rpc<Record<string, unknown>[]>('store_catalog')
    return (rows ?? []).map((row) => ({
      id: String(row.id),
      kind: row.kind as CosmeticKind,
      name: String(row.name),
      description: String(row.description),
      rarity: row.rarity as ItemRarity,
      unlock: row.unlock as StoreItem['unlock'],
      levelRequired: num(row.level_required) || 1,
      trophyRequired: str(row.trophy_required),
      trophyName: str(row.trophy_name),
      cost: num(row.cost),
      collection: str(row.collection),
      availableFrom: str(row.available_from),
      availableUntil: str(row.available_until),
      releasedAt: str(row.released_at),
      featured: row.featured === true,
      sort: num(row.sort),
      popularity: num(row.popularity),
      onSale: row.on_sale === true,
      owned: row.owned === true,
      acquiredAt: str(row.acquired_at),
      paid: row.paid === null || row.paid === undefined ? null : num(row.paid),
      equipped: row.equipped === true,
    }))
  },

  async collections(): Promise<StoreCollection[]> {
    const rows = await rpc<Record<string, unknown>[]>('store_collections')
    return (rows ?? []).map((row) => ({
      id: String(row.id),
      name: String(row.name),
      tagline: String(row.tagline),
      description: String(row.description),
      accent: String(row.accent),
      startsAt: str(row.starts_at),
      endsAt: str(row.ends_at),
      items: num(row.items),
      owned: num(row.owned),
    }))
  },

  /** Achat ; renvoie le solde restant. */
  buy: async (item: string) => num(await rpc<number>('buy_cosmetic', { item })),

  equip: (slot: CosmeticKind, item: string | null) => rpc<void>('equip_cosmetic', { slot, item }),

  /** Enregistre plusieurs emplacements (et les trophées mis en avant) d'un coup. */
  saveLoadout: async (changes: Loadout) => (await rpc<Loadout>('save_loadout', { changes })) ?? {},

  async history(before: number | null = null, pageSize = 50): Promise<CoinEntry[]> {
    const rows = await rpc<Record<string, unknown>[]>('coin_history', { before, page_size: pageSize })
    return (rows ?? []).map((row) => ({
      id: num(row.id),
      kind: row.kind as CoinEntry['kind'],
      amount: num(row.amount),
      balanceAfter: num(row.balance_after),
      reason: String(row.reason),
      itemId: str(row.item_id),
      createdAt: String(row.created_at),
    }))
  },

  async campaigns(): Promise<Campaign[]> {
    const rows = await rpc<Record<string, unknown>[]>('coin_campaigns')
    return (rows ?? []).map((row) => ({
      id: String(row.id),
      kind: row.kind as Campaign['kind'],
      name: String(row.name),
      description: String(row.description),
      icon: String(row.icon),
      coins: num(row.coins),
      unit: row.unit === 'minutes' ? 'minutes' : 'count',
      threshold: num(row.threshold) || 1,
      progress: num(row.progress),
      communityTarget: row.community_target === null || row.community_target === undefined ? null : num(row.community_target),
      communityProgress: row.community_progress === null || row.community_progress === undefined ? null : num(row.community_progress),
      rewardItem: str(row.reward_item),
      rewardItemName: str(row.reward_item_name),
      collection: str(row.collection),
      startsAt: String(row.starts_at),
      endsAt: String(row.ends_at),
      claimedAt: str(row.claimed_at),
    }))
  },
}

/* ---------------- Présentation ---------------- */

/** « 2 450 » (espace fine insécable des milliers). */
export const formatCoins = (value: number) => Math.round(value).toLocaleString('fr-FR')

/** Nouveauté : mise en boutique depuis moins de 30 jours. */
export const isNew = (item: Pick<StoreItem, 'releasedAt'>, now = Date.now()) =>
  !!item.releasedAt && Date.parse(item.releasedAt) <= now && now - Date.parse(item.releasedAt) < 30 * 86_400_000

/** Objet à durée limitée encore en vente. */
export const isLimited = (item: Pick<StoreItem, 'availableUntil' | 'onSale'>) => item.onSale && !!item.availableUntil

/** Objet d'une collection pas encore ouverte. */
export const isUpcoming = (item: Pick<StoreItem, 'availableFrom'>, now = Date.now()) => !!item.availableFrom && Date.parse(item.availableFrom) > now

/** Pourquoi un objet n'est pas achetable par ce joueur, ou `null`. */
export function blocker(item: StoreItem, level: number, balance: number): string | null {
  if (item.owned) return null
  if (item.unlock === 'event') return 'Récompense d’événement'
  if (item.unlock === 'level') return `Offert au niveau ${item.levelRequired}`
  if (item.unlock === 'trophy') return `Trophée « ${item.trophyName ?? item.trophyRequired} »`
  if (item.unlock === 'default') return 'Offert'
  if (!item.onSale) return isUpcoming(item) ? `En vente le ${new Date(item.availableFrom!).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}` : 'Plus en vente'
  if (level < item.levelRequired) return `Niveau ${item.levelRequired} requis`
  if (balance < item.cost) return `Il manque ${formatCoins(item.cost - balance)} GH Coins`
  return null
}

/** Temps restant avant la fin de la vente : « 3 j », « 5 h », « 12 min ». */
export function timeLeft(until: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.floor((Date.parse(until) - now) / 60_000))
  if (minutes >= 2 * 1440) return `${Math.floor(minutes / 1440)} j`
  if (minutes >= 60) return `${Math.floor(minutes / 60)} h`
  return `${Math.max(1, minutes)} min`
}
