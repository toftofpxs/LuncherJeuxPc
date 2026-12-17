// Fonction Edge « auth-email » : e-mails de compte Gaming Hub (vérification
// de l'adresse, mot de passe oublié, changement d'adresse).
// La logique est dans handler.ts ; ici, seulement les services réels :
// envoi (SMTP Gmail ou SDK officiel Resend, voir mail-config.ts), client
// Supabase (clé service_role) et secrets.
//
// - Les identifiants d'envoi (SMTP_PASSWORD ou RESEND_API_KEY) et la clé
//   service_role restent ici, sur le serveur : ni l'application ni la page
//   publique ne les voient.
// - Déploiement sans vérification JWT (le hook est signé, et la page n'a
//   pas de session) : `supabase functions deploy auth-email --no-verify-jwt`.
//
// Voir supabase/README.md (« E-mails de compte »).
import { createClient } from 'npm:@supabase/supabase-js@2'
import { Resend } from 'npm:resend@6.44.0'
import nodemailer from 'npm:nodemailer@10.6.7'
import { createHandler, type AdminAttributes, type Mail } from './handler.ts'
import { isPermanentSmtpError, mailConfig } from './mail-config.ts'

const env = (name: string) => Deno.env.get(name)?.trim() ?? ''

const HOOK_SECRET = env('SEND_EMAIL_HOOK_SECRET')
const AUTH_PAGE_URL = env('AUTH_PAGE_URL')
const mail = mailConfig(env)
const missing = [
  ...(HOOK_SECRET ? [] : ['SEND_EMAIL_HOOK_SECRET']),
  ...(AUTH_PAGE_URL ? [] : ['AUTH_PAGE_URL']),
  ...(mail.provider ? [] : mail.missing),
]

const log = (event: string, detail: Record<string, unknown> = {}) => console.log(JSON.stringify({ fn: 'auth-email', event, ...detail }))

/** Un envoi, avec une nouvelle tentative après une erreur passagère. */
async function withRetry(send: () => Promise<{ permanent: boolean; failure: string } | null>) {
  let failure = 'unknown_error'
  for (let attempt = 1; attempt <= 2; attempt++) {
    const result = await send()
    if (!result) return
    failure = result.failure
    if (result.permanent) break
    if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 800))
  }
  throw new Error(failure)
}

function smtpSender(config: Extract<ReturnType<typeof mailConfig>, { provider: 'smtp' }>) {
  const transport = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.port === 465,
    auth: { user: config.user, pass: config.password },
    connectionTimeout: 10_000,
    socketTimeout: 15_000,
  })
  return (message: Mail) =>
    withRetry(async () => {
      try {
        await transport.sendMail({
          from: config.from,
          // Adresse réelle qui accepte les réponses : un « ne pas répondre »
          // et l'absence de Reply-To pèsent contre l'expéditeur chez Gmail.
          replyTo: config.user,
          to: message.to,
          subject: message.subject,
          html: message.html,
          text: message.text,
          headers: {
            // Identifiant unique : Gmail ne regroupe pas les e-mails successifs
            // en une conversation (le dernier lien reste visible).
            'X-Entity-Ref-ID': crypto.randomUUID(),
            // E-mail transactionnel : pas de réponses automatiques (absence…).
            'Auto-Submitted': 'auto-generated',
            'X-Auto-Response-Suppress': 'All',
          },
        })
        return null
      } catch (error) {
        // Ni identifiant ni mot de passe dans le message (nodemailer ne les inclut pas).
        const e = error as { code?: string; responseCode?: number; message?: string }
        return { permanent: isPermanentSmtpError(error), failure: `smtp ${e.code ?? ''} ${e.responseCode ?? ''}: ${e.message ?? String(error)}` }
      }
    })
}

// Erreurs Resend définitives : requête refusée (adresse invalide, domaine
// non vérifié, clé invalide).
const RESEND_PERMANENT = new Set(['validation_error', 'missing_required_field', 'invalid_from_address', 'invalid_api_Key', 'invalid_api_key', 'restricted_api_key', 'missing_api_key'])

function resendSender(config: Extract<ReturnType<typeof mailConfig>, { provider: 'resend' }>) {
  const resend = new Resend(config.apiKey)
  return (message: Mail) =>
    withRetry(async () => {
      try {
        const { error } = await resend.emails.send({ from: config.from, to: [message.to], subject: message.subject, html: message.html, text: message.text })
        return error ? { permanent: RESEND_PERMANENT.has(error.name), failure: `${error.name}: ${error.message}` } : null
      } catch (error) {
        // Resend injoignable (réseau, délai dépassé).
        return { permanent: false, failure: error instanceof Error ? error.message : String(error) }
      }
    })
}

let handler: ((request: Request) => Promise<Response>) | null = null

if (missing.length === 0 && mail.provider) {
  const admin = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  log('ready', { provider: mail.provider })

  handler = createHandler({
    hookSecret: HOOK_SECRET,
    pageUrl: AUTH_PAGE_URL,
    logoUrl: env('EMAIL_LOGO_URL') || new URL('../logo.png', AUTH_PAGE_URL).toString(),
    async rpc(name, args) {
      const { data, error } = await admin.rpc(name, args)
      if (error) throw new Error(error.message)
      return data
    },
    async updateUser(userId: string, attributes: AdminAttributes) {
      const { error } = await admin.auth.admin.updateUserById(userId, attributes)
      if (error) throw { code: error.code, status: error.status, message: error.message }
    },
    sendMail: mail.provider === 'smtp' ? smtpSender(mail) : resendSender(mail),
    log,
  })
} else {
  log('not_configured', { missing })
}

Deno.serve((request) => {
  if (handler) return handler(request)
  // Configuration incomplète : le hook échoue proprement (Supabase Auth
  // signale l'erreur au joueur) plutôt que d'annoncer un e-mail jamais parti.
  return Promise.resolve(
    new Response(JSON.stringify({ error: { http_code: 503, message: 'email_not_configured' } }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' },
    }),
  )
})
