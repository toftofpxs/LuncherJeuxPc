import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import './App.css'
import { AutostartPrompt } from './components/AutostartPrompt'
import { QuickMenu } from './components/quickmenu/QuickMenu'
import { ReplayToast } from './components/ReplayToast'
import { SocialToast } from './components/SocialToast'
import { isPromptWindow, isReplayToastWindow } from './services/libraryService'
import { isQuickMenuWindow } from './services/quickMenuService'
import { isSocialToastWindow } from './services/socialSystemService'
import { installErrorReporting, startHubStatus } from './services/hubStatusService'

// Petites fenêtres : taille de texte fixe (sinon calquée sur la largeur).
if (isPromptWindow || isReplayToastWindow || isSocialToastWindow) document.documentElement.style.fontSize = '14px'

// Quick Menu : fenêtre transparente posée sur le jeu, seul le panneau se voit.
if (isQuickMenuWindow) {
  for (const element of [document.documentElement, document.body, document.getElementById('root')]) {
    element?.style.setProperty('background', 'transparent')
  }
}

// Fenêtre principale et Quick Menu : état publié par l'équipe (maintenance,
// annonces, badges) et erreurs du launcher remontées au suivi technique.
if (!isPromptWindow && !isReplayToastWindow && !isSocialToastWindow) {
  startHubStatus()
  installErrorReporting()
}

// Même interface pour toutes les fenêtres : la principale, la petite question
// affichée au démarrage de Windows, la notification de l'Instant Replay,
// celle des notifications sociales et le Quick Menu.
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {isQuickMenuWindow ? (
      <QuickMenu />
    ) : isSocialToastWindow ? (
      <SocialToast />
    ) : isReplayToastWindow ? (
      <ReplayToast />
    ) : isPromptWindow ? (
      <AutostartPrompt />
    ) : (
      <App />
    )}
  </StrictMode>,
)
