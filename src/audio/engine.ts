/**
 * Moteur audio unique du Hub : un seul `AudioContext` pour toute
 * l'application, avec deux bus (effets d'interface, musique) reliés au volume
 * général, et une réverbération partagée générée une fois pour toutes.
 *
 * Le contexte est créé à la première demande et repris au premier geste de
 * l'utilisateur (restriction de lecture automatique du moteur web).
 */
export type Engine = {
  ctx: AudioContext
  master: GainNode
  sfx: GainNode
  music: GainNode
  /** Entrée de la réverbération partagée (envoi). */
  reverb: GainNode
}

let engine: Engine | null = null

/** Volume perçu (0–100) → gain linéaire. */
export const gainOf = (volume: number) => {
  const v = Math.max(0, Math.min(100, volume)) / 100
  return v * v
}

function impulse(ctx: AudioContext, seconds: number, decay: number): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * seconds)
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate)
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel)
    for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** decay
  }
  return buffer
}

export function getEngine(): Engine | null {
  if (engine) return engine
  const Context = window.AudioContext ?? (window as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Context) return null
  const ctx = new Context({ latencyHint: 'interactive' })
  const master = ctx.createGain()
  const sfx = ctx.createGain()
  const music = ctx.createGain()
  const reverb = ctx.createGain()
  const convolver = ctx.createConvolver()
  convolver.buffer = impulse(ctx, 3.2, 2.6)
  const wet = ctx.createGain()
  wet.gain.value = 0.55
  // Limiteur doux : plusieurs sons simultanés ne saturent jamais.
  const limiter = ctx.createDynamicsCompressor()
  limiter.threshold.value = -10
  limiter.knee.value = 8
  limiter.ratio.value = 6
  sfx.connect(master)
  music.connect(master)
  reverb.connect(convolver).connect(wet).connect(master)
  master.connect(limiter).connect(ctx.destination)
  engine = { ctx, master, sfx, music, reverb }
  return engine
}

/** Reprend le contexte suspendu par la politique de lecture automatique. */
export function unlockAudio() {
  const current = getEngine()
  if (current && current.ctx.state === 'suspended') void current.ctx.resume().catch(() => {})
}

/** Le contexte joue-t-il réellement (sinon les sons seraient perdus) ? */
export const audioRunning = () => engine?.ctx.state === 'running'

export function setBusVolumes(volumes: { master: number; sfx: number }) {
  const current = getEngine()
  if (!current) return
  const now = current.ctx.currentTime
  current.master.gain.setTargetAtTime(gainOf(volumes.master), now, 0.05)
  current.sfx.gain.setTargetAtTime(gainOf(volumes.sfx), now, 0.05)
}

let unlockInstalled = false
/** Premier geste (clavier, souris, manette) : le son est autorisé. */
export function installAudioUnlock() {
  if (unlockInstalled) return
  unlockInstalled = true
  const events = ['pointerdown', 'keydown', 'gamepadconnected'] as const
  const handler = () => unlockAudio()
  events.forEach((event) => window.addEventListener(event, handler, { capture: true, passive: true }))
  // Certains moteurs autorisent le son sans geste : on essaie tout de suite.
  unlockAudio()
}
