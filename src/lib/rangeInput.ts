/** Curseurs (input range) pilotés par la navigation spatiale. */

/** Manette et flèches sur un curseur : un cran (5 % de la plage) par appui. */
export function nudgeRange(input: HTMLInputElement, direction: -1 | 1) {
  const min = Number(input.min || 0)
  const max = Number(input.max || 100)
  const step = Number(input.step || 1)
  const delta = Math.max(step, Math.round((max - min) / 20 / step) * step)
  const next = Math.min(max, Math.max(min, Number(input.value) + direction * delta))
  // Passe par le setter natif : React ne voit sinon pas le changement.
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, String(next))
  input.dispatchEvent(new Event('input', { bubbles: true }))
}
