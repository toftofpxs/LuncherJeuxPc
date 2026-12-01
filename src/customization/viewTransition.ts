import { flushSync } from 'react-dom'
import { getPreferences } from '../settings/store'

type Transition = { ready?: Promise<unknown>; finished?: Promise<unknown>; updateCallbackDone?: Promise<unknown> }
type ViewTransitionDocument = Document & { startViewTransition?: (update: () => void) => Transition }

/**
 * Changement d'apparence en fondu enchaîné (thème, preset) : le moteur web
 * capture l'écran avant et après, puis les fond l'un dans l'autre. Instantané
 * si les animations ou les transitions sont désactivées.
 */
export function withViewTransition(update: () => void) {
  const preferences = getPreferences()
  const doc = document as ViewTransitionDocument
  if (!doc.startViewTransition || preferences.motion === 'off' || !preferences.transitions || document.visibilityState === 'hidden') {
    update()
    return
  }
  const transition = doc.startViewTransition(() => flushSync(update))
  // Transition interrompue (fenêtre masquée, autre transition) : le
  // changement est appliqué quand même, sans animation.
  const ignore = () => {}
  transition.ready?.catch(ignore)
  transition.finished?.catch(ignore)
  transition.updateCallbackDone?.catch(ignore)
}
