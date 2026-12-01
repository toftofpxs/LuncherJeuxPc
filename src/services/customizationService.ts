import { isDesktop } from './libraryService'

/** Fichiers et fenêtre liés à la personnalisation (fonds, ambiances
 * sonores, export de configuration, fermeture du Hub). */

export type MediaKind = 'wallpaper' | 'audio'

const FILTERS: Record<MediaKind, { name: string; extensions: string[] }> = {
  wallpaper: { name: 'Image ou vidéo', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'mp4', 'webm'] },
  audio: { name: 'Audio', extensions: ['mp3', 'ogg', 'wav', 'm4a', 'flac', 'opus'] },
}

const VIDEO = /\.(mp4|webm)$/i
export const isVideo = (source: string) => VIDEO.test(source)

/** Fichier importé dans le dossier de l'application (pas un preset ni une URL). */
export const isLocalFile = (source: string) => !!source && !source.startsWith('preset:') && !/^https?:/i.test(source)

export const customizationService = {
  /** Sélecteur de fichier, puis copie dans le dossier du Hub ; `null` si annulé. */
  async importMedia(kind: MediaKind, title: string): Promise<string | null> {
    if (!isDesktop) throw new Error('Mode démo : l’import de fichiers nécessite l’application desktop.')
    const { open } = await import('@tauri-apps/plugin-dialog')
    const path = await open({ title, multiple: false, filters: [FILTERS[kind]] })
    if (typeof path !== 'string') return null
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<string>('import_media', { kind, path })
  },

  /** Fichiers déjà importés, du plus récent au plus ancien. */
  async listMedia(kind: MediaKind): Promise<string[]> {
    if (!isDesktop) return []
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<string[]>('list_media', { kind })
  },

  async deleteMedia(path: string): Promise<void> {
    if (!isDesktop || !isLocalFile(path)) return
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('delete_media', { path })
  },

  /** Image décodable sans restriction d'origine (analyse des couleurs). */
  async imageBlob(source: string): Promise<Blob> {
    if (isDesktop) {
      const { invoke } = await import('@tauri-apps/api/core')
      const bytes = await invoke<ArrayBuffer>('read_image_bytes', { source })
      return new Blob([bytes])
    }
    const response = await fetch(source, { mode: 'cors' })
    if (!response.ok) throw new Error(String(response.status))
    return response.blob()
  },

  async exportConfig(content: object, suggestedName: string): Promise<boolean> {
    const text = JSON.stringify(content, null, 2)
    if (!isDesktop) {
      const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
      const link = document.createElement('a')
      link.href = url
      link.download = suggestedName
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      return true
    }
    const { save } = await import('@tauri-apps/plugin-dialog')
    const path = await save({
      title: 'Exporter la configuration',
      defaultPath: suggestedName,
      filters: [{ name: 'Configuration Gaming Hub', extensions: ['json'] }],
    })
    if (!path) return false
    const { invoke } = await import('@tauri-apps/api/core')
    await invoke('export_config', { path, content: text })
    return true
  },

  async importConfig(): Promise<unknown | null> {
    if (!isDesktop) {
      return new Promise((resolve, reject) => {
        const input = document.createElement('input')
        input.type = 'file'
        input.accept = 'application/json,.json'
        input.onchange = () => {
          const file = input.files?.[0]
          if (!file) return resolve(null)
          file
            .text()
            .then((text) => resolve(JSON.parse(text)))
            .catch(() => reject(new Error('Ce fichier n’est pas une configuration valide.')))
        }
        input.click()
      })
    }
    const { open } = await import('@tauri-apps/plugin-dialog')
    const path = await open({
      title: 'Importer une configuration',
      multiple: false,
      filters: [{ name: 'Configuration Gaming Hub', extensions: ['json'] }],
    })
    if (typeof path !== 'string') return null
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke('import_config', { path })
  },

  /** Ferme réellement l'application (API native, pas `window.close`). */
  async quit(): Promise<void> {
    if (isDesktop) {
      const { invoke } = await import('@tauri-apps/api/core')
      await invoke('quit_app')
      return
    }
    window.close()
  },

  canMinimize: isDesktop,

  async minimize(): Promise<void> {
    if (!isDesktop) return
    const { getCurrentWindow } = await import('@tauri-apps/api/window')
    await getCurrentWindow().minimize()
  },
}
