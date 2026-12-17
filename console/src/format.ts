// Formats (français) et libellés.

const nf = new Intl.NumberFormat('fr-FR')
export const num = (n: unknown) => (n === null || n === undefined || n === '' ? '—' : nf.format(Number(n)))

export function bytes(n: unknown) {
  const v = Number(n ?? 0)
  if (v < 1024) return `${v} o`
  const units = ['Ko', 'Mo', 'Go', 'To']
  let x = v / 1024
  let i = 0
  while (x >= 1024 && i < units.length - 1) {
    x /= 1024
    i++
  }
  return `${x.toFixed(x < 10 ? 1 : 0).replace('.', ',')} ${units[i]}`
}

const dtf = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'medium' })
const df = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium' })
const tf = new Intl.DateTimeFormat('fr-FR', { timeStyle: 'medium' })
export const dateTime = (s: unknown) => (s ? dtf.format(new Date(String(s))) : '—')
export const date = (s: unknown) => (s ? df.format(new Date(String(s))) : '—')
export const time = (s: unknown) => (s ? tf.format(new Date(String(s))) : '—')

export function ago(s: unknown, now = Date.now()) {
  if (!s) return '—'
  const d = Math.round((now - new Date(String(s)).getTime()) / 1000)
  if (d < 5) return 'à l’instant'
  if (d < 60) return `il y a ${d} s`
  if (d < 3600) return `il y a ${Math.floor(d / 60)} min`
  if (d < 86400) return `il y a ${Math.floor(d / 3600)} h`
  return `il y a ${Math.floor(d / 86400)} j`
}

export function duration(from: unknown, to: unknown = new Date().toISOString()) {
  if (!from) return '—'
  const s = Math.max(0, Math.round((new Date(String(to)).getTime() - new Date(String(from)).getTime()) / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return h ? `${h} h ${String(m).padStart(2, '0')}` : `${m} min`
}

export const hubId = (id: unknown) => (typeof id === 'string' && id.length === 8 ? `GH-${id.slice(0, 4)}-${id.slice(4)}` : '—')

const ERRORS: Record<string, string> = {
  not_configured: 'La console n’est pas configurée (adresse du projet Supabase absente de config.js).',
  network: 'Serveur injoignable. Vérifiez la connexion.',
  invalid_credentials: 'Adresse ou mot de passe incorrect.',
  too_many_attempts: 'Trop de tentatives. Réessayez dans 15 minutes.',
  invalid_code: 'Code incorrect ou déjà utilisé.',
  session_expired: 'Session expirée. Reconnectez-vous.',
  session_invalid: 'Session fermée. Reconnectez-vous.',
  forbidden: 'Votre rôle ne permet pas cette action.',
  reason_required: 'Un motif (3 caractères au moins) est obligatoire.',
  justification_too_short: 'La justification doit faire 15 caractères au moins.',
  insufficient_balance: 'Le solde ne peut pas devenir négatif.',
  no_change: 'Aucun changement : le montant est nul.',
  invalid_amount: 'Montant invalide.',
  insufficient_xp: 'Le total d’XP ne peut pas devenir négatif.',
  invalid_level: 'Niveau invalide : de 1 à 99.',
  already_reversed: 'Cette opération a déjà été corrigée.',
  already_a_correction: 'Une correction ne peut pas être corrigée à son tour.',
  already_owned: 'Le joueur possède déjà cet élément.',
  not_owned: 'Le joueur ne possède pas cet élément.',
  item_in_use: 'Objet possédé, vendu ou utilisé par un événement : désactivez-le plutôt.',
  role_in_use: 'Rôle attribué à des comptes : réattribuez-les d’abord.',
  system_role: 'Le rôle Super Admin ne peut pas être modifié.',
  cannot_grant: 'Vous ne pouvez pas accorder une permission que vous n’avez pas.',
  last_super_admin: 'Il doit rester au moins un Super Admin actif.',
  cannot_disable_self: 'Vous ne pouvez pas désactiver votre propre compte.',
  email_taken: 'Cette adresse est déjà utilisée par un compte de la console.',
  unknown_permission: 'Permission inconnue.',
  invalid_trophy: 'Trophée invalide : vérifiez les champs.',
  invalid_item: 'Objet invalide : vérifiez les champs.',
  invalid_art: 'Visuel invalide (glyphe ou couleur).',
  invalid_setting: 'Valeur de configuration invalide.',
  invalid_campaign: 'Événement invalide : vérifiez les champs.',
  invalid_announcement: 'Annonce invalide : vérifiez les champs.',
  kind_locked: 'Le type d’un objet existant ne peut pas changer.',
  report_closed: 'Signalement clos : les pièces ne sont plus consultables.',
  no_evidence: 'Aucune pièce jointe (ou pièces expirées).',
  password_too_short: '12 caractères au moins.',
  password_too_weak: 'Mélangez au moins 3 types : minuscules, majuscules, chiffres, symboles.',
  password_contains_email: 'Le mot de passe ne doit pas contenir votre adresse.',
  wrong_stage: 'Étape de connexion inattendue. Recommencez.',
  not_found: 'Élément introuvable.',
  invalid_input: 'Valeur invalide.',
  duplicate: 'Cet identifiant existe déjà.',
  invalid_duration: 'Durée invalide.',
  server_error: 'Erreur du serveur. Elle a été journalisée.',
}
export const errorText = (e: unknown) => {
  const code = (e as { code?: string })?.code ?? 'server_error'
  return ERRORS[code] ?? `Erreur : ${code}`
}

export const EVENT_LABEL: Record<string, string> = {
  signup: 'Nouvel inscrit',
  login: 'Connexion',
  logout: 'Déconnexion',
  group_created: 'Groupe créé',
  trophy_unlocked: 'Trophée débloqué',
  coins: 'GH Coins attribués',
  purchase: 'Achat en boutique',
  profile_updated: 'Profil modifié',
  game_started: 'Jeu lancé',
  error: 'Erreur technique',
  report: 'Signalement',
}

export const PERMISSION_LABEL: Record<string, string> = {
  'overview.view': 'Overview : consulter',
  'live.view': 'Live Activity : consulter',
  'users.view': 'Utilisateurs : consulter',
  'users.email': 'Utilisateurs : voir les adresses e-mail',
  'users.sanction': 'Utilisateurs : sanctionner, réactiver',
  'users.sessions': 'Utilisateurs : forcer la déconnexion',
  'users.reset': 'Utilisateurs : réinitialiser des paramètres',
  'roles.manage': 'Rôles : créer, modifier, supprimer',
  'admins.manage': 'Comptes console : créer, attribuer un rôle',
  'economy.view': 'Économie : consulter',
  'economy.adjust': 'Économie : ajouter, retirer, corriger',
  'progress.adjust': 'Progression : modifier l’XP et le niveau',
  'trophies.view': 'Trophées : consulter',
  'trophies.manage': 'Trophées : créer, modifier',
  'trophies.grant': 'Trophées : attribuer, retirer',
  'badges.manage': 'Badges : créer, attribuer, retirer',
  'store.view': 'Boutique : consulter',
  'store.manage': 'Boutique : gérer les objets et collections',
  'reports.view': 'Signalements : consulter',
  'reports.manage': 'Signalements : traiter',
  'reports.evidence': 'Signalements : accès exceptionnel aux pièces jointes',
  'logs.view': 'Logs : consulter',
  'logs.export': 'Logs : exporter',
  'monitoring.view': 'Monitoring : consulter, lancer les sondes',
  'audit.view': 'Audit : consulter, vérifier',
  'settings.view': 'Settings : consulter',
  'settings.manage': 'Settings : modifier',
}

export const RARITY_LABEL: Record<string, string> = {
  bronze: 'Bronze', silver: 'Argent', gold: 'Or', platinum: 'Platine', legendary: 'Légendaire',
  common: 'Commun', rare: 'Rare', epic: 'Épique',
}
export const REPORT_CATEGORY: Record<string, string> = {
  harassment: 'Harcèlement', spam: 'Spam', cheating: 'Triche', inappropriate_profile: 'Profil inapproprié',
  impersonation: 'Usurpation', hate: 'Haine', other: 'Autre',
}
export const REPORT_STATUS: Record<string, string> = { open: 'Ouvert', in_review: 'En cours', resolved: 'Résolu', dismissed: 'Classé' }
export const STATE_LABEL: Record<string, string> = { active: 'Actif', suspended: 'Suspendu', banned: 'Banni' }

/** Même formule que public.level_floor : XP totale pour atteindre un niveau (1 à 99). */
export const MAX_LEVEL = 99
export const xpForLevel = (level: number) => {
  const l = Math.max(1, Math.min(MAX_LEVEL, Math.floor(level)))
  return 100 * (l - 1) + 25 * (l - 1) * (l - 2)
}
export const levelOfXp = (xp: number) => {
  let l = 1
  while (l < MAX_LEVEL && xpForLevel(l + 1) <= xp) l++
  return l
}
