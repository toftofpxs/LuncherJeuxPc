import { useCallback, useEffect, useState } from 'react'
import { libraryService } from '../services/libraryService'
import { trophyActions } from './useTrophies'
import { getPreferences, loadSettings } from '../settings/store'
import { PLATFORM_LABELS, type Game } from '../types/game'

export type LibraryStatus = 'loading' | 'scanning' | 'ready'

const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error)

export function useLibrary() {
  const [games, setGames] = useState<Game[]>([])
  const [status, setStatus] = useState<LibraryStatus>('loading')
  const [notice, setNotice] = useState<string | null>(null)

  const run = useCallback(async (task: () => Promise<void>) => {
    try {
      await task()
    } catch (error) {
      setNotice(errorMessage(error))
    }
  }, [])

  const rescan = useCallback(
    () =>
      run(async () => {
        setStatus('scanning')
        try {
          setGames(await libraryService.scan())
        } finally {
          setStatus('ready')
        }
      }),
    [run],
  )

  useEffect(() => {
    let active = true

    // Affiche tout de suite le contenu de la base, puis rafraîchit par un scan.
    const load = async () => {
      try {
        const [cached] = await Promise.all([libraryService.getGames(), loadSettings()])
        if (!active) return
        setGames(cached)
        // Une bibliothèque vide est toujours analysée, même si l'analyse
        // automatique est désactivée.
        if (!getPreferences().scanOnStartup && cached.length > 0) return
        setStatus('scanning')
        const scanned = await libraryService.scan()
        if (active) setGames(scanned)
      } catch (error) {
        if (active) setNotice(errorMessage(error))
      } finally {
        if (active) setStatus('ready')
      }
    }
    void load()

    const unlisten = libraryService.onLibraryUpdated(() => {
      void libraryService.getGames().then((updated) => {
        if (active) setGames(updated)
      })
    })

    return () => {
      active = false
      void unlisten.then((stop) => stop())
    }
  }, [run])

  const play = useCallback(
    (game: Game) =>
      run(async () => {
        await libraryService.launch(game.id)
        // Trophées : lancement depuis le Hub (le serveur l'enregistre et évalue).
        trophyActions.launched(game)
        // Les jeux d'Epic, Ubisoft, EA et Xbox passent par leur launcher, qui
        // peut mettre plusieurs secondes à s'ouvrir s'il était fermé.
        setNotice(
          game.platform === 'custom' || game.platform === 'other' || game.platform === 'rockstar' || game.platform === 'steam'
            ? `Lancement de ${game.title}…`
            : `Lancement de ${game.title} via ${PLATFORM_LABELS[game.platform]}… Le launcher peut mettre quelques secondes à s’ouvrir.`,
        )
        setGames(await libraryService.getGames())
      }),
    [run],
  )

  const toggleFavorite = useCallback(
    (game: Game) =>
      run(async () => {
        await libraryService.setFavorite(game.id, !game.favorite)
        setGames((current) =>
          current.map((g) => (g.id === game.id ? { ...g, favorite: !game.favorite } : g)),
        )
      }),
    [run],
  )

  const addCustomGame = useCallback(
    () =>
      run(async () => {
        const updated = await libraryService.addCustomGame()
        if (updated) setGames(updated)
      }),
    [run],
  )

  const setHidden = useCallback(
    (id: string, hidden: boolean) =>
      run(async () => setGames(await libraryService.setHidden(id, hidden))),
    [run],
  )

  const setPlaytime = useCallback(
    (id: string, minutes: number | null) =>
      run(async () => setGames(await libraryService.setPlaytime(id, minutes))),
    [run],
  )

  const resetHubStatistics = useCallback(
    () => run(async () => setGames(await libraryService.resetHubStatistics())),
    [run],
  )

  const removeGame = useCallback(
    (game: Game) => run(async () => setGames(await libraryService.removeGame(game.id))),
    [run],
  )

  return {
    games,
    status,
    notice,
    dismissNotice: useCallback(() => setNotice(null), []),
    showNotice: setNotice,
    rescan,
    play,
    toggleFavorite,
    addCustomGame,
    removeGame,
    setHidden,
    resetHubStatistics,
    setPlaytime,
  }
}
