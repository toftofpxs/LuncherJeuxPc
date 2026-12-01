import { useEffect, useState } from 'react'
import { useGamepad } from '../hooks/useGamepad'
import { startupService } from '../services/libraryService'
import { loadSettings, usePreferences, useProfile, useSettingsLoaded } from '../settings/store'
import { Avatar } from './Avatar'
import { shellAppearance } from '../customization/themes'

/**
 * Petite fenêtre affichée à l'ouverture de session Windows : « Oui » ouvre
 * le Hub, « Pas aujourd'hui » le referme sans rien charger.
 */
export function AutostartPrompt() {
  const preferences = usePreferences()
  const profile = useProfile()
  const loaded = useSettingsLoaded()
  const [answered, setAnswered] = useState(false)

  useEffect(() => {
    void loadSettings()
  }, [])

  const answer = (play: boolean) => {
    if (answered) return
    setAnswered(true)
    void startupService.answer(play).catch(() => setAnswered(false))
  }

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') answer(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })

  useGamepad({
    onDirection: () => {},
    onButton: (button) => {
      if (button === 'south') answer(true)
      else if (button === 'east') answer(false)
    },
  })

  // Mêmes thème et couleurs que la fenêtre principale.
  const appearance = shellAppearance(preferences)

  return (
    <div
      className="shell prompt"
      {...appearance.attributes}
      style={appearance.style}
    >
      <div className={`prompt__card ${loaded ? 'is-ready' : ''}`}>
        <div className="prompt__head">
          <Avatar profile={profile} size="medium" showStatus={false} />
          <div>
            <p className="prompt__eyebrow">Gaming Hub</p>
            <h1 className="prompt__title">
              Envie de jouer aujourd’hui{profile.name ? `, ${profile.name}` : ''} ?
            </h1>
          </div>
        </div>
        <div className="prompt__actions">
          <button type="button" className="prompt__yes" autoFocus disabled={answered} onClick={() => answer(true)}>
            Oui, on joue
          </button>
          <button type="button" className="prompt__no" disabled={answered} onClick={() => answer(false)}>
            Pas aujourd’hui
          </button>
        </div>
      </div>
    </div>
  )
}
