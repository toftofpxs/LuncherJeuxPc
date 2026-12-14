/**
 * Guides de découverte : progression enregistrée par compte dans Supabase,
 * avec une copie locale qui sert hors connexion et rattrape le serveur plus
 * tard. Deux guides aux états indépendants :
 *   - `gaming` : Get Started (`supabase/migrations/20261220000000_onboarding.sql`) ;
 *   - `social` : découverte du Social (`20261221000000_social_onboarding.sql`).
 * Terminer l'un ne termine jamais l'autre.
 *
 * Règle : un guide ne s'ouvre de lui-même que si l'on sait qu'il n'a jamais
 * été terminé. Dans le doute (serveur injoignable sans copie locale,
 * migration pas encore appliquée), il ne s'ouvre pas : il reste accessible
 * depuis les paramètres.
 */
import { friendsConfigured, supabase } from './friendsService'

export type Guide = 'gaming' | 'social'

export type OnboardingState = {
  /** Dernière étape vue (reprise si le Hub a été fermé en cours de route). */
  step: number
  completed: boolean
}

type LocalRecord = OnboardingState & { skipped: boolean; synced: boolean }

const API: Record<Guide, { read: string; save: string; key: string }> = {
  gaming: { read: 'my_onboarding', save: 'save_onboarding', key: 'gaming-hub:onboarding' },
  social: { read: 'my_social_onboarding', save: 'save_social_onboarding', key: 'gaming-hub:onboarding-social' },
}

const localKey = (guide: Guide, userId: string) => `${API[guide].key}:${userId}`

function readLocal(guide: Guide, userId: string): LocalRecord | null {
  try {
    const raw = window.localStorage.getItem(localKey(guide, userId))
    return raw ? (JSON.parse(raw) as LocalRecord) : null
  } catch {
    return null
  }
}

function writeLocal(guide: Guide, userId: string, record: LocalRecord) {
  try {
    window.localStorage.setItem(localKey(guide, userId), JSON.stringify(record))
  } catch {
    // Stockage plein ou refusé : le serveur reste la référence.
  }
}

type Row = { last_step: number; completed_at: string | null; skipped: boolean }

/** Fonction absente : migration du guide pas encore appliquée sur le serveur. */
const isMissingFunction = (error: { code?: string; message?: string }) =>
  error.code === 'PGRST202' || error.code === '42883' || /Could not find the function/i.test(error.message ?? '')

async function push(guide: Guide, userId: string, record: LocalRecord): Promise<boolean> {
  const { error } = await supabase().rpc(API[guide].save, {
    step: record.step,
    done: record.completed,
    was_skipped: record.skipped,
  })
  if (error) return false
  writeLocal(guide, userId, { ...record, synced: true })
  return true
}

export const onboardingService = {
  /** État du compte ; `null` : inconnu pour l'instant (ne pas ouvrir le guide). */
  async status(guide: Guide, userId: string): Promise<OnboardingState | null> {
    if (!friendsConfigured) return null
    const local = readLocal(guide, userId)
    try {
      // Progression enregistrée ici mais pas encore sur le serveur : envoyée
      // d'abord. Ensuite le serveur fait foi (une remise à zéro y est suivie).
      if (local && !local.synced) await push(guide, userId, local).catch(() => false)
      const { data, error } = await supabase().rpc(API[guide].read)
      if (error) {
        if (isMissingFunction(error)) return { step: 0, completed: true }
        return local
      }
      const row = (data as Row[] | null)?.[0]
      const state: OnboardingState = row
        ? { step: row.last_step, completed: row.completed_at !== null }
        : { step: 0, completed: false }
      writeLocal(guide, userId, { ...state, skipped: row?.skipped ?? false, synced: true })
      return state
    } catch {
      return local
    }
  },

  /**
   * Enregistre la progression (étape vue, fin). La copie locale est écrite
   * tout de suite ; l'envoi au serveur est retenté au prochain lancement
   * s'il échoue. Une fin enregistrée n'est jamais effacée.
   */
  async save(guide: Guide, userId: string, step: number, completed: boolean, skipped = false): Promise<void> {
    if (!friendsConfigured) return
    const previous = readLocal(guide, userId)
    const record: LocalRecord = {
      step,
      completed: completed || !!previous?.completed,
      skipped: previous?.completed ? previous.skipped : completed && skipped,
      synced: false,
    }
    writeLocal(guide, userId, record)
    try {
      // Renvoyer une fin déjà connue est sans effet : le serveur garde la
      // première date.
      await push(guide, userId, record)
    } catch {
      // Hors connexion : `status` renverra la fin au prochain lancement.
    }
  },
}
