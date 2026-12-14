// Modèles des e-mails de compte Gaming Hub (HTML + texte brut).
//
// Mise en page en tableaux et styles en ligne : c'est ce que les clients
// de messagerie (Gmail, Outlook, Apple Mail, mobiles) affichent tous de la
// même façon. Fond sombre, carte centrée de 560 px au plus, pleine largeur
// sur mobile, bouton « bulletproof » (cellule colorée + lien) et lien en
// clair dessous pour les clients qui bloquent les boutons.

export type EmailKind = 'verify' | 'reset' | 'email_change'

export type EmailInput = {
  kind: EmailKind
  /** Lien d'action (page publique du Hub avec le jeton). */
  link: string
  /** Pseudo du joueur (métadonnées du compte), facultatif. */
  username?: string | null
  /** Durée de validité du lien, en minutes. */
  ttlMinutes: number
  /** Logo hébergé en HTTPS (PNG). */
  logoUrl: string
  /** Pour le changement d'adresse : la nouvelle adresse. */
  newEmail?: string | null
}

export type RenderedEmail = { subject: string; html: string; text: string }

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

export function formatDuration(minutes: number): string {
  if (minutes % 1440 === 0) return minutes === 1440 ? '24 heures' : `${minutes / 1440} jours`
  if (minutes % 60 === 0) return minutes === 60 ? '1 heure' : `${minutes / 60} heures`
  return `${minutes} minutes`
}

type Copy = {
  subject: string
  preheader: string
  title: string
  paragraphs: string[]
  button: string
  notice: string
}

function copyFor(input: EmailInput): Copy {
  const hello = input.username ? `Bonjour ${input.username},` : 'Bonjour,'
  const validity = `Ce lien est valable ${formatDuration(input.ttlMinutes)} et ne fonctionne qu’une seule fois.`
  switch (input.kind) {
    case 'verify':
      return {
        subject: 'Confirmez votre adresse e-mail – Gaming Hub',
        preheader: 'Plus qu’une étape pour activer votre compte Gaming Hub.',
        title: 'Bienvenue sur Gaming Hub',
        paragraphs: [
          hello,
          'Votre compte Gaming Hub est presque prêt. Confirmez votre adresse e-mail pour pouvoir vous connecter, retrouver vos amis et partager votre profil.',
          validity,
        ],
        button: 'Confirmer mon adresse',
        notice: 'Vous n’avez pas créé de compte Gaming Hub ? Ignorez cet e-mail : aucun compte ne sera activé.',
      }
    case 'reset':
      return {
        subject: 'Réinitialisation de votre mot de passe – Gaming Hub',
        preheader: 'Choisissez un nouveau mot de passe pour votre compte Gaming Hub.',
        title: 'Mot de passe oublié ?',
        paragraphs: [
          hello,
          'Une réinitialisation du mot de passe de votre compte Gaming Hub a été demandée. Cliquez sur le bouton ci-dessous pour en choisir un nouveau. Une fois changé, toutes vos sessions ouvertes seront fermées.',
          validity,
        ],
        button: 'Choisir un nouveau mot de passe',
        notice: 'Vous n’êtes pas à l’origine de cette demande ? Ignorez cet e-mail : votre mot de passe reste inchangé.',
      }
    case 'email_change':
      return {
        subject: 'Confirmez votre nouvelle adresse e-mail – Gaming Hub',
        preheader: 'Validez cette adresse pour l’associer à votre compte Gaming Hub.',
        title: 'Nouvelle adresse e-mail',
        paragraphs: [
          hello,
          `Vous avez demandé à utiliser ${input.newEmail ?? 'cette adresse'} pour votre compte Gaming Hub. Le changement ne sera appliqué qu’après votre confirmation ; d’ici là, votre adresse actuelle reste active.`,
          validity,
        ],
        button: 'Confirmer la nouvelle adresse',
        notice: 'Vous n’avez rien demandé ? Ignorez cet e-mail : l’adresse de votre compte ne changera pas.',
      }
  }
}

export function renderEmail(input: EmailInput): RenderedEmail {
  const copy = copyFor(input)
  const link = escapeHtml(input.link)
  const paragraphs = copy.paragraphs
    .map((p) => `<p style="margin:0 0 16px;font-size:16px;line-height:1.6;color:#c9d3e6;">${escapeHtml(p)}</p>`)
    .join('\n')

  const html = `<!DOCTYPE html>
<html lang="fr" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="dark">
<meta name="supported-color-schemes" content="dark">
<title>${escapeHtml(copy.subject)}</title>
<style>
  body { margin:0; padding:0; background:#05070c; }
  a { color:#9cc4ff; }
  @media (max-width: 600px) {
    .gh-shell { padding:16px 8px !important; }
    .gh-card { padding:28px 20px !important; border-radius:14px !important; }
    .gh-title { font-size:22px !important; }
    .gh-button a { display:block !important; }
  }
</style>
</head>
<body style="margin:0;padding:0;background:#05070c;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(copy.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#05070c;">
  <tr>
    <td align="center" class="gh-shell" style="padding:40px 16px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">
        <tr>
          <td align="center" style="padding:0 0 24px;">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td style="padding-right:12px;vertical-align:middle;">
                  <img src="${escapeHtml(input.logoUrl)}" width="44" height="44" alt="Gaming Hub" style="display:block;border:0;border-radius:10px;">
                </td>
                <td style="vertical-align:middle;font-family:'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif;font-size:20px;font-weight:700;letter-spacing:0.3px;color:#ffffff;">
                  Gaming Hub
                </td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td class="gh-card" style="background:#141822;border:1px solid #232a3a;border-radius:18px;padding:40px 36px;font-family:'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif;">
            <div style="height:4px;width:56px;border-radius:2px;background:#3d7bff;background-image:linear-gradient(90deg,#9cc4ff,#3d7bff);margin:0 0 24px;"></div>
            <h1 class="gh-title" style="margin:0 0 20px;font-size:26px;line-height:1.3;font-weight:700;color:#ffffff;">${escapeHtml(copy.title)}</h1>
            ${paragraphs}
            <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:28px 0 28px;" class="gh-button">
              <tr>
                <td align="center" bgcolor="#3d7bff" style="border-radius:12px;background:#3d7bff;background-image:linear-gradient(135deg,#6aa5ff,#2f6bf0);">
                  <a href="${link}" target="_blank" style="display:inline-block;padding:15px 30px;font-size:16px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:12px;">${escapeHtml(copy.button)}</a>
                </td>
              </tr>
            </table>
            <p style="margin:0 0 8px;font-size:13px;line-height:1.5;color:#8792a8;">Le bouton ne fonctionne pas ? Copiez ce lien dans votre navigateur :</p>
            <p style="margin:0 0 24px;font-size:13px;line-height:1.5;word-break:break-all;"><a href="${link}" target="_blank" style="color:#9cc4ff;">${link}</a></p>
            <div style="border-top:1px solid #232a3a;padding-top:20px;">
              <p style="margin:0;font-size:13px;line-height:1.6;color:#8792a8;">${escapeHtml(copy.notice)}</p>
            </div>
          </td>
        </tr>
        <tr>
          <td align="center" style="padding:24px 16px 0;font-family:'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif;font-size:12px;line-height:1.6;color:#5b6479;">
            Gaming Hub · e-mail automatique, merci de ne pas y répondre.
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`

  const text = [
    `Gaming Hub – ${copy.title}`,
    '',
    ...copy.paragraphs.flatMap((p) => [p, '']),
    `${copy.button} : ${input.link}`,
    '',
    copy.notice,
    '',
    '— Gaming Hub (e-mail automatique, merci de ne pas y répondre)',
  ].join('\n')

  return { subject: copy.subject, html, text }
}
