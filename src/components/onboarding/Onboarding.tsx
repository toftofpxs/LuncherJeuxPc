import type { Profile } from '../../settings/types'
import type { Game } from '../../types/game'
import { Avatar } from '../Avatar'
import { GuideShell, type GuideHostProps, type GuideStep } from './GuideShell'
import { CoverWall, CustomizeDemo, ExperienceDemo, HomeDemo, LibraryDemo, OverlayDemo, ProgressDemo } from './OnboardingDemos'

/**
 * Guide de bienvenue Gaming (« Get Started ») : huit étapes plein écran,
 * chacune avec une démonstration manipulable. Ouvert à la première connexion
 * d'un compte, ou depuis Paramètres › Préférences générales.
 */

const STEPS: GuideStep[] = [
  { id: 'welcome', hue: 222, eyebrow: '', title: 'Bienvenue dans Gaming Hub.', hero: true },
  {
    id: 'library',
    hue: 200,
    eyebrow: 'Bibliothèque',
    title: 'Tous vos jeux, réunis.',
    lead: 'Gaming Hub repère les jeux installés sur ce PC et les range au même endroit, avec leurs visuels et leurs infos.',
    points: ['Steam, Epic Games, Xbox, Ubisoft Connect, EA App, Rockstar', 'Un jeu manquant ? Ajoutez son .exe à la main', 'Lancement en un clic, quelle que soit la plateforme'],
  },
  {
    id: 'home',
    hue: 262,
    eyebrow: 'Accueil',
    title: 'Votre point de départ.',
    lead: 'Vos derniers jeux en tête, leur univers en plein écran. Sélectionnez un jeu pour essayer.',
    points: ['Jeux récents, favoris et catégories', 'Fond et couleurs du jeu sélectionné', 'Infos du jeu juste en dessous'],
  },
  {
    id: 'experience',
    hue: 168,
    eyebrow: 'Votre expérience',
    title: 'Jouez en sachant tout.',
    lead: 'Performances, statistiques et nouvelles de vos jeux, sans ouvrir d’autre application.',
  },
  {
    id: 'progress',
    hue: 42,
    eyebrow: 'Progression',
    title: 'Chaque partie vous fait avancer.',
    lead: 'Trophées, niveaux, défis de la semaine et GH Coins à dépenser dans le Gaming Hub Store. Parcourez les onglets.',
  },
  {
    id: 'overlay',
    hue: 290,
    eyebrow: 'Overlay',
    title: 'Le Hub, sans quitter la partie.',
    lead: 'L’overlay s’ouvre par-dessus votre jeu et se pilote entièrement à la manette.',
  },
  {
    id: 'customize',
    hue: 320,
    eyebrow: 'Personnalisation',
    title: 'À votre image.',
    lead: 'Thèmes, fonds, sons, animations, manette : chaque détail se règle dans les Paramètres.',
  },
  { id: 'ready', hue: 222, eyebrow: '', title: 'Votre univers gaming est prêt.', hero: true },
]

/** Titre dont les mots apparaissent un à un. */
export function WordsTitle({ text }: { text: string }) {
  return (
    <h1 className="onb-hero__title">
      {text.split(' ').map((word, i) => (
        <span key={i} style={{ '--i': i } as React.CSSProperties}>
          {word}
        </span>
      ))}
    </h1>
  )
}

export function GamingGuide({
  games,
  scanning,
  profile,
  ...host
}: GuideHostProps & { games: Game[]; scanning: boolean; profile: Profile }) {
  const name = profile.name.trim() || 'Joueur'
  return (
    <GuideShell
      {...host}
      universe="gaming"
      label="Guide de bienvenue de Gaming Hub"
      brand="Gaming Hub"
      steps={STEPS}
      firstLabel="Découvrir Gaming Hub"
      lastLabel="Entrer dans Gaming Hub"
      background={(step) => <CoverWall games={games} converge={step.id === 'ready'} />}
      renderHero={(step) =>
        step.id === 'welcome' ? (
          <div className="onb-hero">
            <div className="onb-hero__who">
              <Avatar profile={profile} size="medium" showStatus={false} />
              <span>{name}</span>
            </div>
            <WordsTitle text={step.title} />
            <p className="onb-hero__tagline">
              <span style={{ '--i': 0 } as React.CSSProperties}>Tous vos jeux.</span>
              <span style={{ '--i': 1 } as React.CSSProperties}>Une seule interface.</span>
              <span style={{ '--i': 2 } as React.CSSProperties}>Votre univers gaming.</span>
            </p>
          </div>
        ) : (
          <div className="onb-hero onb-hero--ready">
            <span className="onb-hero__mark" aria-hidden="true" />
            <WordsTitle text={step.title} />
            <p className="onb-hero__lead">
              Retrouvez tous vos jeux au même endroit et profitez pleinement de votre expérience Gaming Hub.
            </p>
            <p className="onb-hero__replay">Ce guide reste disponible dans Paramètres › Préférences générales.</p>
          </div>
        )
      }
      renderVisual={(step) => (
        <>
          {step.id === 'library' && <LibraryDemo games={games} scanning={scanning} />}
          {step.id === 'home' && <HomeDemo games={games} />}
          {step.id === 'experience' && <ExperienceDemo games={games} />}
          {step.id === 'progress' && <ProgressDemo games={games} />}
          {step.id === 'overlay' && <OverlayDemo games={games} motion={host.motion !== 'off'} />}
          {step.id === 'customize' && <CustomizeDemo />}
        </>
      )}
    />
  )
}
