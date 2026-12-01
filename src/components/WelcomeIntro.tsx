import type { Profile } from '../settings/types'
import { Avatar } from './Avatar'

export type IntroPhase = 'wait' | 'show' | 'leave' | 'done'

/**
 * Écran d'accueil à l'ouverture, façon console : avatar, « Bon retour, »
 * puis le pseudo lettre par lettre ; l'écran s'efface ensuite et les jeux
 * arrivent en cascade. Un clic ou une touche le passe.
 */
export function WelcomeIntro({
  phase,
  profile,
  onSkip,
}: {
  phase: Exclude<IntroPhase, 'done'>
  profile: Profile
  onSkip: () => void
}) {
  const name = profile.name.trim() || 'Joueur'
  return (
    <div className={`intro is-${phase}`} onPointerDown={onSkip} aria-live="polite">
      {phase !== 'wait' && (
        <div className="intro__content">
          <div className="intro__avatar">
            <Avatar profile={profile} size="large" showStatus={false} />
          </div>
          <p className="intro__eyebrow">Bon retour,</p>
          <h1 className="intro__name" aria-label={name}>
            {[...name].map((letter, index) => (
              <span key={index} style={{ '--i': index } as React.CSSProperties} aria-hidden="true">
                {letter === ' ' ? ' ' : letter}
              </span>
            ))}
          </h1>
          <span className="intro__line" />
        </div>
      )}
    </div>
  )
}
