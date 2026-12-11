/**
 * Cadrage d'un visuel plein écran d'après sa taille réelle, pour ne jamais
 * l'agrandir au point de le rendre flou ni le rogner au point de le rendre
 * illisible.
 *
 * - `cover` : format proche de l'écran et assez défini, il le remplit ;
 * - `wide` : bannière panoramique (visuels « hero » de Steam, 3:1) : affichée
 *   sur toute la largeur en haut, sans rognage, fondue vers le bas sur une
 *   version floutée d'elle-même ;
 * - `soft` : image trop petite ou verticale (jaquette, petite bannière) :
 *   seule sa version floutée sert d'ambiance, plutôt qu'un agrandissement
 *   pixelisé.
 */
export type ImageFit = 'cover' | 'wide' | 'soft'

/** Écart de format toléré avant de changer de cadrage. */
const ASPECT_TOLERANCE = 1.3
/** En dessous de cette part de la définition de l'écran, l'image est trop petite. */
const MIN_COVERAGE = 0.45
/** Agrandissement maximal accepté pour remplir l'écran. */
const MAX_UPSCALE = 2.2

export function fitFor(width: number, height: number, screenWidth: number, screenHeight: number): ImageFit {
  if (width <= 0 || height <= 0 || screenWidth <= 0 || screenHeight <= 0) return 'soft'
  const aspect = width / height
  const screen = screenWidth / screenHeight
  if (aspect > screen * ASPECT_TOLERANCE) {
    // Bannière : elle n'occupe que la largeur, l'agrandissement se mesure sur celle-ci.
    return width >= screenWidth * MIN_COVERAGE ? 'wide' : 'soft'
  }
  if (aspect < screen / ASPECT_TOLERANCE) return 'soft'
  const upscale = Math.max(screenWidth / width, screenHeight / height)
  return upscale <= MAX_UPSCALE ? 'cover' : 'soft'
}
