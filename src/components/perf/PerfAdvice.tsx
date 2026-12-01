import { useCallback, useEffect, useState } from 'react'
import { formatDateTime } from '../../lib/gamePresentation'
import { perfService } from '../../services/perfService'
import type { Advice, Optimization } from '../../types/perf'
import { ConfirmDialog, type Confirmation } from '../ConfirmDialog'
import { Button } from '../Controls'
import { errorMessage } from './perfFormat'

const LEVEL_LABELS: Record<Advice['level'], string> = {
  none: 'Rien à changer',
  headroom: 'Marge disponible',
  light: 'Ajustements légers',
  moderate: 'Ajustements conseillés',
  heavy: 'Ajustements importants',
}

/**
 * Assistant d'optimisation d'une session : verdict, réglages recommandés et
 * leur justification, puis application (uniquement sur validation, avec
 * sauvegarde), mise de côté ou retour aux réglages précédents.
 */
export function AdvicePanel({
  sessionId,
  onNotice,
  onChanged,
}: {
  sessionId: number
  onNotice: (message: string) => void
  onChanged?: () => void
}) {
  const [advice, setAdvice] = useState<Advice | null>(null)
  const [optimizations, setOptimizations] = useState<Optimization[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)

  const load = useCallback(async () => {
    try {
      const next = await perfService.advice(sessionId)
      setAdvice(next)
      setOptimizations(await perfService.optimizations(next.gameId))
      setError(null)
    } catch (e) {
      setError(errorMessage(e))
    }
  }, [sessionId])
  useEffect(() => {
    void Promise.resolve().then(load)
  }, [load])

  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try {
      await action()
      onNotice(done)
      await load()
      onChanged?.()
    } catch (e) {
      onNotice(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  if (error) return <p className="settings__note is-error">Recommandations indisponibles : {error}</p>
  if (!advice) return <p className="is-muted">Analyse des réglages…</p>

  const active = optimizations.find((item) => item.restoredAt === null)
  const canApply = advice.changes.length > 0

  return (
    <div className="advice">
      <div className="advice__verdict">
        <span className={`chip chip--${advice.level}`}>{LEVEL_LABELS[advice.level]}</span>
        <p>{advice.verdict}</p>
      </div>

      {advice.recommendations.length > 0 && (
        <table className="advice__table">
          <thead>
            <tr>
              <th scope="col">Paramètre</th>
              <th scope="col">Réglage actuel</th>
              <th scope="col">Recommandation</th>
            </tr>
          </thead>
          <tbody>
            {advice.recommendations.map((item) => (
              <tr key={item.key}>
                <th scope="row">
                  {item.label}
                  {item.gain && <span className="advice__gain">{item.gain}</span>}
                </th>
                <td className={item.current ? '' : 'is-muted'}>{item.current ?? 'À vérifier dans le jeu'}</td>
                <td>
                  <strong>{item.recommended}</strong>
                  <dl className="advice__why">
                    <div>
                      <dt>Pourquoi</dt>
                      <dd>{item.reason}</dd>
                    </div>
                    <div>
                      <dt>Impact</dt>
                      <dd>{item.impact}</dd>
                    </div>
                    <div>
                      <dt>Qualité visuelle</dt>
                      <dd>{item.visual}</dd>
                    </div>
                  </dl>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {advice.recommendations.some((item) => item.gain) && (
        <p className="settings__note">
          Les gains indiqués sont des ordres de grandeur habituels pour ce type de réglage ; ils varient d’un jeu à
          l’autre. Refaites une session après le changement : l’Historique compare les deux.
        </p>
      )}

      {advice.tips.length > 0 && (
        <ul className="advice__tips">
          {advice.tips.map((tip) => (
            <li key={tip}>{tip}</li>
          ))}
        </ul>
      )}

      {advice.recommendations.length > 0 && (
        <div className="advice__apply">
          {canApply ? (
            <p className="settings__note">
              Fichier pris en charge ({advice.configFormat}) : <span className="advice__path">{advice.configFile}</span>
              <br />
              {advice.changes.map((change) => `${change.label} ${change.from} → ${change.to}`).join(' · ')}. Les réglages
              d’origine sont sauvegardés avant toute modification.
            </p>
          ) : (
            advice.manualReason && <p className="settings__note">{advice.manualReason}</p>
          )}
          <div className="advice__actions">
            <Button
              variant="primary"
              disabled={!canApply || busy}
              onClick={() =>
                setConfirmation({
                  title: 'Appliquer les optimisations ?',
                  message: `Gaming Hub va modifier ${advice.changes.length} réglage${advice.changes.length > 1 ? 's' : ''} dans le fichier de configuration du jeu, après en avoir gardé une copie. Le jeu doit être fermé. Vous pourrez restaurer les réglages précédents à tout moment.`,
                  confirmLabel: 'Appliquer',
                  action: () => run(() => perfService.apply(sessionId), 'Optimisations appliquées. Relancez le jeu pour mesurer le résultat.'),
                })
              }
            >
              Appliquer les optimisations
            </Button>
            {advice.status === 'pending' && (
              <Button
                disabled={busy}
                onClick={() => void run(() => perfService.ignore(sessionId), 'Recommandations ignorées pour cette session.')}
              >
                Ignorer
              </Button>
            )}
            {active && (
              <Button
                disabled={busy}
                onClick={() =>
                  setConfirmation({
                    title: 'Restaurer les paramètres précédents ?',
                    message: `Le fichier de configuration sera remis dans l’état sauvegardé le ${formatDateTime(active.appliedAt)}. Les réglages changés dans le jeu depuis cette date seront perdus.`,
                    confirmLabel: 'Restaurer',
                    action: () => run(() => perfService.restore(active.id), 'Paramètres précédents restaurés.'),
                  })
                }
              >
                Restaurer les paramètres précédents
              </Button>
            )}
          </div>
          {advice.status !== 'pending' && (
            <p className="is-muted advice__status">
              {advice.status === 'applied'
                ? 'Optimisations appliquées depuis cette session.'
                : 'Vous avez ignoré ces recommandations.'}
            </p>
          )}
        </div>
      )}

      {confirmation && <ConfirmDialog confirmation={confirmation} onClose={() => setConfirmation(null)} />}
    </div>
  )
}
