import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { playSfx } from '../../audio/sfx'
import { paletteFor } from '../../customization/palette'
import { friendsActions } from '../../hooks/useFriends'
import { toSrc } from '../../lib/gamePresentation'
import {
  bigTime,
  change,
  formatNumber,
  hourRange,
  hoursText,
  isYear,
  monthEnd,
  monthName,
  monthStart,
  ofPeriod,
  playerMood,
  WEEKDAYS,
  type Recap,
  type RankedGame,
} from '../../lib/wrapped'
import { DEFAULT_COLORS, type CardColors, type CardKind } from '../../lib/wrappedCards'
import { galleryService } from '../../services/libraryService'
import { RARITY_LABEL, trophyService, type Trophy } from '../../services/trophyService'
import { wrappedService, type LocalGame, type Screenshot } from '../../services/wrappedService'
import { PLATFORM_LABELS } from '../../types/game'
import type { ClipFile } from '../../types/replay'
import { Medal } from '../trophies/TrophyArt'
import { storyPad } from './storyPad'
import { Bars, Count, GameArt } from './WrappedParts'
import { WrappedShare } from './WrappedShare'

type Props = {
  recap: Recap
  catalog: Map<string, LocalGame>
  playerName: string
  onClose: () => void
}

/** Moment fort : clip vidéo ou capture d'écran de la période. */
type Moment = { key: string; kind: 'clip' | 'shot'; path: string; thumb: string | null; game: string; at: number }

type Extras = { trophies: Trophy[]; moments: Moment[]; loaded: boolean }

type Theme = { a: string; b: string; accent: string }
const THEMES = {
  brand: { a: '#3474f0', b: '#8a4dff', accent: '#9cc3ff' },
  ember: { a: '#ff5e3a', b: '#c2186b', accent: '#ffb38a' },
  aurora: { a: '#11b58f', b: '#2f6fe0', accent: '#7ff0cf' },
  night: { a: '#3b2c99', b: '#0f7c9c', accent: '#a9a2ff' },
  gold: { a: '#d08b12', b: '#9b2f6a', accent: '#ffd37a' },
  calm: { a: '#475569', b: '#3474f0', accent: '#cbd5e1' },
} satisfies Record<string, Theme>

type Slide = { id: string; theme: Theme; share: CardKind; render: (active: boolean) => ReactNode }

const PICKS_KEY = (period: string) => `gh-wrapped-picks:${period}`
const readPicks = (period: string): string[] => {
  try {
    const value = JSON.parse(localStorage.getItem(PICKS_KEY(period)) ?? '[]')
    return Array.isArray(value) ? value.filter((item) => typeof item === 'string') : []
  } catch {
    return []
  }
}

function periodRange(period: string): [number, number] {
  const start = isYear(period) ? new Date(Number(period), 0, 1) : monthStart(period)
  const end = isYear(period) ? new Date(Number(period) + 1, 0, 1) : monthEnd(period)
  return [Math.floor(start.getTime() / 1000), Math.floor(end.getTime() / 1000)]
}

/** Trophées Gaming Hub, clips et captures de la période (lus à l'ouverture). */
function useExtras(recap: Recap): Extras {
  const [extras, setExtras] = useState<Extras>({ trophies: [], moments: [], loaded: false })
  useEffect(() => {
    let alive = true
    const [from, to] = periodRange(recap.period)
    const trophies = friendsActions.current().userId
      ? trophyService.catalog().then(
          (list) => list.filter((trophy) => trophy.unlockedAt && Date.parse(trophy.unlockedAt) / 1000 >= from && Date.parse(trophy.unlockedAt) / 1000 < to),
          () => [] as Trophy[],
        )
      : Promise.resolve([] as Trophy[])
    const clips = galleryService.list().then(
      (library) => library.items.filter((clip: ClipFile) => clip.modified >= from && clip.modified < to),
      () => [] as ClipFile[],
    )
    const shots = wrappedService.screenshots(from, to).catch(() => [] as Screenshot[])
    void Promise.all([trophies, clips, shots]).then(([trophyList, clipList, shotList]) => {
      if (!alive) return
      const moments: Moment[] = [
        ...clipList.map((clip) => ({ key: clip.path, kind: 'clip' as const, path: clip.path, thumb: clip.thumb, game: clip.game, at: clip.modified })),
        ...shotList.map((shot) => ({ key: shot.path, kind: 'shot' as const, path: shot.path, thumb: shot.thumb ?? shot.path, game: shot.game, at: shot.takenAt })),
      ]
      setExtras({ trophies: trophyList, moments, loaded: true })
    })
    return () => {
      alive = false
    }
  }, [recap.period])
  return extras
}

/** Sélection automatique : jeux les plus joués d'abord, clips avant captures, les plus récents. */
function autoMoments(moments: Moment[], recap: Recap): Moment[] {
  const rank = new Map(recap.games.map((game, index) => [game.title.toLowerCase(), index]))
  return [...moments]
    .sort((a, b) => (rank.get(a.game.toLowerCase()) ?? 99) - (rank.get(b.game.toLowerCase()) ?? 99) || (a.kind === b.kind ? 0 : a.kind === 'clip' ? -1 : 1) || b.at - a.at)
    .slice(0, 6)
}

/** Couleurs d'un jeu tirées de ses visuels (même analyse que l'ambiance dynamique). */
function useGameTheme(game: RankedGame | null | undefined, catalog: Map<string, LocalGame>, fallback: Theme): Theme {
  const [theme, setTheme] = useState<{ id: string; theme: Theme } | null>(null)
  useEffect(() => {
    if (!game) return
    let alive = true
    const local = catalog.get(game.id)
    const appid = local?.steamAppId
    const sources = [
      appid ? `https://cdn.cloudflare.steamstatic.com/steam/apps/${appid}/library_hero.jpg` : null,
      local?.headerUrl ?? null,
      game.cover,
    ].filter((source): source is string => !!source)
    void paletteFor(sources).then((palette) => {
      if (alive && palette) setTheme({ id: game.id, theme: { a: palette.glow[0], b: palette.glow[1], accent: palette.accent } })
    })
    return () => {
      alive = false
    }
  }, [game, catalog])
  return game && theme?.id === game.id ? theme.theme : fallback
}

const plural = (count: number, one: string, many: string) => `${formatNumber(count)} ${count > 1 ? many : one}`

export function WrappedStory({ recap, catalog, playerName, onClose }: Props) {
  const [index, setIndex] = useState(0)
  const [direction, setDirection] = useState<1 | -1>(1)
  const [share, setShare] = useState<CardKind | null>(null)
  const [picking, setPicking] = useState(false)
  const [picks, setPicks] = useState(() => readPicks(recap.period))
  const extras = useExtras(recap)
  const root = useRef<HTMLDivElement>(null)
  const shareOpen = useRef(false)
  shareOpen.current = share !== null

  const topTheme = useGameTheme(recap.top, catalog, THEMES.brand)
  const secondTheme = useGameTheme(recap.games[1], catalog, THEMES.aurora)

  const moments = useMemo(() => {
    const chosen = picks.map((key) => extras.moments.find((moment) => moment.key === key)).filter((moment): moment is Moment => !!moment)
    return chosen.length ? chosen : autoMoments(extras.moments, recap)
  }, [picks, extras.moments, recap])

  const slides = useMemo<Slide[]>(() => {
    const ctx = { recap, playerName, extras, moments, topTheme }
    const list: (Slide | false)[] = recap.enough
      ? [
          { id: 'intro', theme: THEMES.brand, share: 'summary', render: (active) => <Intro {...ctx} active={active} /> },
          { id: 'time', theme: THEMES.ember, share: 'hours', render: (active) => <TimeSlide {...ctx} active={active} /> },
          recap.kind === 'year' && { id: 'months', theme: THEMES.aurora, share: 'hours', render: (active) => <MonthsSlide {...ctx} active={active} /> },
          !!recap.top && { id: 'top', theme: topTheme, share: 'top', render: (active) => <TopSlide {...ctx} active={active} /> },
          recap.games.length > 1 && { id: 'top5', theme: secondTheme, share: 'top5', render: (active) => <Top5Slide {...ctx} active={active} /> },
          recap.kind === 'year' && (recap.genres.length > 0 || recap.platforms.length > 1) && { id: 'worlds', theme: THEMES.aurora, share: 'summary', render: (active) => <WorldsSlide {...ctx} active={active} /> },
          recap.sessions > 0 && { id: 'habits', theme: THEMES.night, share: 'summary', render: (active) => <HabitsSlide {...ctx} active={active} /> },
          { id: 'records', theme: THEMES.gold, share: 'summary', render: (active) => <RecordsSlide {...ctx} active={active} /> },
          (moments.length > 0 || picking) && {
            id: 'moments',
            theme: topTheme,
            share: 'summary',
            render: (active) => <MomentsSlide {...ctx} active={active} all={extras.moments} picks={picks} picking={picking} onPick={setPicking} onToggle={togglePick} />,
          },
          { id: 'outro', theme: THEMES.brand, share: 'summary', render: (active) => <Outro {...ctx} active={active} onShare={setShare} /> },
        ]
      : [
          { id: 'intro', theme: THEMES.calm, share: 'summary', render: (active) => <Intro {...ctx} active={active} /> },
          { id: 'calm', theme: THEMES.calm, share: 'summary', render: (active) => <CalmSlide {...ctx} active={active} /> },
        ]
    return list.filter((slide): slide is Slide => !!slide)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recap, playerName, extras, moments, topTheme, secondTheme, picks, picking])

  function togglePick(key: string) {
    setPicks((current) => {
      const next = current.includes(key) ? current.filter((item) => item !== key) : [...current, key].slice(-8)
      localStorage.setItem(PICKS_KEY(recap.period), JSON.stringify(next))
      return next
    })
  }

  const count = slides.length
  const current = Math.min(index, count - 1)
  const slide = slides[current]

  const go = useCallback(
    (step: 1 | -1) => {
      setIndex((value) => {
        const next = Math.max(0, Math.min(count - 1, Math.min(value, count - 1) + step))
        if (next !== value) playSfx(step > 0 ? 'move' : 'back')
        return next
      })
      setDirection(step)
    },
    [count],
  )
  const jump = (target: number) => {
    setDirection(target >= current ? 1 : -1)
    setIndex(target)
  }

  // Clavier : capture, avant les raccourcis de l'application.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (shareOpen.current) return
      const target = event.target as HTMLElement | null
      const onButton = target?.tagName === 'BUTTON' && root.current?.contains(target)
      let handled = true
      if (event.key === 'Escape') onClose()
      else if (event.key === 'ArrowRight' || event.key === 'PageDown' || (event.key === ' ' && !onButton)) go(1)
      else if (event.key === 'ArrowLeft' || event.key === 'PageUp') go(-1)
      else if (event.key === 'Enter' && !onButton) go(1)
      else if (event.key === 'Tab' || onButton) handled = false
      else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') handled = true
      else handled = false
      if (handled) {
        event.preventDefault()
        event.stopImmediatePropagation()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [go, onClose])

  // Manette.
  useEffect(() => {
    storyPad.handle = (input) => {
      if (shareOpen.current) return false
      const buttons = [...(root.current?.querySelectorAll<HTMLButtonElement>('button:not([disabled])') ?? [])]
      const focused = buttons.indexOf(document.activeElement as HTMLButtonElement)
      switch (input) {
        case 'left':
        case 'lb':
          go(-1)
          break
        case 'right':
        case 'rb':
          go(1)
          break
        case 'up':
        case 'down': {
          if (buttons.length === 0) break
          const step = input === 'down' ? 1 : -1
          buttons[(focused + step + buttons.length) % buttons.length]?.focus()
          break
        }
        case 'south':
          if (focused >= 0) buttons[focused].click()
          else go(1)
          break
        case 'east':
          playSfx('back')
          onClose()
          break
        default:
          break
      }
      return true
    }
    return () => {
      storyPad.handle = null
    }
  }, [go, onClose])

  useEffect(() => {
    root.current?.querySelector<HTMLButtonElement>('.wst__next')?.focus({ preventScroll: true })
  }, [])

  const theme = slide.theme
  const style = { '--wa': theme.a, '--wb': theme.b, '--wx': theme.accent } as CSSProperties
  const colors: CardColors = recap.top ? { accent: topTheme.accent, glow: [topTheme.a, topTheme.b] } : DEFAULT_COLORS

  return createPortal(
    <div ref={root} className="wst" style={style} role="dialog" aria-modal="true" aria-label={`Gaming Wrapped ${recap.label}`}>
      <div className="wst__bg" aria-hidden="true">
        <span className="wst__blob wst__blob--a" />
        <span className="wst__blob wst__blob--b" />
        <span className="wst__blob wst__blob--c" />
        <span className="wst__grain" />
      </div>

      <header className="wst__top">
        <div className="wst__progress" role="tablist" aria-label="Écrans">
          {slides.map((item, position) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              tabIndex={-1}
              aria-selected={position === current}
              aria-label={`Écran ${position + 1} sur ${count}`}
              className={`wst__seg ${position < current ? 'is-done' : position === current ? 'is-current' : ''}`}
              onClick={() => jump(position)}
            />
          ))}
        </div>
        <div className="wst__bar">
          <span className="wst__brand">
            Gaming Wrapped · <strong>{recap.label}</strong>
            {recap.partial && <em className="wst__tag">En cours</em>}
          </span>
          <span className="wst__tools">
            {recap.enough && (
              <button type="button" className="wst__icon" onClick={() => setShare(slide.share)} aria-label="Partager cet écran" title="Partager">
                <ShareGlyph />
              </button>
            )}
            <button type="button" className="wst__icon" onClick={onClose} aria-label="Quitter la présentation" title="Quitter (Échap)">
              <CloseGlyph />
            </button>
          </span>
        </div>
      </header>

      <main className="wst__stage">
        <section key={slide.id} className={`wst__slide wst__slide--${slide.id} ${direction > 0 ? 'from-right' : 'from-left'}`} aria-live="polite">
          {slide.render(true)}
        </section>
      </main>

      <footer className="wst__nav">
        <button type="button" className="wst__arrow" onClick={() => go(-1)} disabled={current === 0} aria-label="Écran précédent">
          <ArrowGlyph flip />
        </button>
        <span className="wst__count">
          {current + 1} / {count}
        </span>
        {current < count - 1 ? (
          <button type="button" className="wst__arrow wst__next" onClick={() => go(1)} aria-label="Écran suivant">
            <ArrowGlyph />
          </button>
        ) : (
          <button type="button" className="wst__arrow wst__next is-end" onClick={onClose} aria-label="Terminer">
            <CloseGlyph />
          </button>
        )}
      </footer>

      {share && <WrappedShare recap={recap} initialKind={share} colors={colors} onClose={() => setShare(null)} />}
    </div>,
    // Dans `.shell` : thème et réglage des animations de l'application.
    document.querySelector('.shell') ?? document.body,
  )
}

/* ---------- Écrans ---------- */

type SlideProps = {
  recap: Recap
  playerName: string
  extras: Extras
  moments: Moment[]
  topTheme: Theme
  active: boolean
}

function Intro({ recap, playerName, active }: SlideProps) {
  const year = recap.kind === 'year'
  const label = year ? recap.period : monthName(recap.period)
  return (
    <div className="wintro">
      <p className="wkicker">{playerName ? `${playerName}, voici` : 'Voici'}</p>
      <h1 className="wintro__title" aria-label={label}>
        {[...label].map((letter, position) => (
          <span key={position} style={{ '--i': position } as CSSProperties}>
            {letter}
          </span>
        ))}
      </h1>
      <p className="wintro__lead">
        {recap.enough
          ? year
            ? 'Ton année de gaming, écran par écran.'
            : 'Ton mois de gaming en quelques chiffres.'
          : year
            ? 'Une année encore discrète côté jeu.'
            : 'Un mois plutôt calme côté jeu.'}
      </p>
      {recap.partial && <p className="wintro__note">Période en cours : bilan provisoire, mis à jour au fil de tes sessions.</p>}
      {active && <span className="wintro__hint">Appuie sur → ou A pour commencer</span>}
    </div>
  )
}

function TimeSlide({ recap, active }: SlideProps) {
  const time = bigTime(recap.totalMinutes)
  const delta = change(recap.totalMinutes, recap.previous?.minutes)
  const films = Math.floor(recap.totalMinutes / 120)
  return (
    <div className="wtime">
      <p className="wkicker">{recap.kind === 'year' ? `En ${recap.period}, tu as joué` : `En ${monthName(recap.period)}, tu as joué`}</p>
      <p className="wtime__big">
        <Count value={time.value} active={active} />
      </p>
      <p className="wtime__unit">{time.unit} de jeu</p>
      <ul className="wchips">
        <li>{plural(recap.activeDays, 'jour actif', 'jours actifs')} sur {recap.days}</li>
        <li>{plural(recap.games.length, 'jeu', 'jeux')}</li>
        {recap.sessions > 0 && <li>{plural(recap.sessions, 'session', 'sessions')}</li>}
        {recap.sessions > 0 && <li>{hoursText(recap.averageSession)} par session en moyenne</li>}
      </ul>
      {delta !== null && (
        <p className={`wdelta ${delta >= 0 ? 'is-up' : 'is-down'}`}>
          {delta >= 0 ? '▲' : '▼'} {Math.abs(delta)} % {recap.kind === 'year' ? `par rapport à ${recap.previous!.period}` : `par rapport à ${monthName(recap.previous!.period)}`}
        </p>
      )}
      {films >= 2 && <p className="wfun">De quoi regarder {formatNumber(films)} films de deux heures.</p>}
      {recap.offMinutes > 0 && (
        <p className="wnote">
          Dont {hoursText(recap.offMinutes)} rapportées par {recap.coverage.reported.map((platform) => PLATFORM_LABELS[platform]).join(', ') || 'les plateformes'} hors du Hub.
        </p>
      )}
    </div>
  )
}

function MonthsSlide({ recap, active }: SlideProps) {
  const best = recap.monthly.reduce((top, item) => (item.minutes > top.minutes ? item : top), recap.monthly[0])
  const bestIndex = recap.monthly.indexOf(best)
  return (
    <div className="wmonths">
      <p className="wkicker">Ton année, mois par mois</p>
      <h2 className="wtitle">
        {best.minutes > 0 ? (
          <>
            Ton mois le plus intense : <em>{monthName(best.period)}</em>
          </>
        ) : (
          'Ton année en jeu'
        )}
      </h2>
      {best.minutes > 0 && <p className="wsub">{hoursText(best.minutes)} de jeu</p>}
      <Bars
        className={`wbars--months ${active ? 'is-active' : ''}`}
        values={recap.monthly.map((item) => item.minutes)}
        labels={recap.monthly.map((item) => monthName(item.period).slice(0, 3))}
        tooltip={(value, position) => `${monthName(recap.monthly[position].period)} : ${hoursText(value)}`}
        highlight={best.minutes > 0 ? bestIndex : null}
        caption="Temps de jeu par mois"
      />
    </div>
  )
}

function TopSlide({ recap }: SlideProps) {
  const game = recap.top!
  return (
    <div className="wtop">
      <div className="wtop__art">
        <span className="wtop__rank" aria-hidden="true">
          1
        </span>
        <GameArt game={game} className="wtop__cover" />
      </div>
      <div className="wtop__text">
        <p className="wkicker">Ton jeu numéro 1</p>
        <h2 className="wtop__title">{game.title}</h2>
        <p className="wtop__time">{hoursText(game.minutes)}</p>
        <p className="wsub">
          {Math.round(game.share * 100)} % de ton temps de jeu {recap.kind === 'year' ? `en ${recap.period}` : 'ce mois-ci'}
        </p>
        <ul className="wchips">
          {game.sessions > 0 && <li>{plural(game.sessions, 'session', 'sessions')}</li>}
          {game.achievements > 0 && <li>{plural(game.achievements, 'succès débloqué', 'succès débloqués')}</li>}
          <li>{PLATFORM_LABELS[game.platform]}</li>
        </ul>
      </div>
    </div>
  )
}

function Top5Slide({ recap, active }: SlideProps) {
  const list = recap.games.slice(0, 5)
  const max = list[0]?.minutes || 1
  return (
    <div className="wtop5">
      <p className="wkicker">Ton Top {list.length}</p>
      <h2 className="wtitle">Les jeux qui ont rythmé {recap.kind === 'year' ? 'ton année' : 'ton mois'}</h2>
      <ol className={`wrank ${active ? 'is-active' : ''}`}>
        {list.map((game, position) => (
          <li key={game.id} style={{ '--i': position, '--w': `${Math.max(4, (game.minutes / max) * 100)}%` } as CSSProperties}>
            <span className="wrank__n">{position + 1}</span>
            <GameArt game={game} className="wrank__art" />
            <span className="wrank__body">
              <span className="wrank__title">{game.title}</span>
              <span className="wrank__track">
                <span className="wrank__fill" />
              </span>
            </span>
            <span className="wrank__time">
              {hoursText(game.minutes)}
              <small>{Math.round(game.share * 100)} %</small>
            </span>
          </li>
        ))}
      </ol>
    </div>
  )
}

function WorldsSlide({ recap }: SlideProps) {
  const total = recap.platforms.reduce((sum, item) => sum + item.minutes, 0) || 1
  return (
    <div className="wworlds">
      <p className="wkicker">Tes univers</p>
      {recap.genres.length > 0 && (
        <>
          <h2 className="wtitle">
            Ton genre de l’année : <em>{recap.genres[0].name}</em>
          </h2>
          <ul className="wchips wchips--big">
            {recap.genres.map((genre) => (
              <li key={genre.name}>
                {genre.name} · {hoursText(genre.minutes)}
              </li>
            ))}
          </ul>
        </>
      )}
      {recap.platforms.length > 1 && (
        <ul className="wsplit" aria-label="Temps de jeu par plateforme">
          {recap.platforms.map((item) => (
            <li key={item.platform} style={{ '--w': `${(item.minutes / total) * 100}%` } as CSSProperties} title={`${PLATFORM_LABELS[item.platform]} : ${hoursText(item.minutes)}`}>
              <span className="wsplit__label">{PLATFORM_LABELS[item.platform]}</span>
              <span className="wsplit__track">
                <span className="wsplit__fill" />
              </span>
              <span className="wsplit__value">{Math.round((item.minutes / total) * 100)} %</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function HabitsSlide({ recap, active }: SlideProps) {
  const mood = playerMood(recap.topHour, recap.weekendShare)
  return (
    <div className="whabits">
      <p className="wkicker">Tes habitudes de jeu</p>
      <h2 className="wtitle">
        Tu es un <em>{mood.title.toLowerCase()}</em>
      </h2>
      <p className="wsub">{mood.text}</p>
      <div className="whabits__grid">
        <div className="whabits__card">
          <span className="whabits__label">Heure favorite</span>
          <strong>{recap.topHour !== null ? hourRange(recap.topHour) : '—'}</strong>
          <Bars
            className={`wbars--hours ${active ? 'is-active' : ''}`}
            values={recap.hours}
            labels={recap.hours.map((_, hour) => (hour % 6 === 0 ? `${hour} h` : null))}
            tooltip={(value, hour) => `${hourRange(hour)} : ${hoursText(value)}`}
            highlight={recap.topHour}
            caption="Temps de jeu par heure"
          />
        </div>
        <div className="whabits__card">
          <span className="whabits__label">Jour favori</span>
          <strong>{recap.topWeekday !== null ? WEEKDAYS[recap.topWeekday] : '—'}</strong>
          <Bars
            className={`wbars--days ${active ? 'is-active' : ''}`}
            values={recap.weekdays}
            labels={WEEKDAYS.map((day) => day.slice(0, 3))}
            tooltip={(value, day) => `${WEEKDAYS[day]} : ${hoursText(value)}`}
            highlight={recap.topWeekday}
            caption="Temps de jeu par jour de la semaine"
          />
        </div>
      </div>
      <p className="wnote">D’après {plural(recap.sessions, 'session mesurée', 'sessions mesurées')} par le Hub.</p>
    </div>
  )
}

function RecordsSlide({ recap, extras, active }: SlideProps) {
  const { longest, bestDay, streak } = recap.records
  const items: { key: string; value: ReactNode; label: string; detail: string; record?: boolean }[] = []
  if (longest)
    items.push({ key: 'longest', value: hoursText(longest.minutes), label: 'Ta plus longue session', detail: `${longest.game}, le ${new Date(longest.at * 1000).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}`, record: longest.allTime })
  if (bestDay)
    items.push({ key: 'day', value: hoursText(bestDay.minutes), label: 'Ta plus grosse journée', detail: bestDay.date.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }), record: bestDay.allTime })
  if (streak) items.push({ key: 'streak', value: <Count value={streak.days} active={active} duration={900} />, label: 'Jours de jeu d’affilée', detail: `à partir du ${streak.from.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}` })
  if (recap.achievements > 0)
    items.push({ key: 'ach', value: <Count value={recap.achievements} active={active} duration={900} />, label: recap.achievements > 1 ? 'Succès débloqués' : 'Succès débloqué', detail: recap.progressed ? `dont ${recap.progressed.achievements} sur ${recap.progressed.title}` : 'sur tes plateformes' })
  if (extras.trophies.length > 0) items.push({ key: 'hub', value: <Count value={extras.trophies.length} active={active} duration={900} />, label: extras.trophies.length > 1 ? 'Trophées Gaming Hub' : 'Trophée Gaming Hub', detail: extras.trophies.slice(0, 2).map((trophy) => trophy.name).join(' · ') })
  return (
    <div className="wrecords">
      <p className="wkicker">Tes records et tes réussites</p>
      <h2 className="wtitle">{items.some((item) => item.record) ? 'Tu as battu tes propres records' : 'Tes plus beaux moments'}</h2>
      <ul className="wrecords__grid">
        {items.map((item, position) => (
          <li key={item.key} className={item.record ? 'is-record' : ''} style={{ '--i': position } as CSSProperties}>
            {item.record && <span className="wrecords__badge">Record personnel</span>}
            <strong>{item.value}</strong>
            <span className="wrecords__label">{item.label}</span>
            <span className="wrecords__detail">{item.detail}</span>
          </li>
        ))}
      </ul>
      {extras.trophies.length > 0 && (
        <div className="wrecords__medals" aria-label="Trophées obtenus">
          {extras.trophies.slice(0, 8).map((trophy) => (
            <span key={trophy.id} title={`${trophy.name} (${RARITY_LABEL[trophy.rarity]})`}>
              <Medal rarity={trophy.rarity} icon={trophy.icon} size="small" />
            </span>
          ))}
        </div>
      )}
      {(recap.discovered.length > 0 || recap.added.length > 0) && (
        <p className="wsub">
          {recap.discovered.length > 0 && <>Nouveaux jeux lancés : {recap.discovered.slice(0, 3).map((game) => game.title).join(', ')}{recap.discovered.length > 3 ? '…' : ''}. </>}
          {recap.added.length > 0 && <>{plural(recap.added.length, 'jeu ajouté', 'jeux ajoutés')} à ta bibliothèque.</>}
        </p>
      )}
    </div>
  )
}

function MomentsSlide({
  moments,
  active,
  all,
  picks,
  picking,
  onPick,
  onToggle,
}: SlideProps & { all: Moment[]; picks: string[]; picking: boolean; onPick: (value: boolean) => void; onToggle: (key: string) => void }) {
  const [featured, setFeatured] = useState(0)
  const hero = moments[Math.min(featured, moments.length - 1)]
  if (picking) {
    return (
      <div className="wmoments">
        <p className="wkicker">Tes moments forts</p>
        <h2 className="wtitle">Choisis tes moments préférés</h2>
        <p className="wsub">{picks.length ? `${picks.length} sélectionné${picks.length > 1 ? 's' : ''} (8 au plus)` : 'Sans choix, une sélection automatique est faite.'}</p>
        <div className="wpicker">
          {all.slice(0, 48).map((moment) => (
            <button key={moment.key} type="button" className={`wpicker__item ${picks.includes(moment.key) ? 'is-picked' : ''}`} aria-pressed={picks.includes(moment.key)} onClick={() => onToggle(moment.key)}>
              {moment.thumb ? <img src={toSrc(moment.thumb) ?? undefined} alt="" loading="lazy" /> : <span className="wpicker__none">{moment.kind === 'clip' ? 'Clip' : 'Capture'}</span>}
              <span className="wpicker__game">{moment.game}</span>
              {moment.kind === 'clip' && <span className="wpicker__kind">▶</span>}
            </button>
          ))}
        </div>
        <button type="button" className="wbutton" onClick={() => onPick(false)}>
          Terminé
        </button>
      </div>
    )
  }
  return (
    <div className="wmoments">
      <p className="wkicker">Tes moments forts</p>
      <div className="wmoments__layout">
        {hero && (
          <figure className="wmoments__hero">
            {hero.kind === 'clip' && active ? (
              <video key={hero.key} src={toSrc(hero.path) ?? undefined} poster={hero.thumb ? (toSrc(hero.thumb) ?? undefined) : undefined} muted autoPlay loop playsInline />
            ) : (
              <img src={toSrc(hero.kind === 'shot' ? hero.path : hero.thumb) ?? undefined} alt="" />
            )}
            <figcaption>
              {hero.game} · {new Date(hero.at * 1000).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}
            </figcaption>
          </figure>
        )}
        <div className="wmoments__side">
          <h2 className="wtitle">{moments.length > 1 ? `${moments.length} moments à revivre` : 'Un moment à revivre'}</h2>
          <div className="wmoments__thumbs">
            {moments.map((moment, position) => (
              <button key={moment.key} type="button" className={`wmoments__thumb ${position === featured ? 'is-current' : ''}`} onClick={() => setFeatured(position)} aria-label={`${moment.kind === 'clip' ? 'Clip' : 'Capture'} : ${moment.game}`}>
                {moment.thumb ? <img src={toSrc(moment.thumb) ?? undefined} alt="" loading="lazy" /> : <span>{moment.kind === 'clip' ? '▶' : '▣'}</span>}
              </button>
            ))}
          </div>
          <button type="button" className="wbutton wbutton--ghost" onClick={() => onPick(true)}>
            Choisir mes moments
          </button>
        </div>
      </div>
    </div>
  )
}

function Outro({ recap, active, onShare }: SlideProps & { onShare: (kind: CardKind) => void }) {
  const time = bigTime(recap.totalMinutes)
  const mood = playerMood(recap.topHour, recap.weekendShare)
  return (
    <div className="woutro">
      <p className="wkicker">{recap.kind === 'year' ? `Voici ton année ${recap.period}` : `Voici ton mois ${ofPeriod(recap.period)}`}</p>
      <div className="woutro__card">
        <div className="woutro__stats">
          <span>
            <strong>
              <Count value={time.value} active={active} duration={900} />
            </strong>
            {time.unit}
          </span>
          <span>
            <strong>{recap.activeDays}</strong>
            {recap.activeDays > 1 ? 'jours actifs' : 'jour actif'}
          </span>
          <span>
            <strong>{recap.games.length}</strong>
            {recap.games.length > 1 ? 'jeux' : 'jeu'}
          </span>
          <span>
            <strong>{mood.title}</strong>
            profil
          </span>
        </div>
        <ol className="woutro__top">
          {recap.games.slice(0, 5).map((game, position) => (
            <li key={game.id}>
              <GameArt game={game} className="woutro__art" />
              <span>
                {position + 1}. {game.title}
              </span>
              <small>{hoursText(game.minutes)}</small>
            </li>
          ))}
        </ol>
      </div>
      <div className="woutro__actions">
        <button type="button" className="wbutton" onClick={() => onShare('summary')}>
          <ShareGlyph /> Partager mon Wrapped
        </button>
        <button type="button" className="wbutton wbutton--ghost" onClick={() => onShare('hours')}>
          Carte « temps de jeu »
        </button>
        {recap.top && (
          <button type="button" className="wbutton wbutton--ghost" onClick={() => onShare('top')}>
            Carte « jeu n°1 »
          </button>
        )}
        {recap.games.length > 1 && (
          <button type="button" className="wbutton wbutton--ghost" onClick={() => onShare('top5')}>
            Carte « Top 5 »
          </button>
        )}
      </div>
    </div>
  )
}

/** Trop peu de données : ce qui est connu, et comment le Hub mesure. */
function CalmSlide({ recap }: SlideProps) {
  return (
    <div className="wcalm">
      <p className="wkicker">Pas encore assez de données</p>
      <h2 className="wtitle">{recap.totalMinutes > 0 ? `${hoursText(recap.totalMinutes)} de jeu mesurées pour l’instant` : 'Aucune session mesurée sur cette période'}</h2>
      <p className="wsub">
        Ton Wrapped se remplit tout seul : chaque partie lancée pendant que le Gaming Hub est ouvert est chronométrée, depuis le Hub comme depuis Steam ou un raccourci. Il faut au moins 30 minutes de jeu
        pour un vrai bilan.
      </p>
      {recap.games.length > 0 && (
        <ul className="wchips">
          {recap.games.slice(0, 4).map((game) => (
            <li key={game.id}>
              {game.title} · {hoursText(game.minutes)}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/* ---------- Pictogrammes ---------- */

const glyph = { width: '1em', height: '1em', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const
const ShareGlyph = () => (
  <svg {...glyph}>
    <path d="M12 3v12M7 8l5-5 5 5M5 14v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5" />
  </svg>
)
const CloseGlyph = () => (
  <svg {...glyph}>
    <path d="M6 6l12 12M18 6 6 18" />
  </svg>
)
const ArrowGlyph = ({ flip = false }: { flip?: boolean }) => (
  <svg {...glyph} style={flip ? { transform: 'scaleX(-1)' } : undefined}>
    <path d="M5 12h14M13 6l6 6-6 6" />
  </svg>
)
