import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { friendlyError, supabase } from '../../services/friendsService'
import { hubStatusService } from '../../services/hubStatusService'
import { Modal } from '../custom/Modal'

const CATEGORIES: [string, string][] = [
  ['harassment', 'Harcèlement ou insultes'],
  ['spam', 'Spam ou publicité'],
  ['cheating', 'Triche'],
  ['inappropriate_profile', 'Profil inapproprié (pseudo, avatar, description)'],
  ['impersonation', 'Usurpation d’identité'],
  ['hate', 'Propos haineux'],
  ['other', 'Autre'],
]

type Received = { id: string; body: string | null; created_at: string }

/**
 * Signalement d'un joueur à la modération Gaming Hub. Le joueur choisit
 * lui-même les messages reçus à joindre (dix au plus) : la modération ne voit
 * que ceux-là, jamais le reste des conversations.
 */
export function ReportPlayerDialog({ target, name, onClose, onDone }: { target: string; name: string; onClose: () => void; onDone: (text: string) => void }) {
  const [category, setCategory] = useState('')
  const [description, setDescription] = useState('')
  const [received, setReceived] = useState<Received[] | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    // Messages de ce joueur dans les conversations dont on fait partie (règles d'accès habituelles).
    void supabase()
      .from('chat_messages')
      .select('id, body, created_at')
      .eq('sender', target)
      .eq('kind', 'text')
      .order('created_at', { ascending: false })
      .limit(15)
      .then(({ data }) => alive && setReceived((data as Received[] | null) ?? []))
    return () => {
      alive = false
    }
  }, [target])

  const toggle = (id: string) =>
    setSelected((current) => (current.includes(id) ? current.filter((other) => other !== id) : current.length < 10 ? [...current, id] : current))

  const submit = async () => {
    if (!category) return setError('Choisissez un motif.')
    setBusy(true)
    setError(null)
    try {
      await hubStatusService.reportPlayer({
        target,
        category,
        description: description.trim(),
        context: selected.length ? 'message' : 'profile',
        messageIds: selected,
      })
      onDone(`Signalement envoyé. Merci : l’équipe de modération va examiner le dossier.`)
    } catch (reason) {
      setError(friendlyError(reason))
      setBusy(false)
    }
  }

  // Rendu à la racine du document : la page du profil crée ses propres plans
  // d'affichage, qui passeraient sinon par-dessus la fenêtre.
  return createPortal(
    <Modal title={`Signaler ${name}`} onClose={onClose} wide className="report-modal">
      <div className="report-dialog">
        <label className="report-dialog__field">
          <span>Motif</span>
          <select value={category} onChange={(event) => setCategory(event.target.value)} data-autofocus>
            <option value="">Choisir…</option>
            {CATEGORIES.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="report-dialog__field">
          <span>Précisions (facultatif)</span>
          <textarea rows={3} maxLength={1000} value={description} onChange={(event) => setDescription(event.target.value)} />
        </label>
        {received && received.length > 0 && (
          <fieldset className="report-dialog__messages">
            <legend>Messages reçus à joindre (facultatif, dix au plus)</legend>
            {received.map((message) => (
              <label key={message.id} className="report-dialog__message">
                <input type="checkbox" checked={selected.includes(message.id)} onChange={() => toggle(message.id)} />
                <span className="report-dialog__date">{new Date(message.created_at).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
                <span className="report-dialog__body">{message.body ?? 'GIF, sticker ou image'}</span>
              </label>
            ))}
          </fieldset>
        )}
        <p className="report-dialog__note">
          Seuls le motif, vos précisions et les messages cochés sont transmis à la modération. Le reste de vos conversations, vos images et vos fichiers
          ne sont jamais accessibles à l’équipe Gaming Hub.
        </p>
        {error && <p className="settings__note is-error">{error}</p>}
        <div className="hub-account__actions report-dialog__actions">
          <button type="button" className="button" onClick={onClose} disabled={busy}>
            Annuler
          </button>
          <button type="button" className="button button--primary" onClick={() => void submit()} disabled={busy || !category}>
            Envoyer le signalement
          </button>
        </div>
      </div>
    </Modal>,
    document.body,
  )
}
