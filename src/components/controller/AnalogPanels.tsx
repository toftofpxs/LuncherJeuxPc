import { controlLabel, defaultStick, defaultTrigger, stickIsNeutral, swapTargets, targetOf, triggerIsNeutral } from '../../lib/controller/pad'
import type { Curve, Family, LiveState, PadSettings, StickSettings, TriggerSettings } from '../../types/controller'
import { Button, Segmented, Slider, Toggle } from '../Controls'
import { CurveGraph, StickView, TriggerGauge } from './Visualizers'

const percent = (value: number) => `${Math.round(value)} %`

/** Ligne compacte : intitulé à gauche, contrôle à droite. */
function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="analog-row">
      <div className="analog-row__text">
        <span>{label}</span>
        {hint && <small>{hint}</small>}
      </div>
      <div className="analog-row__control">{children}</div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Sticks                                                              */
/* ------------------------------------------------------------------ */

function StickColumn({
  title,
  stick,
  x,
  y,
  outX,
  outY,
  onChange,
}: {
  title: string
  stick: StickSettings
  x: number
  y: number
  outX: number
  outY: number
  onChange: (stick: StickSettings) => void
}) {
  const set = (patch: Partial<StickSettings>) => onChange({ ...stick, ...patch })
  const setPoint = (index: number, value: number) => {
    const points = [...stick.curvePoints] as [number, number, number]
    points[index] = value
    set({ curvePoints: points })
  }
  return (
    <section className="analog-col" aria-label={title}>
      <header className="analog-col__head">
        <h4>{title}</h4>
        <Button onClick={() => onChange(defaultStick())} disabled={stickIsNeutral(stick)}>
          Par défaut
        </Button>
      </header>
      <div className="analog-col__visual">
        <StickView label="Position" x={x} y={y} outX={outX} outY={outY} settings={stick} />
        <figure className="analog-col__curve">
          <CurveGraph settings={stick} position={Math.hypot(x, y)} />
          <figcaption>Réponse</figcaption>
        </figure>
      </div>

      <Row label="Zone morte intérieure" hint="Ignore les petits mouvements (dérive).">
        <Slider label={`${title} : zone morte intérieure`} min={0} max={50} value={stick.innerDeadzone * 100} onChange={(v) => set({ innerDeadzone: v / 100 })} format={percent} />
      </Row>
      <Row label="Zone morte extérieure" hint="La fin de course compte déjà comme 100 %.">
        <Slider label={`${title} : zone morte extérieure`} min={0} max={30} value={stick.outerDeadzone * 100} onChange={(v) => set({ outerDeadzone: v / 100 })} format={percent} />
      </Row>
      <Row label="Sensibilité">
        <Slider label={`${title} : sensibilité`} min={25} max={300} step={5} value={stick.sensitivity * 100} onChange={(v) => set({ sensitivity: v / 100 })} format={percent} />
      </Row>
      <Row label="Courbe de réponse">
        <Segmented<Curve>
          label={`${title} : courbe`}
          value={stick.curve}
          onChange={(curve) => set({ curve })}
          options={[
            { value: 'linear', label: 'Linéaire' },
            { value: 'exponential', label: 'Exponentielle' },
            { value: 'custom', label: 'Libre' },
          ]}
        />
      </Row>
      {stick.curve === 'exponential' && (
        <Row label="Intensité de la courbe" hint="Plus précis au centre, plus rapide au bout.">
          <Slider label={`${title} : intensité`} min={100} max={400} step={10} value={stick.curveExponent * 100} onChange={(v) => set({ curveExponent: v / 100 })} format={(v) => `× ${(v / 100).toFixed(1)}`} />
        </Row>
      )}
      {stick.curve === 'custom' &&
        ([0, 1, 2] as const).map((index) => (
          <Row key={index} label={`Sortie à ${(index + 1) * 25} % de course`}>
            <Slider label={`${title} : sortie à ${(index + 1) * 25} %`} min={0} max={100} value={stick.curvePoints[index] * 100} onChange={(v) => setPoint(index, v / 100)} format={percent} />
          </Row>
        ))}
      <Row label="Axe horizontal" hint="Ajustement indépendant et inversion.">
        <Slider label={`${title} : échelle X`} min={25} max={200} step={5} value={stick.scaleX * 100} onChange={(v) => set({ scaleX: v / 100 })} format={percent} />
        <Toggle label={`${title} : inverser l’axe X`} checked={stick.invertX} onChange={(invertX) => set({ invertX })} />
      </Row>
      <Row label="Axe vertical">
        <Slider label={`${title} : échelle Y`} min={25} max={200} step={5} value={stick.scaleY * 100} onChange={(v) => set({ scaleY: v / 100 })} format={percent} />
        <Toggle label={`${title} : inverser l’axe Y`} checked={stick.invertY} onChange={(invertY) => set({ invertY })} />
      </Row>
    </section>
  )
}

export function StickPanel({
  settings,
  live,
  onChange,
}: {
  settings: PadSettings
  live: LiveState
  onChange: (settings: PadSettings) => void
}) {
  const { raw, output } = live
  // Sortie affichée sous le stick physique qui la produit.
  const outLeft = settings.swapSticks ? [output.rx, output.ry] : [output.lx, output.ly]
  const outRight = settings.swapSticks ? [output.lx, output.ly] : [output.rx, output.ry]
  return (
    <div className="analog">
      <div className="analog__toolbar">
        <p className="settings__note">
          Le cercle montre la position réelle du stick, le point plein celle que reçoit le jeu. Zone grisée : zone morte.
        </p>
        <label className="analog__swap">
          <span>Intervertir les sticks</span>
          <Toggle label="Intervertir les sticks gauche et droit" checked={settings.swapSticks} onChange={(swapSticks) => onChange({ ...settings, swapSticks })} />
        </label>
      </div>
      <div className="analog__columns">
        <StickColumn
          title="Stick gauche"
          stick={settings.leftStick}
          x={raw.lx}
          y={raw.ly}
          outX={outLeft[0]}
          outY={outLeft[1]}
          onChange={(leftStick) => onChange({ ...settings, leftStick })}
        />
        <StickColumn
          title="Stick droit"
          stick={settings.rightStick}
          x={raw.rx}
          y={raw.ry}
          outX={outRight[0]}
          outY={outRight[1]}
          onChange={(rightStick) => onChange({ ...settings, rightStick })}
        />
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Gâchettes                                                           */
/* ------------------------------------------------------------------ */

function TriggerColumn({
  title,
  trigger,
  value,
  onChange,
}: {
  title: string
  trigger: TriggerSettings
  value: number
  onChange: (trigger: TriggerSettings) => void
}) {
  const set = (patch: Partial<TriggerSettings>) => onChange({ ...trigger, ...patch })
  return (
    <section className="analog-col" aria-label={title}>
      <header className="analog-col__head">
        <h4>{title}</h4>
        <Button onClick={() => onChange(defaultTrigger())} disabled={triggerIsNeutral(trigger) && trigger.threshold === defaultTrigger().threshold}>
          Par défaut
        </Button>
      </header>
      <TriggerGauge label="Pression" value={value} settings={trigger} />
      <Row label="Zone morte" hint="Le début de course est ignoré.">
        <Slider label={`${title} : zone morte`} min={0} max={60} value={trigger.deadzone * 100} onChange={(v) => set({ deadzone: v / 100, saturation: Math.max(trigger.saturation, v / 100 + 0.05) })} format={percent} />
      </Row>
      <Row label="Pression maximale" hint="Point où la gâchette compte comme enfoncée à fond.">
        <Slider label={`${title} : pression maximale`} min={10} max={100} value={trigger.saturation * 100} onChange={(v) => set({ saturation: Math.max(v / 100, trigger.deadzone + 0.05) })} format={percent} />
      </Row>
      <Row label="Sensibilité">
        <Slider label={`${title} : sensibilité`} min={25} max={300} step={5} value={trigger.sensitivity * 100} onChange={(v) => set({ sensitivity: v / 100 })} format={percent} />
      </Row>
      <Row label="Seuil d’activation" hint="Quand la gâchette déclenche un bouton (réaffectation).">
        <Slider label={`${title} : seuil d’activation`} min={2} max={98} value={trigger.threshold * 100} onChange={(v) => set({ threshold: v / 100 })} format={percent} />
      </Row>
    </section>
  )
}

export function TriggerPanel({
  settings,
  family,
  live,
  onChange,
}: {
  settings: PadSettings
  family: Family
  live: LiveState
  onChange: (settings: PadSettings) => void
}) {
  const lt = controlLabel('lt', family)
  const rt = controlLabel('rt', family)
  const swapped = targetOf(settings, 'lt') === 'rt' && targetOf(settings, 'rt') === 'lt'
  return (
    <div className="analog">
      <div className="analog__toolbar">
        <p className="settings__note">
          Barre claire : pression réelle ; barre pleine : pression transmise au jeu. Le repère marque le seuil d’activation.
        </p>
        <label className="analog__swap">
          <span>
            Inverser {lt} et {rt}
          </span>
          <Toggle label={`Inverser ${lt} et ${rt}`} checked={swapped} onChange={() => onChange(swapTargets(settings, 'lt', 'rt'))} />
        </label>
      </div>
      <div className="analog__columns">
        <TriggerColumn title={`Gâchette ${lt}`} trigger={settings.leftTrigger} value={live.raw.lt} onChange={(leftTrigger) => onChange({ ...settings, leftTrigger })} />
        <TriggerColumn title={`Gâchette ${rt}`} trigger={settings.rightTrigger} value={live.raw.rt} onChange={(rightTrigger) => onChange({ ...settings, rightTrigger })} />
      </div>
      <p className="settings__note">
        Les gâchettes adaptatives de la DualSense (résistance) ne passent pas par une manette Xbox virtuelle : elles ne
        sont pas réglables ici.
      </p>
    </div>
  )
}
