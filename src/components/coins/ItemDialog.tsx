/**
 * Fiche d'un objet : essayage sur le profil du joueur, rareté, collection,
 * disponibilité, prix ; achat en deux temps (prix et solde après achat, puis
 * confirmation), équipement. Le serveur décide : le bouton reflète seulement
 * ce qu'il acceptera (solde, niveau, période).
 */
import { useState } from 'react'
import { blocker, formatCoins, isLimited, timeLeft, type StoreItem } from '../../services/coinService'
import { KIND_SINGULAR, type Loadout, type Trophy } from '../../services/trophyService'
import { Button } from '../Controls'
import { Modal } from '../custom/Modal'
import { shortDate } from '../trophies/trophyLook'
import { CoinAmount, GhCoin } from './CoinArt'
import { ItemVisual, RarityTag } from './ItemVisual'
import { ProfilePreview } from './ProfilePreview'

export type Me = {
  username: string
  avatarUrl: string | null
  bannerUrl: string | null
  level: number
  balance: number
  loadout: Loadout
  titles: Map<string, string>
  featured: Trophy[]
}

function origin(item: StoreItem): string {
  if (item.paid && item.paid > 0) return `Acheté ${formatCoins(item.paid)} GH Coins`
  if (item.unlock === 'level') return `Offert au niveau ${item.levelRequired}`
  if (item.unlock === 'trophy') return `Trophée « ${item.trophyName ?? item.trophyRequired} »`
  if (item.unlock === 'event') return 'Récompense d’événement'
  return 'Offert'
}

export function ItemDialog({
  item,
  me,
  collectionName,
  busy,
  onClose,
  onBuy,
  onEquip,
  onTry,
}: {
  item: StoreItem
  me: Me
  collectionName: string | null
  busy: boolean
  onClose: () => void
  onBuy: (item: StoreItem) => Promise<boolean>
  onEquip: (item: StoreItem, on: boolean) => Promise<void>
  onTry: (item: StoreItem) => void
}) {
  const [confirming, setConfirming] = useState(false)
  const [justBought, setJustBought] = useState(false)
  const block = blocker(item, me.level, me.balance)
  const tryOn: Loadout = { ...me.loadout, [item.kind]: item.id }
  const titleName = item.kind === 'title' ? item.name : me.loadout.title ? (me.titles.get(me.loadout.title) ?? null) : null

  const buy = async () => {
    if (await onBuy(item)) {
      setConfirming(false)
      setJustBought(true)
    }
  }

  return (
    <Modal title={item.name} onClose={onClose} wide className={`idialog rarity--${item.rarity}`}>
      <div className="idialog__layout">
        <div className="idialog__stage">
          <ProfilePreview
            username={me.username}
            avatarUrl={me.avatarUrl}
            bannerUrl={me.bannerUrl}
            level={me.level}
            loadout={tryOn}
            titleName={titleName}
            featured={me.featured}
          />
          <span className="idialog__stage-note">Aperçu sur votre profil</span>
        </div>
        <div className="idialog__info">
          <div className="idialog__head">
            <ItemVisual item={item} size="large" avatarUrl={me.avatarUrl} username={me.username} />
            <div>
              <RarityTag rarity={item.rarity} />
              <p className="idialog__kind">
                {KIND_SINGULAR[item.kind]}
                {collectionName && <> · Collection {collectionName}</>}
              </p>
            </div>
          </div>
          <p className="idialog__description">{item.description}</p>
          <dl className="idialog__facts">
            {item.owned ? (
              <div>
                <dt>Dans votre inventaire</dt>
                <dd>
                  {item.acquiredAt ? `Depuis le ${shortDate(item.acquiredAt)}` : 'Oui'} · {origin(item)}
                </dd>
              </div>
            ) : item.unlock === 'shop' ? (
              <div>
                <dt>Prix</dt>
                <dd>
                  <CoinAmount value={item.cost} size="medium" />
                </dd>
              </div>
            ) : (
              <div>
                <dt>Comment l’obtenir</dt>
                <dd>{block}</dd>
              </div>
            )}
            {isLimited(item) && (
              <div>
                <dt>Édition limitée</dt>
                <dd>
                  En vente jusqu’au {new Date(item.availableUntil!).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })} · encore {timeLeft(item.availableUntil!)}
                </dd>
              </div>
            )}
            {item.levelRequired > 1 && item.unlock === 'shop' && (
              <div>
                <dt>Niveau requis</dt>
                <dd>Niveau {item.levelRequired}</dd>
              </div>
            )}
          </dl>

          {justBought && <p className="idialog__success">Ajouté à votre inventaire, pour toujours.</p>}

          {confirming ? (
            <div className="idialog__confirm" role="group" aria-label="Confirmer l’achat">
              <p>
                <span>Prix</span>
                <CoinAmount value={-item.cost} sign label="short" />
              </p>
              <p>
                <span>Solde après l’achat</span>
                <CoinAmount value={me.balance - item.cost} label="short" />
              </p>
              <div className="idialog__actions">
                <Button variant="primary" disabled={busy} onClick={() => void buy()}>
                  {busy ? 'Achat…' : 'Confirmer l’achat'}
                </Button>
                <Button disabled={busy} onClick={() => setConfirming(false)}>
                  Annuler
                </Button>
              </div>
            </div>
          ) : (
            <div className="idialog__actions">
              {item.owned ? (
                <Button variant={item.equipped ? 'secondary' : 'primary'} disabled={busy} onClick={() => void onEquip(item, !item.equipped)}>
                  {item.equipped ? 'Retirer' : 'Équiper'}
                </Button>
              ) : item.unlock === 'shop' ? (
                <button type="button" className="button button--primary idialog__buy" disabled={busy || !!block} onClick={() => setConfirming(true)} data-autofocus="">
                  {block ?? (
                    <>
                      Acheter <GhCoin size="tiny" /> {formatCoins(item.cost)}
                    </>
                  )}
                </button>
              ) : null}
              <Button onClick={() => onTry(item)}>Essayer dans l’éditeur</Button>
            </div>
          )}
          <p className="idialog__note">
            Objet cosmétique, sans avantage en jeu. Un objet acheté reste à vous pour toujours, même s’il quitte la boutique.
          </p>
        </div>
      </div>
    </Modal>
  )
}
