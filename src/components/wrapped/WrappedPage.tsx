import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { useFriends } from '../../hooks/useFriends'
import { useWrapped, wrappedActions, type WrappedState } from '../../hooks/useWrapped'
import {
  bigTime,
  buildRecap,
  change,
  daysIn,
  hourRange,
  hoursText,
  isYear,
  monthName,
  nextMonth,
  parseMonth,
  periodLabel,
  playerMood,
  WEEKDAYS,
  type Recap,
} from '../../lib/wrapped'
import { friendlyError } from '../../services/friendsService'
import { useProfile } from '../../settings/store'
import { PLATFORM_LABELS } from '../../types/game'
import { WRAPPED_SECTIONS, type WrappedSection } from '../../types/wrapped'
import { ConfirmDialog, type Confirmation } from '../ConfirmDialog'
import { Button } from '../Controls'
import { Bars, GameArt } from './WrappedParts'
import { WrappedStory } from './WrappedStory'
import '../perf/perf.css'
import '../friends/player.css'
import './wrapped.css'

type Props = {
  section: WrappedSection
  onSectionChange: (section: WrappedSection) => void
  /** Bilan à ouvrir directement (notification « Ton Wrapped est prêt »). */
  focus: string | null
  onFocusConsumed: () => void
  onNotice: (message: string) => void
}

/** Bilans disponibles, du plus récent au plus ancien. */
function periodsOf(state: WrappedState) {
  const months = Object.keys(state.months)
    .filter((period) => period <= state.current)
    .sort()
    .reverse()
  const years = [...new Set(months.map((period) => period.slice(0, 4)))].sort().reverse()
  return { months, years }
}

export function WrappedPage({ section, onSectionChange, focus, onFocusConsumed, onNotice }: Props) {
  const wrapped = useWrapped()
  const friends = useFriends()
  const profile = useProfile()
  const [story, setStory] = useState<string | null>(null)
  // Tous les bilans, calculés une fois par chargement.
  const recaps = useMemo(() => {
    const now = new Date(wrapped.now)
    const { months, years } = periodsOf(wrapped)
    const current = wrapped.current
    const all = new Set([...months, ...years, current, current.slice(0, 4), String(Number(current.slice(0, 4)) - 1)])
    return new Map([...all].map((period) => [period, buildRecap(period, wrapped.months, wrapped.catalog, now, wrapped.devices)]))
  }, [wrapped])
  const recapOf = (period: string) => recaps.get(period) ?? buildRecap(period, wrapped.months, wrapped.catalog, new Date(wrapped.now), wrapped.devices)

  useEffect(() => {
    void wrappedActions.refresh()
  }, [])

  // Ouverture demandée par une notification.
  useEffect(() => {
    if (!focus || wrapped.status !== 'ready') return
    onFocusConsumed()
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStory(focus)
  }, [focus, wrapped.status, onFocusConsumed])

  const open = (period: string) => {
    wrappedActions.seen(period)
    setStory(period)
  }

  const periods = periodsOf(wrapped)
  let body
  if (wrapped.status === 'error' && Object.keys(wrapped.months).length === 0) body = <p className="settings__note is-error">{wrapped.error}</p>
  else if (wrapped.status !== 'ready') body = <p className="is-muted">Calcul de ton Wrapped…</p>
  else if (section === 'overview') body = <Overview state={wrapped} periods={periods} recapOf={recapOf} onOpen={open} />
  else if (section === 'history') body = <History state={wrapped} periods={periods} recapOf={recapOf} onOpen={open} />
  else if (section === 'evolution') body = <Evolution state={wrapped} periods={periods} recapOf={recapOf} />
  else if (section === 'compare') body = <Compare periods={periods} recapOf={recapOf} />
  else body = <DataPanel state={wrapped} recapOf={recapOf} signedIn={!!friends.userId} onNotice={onNotice} />

  return (
    <div className="page player wrapped">
      <div className="player-main player-main--alone">
        <header className="wrapped__head">
          <p className="wrapped__eyebrow">Gaming Hub présente</p>
          <h1 className="wrapped__title">Gaming Wrapped</h1>
          <p className="wrapped__lead">Ton activité de jeu, racontée chaque mois et chaque année.</p>
        </header>
        <nav className="player-nav wrapped__nav" aria-label="Sections de Gaming Wrapped">
          {WRAPPED_SECTIONS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`tab ${item.id === section ? 'is-active' : ''}`}
              aria-current={item.id === section ? 'true' : undefined}
              onClick={() => onSectionChange(item.id)}
            >
              {item.label}
            </button>
          ))}
        </nav>
        <div className="player-body" key={section}>
          {body}
        </div>
      </div>
      {story && <WrappedStory recap={recapOf(story)} catalog={wrapped.catalog} playerName={friends.me?.username ?? profile.name} onClose={() => setStory(null)} />}
    </div>
  )
}

type SectionProps = {
  state: WrappedState
  periods: { months: string[]; years: string[] }
  recapOf: (period: string) => Recap
}

/** Couverture de trois jaquettes en éventail. */
function Fan({ recap }: { recap: Recap }) {
  const games = recap.games.slice(0, 3)
  if (games.length === 0) return <span className="wfan wfan--empty" aria-hidden="true" />
  return (
    <span className="wfan" aria-hidden="true">
      {games.map((game, position) => (
        <GameArt key={game.id} game={game} className="wfan__art" style={{ '--i': position, '--n': games.length } as CSSProperties} />
      ))}
    </span>
  )
}

function Overview({ state, periods, recapOf, onOpen }: SectionProps & { onOpen: (period: string) => void }) {
  const current = state.current
  const previous = periods.months.find((period) => period < current && recapOf(period).enough)
  const live = recapOf(current)
  const year = String(parseMonth(current).year)
  const yearRecap = recapOf(year)
  const lastYear = String(Number(year) - 1)
  const lastYearReady = current.endsWith('-01') && periods.years.includes(lastYear) && recapOf(lastYear).enough

  if (periods.months.length === 0 || (!live.enough && !previous && !yearRecap.enough)) return <FirstWrapped state={state} recap={live} />

  const featured = lastYearReady ? lastYear : (previous ?? current)
  const recap = recapOf(featured)
  const time = bigTime(recap.totalMinutes)
  return (
    <>
      <section className={`wfeature ${recap.kind === 'year' ? 'wfeature--year' : ''}`}>
        <div className="wfeature__text">
          <p className="wfeature__kicker">
            {state.unseen.includes(featured) && <span className="wbadge">Nouveau</span>}
            {recap.partial ? 'En cours' : recap.kind === 'year' ? 'Ton année est prête' : 'Ton Wrapped est prêt'}
          </p>
          <h2 className="wfeature__title">{recap.label}</h2>
          <p className="wfeature__stat">
            <strong>{time.value}</strong> {time.unit} de jeu
            {recap.top && (
              <>
                {' '}
                · n°1 <em>{recap.top.title}</em>
              </>
            )}
          </p>
          <button type="button" className="wbutton wbutton--solid" onClick={() => onOpen(featured)}>
            ▶ Lancer {recap.kind === 'year' ? 'mon année' : 'mon Wrapped'}
          </button>
        </div>
        <Fan recap={recap} />
      </section>

      <div className="wtiles">
        {featured !== current && (
          <PeriodCard recap={live} fresh={false} onOpen={() => onOpen(current)} hint={live.enough ? 'Bilan provisoire' : 'Pas encore assez de données'} disabled={!live.enough} />
        )}
        {yearRecap.enough && featured !== year && <PeriodCard recap={yearRecap} fresh={state.unseen.includes(year)} onOpen={() => onOpen(year)} hint={yearRecap.partial ? 'Année en cours' : 'Bilan annuel'} />}
        <NextDrop current={current} now={state.now} />
      </div>
      <Coverage recap={recap} />
    </>
  )
}

function NextDrop({ current, now }: { current: string; now: number }) {
  const next = nextMonth(current)
  const days = daysIn(current) - new Date(now).getDate() + 1
  return (
    <div className="wtile wtile--next">
      <span className="wtile__kicker">Prochain Wrapped</span>
      <strong className="wtile__title">{monthName(current)}</strong>
      <span className="wtile__hint">
        Disponible le 1er {monthName(next)} · dans {days} jour{days > 1 ? 's' : ''}
      </span>
    </div>
  )
}

function FirstWrapped({ state, recap }: { state: WrappedState; recap: Recap }) {
  const progress = Math.min(1, recap.totalMinutes / 30)
  return (
    <section className="wfeature wfeature--first">
      <div className="wfeature__text">
        <p className="wfeature__kicker">Bienvenue</p>
        <h2 className="wfeature__title">Ton premier Wrapped se prépare</h2>
        <p className="wsub-page">
          Le Gaming Hub chronomètre chaque partie pendant qu’il est ouvert, qu’elle soit lancée depuis le Hub, Steam ou un raccourci. Joue au moins 30 minutes pour débloquer ton premier bilan ; il sera
          complet le 1er {monthName(nextMonth(state.current))}.
        </p>
        <div className="wfirst__meter" role="progressbar" aria-valuemin={0} aria-valuemax={30} aria-valuenow={Math.round(recap.totalMinutes)} aria-label="Temps de jeu mesuré ce mois-ci">
          <span style={{ width: `${progress * 100}%` }} />
        </div>
        <p className="is-muted">{recap.totalMinutes > 0 ? `${hoursText(recap.totalMinutes)} mesurées ce mois-ci.` : 'Aucune session mesurée pour l’instant.'}</p>
      </div>
      <span className="wfan wfan--empty" aria-hidden="true" />
    </section>
  )
}

function PeriodCard({ recap, fresh, onOpen, hint, disabled = false }: { recap: Recap; fresh: boolean; onOpen: () => void; hint?: string; disabled?: boolean }) {
  return (
    <button type="button" className={`wtile ${recap.kind === 'year' ? 'wtile--year' : ''}`} onClick={onOpen} disabled={disabled}>
      {recap.top && <GameArt game={recap.top} className="wtile__bg" />}
      <span className="wtile__kicker">
        {fresh && <span className="wbadge">Nouveau</span>}
        {hint ?? (recap.kind === 'year' ? 'Bilan annuel' : 'Bilan mensuel')}
      </span>
      <strong className="wtile__title">{recap.label}</strong>
      <span className="wtile__stat">{recap.totalMinutes > 0 ? hoursText(recap.totalMinutes) : '—'}</span>
      <span className="wtile__hint">{recap.top ? `n°1 : ${recap.top.title}` : `${recap.games.length} jeu${recap.games.length > 1 ? 'x' : ''}`}</span>
    </button>
  )
}

function History({ state, periods, recapOf, onOpen }: SectionProps & { onOpen: (period: string) => void }) {
  if (periods.months.length === 0) return <p className="is-muted">Aucun bilan pour l’instant : ton historique se remplit au fil de tes sessions.</p>
  return (
    <>
      {periods.years.length > 0 && (
        <section>
          <h2 className="wsection__title">Wrapped annuels</h2>
          <div className="wtiles">
            {periods.years.map((year) => {
              const recap = recapOf(year)
              return <PeriodCard key={year} recap={recap} fresh={state.unseen.includes(year)} onOpen={() => onOpen(year)} hint={recap.partial ? 'Année en cours' : undefined} disabled={!recap.enough} />
            })}
          </div>
        </section>
      )}
      <section>
        <h2 className="wsection__title">Wrapped mensuels</h2>
        <div className="wtiles">
          {periods.months.map((period) => {
            const recap = recapOf(period)
            return <PeriodCard key={period} recap={recap} fresh={state.unseen.includes(period)} onOpen={() => onOpen(period)} hint={recap.partial ? 'Mois en cours' : recap.enough ? undefined : 'Peu de données'} />
          })}
        </div>
      </section>
    </>
  )
}

function Evolution({ periods, recapOf }: SectionProps) {
  const [table, setTable] = useState(false)
  const chronological = [...periods.months].reverse().slice(-24)
  if (chronological.length === 0) return <p className="is-muted">L’évolution apparaîtra après tes premières sessions.</p>
  const values = chronological.map((period) => recapOf(period).totalMinutes)
  const best = values.indexOf(Math.max(...values))
  const totalAll = values.reduce((sum, value) => sum + value, 0)
  return (
    <>
      <section className="perf-card wevo">
        <div className="wevo__head">
          <div>
            <h2 className="wsection__title">Temps de jeu par mois</h2>
            <p className="is-muted">
              {chronological.length} mois · {hoursText(totalAll)} au total · record : {periodLabel(chronological[best])} ({hoursText(values[best])})
            </p>
          </div>
          <button type="button" className="perf__live-chip" aria-pressed={table} onClick={() => setTable((value) => !value)}>
            {table ? 'Graphique' : 'Tableau'}
          </button>
        </div>
        {table ? (
          <table className="wtable">
            <thead>
              <tr>
                <th>Mois</th>
                <th>Temps de jeu</th>
                <th>Sessions</th>
                <th>Jours actifs</th>
                <th>Jeu n°1</th>
              </tr>
            </thead>
            <tbody>
              {chronological.map((period) => {
                const recap = recapOf(period)
                return (
                  <tr key={period}>
                    <td>{periodLabel(period)}</td>
                    <td>{hoursText(recap.totalMinutes)}</td>
                    <td>{recap.sessions}</td>
                    <td>{recap.activeDays}</td>
                    <td>{recap.top?.title ?? '—'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        ) : (
          <Bars
            className="wbars--evo is-active"
            values={values}
            labels={chronological.map((period) => `${monthName(period).slice(0, 3)}${period.endsWith('-01') || chronological.length <= 12 ? ` ${period.slice(2, 4)}` : ''}`)}
            tooltip={(value, index) => `${periodLabel(chronological[index])} : ${hoursText(value)}`}
            highlight={best}
            caption="Temps de jeu par mois"
          />
        )}
      </section>
      {periods.years.length > 0 && (
        <section className="wyears">
          {periods.years.map((year) => {
            const recap = recapOf(year)
            const previous = recap.previous ? change(recap.totalMinutes, recap.previous.minutes) : null
            return (
              <div key={year} className="wyear">
                <span className="wyear__label">{year}</span>
                <strong>{hoursText(recap.totalMinutes)}</strong>
                <span className="is-muted">
                  {recap.games.length} jeu{recap.games.length > 1 ? 'x' : ''} · {recap.activeDays} jours actifs
                  {previous !== null && ` · ${previous >= 0 ? '+' : ''}${previous} % vs ${Number(year) - 1}`}
                </span>
              </div>
            )
          })}
        </section>
      )}
    </>
  )
}

function Compare({ periods, recapOf }: { periods: SectionProps['periods']; recapOf: (period: string) => Recap }) {
  const options = [...periods.years, ...periods.months]
  const [left, setLeft] = useState(periods.months[1] ?? periods.months[0] ?? '')
  const [right, setRight] = useState(periods.months[0] ?? '')
  if (options.length === 0) return <p className="is-muted">Rien à comparer pour l’instant.</p>
  const a = recapOf(left)
  const b = recapOf(right)
  const rows: { label: string; a: string; b: string; delta?: number | null }[] = [
    { label: 'Temps de jeu', a: hoursText(a.totalMinutes), b: hoursText(b.totalMinutes), delta: change(b.totalMinutes, a.totalMinutes) },
    { label: 'Sessions mesurées', a: String(a.sessions), b: String(b.sessions), delta: change(b.sessions, a.sessions) },
    { label: 'Jours actifs', a: `${a.activeDays} / ${a.days}`, b: `${b.activeDays} / ${b.days}`, delta: change(b.activeDays, a.activeDays) },
    { label: 'Jeux joués', a: String(a.games.length), b: String(b.games.length), delta: change(b.games.length, a.games.length) },
    { label: 'Durée moyenne d’une session', a: a.sessions ? hoursText(a.averageSession) : '—', b: b.sessions ? hoursText(b.averageSession) : '—', delta: a.sessions && b.sessions ? change(b.averageSession, a.averageSession) : null },
    { label: 'Jeu n°1', a: a.top?.title ?? '—', b: b.top?.title ?? '—' },
    { label: 'Heure favorite', a: a.topHour !== null ? hourRange(a.topHour) : '—', b: b.topHour !== null ? hourRange(b.topHour) : '—' },
    { label: 'Jour favori', a: a.topWeekday !== null ? WEEKDAYS[a.topWeekday] : '—', b: b.topWeekday !== null ? WEEKDAYS[b.topWeekday] : '—' },
    { label: 'Profil', a: playerMood(a.topHour, a.weekendShare).title, b: playerMood(b.topHour, b.weekendShare).title },
    { label: 'Plus longue session', a: a.records.longest ? hoursText(a.records.longest.minutes) : '—', b: b.records.longest ? hoursText(b.records.longest.minutes) : '—' },
    { label: 'Succès débloqués', a: String(a.achievements), b: String(b.achievements), delta: change(b.achievements, a.achievements) },
  ]
  const select = (value: string, onChange: (value: string) => void, label: string) => (
    <label className="wcompare__pick">
      <span>{label}</span>
      <select className="field" value={value} onChange={(event) => onChange(event.target.value)}>
        {periods.years.length > 0 && (
          <optgroup label="Années">
            {periods.years.map((year) => (
              <option key={year} value={year}>
                {year}
              </option>
            ))}
          </optgroup>
        )}
        <optgroup label="Mois">
          {periods.months.map((period) => (
            <option key={period} value={period}>
              {periodLabel(period)}
            </option>
          ))}
        </optgroup>
      </select>
    </label>
  )
  const mixed = isYear(left) !== isYear(right)
  return (
    <section className="perf-card wcompare">
      <div className="wcompare__picks">
        {select(left, setLeft, 'Période A')}
        <span className="wcompare__vs" aria-hidden="true">
          vs
        </span>
        {select(right, setRight, 'Période B')}
      </div>
      {mixed && <p className="wnote-page">Attention : tu compares une année et un mois.</p>}
      <table className="wtable wtable--compare">
        <thead>
          <tr>
            <th />
            <th>{periodLabel(left)}</th>
            <th>{periodLabel(right)}</th>
            <th>Écart</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label}>
              <th scope="row">{row.label}</th>
              <td>{row.a}</td>
              <td>{row.b}</td>
              <td className={row.delta ? (row.delta > 0 ? 'is-up' : 'is-down') : ''}>{row.delta === undefined || row.delta === null ? '' : `${row.delta > 0 ? '+' : ''}${row.delta} %`}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

/** Transparence : d'où viennent les chiffres, et ce qui n'est pas mesuré. */
function Coverage({ recap }: { recap: Recap }) {
  const hubShare = recap.totalMinutes > 0 ? Math.round((recap.hubMinutes / recap.totalMinutes) * 100) : 100
  return (
    <section className="perf-card wcoverage">
      <h2 className="wsection__title">Couverture des données · {recap.label}</h2>
      <div className="wcoverage__bar" role="img" aria-label={`${hubShare} % mesuré par le Hub, ${100 - hubShare} % rapporté par les plateformes`}>
        <span className="wcoverage__hub" style={{ width: `${hubShare}%` }} />
        <span className="wcoverage__off" style={{ width: `${100 - hubShare}%` }} />
      </div>
      <ul className="wcoverage__list">
        <li>
          <strong>{hoursText(recap.hubMinutes)}</strong> chronométrées par le Gaming Hub, session par session : elles donnent les habitudes (heures, jours) et les records.
        </li>
        {recap.offMinutes > 0 && (
          <li>
            <strong>{hoursText(recap.offMinutes)}</strong> rapportées par {recap.coverage.reported.map((platform) => PLATFORM_LABELS[platform]).join(', ')} pour des parties jouées Hub fermé : comptées dans le total
            et le classement, sans détail horaire.
          </li>
        )}
        {recap.coverage.blind.length > 0 && (
          <li>
            Hub fermé, le temps joué sur {recap.coverage.blind.map((platform) => PLATFORM_LABELS[platform]).join(', ')} n’est pas connu : ces plateformes ne l’exposent pas sur le PC. Le total peut donc être
            incomplet.
          </li>
        )}
        <li>
          Succès : seulement ceux que la plateforme date (Steam notamment). Statistiques de performance en jeu : non fournies par les plateformes, donc jamais affichées.
        </li>
        {recap.coverage.devices > 1 && <li>{recap.coverage.devices} PC de ton compte sont réunis dans ce bilan.</li>}
      </ul>
    </section>
  )
}

function DataPanel({ state, recapOf, signedIn, onNotice }: { state: WrappedState; recapOf: (period: string) => Recap; signedIn: boolean; onNotice: (message: string) => void }) {
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)
  const [busy, setBusy] = useState(false)
  const recap = recapOf(state.current)
  const since = Object.values(state.months).reduce<number | null>((min, agg) => (agg.since !== null && (min === null || agg.since < min) ? agg.since : min), null)
  const online = {
    'signed-out': 'Non connecté : tes bilans restent sur ce PC.',
    synced: `Sauvegardés sur ton compte${state.devices > 1 ? ` (${state.devices} PC réunis)` : ''} : ils survivent à une réinstallation et suivent ton compte sur un autre PC.`,
    offline: 'Service en ligne injoignable : bilans calculés avec les données de ce PC.',
    disabled: 'Sauvegarde en ligne désactivée : tes bilans restent sur ce PC.',
  }[state.online]
  const run = async (action: () => Promise<unknown>, message: string) => {
    setBusy(true)
    try {
      await action()
      onNotice(message)
    } catch (error) {
      onNotice(friendlyError(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <Coverage recap={recap} />
      <section className="perf-card wdata">
        <h2 className="wsection__title">Sauvegarde et confidentialité</h2>
        <p>{online}</p>
        <p className="is-muted">
          Ton Wrapped est privé : personne d’autre ne le voit, sauf les images que tu choisis de partager. En ligne, seuls des totaux par mois sont gardés (temps par jeu, par jour et par heure), jamais
          tes sessions une à une.
          {since && ` Sessions mesurées sur ce PC depuis le ${new Date(since * 1000).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}.`}
        </p>
        {signedIn && (
          <div className="wdata__actions">
            {state.online === 'disabled' ? (
              <Button variant="primary" disabled={busy} onClick={() => void run(() => wrappedActions.enableSync(), 'Sauvegarde en ligne réactivée.')}>
                Réactiver la sauvegarde en ligne
              </Button>
            ) : (
              <Button
                variant="danger"
                disabled={busy}
                onClick={() =>
                  setConfirmation({
                    title: 'Effacer mes bilans en ligne ?',
                    message: 'Les bilans enregistrés sur ton compte (tous tes PC) seront supprimés et la sauvegarde en ligne arrêtée. Les données de ce PC restent.',
                    confirmLabel: 'Effacer',
                    action: () => run(() => wrappedActions.clearOnline(), 'Bilans en ligne effacés.'),
                  })
                }
              >
                Effacer mes bilans en ligne
              </Button>
            )}
            <Button disabled={busy} onClick={() => void run(() => wrappedActions.refresh(true), 'Wrapped recalculé.')}>
              Recalculer maintenant
            </Button>
          </div>
        )}
      </section>
      {confirmation && <ConfirmDialog confirmation={confirmation} onClose={() => setConfirmation(null)} />}
    </>
  )
}

