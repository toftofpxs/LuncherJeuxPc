import { relaunch } from '@tauri-apps/plugin-process'
import type { Update } from '@tauri-apps/plugin-updater'

/**
 * Notes d'une version, telles que publiées par le workflow de release
 * (RELEASE_NOTES.md). Tout ce qui suit une ligne `---` (instructions de
 * téléchargement de la page GitHub) n'est pas affiché dans le Hub.
 */
export function updateNotes(body: string | null | undefined): string[] {
  return (body ?? '')
    .split(/\r?\n-{3,}\s*(?:\r?\n|$)/)[0]
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*[-*•]\s*/, '').trim())
    .filter(Boolean)
}

/** « Nouvelle fonctionnalité : texte » → libellé et texte (sinon texte seul). */
export function splitNote(note: string): { label: string | null; text: string } {
  const match = /^([^:]{2,40}?)\s*:\s*(.+)$/.exec(note)
  return match ? { label: match[1], text: match[2] } : { label: null, text: note }
}

/**
 * Télécharge et installe une mise à jour (signature vérifiée par le plugin),
 * puis redémarre le Hub. `onProgress` reçoit un pourcentage, ou `null` tant
 * que la taille est inconnue.
 */
export async function installHubUpdate(update: Update, onProgress: (percent: number | null) => void): Promise<void> {
  let total = 0
  let received = 0
  onProgress(null)
  await update.downloadAndInstall((event) => {
    if (event.event === 'Started') total = event.data.contentLength ?? 0
    if (event.event === 'Progress') {
      received += event.data.chunkLength
      if (total) onProgress(Math.min(99, Math.round((received / total) * 100)))
    }
  })
  await relaunch()
}
