import { gainOf, getEngine, type Engine } from './engine'

/**
 * Musique d'ambiance générée en temps réel : chaque ambiance est une petite
 * composition originale (accords, arpèges, basse, textures) jouée par des
 * oscillateurs. Aucun fichier, aucune bande-son commerciale ; deux ambiances
 * ne coexistent que le temps d'un fondu enchaîné.
 *
 * Les fichiers audio importés par l'utilisateur passent par un élément
 * `<audio>` dont le volume suit le même fondu.
 */
export type AmbienceId = 'airy' | 'serene' | 'synthwave' | 'drive' | 'dark' | 'nordic' | 'western' | 'minimal'

type Layer = { wave: OscillatorType; gain: number }

type StyleDef = {
  label: string
  description: string
  bpm: number
  /** Note MIDI de référence. */
  root: number
  /** Accords en demi-tons depuis la note de référence. */
  chords: number[][]
  barsPerChord: number
  pad?: Layer & { cutoff: number; detune: number; attack: number; release: number; octave?: number }
  arp?: Layer & { every: number; prob: number; octave: number; decay: number }
  bass?: Layer & { steps: number[]; decay: number }
  pulse?: { steps: number[]; gain: number }
  bell?: { prob: number; gain: number; octave: number }
  noise?: { gain: number; cutoff: number }
  drone?: Layer
}

export const AMBIENCES: Record<AmbienceId, StyleDef> = {
  airy: {
    label: 'Aérien',
    description: 'Nappes lumineuses et tintements, esprit console.',
    bpm: 68,
    root: 62,
    chords: [[0, 4, 7, 11], [-3, 0, 4, 7], [-7, -3, 0, 4], [-5, -1, 2, 7]],
    barsPerChord: 2,
    pad: { wave: 'sine', gain: 0.07, cutoff: 2200, detune: 6, attack: 2.2, release: 3 },
    arp: { wave: 'sine', gain: 0.035, every: 2, prob: 0.45, octave: 2, decay: 1.1 },
    bell: { prob: 0.25, gain: 0.03, octave: 3 },
  },
  serene: {
    label: 'Calme et nature',
    description: 'Notes pentatoniques, vent léger, rien de pressé.',
    bpm: 62,
    root: 60,
    chords: [[0, 4, 7, 14], [-3, 0, 4, 9], [5, 9, 12, 16], [-5, 2, 7, 11]],
    barsPerChord: 2,
    pad: { wave: 'triangle', gain: 0.045, cutoff: 1400, detune: 4, attack: 2.5, release: 3 },
    arp: { wave: 'triangle', gain: 0.045, every: 4, prob: 0.55, octave: 1, decay: 0.9 },
    noise: { gain: 0.012, cutoff: 600 },
  },
  synthwave: {
    label: 'Synthwave néon',
    description: 'Synthés analogiques, arpèges rapides, ambiance futuriste.',
    bpm: 84,
    root: 57,
    chords: [[0, 3, 7, 12], [-4, 0, 3, 8], [3, 7, 10, 15], [-2, 2, 5, 10]],
    barsPerChord: 1,
    pad: { wave: 'sawtooth', gain: 0.03, cutoff: 1100, detune: 9, attack: 0.8, release: 1.6 },
    arp: { wave: 'sawtooth', gain: 0.018, every: 1, prob: 0.85, octave: 1, decay: 0.18 },
    bass: { wave: 'sawtooth', gain: 0.05, steps: [0, 2, 4, 6, 8, 10, 12, 14], decay: 0.22 },
  },
  drive: {
    label: 'Électro automobile',
    description: 'Pulsation régulière et lumineuse, esprit route au coucher du soleil.',
    bpm: 100,
    root: 64,
    chords: [[0, 3, 7, 10], [-4, 0, 3, 7], [3, 7, 10, 14], [-2, 2, 5, 9]],
    barsPerChord: 1,
    pad: { wave: 'triangle', gain: 0.04, cutoff: 1800, detune: 7, attack: 0.6, release: 1.2 },
    arp: { wave: 'square', gain: 0.012, every: 1, prob: 0.7, octave: 1, decay: 0.14 },
    bass: { wave: 'triangle', gain: 0.08, steps: [2, 6, 10, 14], decay: 0.25 },
    pulse: { steps: [0, 4, 8, 12], gain: 0.16 },
  },
  dark: {
    label: 'Sombre et atmosphérique',
    description: 'Bourdon grave, dissonances lentes, souffle inquiétant.',
    bpm: 48,
    root: 36,
    chords: [[0, 1, 7], [0, 6, 13], [-1, 5, 12], [0, 3, 8]],
    barsPerChord: 4,
    pad: { wave: 'sawtooth', gain: 0.03, cutoff: 500, detune: 12, attack: 4, release: 5, octave: 1 },
    drone: { wave: 'sine', gain: 0.06 },
    bell: { prob: 0.12, gain: 0.02, octave: 4 },
    noise: { gain: 0.02, cutoff: 380 },
  },
  nordic: {
    label: 'Nordique',
    description: 'Quintes à vide, froid et grandeur, scintillements glacés.',
    bpm: 56,
    root: 50,
    chords: [[0, 7, 12, 19], [-2, 5, 10, 17], [-4, 3, 8, 15], [-5, 2, 7, 14]],
    barsPerChord: 2,
    pad: { wave: 'sine', gain: 0.07, cutoff: 1600, detune: 5, attack: 3, release: 4 },
    bell: { prob: 0.3, gain: 0.025, octave: 3 },
    noise: { gain: 0.016, cutoff: 900 },
  },
  western: {
    label: 'Western',
    description: 'Cordes pincées chaleureuses, grands espaces poussiéreux.',
    bpm: 72,
    root: 55,
    chords: [[0, 4, 7, 12], [-2, 2, 5, 10], [5, 9, 12, 17], [7, 11, 14, 19]],
    barsPerChord: 2,
    pad: { wave: 'triangle', gain: 0.03, cutoff: 900, detune: 4, attack: 2, release: 2.5, octave: -1 },
    arp: { wave: 'triangle', gain: 0.05, every: 2, prob: 0.65, octave: 0, decay: 0.5 },
    bass: { wave: 'sine', gain: 0.07, steps: [0, 8], decay: 0.6 },
  },
  minimal: {
    label: 'Minimal',
    description: 'Quelques notes isolées, presque du silence.',
    bpm: 60,
    root: 64,
    chords: [[0, 7, 12], [-3, 4, 9], [-7, 0, 5], [-5, 2, 7]],
    barsPerChord: 2,
    pad: { wave: 'sine', gain: 0.03, cutoff: 1200, detune: 3, attack: 3, release: 3 },
    arp: { wave: 'sine', gain: 0.03, every: 4, prob: 0.3, octave: 1, decay: 1.4 },
  },
}

export const AMBIENCE_IDS = Object.keys(AMBIENCES) as AmbienceId[]
export const isAmbienceId = (value: string): value is AmbienceId => value in AMBIENCES

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12)

interface Track {
  setLevel(level: number): void
  dispose(fade: number): void
}

class StyleTrack implements Track {
  private out: GainNode
  private pad: BiquadFilterNode
  private delay: DelayNode
  private feedback: GainNode
  private send: GainNode
  private timer = 0
  private sustained: AudioScheduledSourceNode[] = []
  private nextStep: number
  private step = 0
  private bar = 0
  private chord: number[] = []
  private arpIndex = 0
  private readonly stepDur: number
  private engine: Engine
  private style: StyleDef

  constructor(engine: Engine, style: StyleDef, level: number, fade: number) {
    this.engine = engine
    this.style = style
    const { ctx } = engine
    this.stepDur = 60 / style.bpm / 4
    this.out = ctx.createGain()
    this.out.gain.setValueAtTime(0, ctx.currentTime)
    this.out.gain.linearRampToValueAtTime(level, ctx.currentTime + fade)
    this.out.connect(engine.music)
    this.send = ctx.createGain()
    this.send.gain.value = 0.6
    this.out.connect(this.send).connect(engine.reverb)
    this.pad = ctx.createBiquadFilter()
    this.pad.type = 'lowpass'
    this.pad.frequency.value = style.pad?.cutoff ?? 1500
    this.pad.connect(this.out)
    // Écho rythmique des arpèges.
    this.delay = ctx.createDelay(2)
    this.delay.delayTime.value = this.stepDur * 3
    this.feedback = ctx.createGain()
    this.feedback.gain.value = 0.32
    this.delay.connect(this.feedback).connect(this.delay)
    this.delay.connect(this.out)
    if (style.noise) this.startNoise(style.noise)
    if (style.drone) this.startDrone(style.drone)
    this.nextStep = ctx.currentTime + 0.1
    this.tick()
    this.timer = window.setInterval(() => this.tick(), 200)
  }

  private startNoise({ gain, cutoff }: { gain: number; cutoff: number }) {
    const { ctx } = this.engine
    const length = ctx.sampleRate * 3
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
    const data = buffer.getChannelData(0)
    let last = 0
    for (let i = 0; i < length; i++) {
      // Bruit « brun » : plus doux qu'un bruit blanc.
      last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02
      data[i] = last * 3.5
    }
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.loop = true
    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = cutoff
    const level = ctx.createGain()
    level.gain.value = gain
    // Le vent monte et retombe lentement.
    const lfo = ctx.createOscillator()
    lfo.frequency.value = 0.06
    const depth = ctx.createGain()
    depth.gain.value = gain * 0.7
    lfo.connect(depth).connect(level.gain)
    source.connect(filter).connect(level).connect(this.out)
    source.start()
    lfo.start()
    this.sustained.push(source, lfo)
  }

  private startDrone({ wave, gain }: Layer) {
    const { ctx } = this.engine
    const level = ctx.createGain()
    level.gain.value = gain
    level.connect(this.pad)
    for (const detune of [-5, 5]) {
      const osc = ctx.createOscillator()
      osc.type = wave
      osc.frequency.value = hz(this.style.root)
      osc.detune.value = detune
      osc.connect(level)
      osc.start()
      this.sustained.push(osc)
    }
  }

  private tick() {
    const { ctx } = this.engine
    // Contexte suspendu ou onglet en veille : on ne rattrape pas le retard.
    if (this.nextStep < ctx.currentTime - 1) this.nextStep = ctx.currentTime + 0.05
    while (this.nextStep < ctx.currentTime + 1.2) {
      this.schedule(this.step, this.nextStep)
      this.nextStep += this.stepDur
      this.step = (this.step + 1) % 16
      if (this.step === 0) this.bar += 1
    }
  }

  private schedule(step: number, time: number) {
    const style = this.style
    if (step === 0 && this.bar % style.barsPerChord === 0) {
      this.chord = style.chords[Math.floor(this.bar / style.barsPerChord) % style.chords.length]
      if (style.pad) {
        const duration = style.barsPerChord * 16 * this.stepDur
        const octave = (style.pad.octave ?? 0) * 12
        for (const offset of this.chord) this.padNote(hz(style.root + offset + octave), time, duration)
      }
    }
    const chord = this.chord
    if (!chord.length) return
    if (style.arp && step % style.arp.every === 0 && Math.random() < style.arp.prob) {
      const note = chord[this.arpIndex % chord.length] + (this.arpIndex % (chord.length * 2) >= chord.length ? 12 : 0)
      this.arpIndex += 1
      this.pluck(hz(style.root + note + style.arp.octave * 12), time, style.arp, true)
    }
    if (style.bass?.steps.includes(step)) {
      this.pluck(hz(style.root + chord[0] - 24), time, style.bass, false)
    }
    if (style.pulse?.steps.includes(step)) this.kick(time, style.pulse.gain)
    if (style.bell && step === 8 && Math.random() < style.bell.prob) {
      const note = chord[Math.floor(Math.random() * chord.length)]
      this.pluck(hz(style.root + note + style.bell.octave * 12), time, { wave: 'sine', gain: style.bell.gain, decay: 2.5 }, true)
    }
  }

  private padNote(frequency: number, time: number, duration: number) {
    const pad = this.style.pad!
    const { ctx } = this.engine
    const envelope = ctx.createGain()
    envelope.gain.setValueAtTime(0, time)
    envelope.gain.linearRampToValueAtTime(pad.gain, time + pad.attack)
    envelope.gain.setValueAtTime(pad.gain, time + duration)
    envelope.gain.linearRampToValueAtTime(0, time + duration + pad.release)
    envelope.connect(this.pad)
    for (const detune of [-pad.detune, pad.detune]) {
      const osc = ctx.createOscillator()
      osc.type = pad.wave
      osc.frequency.value = frequency
      osc.detune.value = detune
      osc.connect(envelope)
      osc.start(time)
      osc.stop(time + duration + pad.release + 0.05)
      osc.onended = () => envelope.disconnect()
    }
  }

  private pluck(frequency: number, time: number, layer: Layer & { decay: number }, echo: boolean) {
    const { ctx } = this.engine
    const envelope = ctx.createGain()
    envelope.gain.setValueAtTime(0, time)
    envelope.gain.linearRampToValueAtTime(layer.gain, time + 0.008)
    envelope.gain.exponentialRampToValueAtTime(0.0001, time + layer.decay)
    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.setValueAtTime(Math.min(frequency * 6, 9000), time)
    filter.frequency.exponentialRampToValueAtTime(Math.max(frequency * 1.2, 200), time + layer.decay)
    const osc = ctx.createOscillator()
    osc.type = layer.wave
    osc.frequency.value = frequency
    osc.connect(filter).connect(envelope)
    envelope.connect(this.out)
    if (echo) envelope.connect(this.delay)
    osc.start(time)
    osc.stop(time + layer.decay + 0.05)
    osc.onended = () => envelope.disconnect()
  }

  private kick(time: number, gain: number) {
    const { ctx } = this.engine
    const envelope = ctx.createGain()
    envelope.gain.setValueAtTime(gain, time)
    envelope.gain.exponentialRampToValueAtTime(0.0001, time + 0.35)
    const osc = ctx.createOscillator()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(110, time)
    osc.frequency.exponentialRampToValueAtTime(42, time + 0.18)
    osc.connect(envelope).connect(this.out)
    osc.start(time)
    osc.stop(time + 0.4)
    osc.onended = () => envelope.disconnect()
  }

  setLevel(level: number) {
    this.out.gain.setTargetAtTime(level, this.engine.ctx.currentTime, 0.4)
  }

  dispose(fade: number) {
    const { ctx } = this.engine
    const now = ctx.currentTime
    this.out.gain.cancelScheduledValues(now)
    this.out.gain.setValueAtTime(this.out.gain.value, now)
    this.out.gain.linearRampToValueAtTime(0, now + fade)
    window.clearInterval(this.timer)
    window.setTimeout(() => {
      for (const node of this.sustained) {
        try {
          node.stop()
        } catch {
          // Déjà arrêté.
        }
        node.disconnect()
      }
      this.sustained = []
      this.delay.disconnect()
      this.feedback.disconnect()
      this.pad.disconnect()
      this.send.disconnect()
      this.out.disconnect()
    }, fade * 1000 + 6000)
  }
}

/** Fichier importé : élément `<audio>` en boucle, volume en fondu. */
class FileTrack implements Track {
  private audio: HTMLAudioElement
  private timer = 0

  constructor(src: string, level: number, fade: number) {
    this.audio = new Audio(src)
    this.audio.loop = true
    this.audio.volume = 0
    void this.audio.play().catch(() => {})
    this.rampTo(level, fade)
  }

  private rampTo(level: number, seconds: number, then?: () => void) {
    window.clearInterval(this.timer)
    const start = this.audio.volume
    const began = performance.now()
    this.timer = window.setInterval(() => {
      const progress = Math.min(1, (performance.now() - began) / (seconds * 1000))
      this.audio.volume = Math.max(0, Math.min(1, start + (level - start) * progress))
      if (progress >= 1) {
        window.clearInterval(this.timer)
        then?.()
      }
    }, 50)
  }

  setLevel(level: number) {
    this.rampTo(level, 0.4)
  }

  dispose(fade: number) {
    this.rampTo(0, fade, () => {
      this.audio.pause()
      // Libère le fichier et le décodeur.
      this.audio.removeAttribute('src')
      this.audio.load()
    })
  }
}

export type MusicTarget =
  | { id: string; kind: 'style'; style: AmbienceId; level: number }
  | { id: string; kind: 'file'; src: string; level: number }

let current: { id: string; kind: MusicTarget['kind']; track: Track } | null = null

/**
 * Musique à jouer (ou `null` pour le silence). Même identifiant : seul le
 * volume change ; sinon, fondu enchaîné de `fade` secondes. `master` : volume
 * général (appliqué à la main aux fichiers, qui ne passent pas par le moteur).
 */
export function setMusic(target: MusicTarget | null, master: number, fade = 2.5) {
  const engine = getEngine()
  if (!engine) return
  if (current && target && current.id === target.id) {
    current.track.setLevel(target.kind === 'file' ? target.level * gainOf(master) : target.level)
    return
  }
  current?.track.dispose(fade)
  current = null
  if (!target) return
  const track =
    target.kind === 'style'
      ? new StyleTrack(engine, AMBIENCES[target.style], target.level, fade)
      : new FileTrack(target.src, target.level * gainOf(master), fade)
  current = { id: target.id, kind: target.kind, track }
}
