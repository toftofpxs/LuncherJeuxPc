// Page des liens de compte Gaming Hub (vérification de l'adresse, nouveau
// mot de passe, changement d'adresse). Elle ne détient aucun secret : elle
// renvoie le jeton du lien à la fonction Edge `auth-email`, qui seule décide.
// Le jeton arrive dans le fragment (#…), jamais envoyé au serveur de la page,
// et il est retiré de la barre d'adresse dès l'ouverture.
;(() => {
  const $ = (id) => document.getElementById(id)
  const API = String(window.GAMING_HUB_AUTH_API || '').trim()
  const params = new URLSearchParams(location.hash.slice(1))
  const action = params.get('action') || ''
  const token = params.get('token') || ''
  if (location.hash) history.replaceState(null, '', location.pathname + location.search)

  const PURPOSE = { verify: 'verify', reset: 'reset', 'email-change': 'email_change' }

  // Comment obtenir un nouveau lien, selon l'usage.
  const AGAIN = {
    verify: 'Dans le Gaming Hub, page Amis, connectez-vous : le Hub vous proposera « Renvoyer l’e-mail ».',
    reset: 'Dans le Gaming Hub, page Amis, choisissez « Mot de passe oublié ? » pour recevoir un nouveau lien.',
    'email-change': 'Dans le Gaming Hub, page Amis › Adresse e-mail, demandez de nouveau le changement.',
  }

  function show({ tone, title, text, button, onClick, form = false }) {
    $('icon').dataset.tone = tone
    $('title').textContent = title
    $('text').textContent = text
    $('reset').hidden = !form
    const actionButton = $('action')
    actionButton.hidden = !button
    actionButton.disabled = false
    if (button) {
      actionButton.textContent = button
      actionButton.onclick = onClick
    }
    document.title = `${title} – Gaming Hub`
  }

  async function call(body) {
    try {
      const response = await fetch(API, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        cache: 'no-store',
        credentials: 'omit',
      })
      const data = await response.json().catch(() => ({}))
      return data && typeof data.status === 'string' ? data : { status: 'service_unavailable' }
    } catch {
      return { status: 'network' }
    }
  }

  function failure(status, retry) {
    switch (status) {
      case 'expired':
        return show({ tone: 'warn', title: 'Lien expiré', text: `Ce lien n’est plus valable. ${AGAIN[action]}` })
      case 'used':
        return show({
          tone: 'warn',
          title: 'Lien déjà utilisé',
          text:
            action === 'verify'
              ? 'Ce lien a déjà servi : si votre adresse est confirmée, connectez-vous simplement dans le Gaming Hub.'
              : `Chaque lien ne fonctionne qu’une seule fois. ${AGAIN[action]}`,
        })
      case 'replaced':
        return show({ tone: 'warn', title: 'Lien remplacé', text: 'Un lien plus récent a été envoyé : utilisez celui du dernier e-mail reçu.' })
      case 'email_taken':
        return show({ tone: 'bad', title: 'Adresse déjà utilisée', text: 'Cette adresse e-mail appartient déjà à un autre compte Gaming Hub. Votre adresse actuelle reste inchangée.' })
      case 'network':
        return show({ tone: 'bad', title: 'Connexion impossible', text: 'Le service Gaming Hub est injoignable. Vérifiez votre connexion Internet puis réessayez.', button: 'Réessayer', onClick: retry })
      case 'service_unavailable':
        return show({ tone: 'bad', title: 'Service indisponible', text: 'Le service de comptes Gaming Hub ne répond pas pour le moment. Votre lien reste valable : réessayez dans quelques instants.', button: 'Réessayer', onClick: retry })
      default:
        return show({ tone: 'bad', title: 'Lien invalide', text: `Ce lien est incomplet ou incorrect. Ouvrez de nouveau le lien reçu par e-mail, en entier. ${AGAIN[action] || ''}`.trim() })
    }
  }

  async function confirmAddress(kind) {
    $('action').disabled = true
    $('action').textContent = 'Confirmation…'
    const result = await call({ action: kind === 'verify' ? 'verify' : 'confirm_email_change', token })
    if (result.status !== 'ok') return failure(result.status, () => confirmAddress(kind))
    if (kind === 'verify') {
      show({ tone: 'ok', title: 'Adresse vérifiée', text: 'Votre compte Gaming Hub est activé. Revenez dans le Hub et connectez-vous avec votre adresse e-mail et votre mot de passe.' })
    } else {
      show({ tone: 'ok', title: 'Adresse e-mail modifiée', text: `Votre compte utilise désormais ${result.email || 'la nouvelle adresse'}. Utilisez-la à votre prochaine connexion.` })
    }
  }

  async function submitPassword(event) {
    event.preventDefault()
    const password = $('password').value
    const error = $('form-error')
    error.hidden = true
    if (password.length < 8) return void ((error.textContent = 'Mot de passe trop court : 8 caractères au moins.'), (error.hidden = false))
    if (password !== $('password2').value) return void ((error.textContent = 'Les deux mots de passe ne sont pas identiques.'), (error.hidden = false))
    const submit = $('reset-submit')
    submit.disabled = true
    submit.textContent = 'Enregistrement…'
    const result = await call({ action: 'reset_password', token, password })
    submit.disabled = false
    submit.textContent = 'Enregistrer le mot de passe'
    const inline = {
      password_too_short: 'Mot de passe trop court : 8 caractères au moins.',
      password_too_long: 'Mot de passe trop long (72 octets au plus).',
      weak_password: 'Mot de passe trop faible : choisissez-en un plus long ou plus varié.',
      network: 'Service injoignable : vérifiez votre connexion puis réessayez.',
      service_unavailable: 'Service momentanément indisponible : réessayez dans quelques instants.',
    }
    if (inline[result.status]) return void ((error.textContent = inline[result.status]), (error.hidden = false))
    if (result.status !== 'ok') return failure(result.status)
    $('password').value = $('password2').value = ''
    show({
      tone: 'ok',
      title: 'Mot de passe modifié',
      text: 'Votre nouveau mot de passe est enregistré. Par sécurité, toutes vos sessions ont été fermées : reconnectez-vous dans le Gaming Hub.',
    })
  }

  async function start() {
    if (!API) return show({ tone: 'bad', title: 'Page non configurée', text: 'Cette page n’est pas encore reliée au service Gaming Hub.' })
    const purpose = PURPOSE[action]
    if (!purpose || !token) return failure('invalid')
    show({ tone: 'pending', title: 'Vérification du lien…', text: 'Un instant.' })
    const result = await call({ action: 'check', purpose, token })
    if (result.status !== 'valid') return failure(result.status, start)

    if (action === 'reset') {
      show({ tone: 'key', title: 'Nouveau mot de passe', text: 'Choisissez le nouveau mot de passe de votre compte Gaming Hub.', form: true })
      $('reset').onsubmit = submitPassword
      $('password').focus()
    } else if (action === 'verify') {
      // Un clic est demandé : les analyseurs de liens des messageries
      // n'utilisent ainsi jamais le lien à la place du joueur.
      show({
        tone: 'ask',
        title: 'Confirmer votre adresse',
        text: `Confirmez ${result.email || 'votre adresse e-mail'} pour activer votre compte Gaming Hub.`,
        button: 'Confirmer mon adresse',
        onClick: () => confirmAddress('verify'),
      })
    } else {
      show({
        tone: 'ask',
        title: 'Confirmer la nouvelle adresse',
        text: `Votre compte Gaming Hub utilisera ${result.email || 'cette adresse'} à la place de l’adresse actuelle.`,
        button: 'Confirmer la nouvelle adresse',
        onClick: () => confirmAddress('email-change'),
      })
    }
  }

  void start()
})()
