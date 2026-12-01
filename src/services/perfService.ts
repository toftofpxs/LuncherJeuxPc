import type {
  Advice,
  HardwareProfile,
  LiveSession,
  Optimization,
  PerfSession,
  PerfTick,
  PerfTools,
  SessionDetail,
  SessionEnded,
} from '../types/perf'
import { isDesktop } from './libraryService'

/**
 * Game Performance Analyzer : point de contact avec le moteur natif.
 *
 * Les mesures (images, capteurs, processus) n'existent que dans
 * l'application de bureau : un navigateur n'y a pas accès. En mode démo,
 * rien n'est simulé — les listes sont vides et les actions refusées.
 */
export const perfAvailable = isDesktop

const DESKTOP_ONLY = 'Disponible uniquement dans l’application de bureau Gaming Hub.'

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (!isDesktop) throw new Error(DESKTOP_ONLY)
  const { invoke } = await import('@tauri-apps/api/core')
  return invoke<T>(command, args)
}

async function on<T>(event: string, callback: (payload: T) => void): Promise<() => void> {
  if (!isDesktop) return () => {}
  const { listen } = await import('@tauri-apps/api/event')
  return listen<T>(event, (message) => callback(message.payload))
}

export const perfService = {
  /** Analyse en cours, avec ses derniers relevés. */
  status: () => (isDesktop ? call<LiveSession | null>('perf_status') : Promise.resolve(null)),
  start: (gameId: string) => call<void>('perf_start', { gameId }),
  stop: () => call<void>('perf_stop'),
  sessions: (gameId?: string) =>
    isDesktop ? call<PerfSession[]>('perf_sessions', { gameId: gameId ?? null }) : Promise.resolve([]),
  report: (sessionId: number) => call<SessionDetail>('perf_report', { sessionId }),
  deleteSession: (sessionId: number) => call<void>('perf_delete_session', { sessionId }),
  clearHistory: () => call<void>('perf_clear_history'),
  hardware: (refresh = false) => call<HardwareProfile>('perf_hardware', { refresh }),
  tools: () => call<PerfTools>('perf_tools'),
  installPresentmon: () => call<PerfTools['presentmon']>('perf_install_presentmon'),
  grantFpsAccess: () => call<void>('perf_grant_fps_access'),
  advice: (sessionId: number) => call<Advice>('perf_advice', { sessionId }),
  apply: (sessionId: number) => call<Optimization[]>('perf_apply_optimizations', { sessionId }),
  restore: (optimizationId: number) => call<Optimization[]>('perf_restore_optimization', { optimizationId }),
  ignore: (sessionId: number) => call<void>('perf_ignore_advice', { sessionId }),
  optimizations: (gameId?: string) =>
    isDesktop ? call<Optimization[]>('perf_optimizations', { gameId: gameId ?? null }) : Promise.resolve([]),

  onState: (callback: () => void) => on<null>('perf-state', callback),
  onTick: (callback: (tick: PerfTick) => void) => on<PerfTick>('perf-tick', callback),
  onSessionEnded: (callback: (ended: SessionEnded) => void) => on<SessionEnded>('perf-session-ended', callback),
}
