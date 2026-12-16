import { getPreferences } from '../settings/store'
import type { SoundPackId } from '../settings/types'
import { audioRunning, gainOf, getEngine } from './engine'

/**
 * Sons d'interface. Tous sont synthétisés (aucun fichier, aucun son sous
 * droits) puis pré-rendus une fois par pack dans des tampons audio : la
 * lecture est instantanée et ne crée qu'une source éphémère par son.
 */
export type SfxEvent =
  | 'move'
  | 'edge'
  | 'tab'
  | 'select'
  | 'click'
  | 'confirm'
  | 'back'
  | 'open'
  | 'close'
  | 'toggleOn'
  | 'toggleOff'
  | 'launch'
  | 'notify'
  | 'quit'
  | 'trophy'

export const SFX_LABELS: Record<SfxEvent, string> = {
  move: 'Déplacement entre les jeux',
  tab: 'Changement de catégorie ou d’onglet',
  select: 'Sélection d’un élément',
  click: 'Clic sur un bouton',
  confirm: 'Validation / confirmation',
  back: 'Retour (Échap)',
  open: 'Ouverture d’un menu',
  close: 'Fermeture d’un menu',
  toggleOn: 'Option activée',
  toggleOff: 'Option désactivée',
  launch: 'Lancement d’un jeu',
  notify: 'Notification',
  edge: 'Bord atteint',
  quit: 'Fermeture du Gaming Hub',
  trophy: 'Trophée débloqué',
}

/** Priorité : un son important n'est jamais couvert par un son mineur. */
const PRIORITY: Record<SfxEvent, number> = {
  move: 1,
  edge: 1,
  click: 1,
  tab: 2,
  select: 2,
  back: 2,
  open: 2,
  close: 2,
  toggleOn: 2,
  toggleOff: 2,
  notify: 3,
  confirm: 4,
  launch: 5,
  quit: 5,
  trophy: 5,
}

/** Écart minimal entre deux occurrences du même son (répétition du stick). */
const MIN_GAP: Partial<Record<SfxEvent, number>> = { move: 45, edge: 160, click: 40, tab: 60 }

type Note = {
  /** Demi-tons au-dessus de la note de base du pack. */
  n: number
  at?: number
  dur: number
  /** Glissement vers cette note (demi-tons). */
  to?: number
  gain?: number
}

/** Mélodie de chaque son, commune à tous les packs (le timbre change). */
const MOTIFS: Record<SfxEvent, Note[]> = {
  move: [{ n: 24, dur: 0.045, gain: 0.45 }],
  edge: [{ n: 5, dur: 0.07, gain: 0.5 }],
  tab: [{ n: 19, dur: 0.06, gain: 0.55 }, { n: 24, at: 0.035, dur: 0.06, gain: 0.35 }],
  select: [{ n: 24, dur: 0.08, gain: 0.6 }],
  click: [{ n: 21, dur: 0.05, gain: 0.45 }],
  confirm: [{ n: 19, dur: 0.09 }, { n: 26, at: 0.07, dur: 0.22 }],
  back: [{ n: 22, dur: 0.07, gain: 0.6 }, { n: 15, at: 0.055, dur: 0.12, gain: 0.5 }],
  open: [{ n: 12, to: 19, dur: 0.14, gain: 0.55 }],
  close: [{ n: 19, to: 12, dur: 0.12, gain: 0.5 }],
  toggleOn: [{ n: 19, dur: 0.05, gain: 0.5 }, { n: 26, at: 0.045, dur: 0.08, gain: 0.5 }],
  toggleOff: [{ n: 26, dur: 0.05, gain: 0.5 }, { n: 19, at: 0.045, dur: 0.08, gain: 0.45 }],
  launch: [0, 7, 12, 16, 19, 24].map((n, i) => ({ n, at: i * 0.07, dur: 1.1 - i * 0.08, gain: 0.55 })),
  notify: [{ n: 24, dur: 0.14, gain: 0.6 }, { n: 31, at: 0.12, dur: 0.35, gain: 0.5 }],
  quit: [24, 19, 12, 7].map((n, i) => ({ n, at: i * 0.11, dur: 0.6, gain: 0.5 })),
  // Arpège ascendant puis accord tenu : marquant sans être long.
  trophy: [
    ...[12, 16, 19].map((n, i) => ({ n, at: i * 0.06, dur: 0.18, gain: 0.45 })),
    ...[24, 28, 31].map((n) => ({ n, at: 0.2, dur: 1.2, gain: 0.32 })),
    { n: 36, at: 0.32, dur: 0.9, gain: 0.18 },
  ],
}

type Timbre = {
  base: number
  wave: OscillatorType
  /** Partiels : rapport de fréquence, gain. */
  partials: [number, number][]
  filter: number
  q?: number
  attack: number
  /** Facteur de durée de la queue. */
  tail: number
  /** Petite attaque de bruit (texture « mécanique » / « glitch »). */
  noise?: number
  level: number
  reverb: number
}

export const SOUND_PACKS: Record<SoundPackId, { label: string; description: string; timbre: Timbre }> = {
  classic: {
    label: 'Classic Gaming',
    description: 'Bips doux façon consoles rétro.',
    timbre: { base: 330, wave: 'square', partials: [[1, 1]], filter: 2400, attack: 0.003, tail: 1, level: 0.16, reverb: 0.1 },
  },
  playstation: {
    label: 'PlayStation Inspired',
    description: 'Tintements cristallins et aériens.',
    timbre: {
      base: 523.25,
      wave: 'sine',
      partials: [[1, 1], [2, 0.22], [3.01, 0.08]],
      filter: 7000,
      attack: 0.004,
      tail: 1.6,
      level: 0.32,
      reverb: 0.35,
    },
  },
  futuristic: {
    label: 'Futuristic',
    description: 'Balayages synthétiques et filtres résonants.',
    timbre: { base: 392, wave: 'sawtooth', partials: [[1, 1], [1.5, 0.2]], filter: 1900, q: 7, attack: 0.006, tail: 1.2, level: 0.16, reverb: 0.25 },
  },
  minimal: {
    label: 'Minimal',
    description: 'Clics purs et très discrets.',
    timbre: { base: 659.25, wave: 'sine', partials: [[1, 1]], filter: 9000, attack: 0.002, tail: 0.7, level: 0.22, reverb: 0.05 },
  },
  cyberpunk: {
    label: 'Cyberpunk',
    description: 'Synthés désaccordés et parasites numériques.',
    timbre: {
      base: 293.66,
      wave: 'sawtooth',
      partials: [[1, 1], [1.008, 0.8]],
      filter: 1500,
      q: 4,
      attack: 0.002,
      tail: 1,
      noise: 0.12,
      level: 0.14,
      reverb: 0.2,
    },
  },
}

const freq = (base: number, semitones: number) => base * 2 ** (semitones / 12)

async function render(event: SfxEvent, timbre: Timbre, sampleRate: number): Promise<AudioBuffer> {
  const notes = MOTIFS[event]
  const length = Math.max(...notes.map((note) => (note.at ?? 0) + note.dur * timbre.tail)) + 0.08
  const ctx = new OfflineAudioContext(1, Math.ceil(length * sampleRate), sampleRate)
  const filter = ctx.createBiquadFilter()
  filter.type = 'lowpass'
  filter.frequency.value = timbre.filter
  filter.Q.value = timbre.q ?? 0.7
  filter.connect(ctx.destination)
  for (const note of notes) {
    const start = note.at ?? 0
    const end = start + note.dur * timbre.tail
    const envelope = ctx.createGain()
    const peak = timbre.level * (note.gain ?? 0.7)
    envelope.gain.setValueAtTime(0, start)
    envelope.gain.linearRampToValueAtTime(peak, start + timbre.attack)
    envelope.gain.exponentialRampToValueAtTime(0.0001, end)
    envelope.connect(filter)
    for (const [ratio, level] of timbre.partials) {
      const osc = ctx.createOscillator()
      osc.type = timbre.wave
      osc.frequency.setValueAtTime(freq(timbre.base, note.n) * ratio, start)
      if (note.to !== undefined) osc.frequency.exponentialRampToValueAtTime(freq(timbre.base, note.to) * ratio, end)
      const partial = ctx.createGain()
      partial.gain.value = level
      osc.connect(partial).connect(envelope)
      osc.start(start)
      osc.stop(end + 0.02)
    }
    if (timbre.noise) {
      const samples = Math.ceil(0.03 * sampleRate)
      const buffer = ctx.createBuffer(1, samples, sampleRate)
      const data = buffer.getChannelData(0)
      for (let i = 0; i < samples; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / samples)
      const source = ctx.createBufferSource()
      source.buffer = buffer
      const gain = ctx.createGain()
      gain.gain.value = timbre.noise
      source.connect(gain).connect(ctx.destination)
      source.start(start)
    }
  }
  return ctx.startRendering()
}

const banks = new Map<SoundPackId, Promise<Map<SfxEvent, AudioBuffer>>>()

/** Pré-rend tous les sons d'un pack (quelques millisecondes). */
export function preloadPack(pack: SoundPackId): Promise<Map<SfxEvent, AudioBuffer>> {
  let bank = banks.get(pack)
  if (!bank) {
    const engine = getEngine()
    const sampleRate = engine?.ctx.sampleRate ?? 44100
    const timbre = SOUND_PACKS[pack].timbre
    bank = Promise.all(
      (Object.keys(MOTIFS) as SfxEvent[]).map(async (event) => [event, await render(event, timbre, sampleRate)] as const),
    ).then((entries) => new Map(entries))
    banks.set(pack, bank)
  }
  return bank
}

const lastPlayed = new Map<SfxEvent, number>()
let voices: { priority: number; until: number }[] = []
const MAX_VOICES = 4

/**
 * Joue un son d'interface en respectant les préférences, la priorité et les
 * limites de superposition. `force` : aperçu depuis les paramètres.
 */
export function playSfx(event: SfxEvent, options?: { force?: boolean; pack?: SoundPackId }) {
  const preferences = getPreferences()
  if (!options?.force && !preferences.sfxEnabled) return
  const engine = getEngine()
  if (!engine || (!audioRunning() && !options?.force)) return
  const now = performance.now()
  const gap = MIN_GAP[event] ?? 30
  if (!options?.force && now - (lastPlayed.get(event) ?? 0) < gap) return
  const priority = PRIORITY[event]
  voices = voices.filter((voice) => voice.until > now)
  // Un son plus important vient de démarrer : le son mineur est abandonné.
  if (!options?.force && voices.some((voice) => voice.priority > priority && voice.until - now > 0 && priority <= 1)) return
  if (voices.length >= MAX_VOICES) {
    const weakest = Math.min(...voices.map((voice) => voice.priority))
    if (weakest > priority) return
  }
  lastPlayed.set(event, now)
  const pack = options?.pack ?? preferences.soundPack
  void preloadPack(pack).then((bank) => {
    const buffer = bank.get(event)
    if (!buffer) return
    const { ctx, sfx, reverb } = engine
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.connect(sfx)
    // La réverbération partagée suit aussi le volume des effets.
    const send = ctx.createGain()
    send.gain.value = SOUND_PACKS[pack].timbre.reverb * gainOf(preferences.sfxVolume)
    source.connect(send).connect(reverb)
    source.onended = () => {
      source.disconnect()
      send.disconnect()
    }
    source.start()
    voices.push({ priority, until: performance.now() + buffer.duration * 1000 })
  })
}
