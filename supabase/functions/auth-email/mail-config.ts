// Choix du service d'envoi des e-mails de compte, d'après les secrets :
//
// - SMTP (ex. Gmail avec un mot de passe d'application) si SMTP_USER est
//   défini : aucun nom de domaine nécessaire, l'expéditeur est l'adresse du
//   compte SMTP. Port 465 (SSL) : Supabase bloque les ports 25 et 587 en
//   sortie des fonctions Edge.
// - Resend sinon (RESEND_API_KEY + EMAIL_FROM sur un domaine vérifié).
//
// Sans dépendance : testé sous Node (supabase/tests/auth-email.test.mjs).

export type MailConfig =
  | { provider: 'smtp'; host: string; port: number; user: string; password: string; from: string }
  | { provider: 'resend'; apiKey: string; from: string }
  | { provider: null; missing: string[] }

export function mailConfig(get: (name: string) => string | undefined): MailConfig {
  const value = (name: string) => get(name)?.trim() ?? ''
  const user = value('SMTP_USER')
  if (user) {
    const password = value('SMTP_PASSWORD').replace(/\s+/g, '') // Google affiche le mot de passe par groupes de 4
    const port = Number(value('SMTP_PORT') || 465)
    const missing: string[] = []
    if (!password) missing.push('SMTP_PASSWORD')
    if (port === 25 || port === 587 || !Number.isInteger(port) || port <= 0) missing.push('SMTP_PORT (465 : les ports 25 et 587 sont bloqués par Supabase)')
    if (missing.length) return { provider: null, missing }
    return {
      provider: 'smtp',
      host: value('SMTP_HOST') || 'smtp.gmail.com',
      port,
      user,
      password,
      from: value('EMAIL_FROM') || `Gaming Hub <${user}>`,
    }
  }
  const apiKey = value('RESEND_API_KEY')
  const from = value('EMAIL_FROM')
  if (apiKey && from) return { provider: 'resend', apiKey, from }
  return { provider: null, missing: apiKey ? ['EMAIL_FROM'] : ['SMTP_USER + SMTP_PASSWORD (Gmail) ou RESEND_API_KEY + EMAIL_FROM'] }
}

/**
 * Erreur SMTP définitive (inutile de réessayer) : identifiants refusés,
 * adresse rejetée (codes 5xx). Les coupures réseau et les codes 4xx
 * (limite temporaire) méritent une nouvelle tentative.
 */
export function isPermanentSmtpError(error: unknown): boolean {
  const e = error as { code?: unknown; responseCode?: unknown } | null
  if (e?.code === 'EAUTH' || e?.code === 'EENVELOPE') return true
  return typeof e?.responseCode === 'number' && e.responseCode >= 500 && e.responseCode < 600
}
