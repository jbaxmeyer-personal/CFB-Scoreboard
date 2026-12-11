import { Fragment, useMemo, useState } from 'react'
import './ScoreboardOverview.css'
import './ScoreboardWeeks.css'
import { useScoreboardDays } from '../../hooks/useScoreboardDays'
import { useGamesByDay } from '../../hooks/useGamesByDay'
import { useSpoilerSafeGames, type SafeGameEntry } from '../../hooks/useSpoilerSafeGames'
import { useSettings } from '../../context/SettingsContext'
import { useViewState } from '../../context/ViewStateContext'
import { GameCard } from './GameCard'
import { GameDetailPanel } from '../shared/GameDetailPanel'
import { WeekTabs } from './WeekTabs'
import { LoadingState, ErrorState, EmptyState } from '../shared/StatusStates'
import { AppHeader } from '../shared/AppHeader'
import { FilterBar } from '../shared/FilterBar'
import { useFilteredGames } from '../../hooks/useFilteredGames'
import { weekDateKeys, weekForDate } from '../../lib/seasonCalendar'
import { formatDayHeading } from '../../lib/timezone'
import { DateTime } from 'luxon'
import { resolveZone } from '../../lib/timezone'

/**
 * Scoreboard, navigated by week.
 *
 * College football is organised in weeks and talked about in weeks, and
 * ESPN's calendar says so: the one thing it reliably carries is fifteen
 * regular-season weeks with their spans. A week is a known, bounded range,
 * so its days are simply enumerated and fetched — there is no window to
 * grow, no scroll position to anchor, and no edge to detect.
 *
 * Inside a week the days are sections rather than another row of pills: a
 * week has three or four days with games in it, and showing them stacked
 * means the whole week is one scroll instead of three taps.
 */
/** ESPN's own labels for the two postseason weeks. Matched loosely, since
 * they are the feed's words rather than ours — anything else (a regular
 * season week) keeps every game in its range. */
function isPlayoffWeek(label: string): boolean {
  return /^\s*cfp\s*$|college football playoff/i.test(label)
}

function isBowlsWeek(label: string): boolean {
  return /^\s*bowls?\s*$/i.test(label)
}

export function ScoreboardWeeks() {
  const { settings, isFavoriteTeam } = useSettings()
  const {
    expandedGameId,
    setExpandedGameId,
    toggleExpandedGame,
    scoreboardWeekStart: chosenWeekStart,
    setScoreboardWeekStart: setChosenWeekStart,
  } = useViewState()

  const todayKey = useMemo(
    () => DateTime.now().setZone(resolveZone(settings.timezoneId)).toFormat('yyyy-MM-dd'),
    [settings.timezoneId],
  )

  // The calendar arrives on any day's payload, so the first pass fetches the
  // default window purely to learn the weeks; every pass after that fetches
  // exactly one week. The overlap is served from cache.
  const [weeks, setWeeks] = useState<ReturnType<typeof weekForDate>[]>([])
  const activeWeek = useMemo(() => {
    const list = weeks.filter(Boolean) as NonNullable<ReturnType<typeof weekForDate>>[]
    if (list.length === 0) return undefined
    return list.find((w) => w.start === chosenWeekStart) ?? weekForDate(list, todayKey) ?? list[0]
  }, [weeks, chosenWeekStart, todayKey])

  const explicitDays = activeWeek ? weekDateKeys(activeWeek) : undefined
  const { games: allGames, season, isLoading, isError, refetch } = useScoreboardDays(
    null,
    settings.timezoneId,
    explicitDays,
  )

  // Learned once, from whichever response came back first.
  if (season.weeks.length > 0 && weeks.length !== season.weeks.length) setWeeks(season.weeks)

  const { games, filtersActive, filterSummary } = useFilteredGames(allGames)
  const grouped = useGamesByDay(games, settings.timezoneId)

  // Only the days of this week, and only those with games — a week with no
  // Wednesday game shouldn't carry an empty Wednesday heading.
  const daysInWeek = useMemo(() => {
    if (!activeWeek) return []
    const inWeek = grouped.filter((d) => d.dateKey >= activeWeek.start && d.dateKey <= activeWeek.end)
    // Bowls and CFP cannot be told apart by date: ESPN's own calendar runs
    // "Bowls" from 13 December to 28 January and "CFP" from the 18th to
    // the same day, so the ranges overlap almost entirely. Every playoff
    // game is inside the Bowls range and every late bowl is inside the CFP
    // range, which is why each tab was showing the other's games. What
    // separates them is what the game IS, so that is what is used.
    const belongs = (game: { playoffRound?: unknown }): boolean => {
      if (isPlayoffWeek(activeWeek.label)) return game.playoffRound !== undefined
      if (isBowlsWeek(activeWeek.label)) return game.playoffRound === undefined
      return true
    }
    return inWeek
      .map((d) => ({ ...d, games: d.games.filter(belongs) }))
      .filter((d) => d.games.length > 0)
  }, [grouped, activeWeek])

  const everyGame = useMemo(() => daysInWeek.flatMap((d) => d.games), [daysInWeek])
  const safeGames = useSpoilerSafeGames(everyGame)

  const byDay = useMemo(() => {
    const lookup = new Map(safeGames.map((e) => [e.game.id, e]))
    const isFavoriteGame = (entry: SafeGameEntry) =>
      isFavoriteTeam(entry.game.home.id) || isFavoriteTeam(entry.game.away.id)
    return daysInWeek.map((day) => ({
      dateKey: day.dateKey,
      // Favourites first within the day, kickoff order within each group —
      // the same rule the day view uses, applied per section.
      entries: day.games
        .flatMap((g) => lookup.get(g.id) ?? [])
        .sort((a, b) => Number(isFavoriteGame(b)) - Number(isFavoriteGame(a))),
    }))
    // isFavoriteTeam closes over the settings, so the list is what to watch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [daysInWeek, safeGames, settings.favoriteTeamIds])

  const nothingThisWeek = !isLoading && !isError && byDay.every((d) => d.entries.length === 0)

  // The controls stay put while a week loads. Putting them behind the
  // loading state meant tapping an unfetched week took the pills off the
  // screen and put them back — which flashed, and returned the strip to
  // scroll position zero with no sign of where you had been. Only the games
  // below them are actually waiting on anything.
  const knownWeeks = weeks.filter(Boolean) as NonNullable<ReturnType<typeof weekForDate>>[]

  return (
    <div className="scoreboard-overview">
      <AppHeader section="Scoreboard" showDelayBadge />

      {!isError && <FilterBar />}

      {!isError && knownWeeks.length > 0 && (
        <WeekTabs weeks={knownWeeks} activeWeekStart={activeWeek?.start} onSelect={setChosenWeekStart} />
      )}

      {isLoading && <LoadingState label="Loading that week…" />}
      {isError && <ErrorState onRetry={refetch} />}

      {nothingThisWeek && <EmptyState message={filtersActive ? `No games match ${filterSummary}.` : undefined} />}

      {!isLoading && !isError &&
        byDay.map(({ dateKey, entries }) => {
          if (entries.length === 0) return null
          const [weekday, date] = formatDayHeading(dateKey)
          return (
            <section key={dateKey} className="scoreboard-week__day">
              <h2 className="scoreboard-week__heading">
                <span className="scoreboard-week__weekday">{weekday}</span>
                <span className="scoreboard-week__date">{date}</span>
              </h2>
              <div className="scoreboard-overview__grid">
                {chunkIntoRows(entries, 2).map((row) => (
                  <Fragment key={row[0].game.id}>
                    {row.map(({ game, isProtected }) => (
                      <GameCard
                        key={game.id}
                        game={game}
                        isProtected={isProtected}
                        isSelected={expandedGameId === game.id}
                        onToggle={() => toggleExpandedGame(game.id)}
                        zoneId={settings.timezoneId}
                      />
                    ))}
                  </Fragment>
                ))}
              </div>
            </section>
          )
        })}

      {/* Rendered here so it can see this screen's live entries, but it
          paints into the shell's detail layer over the top of the list —
          it is no longer part of the card grid. */}
      <GameDetailPanel
        entries={safeGames}
        expandedGameId={expandedGameId}
        onClose={() => setExpandedGameId(null)}
        zoneId={settings.timezoneId}
      />
    </div>
  )
}

function chunkIntoRows<T>(items: T[], perRow: number): T[][] {
  const rows: T[][] = []
  for (let i = 0; i < items.length; i += perRow) rows.push(items.slice(i, i + perRow))
  return rows
}
