import { GuideShell, type GuideHostProps, type GuideStep } from './GuideShell'
import { WordsTitle } from './Onboarding'
import { ChatDemo, FriendsDemo, LeaderboardDemo, NotificationsDemo, PresenceDemo, ProfileDemo, SocialConstellation } from './SocialDemos'
import '../friends/friends.css'
import './social.css'

/**
 * Guide de découverte du Social : profil, amis, messages, présence,
 * progression entre amis, notifications. Indépendant du guide Gaming. Ouvert à la première visite
 * de l'espace Social avec un compte connecté, ou depuis l'espace Social et
 * Paramètres › Préférences générales. Ses démonstrations sont fictives et
 * locales : rien n'est envoyé.
 */

const STEPS: GuideStep[] = [
  { id: 'welcome', hue: 268, eyebrow: '', title: 'Le gaming, c’est aussi le partage.', hero: true },
  {
    id: 'profile',
    hue: 255,
    eyebrow: 'Votre profil',
    title: 'Votre identité Gaming Hub.',
    lead: 'Un profil à vous, que vos amis reconnaissent au premier coup d’œil.',
    points: [
      'Avatar, pseudo et identifiant unique à 8 chiffres',
      'Description, bannière et couleur à votre goût',
      'Bannière, avatar, cadre, titre et effets du Gaming Hub Store',
      'Niveau, jeux, succès et trophées favoris en vitrine',
      'Chaque information visible par tous, vos amis ou vous seul',
    ],
  },
  {
    id: 'friends',
    hue: 205,
    eyebrow: 'Amis',
    title: 'Retrouvez vos amis.',
    lead: 'Cherchez un joueur, envoyez une demande, gérez votre liste. Essayez ci-contre.',
    points: [
      'Recherche par pseudo ou par identifiant',
      'Demandes reçues et envoyées, à accepter ou refuser',
      'Profils consultables, amis à retirer ou à bloquer',
      'Vous choisissez qui peut vous envoyer une demande',
    ],
  },
  {
    id: 'messages',
    hue: 290,
    eyebrow: 'Messages',
    title: 'Discutez avec vos amis.',
    lead: 'Des conversations privées entre amis, avec leur historique. Envoyez une réponse rapide pour voir.',
    points: [
      'Conversations privées, réservées à vos amis',
      'Indicateur « écrit… » en direct',
      'Messages non lus signalés et notifiés',
    ],
  },
  {
    id: 'presence',
    hue: 160,
    eyebrow: 'Présence',
    title: 'Votre présence en ligne.',
    lead: 'Choisissez comment vous apparaissez. À droite, ce que voit un ami.',
    points: [
      'En ligne, Absent, Occupé ou Invisible',
      'Le jeu en cours, et la partie à rejoindre quand le jeu le permet',
      'Statut et jeu en cours visibles selon vos réglages de confidentialité',
    ],
  },
  {
    id: 'progress',
    hue: 42,
    eyebrow: 'Progression',
    title: 'Progressez avec vos amis.',
    lead: 'Niveaux, XP et trophées se comparent entre amis. Changez de période pour voir qui mène.',
    points: [
      'Classement entre amis à la semaine, au mois ou depuis toujours',
      'Classement général facultatif, à activer vous-même',
      'Niveau et trophées visibles par tous, vos amis ou vous seul',
    ],
  },
  {
    id: 'notifications',
    hue: 330,
    eyebrow: 'Notifications',
    title: 'Restez connectés.',
    lead: 'Demandes, réponses, messages, amis en ligne ou en jeu : rien ne vous échappe, même en pleine partie.',
    points: [
      'Tout est rangé dans la cloche des notifications',
      'Une fenêtre discrète par-dessus le jeu quand le Hub est en arrière-plan',
      'Chaque type se coupe dans Paramètres › Notifications',
    ],
  },
  { id: 'ready', hue: 268, eyebrow: '', title: 'Vous êtes maintenant connecté à votre communauté.', hero: true },
]

export function SocialGuide(host: GuideHostProps) {
  const motion = host.motion !== 'off'
  return (
    <GuideShell
      {...host}
      universe="social"
      label="Guide de découverte du Social"
      brand={
        <>
          Gaming Hub <span className="onb__brand-universe">Social</span>
        </>
      }
      steps={STEPS}
      firstLabel="Découvrir le Social"
      lastLabel="Accéder au Social"
      secondaryLastLabel="Retour à mon espace Gaming"
      background={(step) => <SocialConstellation converge={step.id === 'ready'} />}
      renderHero={(step) =>
        step.id === 'welcome' ? (
          <div className="onb-hero">
            <span className="onb-hero__kicker">Espace Social</span>
            <WordsTitle text={step.title} />
            <p className="onb-hero__lead">
              Retrouvez vos amis, échangez, partagez vos expériences et restez connectés à votre communauté directement depuis
              Gaming Hub.
            </p>
          </div>
        ) : (
          <div className="onb-hero onb-hero--ready">
            <span className="onb-hero__mark" aria-hidden="true" />
            <WordsTitle text={step.title} />
            <p className="onb-hero__lead">
              Gaming Hub ne se limite pas à vos jeux. Retrouvez vos amis, échangez et partagez votre passion du gaming au même
              endroit.
            </p>
            <p className="onb-hero__replay">Ce guide reste disponible dans l’espace Social et dans Paramètres › Préférences générales.</p>
          </div>
        )
      }
      renderVisual={(step) => (
        <>
          {step.id === 'profile' && <ProfileDemo />}
          {step.id === 'friends' && <FriendsDemo motion={motion} />}
          {step.id === 'messages' && <ChatDemo motion={motion} />}
          {step.id === 'presence' && <PresenceDemo />}
          {step.id === 'progress' && <LeaderboardDemo />}
          {step.id === 'notifications' && <NotificationsDemo motion={motion} />}
        </>
      )}
    />
  )
}
