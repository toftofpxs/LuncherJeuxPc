import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import './App.css'
import { AutostartPrompt } from './components/AutostartPrompt'
import { ReplayToast } from './components/ReplayToast'
import { isPromptWindow, isReplayToastWindow } from './services/libraryService'

// Petites fenêtres : taille de texte fixe (sinon calquée sur la largeur).
if (isPromptWindow || isReplayToastWindow) document.documentElement.style.fontSize = '14px'

// Même interface pour les trois fenêtres : la principale, la petite question
// affichée au démarrage de Windows et la notification de l'Instant Replay.
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {isReplayToastWindow ? <ReplayToast /> : isPromptWindow ? <AutostartPrompt /> : <App />}
  </StrictMode>,
)
