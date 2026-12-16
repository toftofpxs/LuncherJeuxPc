import type { PadButton } from '../../hooks/useGamepad'
import type { Direction } from '../../lib/spatialNav'

/**
 * Présentation Gaming Wrapped ouverte : elle reçoit la manette avant la
 * navigation de l'application (← → et LB / RB changent d'écran, A valide,
 * B ferme). `handle` renvoie `true` quand l'entrée est consommée.
 */
export const storyPad: { handle: ((input: PadButton | Direction) => boolean) | null } = { handle: null }
