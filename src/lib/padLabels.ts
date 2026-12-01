import type { PadButton } from '../hooks/useGamepad'
import type { PadKind } from './inputState'

/** Libellés des boutons d'épaule, de gâchette et de menu par famille. */
export const BUTTON_TEXT: Record<PadKind, Partial<Record<PadButton, string>>> = {
  xbox: { lb: 'LB', rb: 'RB', lt: 'LT', rt: 'RT', ls: 'LS', rs: 'RS' },
  playstation: { lb: 'L1', rb: 'R1', lt: 'L2', rt: 'R2', ls: 'L', rs: 'R' },
  generic: { lb: 'L', rb: 'R', lt: 'ZL', rt: 'ZR', ls: 'L', rs: 'R', start: 'Start', select: 'Select' },
}

/** Nom lisible du bouton, pour les lecteurs d'écran et la page Manette. */
export function buttonName(button: PadButton, kind: PadKind): string {
  const face: Record<PadKind, Partial<Record<PadButton, string>>> = {
    xbox: { south: 'A', east: 'B', west: 'X', north: 'Y', start: 'Menu', select: 'Affichage' },
    playstation: { south: 'Croix', east: 'Rond', west: 'Carré', north: 'Triangle', start: 'Options', select: 'Créer' },
    generic: { south: 'Bouton bas', east: 'Bouton droit', west: 'Bouton gauche', north: 'Bouton haut' },
  }
  return face[kind][button] ?? BUTTON_TEXT[kind][button] ?? button
}

