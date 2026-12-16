// Logique pure de la page Manette (src/lib/controller/pad.ts).
// Lancement : npm run test:controller
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  changeCount,
  conflicts,
  controlLabel,
  curveValue,
  defaultSettings,
  defaultStick,
  filterProfiles,
  isNeutral,
  sortProfiles,
  stickResponse,
  swapTargets,
  targetOf,
  triggerResponse,
  unreachable,
  viewFromGamepad,
  withTarget,
} from '../src/lib/controller/pad.ts'

test('un profil neuf est neutre', () => {
  const settings = defaultSettings()
  assert.equal(isNeutral(settings), true)
  assert.equal(changeCount(settings), 0)
  assert.deepEqual(conflicts(settings), [])
  assert.deepEqual(unreachable(settings), [])
})

test('réaffecter puis revenir au bouton d’origine efface l’entrée', () => {
  let settings = withTarget(defaultSettings(), 'a', 'b')
  assert.equal(targetOf(settings, 'a'), 'b')
  assert.equal(isNeutral(settings), false)
  settings = withTarget(settings, 'a', 'a')
  assert.deepEqual(settings.buttons, {})
  assert.equal(isNeutral(settings), true)
})

test('conflits : deux boutons pour la même action, et action perdue', () => {
  const settings = withTarget(defaultSettings(), 'a', 'b')
  assert.deepEqual(conflicts(settings), [{ target: 'b', sources: ['a', 'b'] }])
  assert.deepEqual(unreachable(settings), ['a'])
})

test('un échange ne crée aucun conflit', () => {
  const settings = swapTargets(defaultSettings(), 'lt', 'rt')
  assert.equal(targetOf(settings, 'lt'), 'rt')
  assert.equal(targetOf(settings, 'rt'), 'lt')
  assert.deepEqual(conflicts(settings), [])
  // Échanger à nouveau revient à l’origine.
  assert.equal(isNeutral(swapTargets(settings, 'lt', 'rt')), true)
})

test('le pavé tactile est désactivé par défaut et peut devenir un bouton', () => {
  assert.equal(targetOf(defaultSettings(), 'touchpad'), 'none')
  const settings = withTarget(defaultSettings(), 'touchpad', 'back')
  assert.deepEqual(conflicts(settings), [{ target: 'back', sources: ['back', 'touchpad'] }])
})

test('libellés selon la famille', () => {
  assert.equal(controlLabel('a', 'xbox'), 'A')
  assert.equal(controlLabel('a', 'playstation'), 'Croix')
  assert.equal(controlLabel('rt', 'playstation'), 'R2')
  assert.equal(controlLabel('guide', 'any'), 'Xbox / PS')
})

test('courbes identiques au moteur Rust', () => {
  const custom = { ...defaultStick(), curve: 'custom', curvePoints: [0.1, 0.2, 0.9] }
  assert.ok(Math.abs(curveValue(custom, 0.5) - 0.2) < 1e-9)
  assert.ok(Math.abs(curveValue(custom, 0.625) - 0.55) < 1e-9)
  const exponential = { ...defaultStick(), curve: 'exponential', curveExponent: 2 }
  assert.ok(Math.abs(stickResponse(exponential, 0.5) - 0.25) < 1e-9)
  const deadzones = { ...defaultStick(), innerDeadzone: 0.1, outerDeadzone: 0.1 }
  assert.equal(stickResponse(deadzones, 0.08), 0)
  assert.ok(Math.abs(stickResponse(deadzones, 0.5) - 0.5) < 1e-9)
  assert.equal(stickResponse(deadzones, 0.95), 1)
})

test('gâchettes : zone morte et saturation', () => {
  const trigger = { deadzone: 0.2, saturation: 0.6, sensitivity: 1, threshold: 0.12 }
  assert.equal(triggerResponse(trigger, 0.1), 0)
  assert.ok(Math.abs(triggerResponse(trigger, 0.4) - 0.5) < 1e-9)
  assert.equal(triggerResponse(trigger, 0.9), 1)
})

test('bibliothèque : tri et filtres', () => {
  const profile = (id, extra = {}) => ({
    id,
    name: id,
    gameId: null,
    family: 'any',
    favorite: false,
    createdAt: 0,
    updatedAt: 0,
    settings: defaultSettings(),
    ...extra,
  })
  const list = [
    profile('zelda'),
    profile('Elden', { gameId: 'elden', family: 'playstation' }),
    profile('global'),
    profile('Rocket', { favorite: true, family: 'xbox' }),
  ]
  assert.deepEqual(sortProfiles(list).map((p) => p.id), ['global', 'Rocket', 'Elden', 'zelda'])
  assert.deepEqual(filterProfiles(list, 'games').map((p) => p.id), ['Elden'])
  assert.deepEqual(filterProfiles(list, 'xbox').map((p) => p.id).sort(), ['Rocket', 'global', 'zelda'])
  assert.deepEqual(filterProfiles(list, 'favorites').map((p) => p.id), ['Rocket'])
})

test('API Gamepad : disposition standard et manette générique', () => {
  const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }))
  buttons[0] = { pressed: true, value: 1 }
  buttons[7] = { pressed: true, value: 0.75 }
  const standard = viewFromGamepad({ mapping: 'standard', axes: [0.5, -1, 0, 0], buttons })
  assert.deepEqual(standard.pressed, ['a', 'rt'])
  assert.equal(standard.rt, 0.75)
  const generic = viewFromGamepad({ mapping: '', axes: [0.2, 0.1], buttons })
  assert.deepEqual(generic.pressed, [], 'boutons numérotés par le pilote : non nommés')
  assert.equal(generic.lx, 0.2)
})

test('dérive : stick lâché mais décentré', async () => {
  const { detectDrift, suggestedDeadzone } = await import('../src/lib/controller/pad.ts')
  const resting = Array.from({ length: 60 }, (_, i) => [0.08 + (i % 3) * 0.005, -0.02])
  const drift = detectDrift(resting)
  assert.ok(drift !== null && Math.abs(drift - 0.0854) < 0.01)
  assert.equal(suggestedDeadzone(drift), 0.12)
  // Centré : rien ; tenu en main (ça bouge) : rien ; trop court : rien.
  assert.equal(detectDrift(Array.from({ length: 60 }, () => [0.01, 0.0])), null)
  assert.equal(detectDrift(Array.from({ length: 60 }, (_, i) => [0.3 + i * 0.01, 0])), null)
  assert.equal(detectDrift(resting.slice(0, 10)), null)
})

test('bouton bloqué après 8 s d’appui continu', async () => {
  const { stuckControls } = await import('../src/lib/controller/pad.ts')
  const since = new Map([
    ['a', 0],
    ['lb', 5000],
  ])
  assert.deepEqual(stuckControls(since, 9000), ['a'])
})
