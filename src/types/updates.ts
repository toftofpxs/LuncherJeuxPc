import type { Platform } from './game'

/** Miroir de `updates::UpdateStatus` (backend). */
export type UpdateStatus =
  | 'up_to_date'
  | 'available'
  | 'pending'
  | 'downloading'
  | 'installing'
  | 'done'
  | 'failed'
  | 'action_required'
  | 'unavailable'

/** `request` : le launcher peut être sollicité ; `open_launcher` : on ne peut
 * que l'ouvrir ; `none` : aucun launcher (jeu ajouté à la main). */
export type UpdateAction = 'request' | 'open_launcher' | 'none'

export type UpdateInfo = {
  gameId: string
  status: UpdateStatus
  installedVersion: string | null
  availableVersion: string | null
  progress: number | null
  detail: string | null
  action: UpdateAction
  canAuto: boolean
  checkedAt: number
}

export const UPDATE_STATUS_LABELS: Record<UpdateStatus, string> = {
  up_to_date: 'À jour',
  available: 'Mise à jour disponible',
  pending: 'En attente',
  downloading: 'Téléchargement en cours',
  installing: 'Installation en cours',
  done: 'Terminé',
  failed: 'Échec',
  action_required: 'Intervention nécessaire',
  unavailable: 'Vérification indisponible',
}

export const ACTIVE_STATUSES: UpdateStatus[] = ['pending', 'downloading', 'installing']

/** Plateformes dont le Hub sait solliciter le launcher (mise à jour auto). */
export const AUTO_UPDATE_PLATFORMS: Platform[] = ['steam']

export const LAUNCHER_NAMES: Partial<Record<Platform, string>> = {
  steam: 'Steam',
  epic: 'Epic Games Launcher',
  xbox: 'Microsoft Store',
  ubisoft: 'Ubisoft Connect',
  ea: 'EA app',
  rockstar: 'Rockstar Games Launcher',
}

/** Filtres du centre des mises à jour, dans l'ordre de navigation (LB / RB). */
export const UPDATE_FILTERS = [
  { id: 'all', label: 'Tout' },
  { id: 'available', label: 'Mises à jour disponibles' },
  { id: 'active', label: 'En cours' },
  { id: 'up_to_date', label: 'À jour' },
  { id: 'errors', label: 'Erreurs' },
] as const

export type UpdateFilter = (typeof UPDATE_FILTERS)[number]['id']
