import { useEffect, useRef, useState } from 'react'
import {
  controlLabel,
  detectDrift,
  STUCK_AFTER_MS,
  stuckControls,
  suggestedDeadzone,
} from '../../lib/controller/pad'
import { setPadCaptured } from '../../lib/inputState'
import type { Control, Family, LiveState, PadSettings } from '../../types/controller'
import { Button } from '../Controls'
import { PadDiagram } from './PadDiagram'
import { StickView, TriggerGauge } from './Visualizers'

/** Fenêtre d'analyse de la dérive (images à ~60 Hz). */
const DRIFT_WINDOW = 90
/** Maintenir B / Rond pour quitter le mode test. */
const EXIT_HOLD_MS = 1500

type Props = {
  live: LiveState
  family: Family
  settings: PadSettings
  connected: boolean
  onApplyDeadzone: (stick: 'leftStick' | 'rightStick', value: number) => void
}

export function TestPanel({ live, family, settings, connected, onApplyDeadzone }: Props) {
  const [testing, setTesting] = useState(false)
  const [stuck, setStuck] = useState<Control[]>([])
  const [drift, setDrift] = useState<{ left: number | null; right: number | null }>({ left: null, right: null })
  const [seen, setSeen] = useState<Set<Control>>(new Set())
  const pressedSince = useRef(new Map<Control, number>())
  const samples = useRef<{ left: [number, number][]; right: [number, number][] }>({ left: [], right: [] })
  const exitSince = useRef<number | null>(null)
  const raw = live.raw

  // Le mode test capture la manette : ses boutons ne pilotent plus le Hub.
  useEffect(() => {
    setPadCaptured(testing)
    return () => setPadCaptured(false)
  }, [testing])

  useEffect(() => {
    const now = performance.now()
    const pressed = new Set(raw.pressed)
    for (const control of pressed) if (!pressedSince.current.has(control)) pressedSince.current.set(control, now)
    for (const control of [...pressedSince.current.keys()]) if (!pressed.has(control)) pressedSince.current.delete(control)
    const nextStuck = stuckControls(pressedSince.current, now)
    setStuck((current) => (current.join() === nextStuck.join() ? current : nextStuck))
    if (pressed.size > 0) {
      setSeen((current) => {
        if (raw.pressed.every((control) => current.has(control))) return current
        return new Set([...current, ...raw.pressed])
      })
    }

    // Dérive : seulement quand aucun bouton n'est tenu (stick lâché).
    const push = (list: [number, number][], x: number, y: number) => {
      list.push([x, y])
      if (list.length > DRIFT_WINDOW) list.shift()
    }
    push(samples.current.left, raw.lx, raw.ly)
    push(samples.current.right, raw.rx, raw.ry)
    const left = pressed.size ? null : detectDrift(samples.current.left)
    const right = pressed.size ? null : detectDrift(samples.current.right)
    setDrift((current) => {
      const round = (v: number | null) => (v === null ? null : Math.round(v * 100) / 100)
      const next = { left: round(left), right: round(right) }
      return current.left === next.left && current.right === next.right ? current : next
    })

    // Sortie du mode test : B / Rond maintenu.
    if (testing && pressed.has('b')) {
      exitSince.current ??= now
      if (now - exitSince.current >= EXIT_HOLD_MS) {
        exitSince.current = null
        setTesting(false)
      }
    } else {
      exitSince.current = null
    }
  }, [raw, testing])

  const name = (control: Control) => controlLabel(control, family)

  return (
    <div className="pad-test">
      <div className="pad-test__stage">
        <PadDiagram family={family} view={raw} />
        <div className="pad-test__bar">
          {testing ? (
            <p className="pad-test__hint">
              Mode test : la manette ne pilote plus le Hub. Maintenez <strong>{name('b')}</strong> pour quitter.
            </p>
          ) : (
            <p className="pad-test__hint">
              {connected
                ? 'Appuyez sur les boutons : ils s’allument sur la manette. Le mode test évite que vos appuis déplacent l’interface.'
                : 'Branchez une manette ou connectez-la en Bluetooth : elle apparaîtra ici.'}
            </p>
          )}
          <Button variant={testing ? 'secondary' : 'primary'} onClick={() => setTesting(!testing)} disabled={!connected && !testing}>
            {testing ? 'Quitter le test' : 'Mode test'}
          </Button>
        </div>
      </div>

      <div className="pad-test__side">
        <div className="pad-test__sticks">
          <StickView label="Stick gauche" x={raw.lx} y={raw.ly} settings={settings.leftStick} />
          <StickView label="Stick droit" x={raw.rx} y={raw.ry} settings={settings.rightStick} />
        </div>
        <TriggerGauge label={name('lt')} value={raw.lt} settings={settings.leftTrigger} />
        <TriggerGauge label={name('rt')} value={raw.rt} settings={settings.rightTrigger} />

        <dl className="pad-test__axes">
          {(
            [
              ['LX', raw.lx],
              ['LY', raw.ly],
              ['RX', raw.rx],
              ['RY', raw.ry],
              [name('lt'), raw.lt],
              [name('rt'), raw.rt],
            ] as const
          ).map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value >= 0 ? ' ' : ''}{value.toFixed(3)}</dd>
            </div>
          ))}
        </dl>

        <div className="pad-test__checks" aria-live="polite">
          {stuck.length > 0 && (
            <p className="pad-alert pad-alert--warn">
              {stuck.map(name).join(', ')} enfoncé{stuck.length > 1 ? 's' : ''} depuis plus de {STUCK_AFTER_MS / 1000} s : bouton bloqué ?
              Relâchez-le ; s’il reste allumé, il est coincé ou défectueux.
            </p>
          )}
          {(['left', 'right'] as const).map((side) => {
            const value = drift[side]
            if (value === null) return null
            const stick = side === 'left' ? 'leftStick' : 'rightStick'
            const suggestion = suggestedDeadzone(value)
            const current = settings[stick].innerDeadzone
            return (
              <div key={side} className="pad-alert pad-alert--warn">
                <p>
                  Dérive du stick {side === 'left' ? 'gauche' : 'droit'} : {Math.round(value * 100)} % au repos.
                  {current >= suggestion
                    ? ' La zone morte du profil la masque déjà.'
                    : ` Une zone morte de ${Math.round(suggestion * 100)} % la masquerait.`}
                </p>
                {current < suggestion && (
                  <Button onClick={() => onApplyDeadzone(stick, suggestion)}>Appliquer {Math.round(suggestion * 100)} %</Button>
                )}
              </div>
            )
          })}
          {connected && stuck.length === 0 && drift.left === null && drift.right === null && (
            <p className="pad-test__ok">
              {seen.size === 0
                ? 'Lâchez les sticks une seconde pour vérifier qu’ils reviennent au centre.'
                : `${seen.size} commande${seen.size > 1 ? 's' : ''} testée${seen.size > 1 ? 's' : ''}, aucun bouton bloqué, sticks centrés au repos.`}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
