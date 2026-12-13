/**
 * « Rejoindre la partie » : un adaptateur par plateforme, qui dit ce qui est
 * réellement possible pour l'activité d'un ami. Règle : jamais de bouton
 * sans mécanisme officiel et fiable derrière.
 *
 * - Steam : URI officielles du client Steam (`steam://joinlobby`,
 *   `steam://connect`), avec un salon ou un serveur relevé par la Steam Web
 *   API (fonction Edge `steam-presence`). Bouton seulement si Steam l'a
 *   signalé il y a moins de 3 minutes et si le jeu est installé ici.
 * - Epic Games : la présence et les sessions (Epic Online Services) ne sont
 *   accessibles qu'au jeu lui-même, avec ses identifiants : un launcher tiers
 *   ne peut ni les lire ni les rejoindre. Indication seulement.
 * - Xbox / Microsoft Store : invitations et sessions (Xbox Live, MPSD)
 *   propres à chaque jeu ; elles se gèrent dans le jeu, l'app Xbox ou la Game
 *   Bar. Indication seulement.
 * - Autres plateformes : pas de mécanisme connu, rien n'est proposé.
 *
 * Ajouter une plateforme : écrire un `JoinAdapter` et l'ajouter à `ADAPTERS`.
 */
import type { ActivityPlatform, FriendActivity } from '../services/friendsService'
import { socialSystemService } from '../services/socialSystemService'

export type JoinOption =
  /** Rejoindre réellement possible. */
  | { kind: 'join'; label: string; detail: string; run: () => Promise<void> }
  /** Pas de « Rejoindre » ici, mais une indication utile. */
  | { kind: 'hint'; detail: string }

export type JoinContext = {
  /** Le jeu est installé sur ce PC (même plateforme, même identifiant). */
  installed: (platform: ActivityPlatform, platformId: string) => boolean
}

export interface JoinAdapter {
  platform: ActivityPlatform
  evaluate(activity: FriendActivity, context: JoinContext): JoinOption | null
}

export const PLATFORM_NAMES: Record<ActivityPlatform, string> = {
  steam: 'Steam',
  epic: 'Epic Games',
  ubisoft: 'Ubisoft Connect',
  ea: 'EA app',
  xbox: 'Xbox / Microsoft Store',
  rockstar: 'Rockstar Games',
  other: 'Autre',
  custom: 'Jeu ajouté',
}

/** « Fortnite · Epic Games · depuis 25 min » (texte court). */
export function activityText(activity: Pick<FriendActivity, 'game' | 'platform' | 'startedAt'>): string {
  const parts = [activity.game]
  if (activity.platform) parts.push(PLATFORM_NAMES[activity.platform])
  if (activity.startedAt) {
    const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(activity.startedAt)) / 60_000))
    parts.push(minutes < 60 ? `depuis ${minutes} min` : `depuis ${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`)
  }
  return parts.join(' · ')
}

const steam: JoinAdapter = {
  platform: 'steam',
  evaluate(activity, context) {
    const join = activity.steamJoin
    if (!join || join.appid !== activity.platformId) {
      return { kind: 'hint', detail: 'Pas de partie rejoignable signalée par Steam. Une invitation dans le jeu ou dans Steam reste possible.' }
    }
    if (!context.installed('steam', join.appid)) {
      return { kind: 'hint', detail: 'Partie rejoignable, mais ce jeu n’est pas installé sur ce PC.' }
    }
    return {
      kind: 'join',
      label: 'Rejoindre la partie',
      detail: join.lobby
        ? 'Steam ouvrira le jeu et rejoindra son salon (refusé si le salon est privé ou réservé à ses amis Steam).'
        : 'Steam ouvrira le jeu et se connectera à son serveur.',
      run: () => socialSystemService.joinSteam(join),
    }
  },
}

const epic: JoinAdapter = {
  platform: 'epic',
  evaluate: () => ({ kind: 'hint', detail: 'Pour le rejoindre : invitation dans le jeu ou dans la liste d’amis Epic Games.' }),
}

const xbox: JoinAdapter = {
  platform: 'xbox',
  evaluate: () => ({ kind: 'hint', detail: 'Pour le rejoindre : invitation dans le jeu, l’app Xbox ou la Game Bar (Win + G).' }),
}

const ADAPTERS: JoinAdapter[] = [steam, epic, xbox]

/** Option proposée pour l'activité d'un ami (`null` : rien à proposer). */
export function joinOption(activity: FriendActivity | null, context: JoinContext): JoinOption | null {
  if (!activity?.platform) return null
  return ADAPTERS.find((adapter) => adapter.platform === activity.platform)?.evaluate(activity, context) ?? null
}
