import { useEffect, useState, type FormEvent } from 'react'
import { useCooldown } from '../../hooks/useCooldown'
import { accountService, EMAIL_COOLDOWN_S, EMAIL_LINK_VALIDITY, friendlyError } from '../../services/friendsService'
import { Button } from '../Controls'
import { EmailSentDialog } from './EmailSentDialog'

/**
 * Adresse e-mail du compte. Un changement envoie un lien à la nouvelle
 * adresse (fonction Edge auth-email) ; l'adresse du compte ne change
 * qu'une fois ce lien ouvert.
 */
export function AccountEmail({ onClose, onNotice }: { onClose: () => void; onNotice: (m: string) => void }) {
  const [current, setCurrent] = useState<string | null>(null)
  const [next, setNext] = useState('')
  const [pending, setPending] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null)
  const [cooldown, startCooldown] = useCooldown()
  const [sentDialog, setSentDialog] = useState(false)

  useEffect(() => {
    let alive = true
    accountService.email().then(
      (address) => alive && setCurrent(address),
      (error) => alive && setMessage({ text: friendlyError(error), error: true }),
    )
    return () => {
      alive = false
    }
  }, [])

  const send = async (address: string) => {
    setBusy(true)
    setMessage(null)
    try {
      await accountService.changeEmail(address)
      setPending(address)
      startCooldown(EMAIL_COOLDOWN_S)
      setSentDialog(true)
    } catch (error) {
      setMessage({ text: friendlyError(error), error: true })
    } finally {
      setBusy(false)
    }
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const address = next.trim()
    if (current && address.toLowerCase() === current.toLowerCase()) {
      setMessage({ text: 'C’est déjà l’adresse de votre compte.', error: true })
      return
    }
    void send(address)
  }

  const refresh = async () => {
    setBusy(true)
    setMessage(null)
    try {
      await accountService.refreshAccount()
      const address = await accountService.email()
      setCurrent(address)
      if (pending && address?.toLowerCase() === pending.toLowerCase()) {
        setPending(null)
        setNext('')
        onNotice('Adresse e-mail modifiée.')
      } else {
        setMessage({ text: 'Changement pas encore confirmé : ouvrez le lien reçu à la nouvelle adresse.', error: false })
      }
    } catch (error) {
      setMessage({ text: friendlyError(error), error: true })
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="perf-card friends-auth">
      {sentDialog && pending && <EmailSentDialog email={pending} onClose={() => setSentDialog(false)} />}
      <div>
        <h2 className="center__subtitle">Adresse e-mail du compte</h2>
        <p className="is-muted">
          Adresse actuelle : <strong>{current ?? '…'}</strong>
        </p>
      </div>

      {pending ? (
        <p className="settings__note">
          Un lien de confirmation a été envoyé à {pending} (valable {EMAIL_LINK_VALIDITY.emailChange}). Votre adresse reste{' '}
          {current ?? 'l’actuelle'} tant que ce lien n’est pas ouvert.
        </p>
      ) : (
        <form className="friends-auth__form" onSubmit={submit}>
          <label className="friends-auth__field">
            <span>Nouvelle adresse e-mail</span>
            <input className="field" type="email" autoComplete="email" required value={next} onChange={(event) => setNext(event.target.value)} />
            <small className="is-muted">Un lien de confirmation y sera envoyé ; rien ne change avant que vous l’ouvriez.</small>
          </label>
          <div className="friends-auth__actions">
            <button type="submit" className="button button--primary" disabled={busy || !next.trim()}>
              {busy ? 'Envoi…' : 'Envoyer le lien de confirmation'}
            </button>
          </div>
        </form>
      )}

      {message && <p className={`settings__note ${message.error ? 'is-error' : ''}`}>{message.text}</p>}

      <div className="friends-auth__actions">
        {pending && (
          <>
            <Button variant="primary" disabled={busy} onClick={() => void refresh()}>
              J’ai confirmé
            </Button>
            <Button disabled={busy || cooldown > 0} onClick={() => void send(pending)}>
              {cooldown > 0 ? `Renvoyer le lien (${cooldown} s)` : 'Renvoyer le lien'}
            </Button>
            <Button
              disabled={busy}
              onClick={() => {
                setPending(null)
                setMessage(null)
              }}
            >
              Autre adresse
            </Button>
          </>
        )}
        <Button onClick={onClose}>Fermer</Button>
      </div>
    </section>
  )
}
