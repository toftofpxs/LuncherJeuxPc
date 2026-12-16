import { useEffect, useState } from 'react'
import { friendsActions } from '../../hooks/useFriends'
import { formatHubId, friendlyError } from '../../services/friendsService'
import {
  profileService,
  SHOWCASE_SECTIONS,
  type Audience,
  type BlockedPlayer,
  type MessageAudience,
  type PrivacySettings,
  type RequestAudience,
  type ShowcaseItem,
} from '../../services/profileService'
import { libraryPublisher } from '../../social/libraryPublisher'
import { Button, Segmented, SettingRow, Toggle } from '../Controls'

const AUDIENCES: { value: Audience; label: string }[] = [
  { value: 'public', label: 'Tout le monde' },
  { value: 'friends', label: 'Amis' },
  { value: 'private', label: 'Moi seul' },
]

/** Réglages de contenu, dans l'ordre d'affichage. */
const CONTENT: { key: keyof PrivacySettings; label: string; description: string }[] = [
  { key: 'profile', label: 'Accès au profil', description: 'Plafond de tout le contenu ci-dessous. Votre pseudo et votre identifiant restent visibles pour vous trouver.' },
  { key: 'avatar', label: 'Avatar et bannière', description: 'Masqués aussi dans les listes d’amis, les demandes et la recherche.' },
  { key: 'bio', label: 'Description', description: 'Le texte de présentation de votre profil.' },
  { key: 'library', label: 'Bibliothèque', description: '« Moi seul » : rien n’est publié, et ce qui l’a été est effacé du service en ligne.' },
  { key: 'playtime', label: 'Temps de jeu', description: 'Par jeu, par session et au total.' },
  { key: 'activity', label: 'Activité récente', description: 'Dernières parties, sessions des 30 derniers jours et dates de déblocage.' },
  { key: 'history', label: 'Historique des parties', description: 'Toutes les sessions publiées (180 jours au plus).' },
  { key: 'achievements', label: 'Succès des jeux', description: 'Totaux, progression par jeu, succès débloqués et rareté (vos trophées Gaming Hub ont leur propre réglage, dans Trophées › Récompenses).' },
  { key: 'stats', label: 'Statistiques', description: 'Nombre d’amis, de jeux, performances (FPS).' },
]

const PRESENCE: { key: keyof PrivacySettings; label: string; description: string }[] = [
  { key: 'online_status', label: 'Statut en ligne', description: '« Moi seul » : vous apparaissez hors ligne pour tout le monde.' },
  { key: 'current_game', label: 'Jeu en cours', description: 'Le jeu auquel vous jouez, et la possibilité de vous rejoindre.' },
]

/**
 * Confidentialité : qui voit chaque partie du profil, qui peut vous
 * contacter, joueurs bloqués. Chaque changement est enregistré sur le
 * serveur, qui l'applique immédiatement (rien n'est seulement masqué ici).
 */
export function PrivacyPanel({ onNotice }: { onNotice: (message: string) => void }) {
  const [settings, setSettings] = useState<PrivacySettings | null>(null)
  const [blocks, setBlocks] = useState<BlockedPlayer[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let alive = true
    Promise.all([profileService.privacy(), profileService.blocks()]).then(
      ([next, list]) => {
        if (!alive) return
        setSettings(next)
        setBlocks(list)
      },
      (failure) =>
        alive && setError(/my_privacy|function/i.test(String(failure)) ? 'Réglages indisponibles : la migration de confidentialité n’a pas encore été exécutée sur le service en ligne.' : friendlyError(failure)),
    )
    return () => {
      alive = false
    }
  }, [])

  const change = async (patch: Partial<PrivacySettings>) => {
    if (!settings) return
    const before = settings
    setSettings({ ...settings, ...patch })
    setBusy(true)
    setError(null)
    try {
      const saved = await profileService.updatePrivacy(patch)
      setSettings(saved)
      await friendsActions.reloadMe()
      if (patch.library && patch.library !== 'private' && before.library === 'private') void libraryPublisher.publishNow()
    } catch (failure) {
      setSettings(before)
      setError(friendlyError(failure))
    } finally {
      setBusy(false)
    }
  }

  const unblock = async (player: BlockedPlayer) => {
    try {
      await profileService.unblock(player.id)
      setBlocks((list) => list?.filter((item) => item.id !== player.id) ?? null)
      onNotice(`${player.username} est débloqué.`)
    } catch (failure) {
      onNotice(friendlyError(failure))
    }
  }

  if (!settings) return <section className="perf-card">{error ? <p className="settings__note is-error">{error}</p> : <p className="is-muted">Chargement des réglages…</p>}</section>

  const row = ({ key, label, description }: (typeof CONTENT)[number]) => (
    <SettingRow key={key} label={label} description={description}>
      <Segmented<Audience> label={label} value={settings[key] as Audience} onChange={(value) => void change({ [key]: value })} options={AUDIENCES} />
    </SettingRow>
  )

  return (
    <section className="perf-card privacy">
      <h2 className="center__subtitle">Confidentialité</h2>
      <p className="is-muted">Appliqué par le service en ligne dès l’enregistrement, même sur les autres appareils. Vos réglages sont conservés après déconnexion.</p>

      <h3 className="privacy__title">Profil et contenu</h3>
      <div className="privacy__group">{CONTENT.map(row)}</div>

      <h3 className="privacy__title">Présence</h3>
      <div className="privacy__group">{PRESENCE.map(row)}</div>

      <h3 className="privacy__title">Interactions</h3>
      <div className="privacy__group">
        <SettingRow label="Demandes d’ami" description="Qui peut vous envoyer une demande. Une demande reçue en même temps que la vôtre reste acceptable.">
          <Segmented<RequestAudience>
            label="Demandes d’ami"
            value={settings.friend_requests}
            onChange={(value) => void change({ friend_requests: value })}
            options={[
              { value: 'everyone', label: 'Tout le monde' },
              { value: 'friends_of_friends', label: 'Amis d’amis' },
              { value: 'nobody', label: 'Personne' },
            ]}
          />
        </SettingRow>
        <SettingRow label="Messages privés" description="Seuls vos amis peuvent vous écrire ; « Personne » ferme aussi les conversations avec eux.">
          <Segmented<MessageAudience>
            label="Messages privés"
            value={settings.messages}
            onChange={(value) => void change({ messages: value })}
            options={[
              { value: 'friends', label: 'Amis' },
              { value: 'nobody', label: 'Personne' },
            ]}
          />
        </SettingRow>
        {settings.group_invites !== undefined && (
          <SettingRow label="Invitations de groupe" description="Seuls vos amis peuvent vous inviter dans un groupe ; « Personne » retire aussi les invitations en attente.">
            <Segmented<MessageAudience>
              label="Invitations de groupe"
              value={settings.group_invites}
              onChange={(value) => void change({ group_invites: value })}
              options={[
                { value: 'friends', label: 'Amis' },
                { value: 'nobody', label: 'Personne' },
              ]}
            />
          </SettingRow>
        )}
      </div>

      <h3 className="privacy__title">Joueurs bloqués</h3>
      {!blocks || blocks.length === 0 ? (
        <p className="is-muted">Aucun joueur bloqué. Un joueur bloqué ne vous trouve plus, ne voit plus votre profil et ne peut plus vous écrire ni vous ajouter.</p>
      ) : (
        <ul className="privacy__blocks">
          {blocks.map((player) => (
            <li key={player.id}>
              <span className="perf-row__text">
                <strong>{player.username}</strong>
                <small>{formatHubId(player.hubId)}</small>
              </span>
              <Button onClick={() => void unblock(player)}>Débloquer</Button>
            </li>
          ))}
        </ul>
      )}
      {busy && <p className="is-muted">Enregistrement…</p>}
      {error && <p className="settings__note is-error">{error}</p>}
    </section>
  )
}

/** Vitrine : sections affichées sur la vue d'ensemble, et leur ordre. */
export function ShowcaseEditor({ value, onSaved, onNotice }: { value: ShowcaseItem[]; onSaved: () => void; onNotice: (message: string) => void }) {
  const [items, setItems] = useState(value)
  const [busy, setBusy] = useState(false)
  const move = (index: number, delta: number) =>
    setItems((list) => {
      const next = [...list]
      const [item] = next.splice(index, 1)
      next.splice(index + delta, 0, item)
      return next
    })
  const save = async () => {
    setBusy(true)
    try {
      await profileService.updateShowcase(items)
      onNotice('Vitrine enregistrée.')
      onSaved()
    } catch (failure) {
      onNotice(friendlyError(failure))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="perf-card">
      <h2 className="center__subtitle">Vitrine</h2>
      <p className="is-muted">Sections de la vue d’ensemble, dans l’ordre choisi. Chacune n’est visible que si le contenu correspondant l’est (Confidentialité).</p>
      <ol className="showcase-editor">
        {items.map((item, index) => (
          <li key={item.id} className={item.shown ? '' : 'is-off'}>
            <span className="showcase-editor__rank">{index + 1}</span>
            <strong>{SHOWCASE_SECTIONS.find((section) => section.id === item.id)!.label}</strong>
            <span className="showcase-editor__actions">
              <button type="button" className="icon-button" aria-label="Monter" disabled={index === 0} onClick={() => move(index, -1)}>
                ↑
              </button>
              <button type="button" className="icon-button" aria-label="Descendre" disabled={index === items.length - 1} onClick={() => move(index, 1)}>
                ↓
              </button>
              <Toggle label="Afficher" checked={item.shown} onChange={(shown) => setItems((list) => list.map((other) => (other.id === item.id ? { ...other, shown } : other)))} />
            </span>
          </li>
        ))}
      </ol>
      <div className="friends-auth__actions">
        <Button variant="primary" disabled={busy} onClick={() => void save()}>
          Enregistrer la vitrine
        </Button>
      </div>
    </section>
  )
}
