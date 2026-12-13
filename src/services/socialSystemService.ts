/**
 * Appels système des fonctions sociales (voir `src-tauri/src/social.rs`) :
 * compte Steam du PC, « Rejoindre » par les URI officielles de Steam,
 * fenêtre de notification flottante. Hors application (mode démo), rien
 * n'est simulé : pas de compte, pas de partie à rejoindre.
 */
import { isDesktop } from './libraryService'
import type { SteamJoin } from './friendsService'

export type SteamAccount = { steamId: string; personaName: string | null }

export type SocialToast = {
  id: number
  category: string
  title: string
  body: string | null
  target: string
  avatarUrl: string | null
}

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<T>(command, args)
}

export const socialSystemService = {
  steamLocalAccount: (): Promise<SteamAccount | null> => (isDesktop ? call('steam_local_account') : Promise.resolve(null)),

  joinSteam: (join: SteamJoin): Promise<void> =>
    isDesktop
      ? call('join_steam_session', { appid: join.appid, lobby: join.lobby, server: join.server, steamId: join.steam_id })
      : Promise.reject(new Error('Rejoindre une partie demande l’application de bureau.')),

  openTarget: (target: string): Promise<void> => (isDesktop ? call('open_social_target', { target }) : Promise.resolve()),

  lastToast: (): Promise<SocialToast | null> => (isDesktop ? call('get_social_toast') : Promise.resolve(null)),

  async onToast(callback: (toast: SocialToast) => void): Promise<() => void> {
    if (!isDesktop) return () => {}
    const { listen } = await import('@tauri-apps/api/event')
    return listen<SocialToast>('social-toast', (event) => callback(event.payload))
  },

  prewarmToast: (): Promise<void> => (isDesktop ? call('prewarm_social_toast') : Promise.resolve()),
}

export const isSocialToastWindow =
  (window as { __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } } }).__TAURI_INTERNALS__?.metadata
    ?.currentWindow?.label === 'social-toast' || new URLSearchParams(window.location.search).has('social-toast')
