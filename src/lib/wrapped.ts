/**
 * Gaming Wrapped : calcul des bilans.
 *
 * 1. `buildMonths` transforme l'historique local (sessions chronométrées par
 *    le Hub, relevés mensuels des plateformes, succès datés) en agrégats
 *    mensuels **additifs**, en heure locale : minutes par jeu, par jour, par
 *    heure, par jour de semaine. Une session à cheval sur minuit, sur une
 *    heure ou sur deux mois est découpée et chaque morceau compté là où il a
 *    été joué.
 * 2. Ces agrégats sont déposés sur le compte (un par PC et par mois), puis
 *    `mergeMonths` additionne les PC d'un même compte.
 * 3. `buildRecap` en tire le bilan affiché, d'un mois ou d'une année
 *    (classements, habitudes, records, comparaison, couverture des données).
 *
 * Rien n'est inventé : le temps joué hors du Hub n'est compté que lorsqu'une
 * plateforme (Steam) ou AMD Software le rapporte, sans détail horaire ; les
 * habitudes ne viennent que des sessions mesurées ; la « progression »
 * d'un jeu n'est que le nombre de succès débloqués, quand la plateforme les
 * date.
 */
import type { Platform } from '../types/game'
import type { LocalGame, LocalHistory, PlaytimeMark } from '../services/wrappedService'

export const WRAPPED_VERSION = 1

/** Jeu dans un agrégat mensuel (clés courtes : bilans stockés en ligne). */
export type GameAgg = {
  /** Titre, jaquette (URL web uniquement), plateforme, genres. */
  t: string
  c: string | null
  p: Platform
  g?: string[]
  /** Minutes mesurées par le Hub, sessions mesurées, lancements. */
  m: number
  s: number
  l: number
  /** Temps rapporté par la plateforme sur la fenêtre des relevés (minutes), et temps du Hub sur cette même fenêtre. */
  d?: number
  w?: number
  /** Succès débloqués ce mois (dates fournies par la plateforme). */
  a?: number
  /** Première session jamais mesurée de ce jeu. */
  f?: 1
}

export type MonthAgg = {
  v: typeof WRAPPED_VERSION
  period: string
  minutes: number
  sessions: number
  launches: number
  /** Minutes et lancements par jour du mois. */
  day: number[]
  act: number[]
  /** Minutes par heure (0–23) et par jour de semaine (lundi = 0). */
  hour: number[]
  wday: number[]
  longest: { m: number; g: string; at: number } | null
  games: Record<string, GameAgg>
  /** Jeux ajoutés à la bibliothèque ce mois-ci. */
  added: string[]
  /** Première session mesurée sur ce PC (secondes Unix). */
  since: number | null
  /** Fenêtre couverte par les relevés des plateformes (secondes Unix). */
  win: [number, number] | null
}

/* ---------- Calendrier (heure locale) ---------- */

export const pad2 = (value: number) => String(value).padStart(2, '0')
export const monthKey = (date: Date) => `${date.getFullYear()}-${pad2(date.getMonth() + 1)}`
export const parseMonth = (period: string) => {
  const [year, month] = period.split('-').map(Number)
  return { year, month }
}
export const monthStart = (period: string) => {
  const { year, month } = parseMonth(period)
  return new Date(year, month - 1, 1)
}
export const monthEnd = (period: string) => {
  const { year, month } = parseMonth(period)
  return new Date(year, month, 1)
}
export const daysIn = (period: string) => {
  const { year, month } = parseMonth(period)
  return new Date(year, month, 0).getDate()
}
export const nextMonth = (period: string) => monthKey(monthEnd(period))
export const prevMonth = (period: string) => {
  const { year, month } = parseMonth(period)
  return monthKey(new Date(year, month - 2, 1))
}
export const isYear = (period: string) => /^\d{4}$/.test(period)
export const yearMonths = (year: number) => Array.from({ length: 12 }, (_, index) => `${year}-${pad2(index + 1)}`)
const weekdayIndex = (date: Date) => (date.getDay() + 6) % 7

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre']
export const WEEKDAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche']
export const monthName = (period: string) => MONTHS[parseMonth(period).month - 1]
export const periodLabel = (period: string) => (isYear(period) ? period : `${monthName(period)} ${parseMonth(period).year}`)
/** « de décembre », « d’avril » ; « de 2026 ». */
export const ofPeriod = (period: string) => {
  const name = isYear(period) ? period : monthName(period)
  return /^[aeiouéè]/i.test(name) ? `d’${name}` : `de ${name}`
}

const round1 = (value: number) => Math.round(value * 10) / 10
const zeros = (length: number) => Array.from({ length }, () => 0)

/* ---------- 1. Agrégats mensuels d'un PC ---------- */

const MAX_SESSION_SECONDS = 24 * 3600
const MAX_GAMES_PER_MONTH = 60
/** Relevé du mois suivant pris trop tard : la fenêtre déborderait trop sur ce mois-là. */
const MARK_GRACE_MS = 7 * 86_400_000
/** Écart minimal (minutes) pour compter du temps hors du Hub (arrondis des plateformes). */
const OFF_HUB_MIN = 10

const isWebImage = (url: string | null) => (url && /^https?:\/\//.test(url) ? url : null)

function emptyMonth(period: string, since: number | null): MonthAgg {
  const days = daysIn(period)
  return {
    v: WRAPPED_VERSION,
    period,
    minutes: 0,
    sessions: 0,
    launches: 0,
    day: zeros(days),
    act: zeros(days),
    hour: zeros(24),
    wday: zeros(7),
    longest: null,
    games: {},
    added: [],
    since,
    win: null,
  }
}

/**
 * Agrégats mensuels de ce PC, du mois de la première donnée jusqu'à
 * `current` (mois en cours, inclus). `unlocks` : dates (secondes) des succès
 * débloqués, par jeu.
 */
export function buildMonths(history: LocalHistory, unlocks: Map<string, number[]>, current: string): Record<string, MonthAgg> {
  const catalog = new Map(history.games.map((game) => [game.id, game]))
  const sessions = history.sessions.filter((session) => session.startedAt > 0)
  const since = sessions.length ? Math.min(...sessions.map((session) => session.startedAt)) : null
  const months: Record<string, MonthAgg> = {}
  const month = (period: string) => (months[period] ??= emptyMonth(period, since))
  const gameIn = (agg: MonthAgg, id: string): GameAgg => {
    let entry = agg.games[id]
    if (!entry) {
      const game = catalog.get(id)
      entry = { t: game?.title ?? 'Jeu retiré', c: isWebImage(game?.coverUrl ?? null) ?? isWebImage(game?.headerUrl ?? null), p: game?.platform ?? 'other', m: 0, s: 0, l: 0 }
      if (game?.genres.length) entry.g = game.genres.slice(0, 3)
      agg.games[id] = entry
    }
    return entry
  }

  const firstSession = new Map<string, number>()
  for (const session of sessions) if (!firstSession.has(session.gameId)) firstSession.set(session.gameId, session.startedAt)

  for (const session of sessions) {
    const start = new Date(session.startedAt * 1000)
    if (monthKey(start) > current) continue
    const startAgg = month(monthKey(start))
    const seconds = Math.min(Math.max(0, session.durationSeconds ?? 0), MAX_SESSION_SECONDS)
    const game = gameIn(startAgg, session.gameId)
    startAgg.launches++
    startAgg.act[start.getDate() - 1]++
    game.l++
    if (firstSession.get(session.gameId) === session.startedAt) game.f = 1
    if (seconds >= 60) {
      startAgg.sessions++
      game.s++
      if (!startAgg.longest || seconds / 60 > startAgg.longest.m) startAgg.longest = { m: round1(seconds / 60), g: session.gameId, at: session.startedAt }
    }
    // Découpage heure par heure (changements d'heure compris).
    let t = start.getTime()
    const end = t + seconds * 1000
    while (t < end) {
      const at = new Date(t)
      const boundary = new Date(at)
      boundary.setMinutes(60, 0, 0)
      const chunkEnd = Math.min(end, boundary.getTime())
      const minutes = (chunkEnd - t) / 60_000
      const agg = month(monthKey(at))
      if (agg.period <= current) {
        agg.minutes += minutes
        agg.day[at.getDate() - 1] += minutes
        agg.hour[at.getHours()] += minutes
        agg.wday[weekdayIndex(at)] += minutes
        gameIn(agg, session.gameId).m += minutes
      }
      t = chunkEnd
    }
  }

  // Ajouts à la bibliothèque (hors import initial : jeux trouvés au premier scan).
  const added = history.games.map((game) => game.addedAt).filter((at) => at > 0)
  const firstScan = added.length ? Math.min(...added) + 86_400 : Infinity
  for (const game of history.games) {
    if (game.addedAt < firstScan) continue
    const period = monthKey(new Date(game.addedAt * 1000))
    if (period > current) continue
    const agg = month(period)
    if (agg.added.length < 40) agg.added.push(game.id)
  }

  // Succès datés par la plateforme.
  for (const [id, dates] of unlocks) {
    for (const at of dates) {
      const period = monthKey(new Date(at * 1000))
      if (period > current || (since !== null && at < since - 31 * 86_400)) continue
      const game = gameIn(month(period), id)
      game.a = (game.a ?? 0) + 1
    }
  }

  applyMarks(months, history, current, month, gameIn)

  for (const agg of Object.values(months)) finalize(agg)
  return months
}

/** Temps rapporté par les plateformes entre deux relevés, et temps du Hub sur la même fenêtre. */
function applyMarks(
  months: Record<string, MonthAgg>,
  history: LocalHistory,
  current: string,
  month: (period: string) => MonthAgg,
  gameIn: (agg: MonthAgg, id: string) => GameAgg,
) {
  const byMonth = new Map<string, Map<string, PlaytimeMark>>()
  for (const mark of history.marks) {
    if (!byMonth.has(mark.month)) byMonth.set(mark.month, new Map())
    byMonth.get(mark.month)!.set(mark.gameId, mark)
  }
  const sessionsOf = new Map<string, LocalHistory['sessions']>()
  for (const session of history.sessions) {
    if (!sessionsOf.has(session.gameId)) sessionsOf.set(session.gameId, [])
    sessionsOf.get(session.gameId)!.push(session)
  }
  const hubMinutesBetween = (id: string, from: number, to: number) => {
    let total = 0
    for (const session of sessionsOf.get(id) ?? []) {
      const start = session.startedAt
      const end = start + Math.min(session.durationSeconds ?? 0, MAX_SESSION_SECONDS)
      total += Math.max(0, Math.min(end, to) - Math.max(start, from))
    }
    return total / 60
  }

  for (const [period, starts] of byMonth) {
    if (period === 'now' || period > current) continue
    const ends = period === current ? byMonth.get('now') : byMonth.get(nextMonth(period))
    if (!ends) continue
    const limit = monthEnd(period).getTime() + MARK_GRACE_MS
    for (const [id, start] of starts) {
      const end = ends.get(id)
      if (!end || end.observedAt <= start.observedAt) continue
      if (start.observedAt * 1000 >= monthEnd(period).getTime()) continue
      if (period !== current && end.observedAt * 1000 > limit) continue
      const windowMinutes = (end.observedAt - start.observedAt) / 60
      const reported = Math.min(Math.max(0, end.minutes - start.minutes), windowMinutes)
      if (reported <= 0) continue
      const hub = hubMinutesBetween(id, start.observedAt, end.observedAt)
      if (reported - hub < OFF_HUB_MIN && !months[period]?.games[id]) continue
      const agg = month(period)
      const game = gameIn(agg, id)
      game.d = round1(reported)
      game.w = round1(hub)
      agg.win = agg.win ? [Math.min(agg.win[0], start.observedAt), Math.max(agg.win[1], end.observedAt)] : [start.observedAt, end.observedAt]
    }
  }
}

function finalize(agg: MonthAgg) {
  agg.minutes = round1(agg.minutes)
  agg.day = agg.day.map(round1)
  agg.hour = agg.hour.map(round1)
  agg.wday = agg.wday.map(round1)
  const ranked = Object.entries(agg.games).sort(([, a], [, b]) => weight(b) - weight(a))
  agg.games = Object.fromEntries(ranked.slice(0, MAX_GAMES_PER_MONTH).map(([id, game]) => [id, { ...game, m: round1(game.m) }]))
}

const offHub = (game: GameAgg) => {
  const off = (game.d ?? 0) - (game.w ?? 0)
  return off >= OFF_HUB_MIN ? off : 0
}
const weight = (game: GameAgg) => game.m + offHub(game) + game.l + (game.a ?? 0)

/** Contrôle minimal d'un bilan reçu du serveur. */
export function validMonth(value: unknown, period: string): MonthAgg | null {
  if (!value || typeof value !== 'object') return null
  const agg = value as MonthAgg
  if (agg.v !== WRAPPED_VERSION || typeof agg.minutes !== 'number' || !agg.games || typeof agg.games !== 'object') return null
  const days = daysIn(period)
  const list = (array: unknown, length: number) => (Array.isArray(array) && array.length === length ? array.map((x) => (typeof x === 'number' && x >= 0 ? x : 0)) : zeros(length))
  return {
    ...agg,
    period,
    day: list(agg.day, days),
    act: list(agg.act, days),
    hour: list(agg.hour, 24),
    wday: list(agg.wday, 7),
    added: Array.isArray(agg.added) ? agg.added.filter((id) => typeof id === 'string') : [],
  }
}

/* ---------- 2. Fusion des PC d'un compte ---------- */

export function mergeMonths(list: MonthAgg[]): MonthAgg | null {
  if (list.length === 0) return null
  if (list.length === 1) return list[0]
  const out = emptyMonth(list[0].period, null)
  for (const agg of list) {
    out.minutes += agg.minutes
    out.sessions += agg.sessions
    out.launches += agg.launches
    agg.day.forEach((value, index) => (out.day[index] += value))
    agg.act.forEach((value, index) => (out.act[index] += value))
    agg.hour.forEach((value, index) => (out.hour[index] += value))
    agg.wday.forEach((value, index) => (out.wday[index] += value))
    if (agg.longest && (!out.longest || agg.longest.m > out.longest.m)) out.longest = agg.longest
    if (agg.since !== null && (out.since === null || agg.since < out.since)) out.since = agg.since
    if (agg.win) out.win = out.win ? [Math.min(out.win[0], agg.win[0]), Math.max(out.win[1], agg.win[1])] : agg.win
    for (const id of agg.added) if (!out.added.includes(id)) out.added.push(id)
    for (const [id, game] of Object.entries(agg.games)) {
      const into = out.games[id]
      if (!into) {
        out.games[id] = { ...game }
        continue
      }
      into.m += game.m
      into.s += game.s
      into.l += game.l
      // Succès et temps des plateformes : propres au compte, identiques d'un PC à l'autre.
      if (game.a !== undefined) into.a = Math.max(into.a ?? 0, game.a)
      if (game.d !== undefined) into.d = Math.max(into.d ?? 0, game.d)
      if (game.w !== undefined) into.w = (into.w ?? 0) + game.w
      if (game.f) into.f = 1
      into.c ??= game.c
    }
  }
  return out
}

/* ---------- 3. Bilan affiché ---------- */

export type RankedGame = {
  id: string
  title: string
  cover: string | null
  platform: Platform
  genres: string[]
  minutes: number
  hubMinutes: number
  offMinutes: number
  /** Part du temps total de la période (0–1). */
  share: number
  sessions: number
  launches: number
  achievements: number
  /** Première session mesurée pendant la période. */
  first: boolean
}

export type Totals = { minutes: number; sessions: number; games: number; activeDays: number }

export type Recap = {
  kind: 'month' | 'year'
  period: string
  label: string
  /** Période en cours : bilan provisoire. */
  partial: boolean
  hubMinutes: number
  offMinutes: number
  totalMinutes: number
  sessions: number
  launches: number
  /** Minutes par session mesurée. */
  averageSession: number
  activeDays: number
  /** Jours écoulés de la période. */
  days: number
  hours: number[]
  weekdays: number[]
  topHour: number | null
  topWeekday: number | null
  /** Part du temps mesuré le week-end (0–1). */
  weekendShare: number
  games: RankedGame[]
  top: RankedGame | null
  discovered: RankedGame[]
  /** Le plus de succès débloqués (seule « progression » connue). */
  progressed: RankedGame | null
  achievements: number
  added: { id: string; title: string }[]
  records: {
    longest: { minutes: number; game: string; at: number; allTime: boolean } | null
    bestDay: { date: Date; minutes: number; allTime: boolean } | null
    streak: { days: number; from: Date } | null
  }
  previous: (Totals & { period: string }) | null
  /** Bilan annuel : minutes par mois. */
  monthly: { period: string; minutes: number }[]
  platforms: { platform: Platform; minutes: number }[]
  genres: { name: string; minutes: number }[]
  coverage: {
    /** Plateformes dont le temps hors du Hub est connu (Steam, AMD Software). */
    reported: Platform[]
    /** Plateformes jouées dont le temps hors du Hub est inconnu. */
    blind: Platform[]
    since: number | null
    devices: number
  }
  /** Assez de données pour un vrai bilan. */
  enough: boolean
}

type Merged = Record<string, MonthAgg>

function periodMonths(period: string): string[] {
  return isYear(period) ? yearMonths(Number(period)) : [period]
}

function totalsOf(months: MonthAgg[]): Totals {
  const ids = new Set<string>()
  let minutes = 0
  let sessions = 0
  let activeDays = 0
  for (const agg of months) {
    minutes += agg.minutes
    sessions += agg.sessions
    activeDays += agg.day.filter((value, index) => value > 0 || agg.act[index] > 0).length
    for (const [id, game] of Object.entries(agg.games)) {
      minutes += offHub(game)
      if (game.m > 0 || game.l > 0 || offHub(game) > 0) ids.add(id)
    }
  }
  return { minutes, sessions, games: ids.size, activeDays }
}

const elapsedDays = (period: string, now: Date) => {
  const months = periodMonths(period)
  let total = 0
  for (const key of months) {
    if (key > monthKey(now)) break
    total += key === monthKey(now) ? now.getDate() : daysIn(key)
  }
  return total
}

export function buildRecap(period: string, merged: Merged, catalog: Map<string, LocalGame>, now: Date, devices: number): Recap {
  const keys = periodMonths(period)
  const months = keys.map((key) => merged[key]).filter((agg): agg is MonthAgg => !!agg)
  const current = monthKey(now)
  const kind = isYear(period) ? 'year' : 'month'

  // Jeux de la période.
  const games = new Map<string, RankedGame>()
  for (const agg of months) {
    for (const [id, game] of Object.entries(agg.games)) {
      const local = catalog.get(id)
      let entry = games.get(id)
      if (!entry) {
        entry = {
          id,
          title: local?.title ?? game.t,
          cover: local?.coverUrl ?? game.c ?? local?.headerUrl ?? null,
          platform: local?.platform ?? game.p,
          genres: local?.genres.length ? local.genres : (game.g ?? []),
          minutes: 0,
          hubMinutes: 0,
          offMinutes: 0,
          share: 0,
          sessions: 0,
          launches: 0,
          achievements: 0,
          first: false,
        }
        games.set(id, entry)
      }
      entry.hubMinutes += game.m
      entry.offMinutes += offHub(game)
      entry.sessions += game.s
      entry.launches += game.l
      entry.achievements += game.a ?? 0
      if (game.f) entry.first = true
    }
  }
  const hubMinutes = months.reduce((sum, agg) => sum + agg.minutes, 0)
  let offMinutes = 0
  for (const game of games.values()) {
    game.minutes = game.hubMinutes + game.offMinutes
    offMinutes += game.offMinutes
  }
  const totalMinutes = hubMinutes + offMinutes
  for (const game of games.values()) game.share = totalMinutes > 0 ? game.minutes / totalMinutes : 0
  const ranked = [...games.values()].sort((a, b) => b.minutes - a.minutes || b.launches - a.launches)
  const played = ranked.filter((game) => game.minutes >= 1 || game.launches > 0)

  const hours = zeros(24)
  const weekdays = zeros(7)
  for (const agg of months) {
    agg.hour.forEach((value, index) => (hours[index] += value))
    agg.wday.forEach((value, index) => (weekdays[index] += value))
  }
  const argmax = (list: number[]) => (list.some((value) => value > 0) ? list.indexOf(Math.max(...list)) : null)
  const measured = weekdays.reduce((sum, value) => sum + value, 0)

  // Records : séance la plus longue, meilleure journée, série de jours.
  const before = Object.values(merged).filter((agg) => agg.period < keys[0])
  const longestBefore = Math.max(0, ...before.map((agg) => agg.longest?.m ?? 0))
  const bestDayBefore = Math.max(0, ...before.flatMap((agg) => agg.day))
  const hasHistory = before.some((agg) => agg.minutes > 0)
  let longest: Recap['records']['longest'] = null
  let bestDay: Recap['records']['bestDay'] = null
  let streak = 0
  let streakFrom: Date | null = null
  let best: Recap['records']['streak'] = null
  for (const key of keys) {
    const agg = merged[key]
    if (agg?.longest && (!longest || agg.longest.m > longest.minutes)) {
      longest = { minutes: agg.longest.m, game: catalog.get(agg.longest.g)?.title ?? agg.games[agg.longest.g]?.t ?? 'un jeu', at: agg.longest.at, allTime: false }
    }
    const length = daysIn(key)
    for (let index = 0; index < length; index++) {
      const date = new Date(monthStart(key).getFullYear(), monthStart(key).getMonth(), index + 1)
      if (date > now) break
      const minutes = agg?.day[index] ?? 0
      if (agg && minutes > 0 && (!bestDay || minutes > bestDay.minutes)) bestDay = { date, minutes, allTime: false }
      const active = !!agg && (minutes > 0 || agg.act[index] > 0)
      if (active) {
        if (streak === 0) streakFrom = date
        streak++
        if (!best || streak > best.days) best = { days: streak, from: streakFrom! }
      } else streak = 0
    }
  }
  if (longest && hasHistory && longest.minutes > longestBefore) longest.allTime = true
  if (bestDay && hasHistory && bestDay.minutes > bestDayBefore) bestDay.allTime = true

  // Période précédente.
  const previousKey = kind === 'year' ? String(Number(period) - 1) : prevMonth(period)
  const previousMonths = periodMonths(previousKey).map((key) => merged[key]).filter((agg): agg is MonthAgg => !!agg)
  const previousTotals = totalsOf(previousMonths)
  const previous = previousTotals.minutes > 0 || previousTotals.sessions > 0 ? { ...previousTotals, period: previousKey } : null

  const platforms = new Map<Platform, number>()
  const genres = new Map<string, number>()
  for (const game of played) {
    platforms.set(game.platform, (platforms.get(game.platform) ?? 0) + game.minutes)
    for (const genre of game.genres.slice(0, 2)) genres.set(genre, (genres.get(genre) ?? 0) + game.minutes)
  }
  const reported = new Set<Platform>()
  for (const agg of months) for (const [id, game] of Object.entries(agg.games)) if (game.d !== undefined) reported.add(catalog.get(id)?.platform ?? game.p)
  const blind = [...new Set(played.map((game) => game.platform))].filter((platform) => !reported.has(platform) && platform !== 'steam')

  const sessions = months.reduce((sum, agg) => sum + agg.sessions, 0)
  const launches = months.reduce((sum, agg) => sum + agg.launches, 0)
  const activeDays = totalsOf(months).activeDays
  const added = [...new Set(months.flatMap((agg) => agg.added))].map((id) => ({ id, title: catalog.get(id)?.title ?? months.find((agg) => agg.games[id])?.games[id]?.t ?? 'Jeu' }))
  const since = months.reduce<number | null>((min, agg) => (agg.since !== null && (min === null || agg.since < min) ? agg.since : min), null)
  // « Découvert » : première session mesurée pendant la période, alors que le Hub mesurait déjà avant.
  const trackedBefore = since !== null && since * 1000 < monthStart(keys[0]).getTime()
  const discovered = trackedBefore ? played.filter((game) => game.first && game.minutes >= 1) : []
  const progressed = [...played].filter((game) => game.achievements > 0).sort((a, b) => b.achievements - a.achievements)[0] ?? null

  return {
    kind,
    period,
    label: periodLabel(period),
    partial: keys.includes(current),
    hubMinutes,
    offMinutes,
    totalMinutes,
    sessions,
    launches,
    averageSession: sessions > 0 ? hubMinutes / sessions : 0,
    activeDays,
    days: elapsedDays(period, now),
    hours,
    weekdays,
    topHour: argmax(hours),
    topWeekday: argmax(weekdays),
    weekendShare: measured > 0 ? (weekdays[5] + weekdays[6]) / measured : 0,
    games: played,
    top: played[0] && played[0].minutes >= 1 ? played[0] : null,
    discovered,
    progressed,
    achievements: played.reduce((sum, game) => sum + game.achievements, 0),
    added,
    records: { longest, bestDay, streak: best && best.days >= 2 ? best : null },
    previous,
    monthly: kind === 'year' ? keys.map((key) => ({ period: key, minutes: merged[key] ? totalsOf([merged[key]]).minutes : 0 })) : [],
    platforms: [...platforms].map(([platform, minutes]) => ({ platform, minutes })).filter((item) => item.minutes > 0).sort((a, b) => b.minutes - a.minutes),
    genres: [...genres].map(([name, minutes]) => ({ name, minutes })).sort((a, b) => b.minutes - a.minutes).slice(0, 3),
    coverage: { reported: [...reported], blind, since, devices },
    enough: totalMinutes >= 30 && (sessions >= 2 || offMinutes >= 30),
  }
}

/* ---------- Mise en forme ---------- */

const numberFormat = new Intl.NumberFormat('fr-FR')
export const formatNumber = (value: number) => numberFormat.format(Math.round(value))

export function hoursText(minutes: number): string {
  if (minutes < 60) return `${Math.round(minutes)} min`
  const hours = minutes / 60
  return hours < 10 ? `${hours.toFixed(1).replace('.', ',')} h` : `${Math.round(hours)} h`
}

/** Grand chiffre : heures entières (ou minutes sous une heure) et unité. */
export function bigTime(minutes: number): { value: number; unit: string } {
  if (minutes < 60) return { value: Math.round(minutes), unit: Math.round(minutes) > 1 ? 'minutes' : 'minute' }
  const hours = Math.round(minutes / 60)
  return { value: hours, unit: hours > 1 ? 'heures' : 'heure' }
}

export const hourRange = (hour: number) => `${hour} h – ${(hour + 1) % 24} h`

/** Profil de joueur d'après l'heure la plus jouée. */
export function playerMood(hour: number | null, weekendShare: number): { title: string; text: string } {
  if (hour === null) return { title: 'Joueur mystère', text: 'Pas encore assez de sessions mesurées pour cerner tes habitudes.' }
  const weekend = weekendShare >= 0.5 ? ' Et le week-end, c’est sacré.' : ''
  if (hour >= 22 || hour < 5) return { title: 'Oiseau de nuit', text: `Tes meilleures parties se jouent quand tout le monde dort.${weekend}` }
  if (hour < 12) return { title: 'Lève-tôt', text: `Tu lances tes jeux avant même ton café.${weekend}` }
  if (hour < 18) return { title: 'Joueur de l’après-midi', text: `L’après-midi, c’est ton terrain de jeu.${weekend}` }
  return { title: 'Joueur du soir', text: `Tes soirées ont un programme tout trouvé.${weekend}` }
}

/** Écart en pourcentage avec la période précédente ; `null` si incomparable. */
export function change(current: number, previous: number | undefined): number | null {
  if (!previous || previous <= 0) return null
  return Math.round(((current - previous) / previous) * 100)
}

/** Dates de déblocage des succès, par jeu (secondes Unix). */
export function unlockDates(games: { id: string; achievements: { items: { unlockedAt: number | null; achieved: boolean }[] } | null }[]): Map<string, number[]> {
  const out = new Map<string, number[]>()
  for (const game of games) {
    const dates = (game.achievements?.items ?? []).filter((item) => item.achieved && item.unlockedAt).map((item) => item.unlockedAt as number)
    if (dates.length) out.set(game.id, dates)
  }
  return out
}
