/**
 * Navigation spatiale pour la manette et les flèches du clavier : depuis
 * l'élément qui a le focus, on cherche l'élément focalisable le plus proche
 * dans la direction demandée, à l'intérieur de la zone active (clavier virtuel, boîte de
 * dialogue, menu, panneau, page ou accueil).
 */

export type Direction = 'up' | 'down' | 'left' | 'right'

const FOCUSABLE = [
  'button:not([disabled])',
  'a[href]',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

/** Zones dans lesquelles la navigation est confinée, de la plus prioritaire
 * à la moins prioritaire. `includeTopbar` : la barre du haut est atteignable. */
export function navRoots(includeTopbar: boolean): HTMLElement[] {
  const find = (selector: string) => document.querySelector<HTMLElement>(selector)
  for (const modal of ['.vkeyboard', '.dialog', '.menu', '.panel']) {
    const element = find(modal)
    if (element) return [element]
  }
  const main = find('.page') ?? find('.stage')
  return [includeTopbar ? find('.topbar') : null, main].filter((el): el is HTMLElement => !!el)
}

export function isNavigable(element: HTMLElement): boolean {
  if (element.closest('[inert], [data-nav-skip]')) return false
  // Dans la rangée, seule la tuile active est une cible : on y entre toujours
  // par le jeu sélectionné, et ←/→ y changent de jeu.
  if (element.classList.contains('tile') && !element.classList.contains('is-active')) return false
  // Accueil effacé pendant la lecture du Game Center. (L'opacité n'est pas
  // testée en général : menus et pages démarrent à 0 le temps de leur animation.)
  if (element.closest('.stage__home') && element.closest('.shell.is-in-center')) return false
  const rect = element.getBoundingClientRect()
  if (rect.width < 1 || rect.height < 1) return false
  if (typeof element.checkVisibility === 'function') {
    return element.checkVisibility({ visibilityProperty: true })
  }
  return getComputedStyle(element).visibility !== 'hidden'
}

export function candidates(roots: HTMLElement[]): HTMLElement[] {
  return roots.flatMap((root) => [...root.querySelectorAll<HTMLElement>(FOCUSABLE)]).filter(isNavigable)
}

const center = (rect: DOMRect) => ({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })

/** Écart entre deux intervalles (0 s'ils se chevauchent). */
const gap = (aStart: number, aEnd: number, bStart: number, bEnd: number) =>
  Math.max(0, bStart - aEnd, aStart - bEnd)

/** Barres d'onglets : on y entre toujours par l'onglet actif. */
const TAB_GROUPS = '.tabs, .center__tabs, .settings__nav, .updates__filters, .store__nav'

/** Rangées horizontales défilantes (catégories, onglets, filtres). */
export const HSCROLL = '[data-hscroll]'

/** Élément voisin dans sa rangée horizontale, dans l'ordre du document :
 * la géométrie seule échoue pour les éléments masqués par le défilement
 * (ils semblent alors plus loin que les icônes voisines de la rangée). */
export function neighborInRow(from: HTMLElement, row: HTMLElement, direction: 'left' | 'right'): HTMLElement | null {
  const items = candidates([row])
  const index = items.indexOf(from)
  if (index < 0) return null
  return items[index + (direction === 'left' ? -1 : 1)] ?? null
}

/** Centre l'élément dans sa rangée horizontale (le navigateur borne aux
 * extrémités : le premier reste à gauche, le dernier à droite). */
export function centerInRow(element: HTMLElement, behavior: ScrollBehavior) {
  const row = element.closest<HTMLElement>(HSCROLL)
  if (!row || row === element || row.scrollWidth <= row.clientWidth + 1) return
  const box = row.getBoundingClientRect()
  const rect = element.getBoundingClientRect()
  const left = row.scrollLeft + rect.left - box.left - (box.width - rect.width) / 2
  if (Math.abs(left - row.scrollLeft) < 2) return
  row.scrollTo({ left, behavior })
}

/** Molette verticale au-dessus d'une rangée horizontale : elle la fait
 * défiler, elle seule. Cible cumulée entre deux crans rapprochés, pour un
 * défilement fluide même si l'animation précédente n'est pas finie. */
const wheelTargets = new WeakMap<HTMLElement, { left: number; at: number }>()
export function wheelRow(event: WheelEvent, behavior: ScrollBehavior): boolean {
  const row = event.target instanceof Element ? event.target.closest<HTMLElement>(HSCROLL) : null
  if (!row || row.scrollWidth <= row.clientWidth + 1) return false
  const raw = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY
  const delta = event.deltaMode === 1 ? raw * 32 : event.deltaMode === 2 ? raw * row.clientWidth : raw
  const max = row.scrollWidth - row.clientWidth
  const previous = wheelTargets.get(row)
  const start = previous && event.timeStamp - previous.at < 250 ? previous.left : row.scrollLeft
  const left = Math.min(Math.max(start + delta, 0), max)
  wheelTargets.set(row, { left, at: event.timeStamp })
  row.scrollTo({ left, behavior })
  return true
}

/** Raccourcis de navigation plus naturels que la géométrie seule. */
export function refineTarget(from: HTMLElement, direction: Direction, target: HTMLElement | null): HTMLElement | null {
  // Sous la rangée de jeux, on arrive sur « Jouer ».
  if (direction === 'down' && from.classList.contains('tile')) {
    const play = document.querySelector<HTMLElement>('.play-button')
    if (play && isNavigable(play)) return play
  }
  const group = target?.closest(TAB_GROUPS)
  if (target && group && !group.contains(from)) {
    const active = group.querySelector<HTMLElement>('.is-active')
    if (active && isNavigable(active)) return active
  }
  // Bloc avec une action principale (`data-nav-entry` = son sélecteur, ex.
  // la mise en avant du Store) : on y entre toujours par cette action.
  const entry = target?.closest<HTMLElement>('[data-nav-entry]')
  if (target && entry && !entry.contains(from)) {
    const primary = entry.querySelector<HTMLElement>(entry.dataset.navEntry ?? '')
    if (primary && isNavigable(primary)) return primary
  }
  return target
}

/** Meilleure cible dans une direction : distance dans l'axe, plus un fort
 * malus pour le décalage sur l'autre axe (on reste sur la même ligne ou
 * colonne autant que possible). */
export function findInDirection(
  from: HTMLElement,
  direction: Direction,
  pool: HTMLElement[],
): HTMLElement | null {
  const origin = from.getBoundingClientRect()
  const o = center(origin)
  let best: HTMLElement | null = null
  let bestScore = Infinity
  for (const element of pool) {
    if (element === from || element.contains(from) || from.contains(element)) continue
    const rect = element.getBoundingClientRect()
    const c = center(rect)
    let primary: number
    let cross: number
    let drift: number
    switch (direction) {
      case 'down':
        if (c.y <= o.y + 2 || rect.bottom <= origin.bottom) continue
        primary = Math.max(0, rect.top - origin.bottom)
        cross = gap(origin.left, origin.right, rect.left, rect.right)
        drift = Math.abs(c.x - o.x)
        break
      case 'up':
        if (c.y >= o.y - 2 || rect.top >= origin.top) continue
        primary = Math.max(0, origin.top - rect.bottom)
        cross = gap(origin.left, origin.right, rect.left, rect.right)
        drift = Math.abs(c.x - o.x)
        break
      case 'right':
        if (c.x <= o.x + 2 || rect.right <= origin.right) continue
        primary = Math.max(0, rect.left - origin.right)
        cross = gap(origin.top, origin.bottom, rect.top, rect.bottom)
        drift = Math.abs(c.y - o.y)
        break
      case 'left':
        if (c.x >= o.x - 2 || rect.left >= origin.left) continue
        primary = Math.max(0, origin.left - rect.right)
        cross = gap(origin.top, origin.bottom, rect.top, rect.bottom)
        drift = Math.abs(c.y - o.y)
        break
    }
    const score = primary + cross * 3 + drift * 0.1
    if (score < bestScore) {
      bestScore = score
      best = element
    }
  }
  return best
}

const isScrollable = (element: HTMLElement, axis: 'x' | 'y') => {
  const style = getComputedStyle(element)
  const overflow = axis === 'y' ? style.overflowY : style.overflowX
  if (overflow !== 'auto' && overflow !== 'scroll') return false
  return axis === 'y'
    ? element.scrollHeight > element.clientHeight + 1
    : element.scrollWidth > element.clientWidth + 1
}

/** Conteneur défilant verticalement le plus proche. */
export function scrollerOf(element: Element | null): HTMLElement | null {
  let node = element instanceof HTMLElement ? element : element?.parentElement ?? null
  while (node && node !== document.body) {
    if (isScrollable(node, 'y')) return node
    node = node.parentElement
  }
  return null
}

/** Hauteur masquée par la barre du haut au-dessus des pages et de l'accueil. */
function topInset(scroller: HTMLElement) {
  if (!scroller.matches('.stage, .page')) return 16
  return (document.querySelector('.topbar')?.getBoundingClientRect().height ?? 0) + 24
}

/** Fait défiler les conteneurs (jamais la fenêtre ni les zones `hidden`)
 * juste assez pour montrer l'élément. */
export function reveal(element: HTMLElement, behavior: ScrollBehavior) {
  const rect = element.getBoundingClientRect()
  let verticalDone = false
  let horizontalDone = false
  let node = element.parentElement
  while (node && node !== document.body && !(verticalDone && horizontalDone)) {
    const box = node.getBoundingClientRect()
    if (!verticalDone && isScrollable(node, 'y')) {
      verticalDone = true
      const top = box.top + topInset(node)
      const bottom = box.bottom - 32
      if (rect.top < top) node.scrollBy({ top: rect.top - top, behavior })
      else if (rect.bottom > bottom) {
        // Élément plus haut que la zone visible : on aligne son haut.
        const delta = Math.min(rect.bottom - bottom, rect.top - top)
        node.scrollBy({ top: delta, behavior })
      }
    }
    if (!horizontalDone && isScrollable(node, 'x')) {
      horizontalDone = true
      if (node.matches(HSCROLL)) centerInRow(element, behavior)
      else if (rect.left < box.left + 24) node.scrollBy({ left: rect.left - box.left - 24, behavior })
      else if (rect.right > box.right - 24) node.scrollBy({ left: rect.right - box.right + 24, behavior })
    }
    node = node.parentElement
  }
}

/** Cible trop loin (contenu long entre les deux) : faire défiler d'abord. */
export function isFarAway(target: HTMLElement, direction: Direction, scroller: HTMLElement | null) {
  if (!scroller || (direction !== 'up' && direction !== 'down')) return false
  const rect = target.getBoundingClientRect()
  const box = scroller.getBoundingClientRect()
  const reach = box.height * 0.6
  return direction === 'down' ? rect.top > box.bottom + reach : rect.bottom < box.top - reach
}
