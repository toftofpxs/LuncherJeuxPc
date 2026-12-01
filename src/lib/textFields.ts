/** Champ de saisie pris en charge par le clavier virtuel. */
export type KeyboardTarget = HTMLInputElement | HTMLTextAreaElement

const TEXT_TYPES = new Set(['text', 'search', 'email', 'url', 'tel', 'password'])

/** Champ de texte modifiable (les cases, curseurs, sélecteurs n'en sont pas). */
export function isTextField(element: Element | null): element is KeyboardTarget {
  if (element instanceof HTMLTextAreaElement) return !element.readOnly && !element.disabled
  return element instanceof HTMLInputElement && TEXT_TYPES.has(element.type) && !element.readOnly && !element.disabled
}
