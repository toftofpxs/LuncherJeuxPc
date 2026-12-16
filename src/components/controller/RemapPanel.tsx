import { useEffect, useMemo, useRef, useState } from 'react'
import {
  conflicts,
  controlDescription,
  controlLabel,
  defaultTarget,
  SOURCES,
  swapTargets,
  TARGETS,
  targetOf,
  unreachable,
  withTarget,
} from '../../lib/controller/pad'
import { setPadCaptured } from '../../lib/inputState'
import type { Control, Family, LiveState, PadSettings } from '../../types/controller'
import { Button } from '../Controls'
import { PadDiagram } from './PadDiagram'

/** Attente d'une touche : abandon passé ce délai. */
const LISTEN_MS = 6000

type Props = {
  settings: PadSettings
  family: Family
  live: LiveState
  /** Remapping possible (manette Xbox ou PlayStation lue par le Hub). */
  remappable: boolean
  onChange: (settings: PadSettings) => void
}

export function RemapPanel({ settings, family, live, remappable, onChange }: Props) {
  const [selected, setSelected] = useState<Control>('a')
  const [listening, setListening] = useState(false)
  const listenStart = useRef<{ at: number; held: Set<Control> } | null>(null)
  const pressedNow = useRef(live.raw.pressed)
  useEffect(() => {
    pressedNow.current = live.raw.pressed
  })

  const conflictList = useMemo(() => conflicts(settings), [settings])
  const lost = useMemo(() => unreachable(settings), [settings])
  const conflicted = useMemo(() => new Set(conflictList.flatMap((conflict) => conflict.sources)), [conflictList])
  const marked = useMemo(
    () => new Set(SOURCES.filter((source) => targetOf(settings, source) !== defaultTarget(source))),
    [settings],
  )
  const label = (control: Control) => controlLabel(control, family)
  const current = targetOf(settings, selected)

  // « Appuyez sur la touche souhaitée » : la prochaine touche enfoncée
  // (pas une déjà tenue au départ) devient l'action du bouton choisi.
  useEffect(() => {
    if (!listening) {
      listenStart.current = null
      return
    }
    setPadCaptured(true)
    listenStart.current = { at: performance.now(), held: new Set(pressedNow.current) }
    return () => setPadCaptured(false)
  }, [listening])

  useEffect(() => {
    const start = listenStart.current
    if (!listening || !start) return
    if (performance.now() - start.at > LISTEN_MS) {
      setListening(false)
      return
    }
    for (const held of [...start.held]) if (!live.raw.pressed.includes(held)) start.held.delete(held)
    const pressed = live.raw.pressed.find((control) => !start.held.has(control))
    if (!pressed) return
    setListening(false)
    if (TARGETS.includes(pressed)) onChange(withTarget(settings, selected, pressed))
  }, [live.raw.pressed, listening, onChange, selected, settings])

  const changed = SOURCES.filter((source) => marked.has(source))

  return (
    <div className="remap">
      <div className="remap__stage">
        <PadDiagram
          family={family}
          view={live.raw}
          selected={selected}
          marked={marked}
          conflicted={conflicted}
          onSelect={(control) => {
            setSelected(control)
            setListening(false)
          }}
          describe={(control) => {
            const target = targetOf(settings, control)
            return target === defaultTarget(control) ? undefined : `devient ${controlLabel(target, family)}`
          }}
        />
        <div className="remap__quick" role="group" aria-label="Raccourcis de réaffectation">
          <Button onClick={() => onChange(swapTargets(settings, 'a', 'b'))}>
            Inverser {label('a')} / {label('b')}
          </Button>
          <Button onClick={() => onChange(swapTargets(swapTargets(settings, 'lt', 'lb'), 'rt', 'rb'))}>
            Gâchettes ↔ tranches
          </Button>
          <Button onClick={() => onChange(swapTargets(settings, 'lt', 'rt'))}>
            Inverser {label('lt')} / {label('rt')}
          </Button>
          <Button onClick={() => onChange({ ...settings, buttons: {} })} disabled={changed.length === 0}>
            Réinitialiser les boutons
          </Button>
        </div>
      </div>

      <div className="remap__side">
        <section className="remap__editor" aria-label="Affectation du bouton sélectionné">
          <p className="remap__eyebrow">Bouton sélectionné</p>
          <h4 className="remap__title">
            {controlDescription(selected, family)}
            <span className="remap__arrow" aria-hidden="true">→</span>
            <span className={current === 'none' ? 'is-muted' : ''}>{controlLabel(current, family)}</span>
          </h4>
          <div className="remap__targets" role="radiogroup" aria-label={`Action de ${label(selected)}`}>
            {[...TARGETS, 'none' as Control].map((target) => (
              <button
                key={target}
                type="button"
                role="radio"
                aria-checked={current === target}
                className={`remap__target ${current === target ? 'is-selected' : ''} ${target === defaultTarget(selected) ? 'is-default' : ''}`}
                onClick={() => onChange(withTarget(settings, selected, target))}
                title={controlDescription(target, family)}
              >
                {controlLabel(target, family)}
              </button>
            ))}
          </div>
          <div className="remap__actions">
            <Button variant={listening ? 'secondary' : 'primary'} onClick={() => setListening(!listening)} disabled={!live.deviceId}>
              {listening ? 'Appuyez sur une touche…' : 'Appuyer sur la touche souhaitée'}
            </Button>
            {current !== defaultTarget(selected) && (
              <Button onClick={() => onChange(withTarget(settings, selected, defaultTarget(selected)))}>
                Rétablir {controlLabel(defaultTarget(selected), family)}
              </Button>
            )}
          </div>
        </section>

        {conflictList.length > 0 && (
          <div className="pad-alert pad-alert--warn" role="status">
            <p>
              <strong>Conflit :</strong>{' '}
              {conflictList
                .map((conflict) => `${conflict.sources.map(label).join(' et ')} produisent tous ${conflict.target === 'lt' || conflict.target === 'rt' ? 'la gâchette' : 'le bouton'} ${label(conflict.target)}`)
                .join(' ; ')}
              .
            </p>
            {lost.length > 0 && <p>Plus aucun bouton ne produit : {lost.map(label).join(', ')}.</p>}
          </div>
        )}

        <section className="remap__summary" aria-label="Affectations modifiées">
          <p className="remap__eyebrow">Affectations du profil</p>
          {changed.length === 0 ? (
            <p className="is-muted">Disposition d’origine : chaque bouton garde sa fonction.</p>
          ) : (
            <ul>
              {changed.map((source) => (
                <li key={source}>
                  <button type="button" className="remap__row" onClick={() => setSelected(source)}>
                    <span>{label(source)}</span>
                    <span aria-hidden="true">→</span>
                    <span>{label(targetOf(settings, source))}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {family === 'playstation' && (
          <p className="settings__note">
            Les jeux voient une manette Xbox : {label('a')} = A, {label('b')} = B, {label('x')} = X, {label('y')} = Y.
            Le pavé tactile et le bouton micro n’existent pas sur une manette Xbox : ils sont inactifs tant que vous ne
            leur donnez pas une action.
          </p>
        )}
        {!remappable && (
          <p className="settings__note">
            Cette manette est lue par le navigateur intégré seulement : elle peut être testée, mais pas réaffectée. Le
            remapping prend en charge les manettes Xbox (XInput), DualSense et DualShock 4.
          </p>
        )}
      </div>
    </div>
  )
}
