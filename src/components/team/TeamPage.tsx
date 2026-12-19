import './TeamPage.css'
import type { Game, Team, TeamProfileSection } from '../../types/game'
import type { TeamProfileStat } from '../../lib/espn'
import { TeamLogo } from '../shared/TeamLogo'
import { useTeamPage } from '../../hooks/useTeamPage'
import { useSpoilerSafeGames } from '../../hooks/useSpoilerSafeGames'
import { useSettings } from '../../context/SettingsContext'
import { formatDayChip, formatKickoffTime } from '../../lib/timezone'
import { LoadingState } from '../shared/StatusStates'
import { PlayerCategory } from '../scoreboard/GameStats'
import { useSeasonPlayerStats } from '../../hooks/useSeasonPlayerStats'
import { useSeasonDefense } from '../../hooks/useSeasonDefense'
import { LockIcon } from '../shared/icons'
import { hidesTeamSeason } from '../../lib/spoilers'
import { useMemo, useState } from 'react'

const SECTION_LABEL: Record<TeamProfileSection, string> = {
  offense: 'Offense',
  defense: 'Defense',
  turnovers: 'Turnovers',
  discipline: 'Penalties & Possession',
}

function StatRows({ stats }: { stats: TeamProfileStat[] }) {
  // Reserve the rank column for every row as soon as any row has a rank,
  // so a rankless row (the derived per-play ones) keeps its value in the
  // same column as the rest instead of sliding right into the rank slot.
  // When nothing is ranked at all — an FCS team — the column is dropped
  // entirely rather than leaving dead space down the whole panel.
  const showRankColumn = stats.some((stat) => stat.rank)
  let lastSection: TeamProfileSection | undefined
  return (
    <>
      {stats.map((stat) => {
        const showHeader = stat.section !== lastSection
        lastSection = stat.section
        return (
          <div key={stat.label}>
            {showHeader && <div className="team-page__section-label">{SECTION_LABEL[stat.section]}</div>}
            <div className="team-page__stat-row">
              <span className="team-page__stat-label">{stat.label}</span>
              <span className="team-page__stat-value ticker">{stat.value}</span>
              {/* Rank only when ESPN actually sends one — a missing rank
                  shows nothing rather than a placeholder that reads as data.
                  The cell itself still holds its place so the values line up. */}
              {showRankColumn && <span className="team-page__stat-rank ticker">{stat.rank ?? ''}</span>}
            </div>
          </div>
        )
      })}
    </>
  )
}

/** One row of the team's schedule, rendered from the sanitized view. A
 * schedule is a list of finals, which is the most direct way a spoiler
 * could leak into a new surface — so a protected team's past results stay
 * hidden here exactly as they are on Slate and Scoreboard. */
function ScheduleRow({
  game,
  teamId,
  zoneId,
  isProtected,
  hasResult,
  recordFor,
  onSelect,
}: {
  game: Game
  teamId: string
  zoneId: string
  isProtected: boolean
  /** Whether this game has actually been played, read from the unsanitized
   * game. Sanitizing forces the state back to "pre", so the row otherwise
   * cannot tell a hidden result from a fixture and prints a kickoff time
   * for a game that finished weeks ago. Saying a game has been played gives
   * away no score — the date already says that much. */
  hasResult: boolean
  /** The opponent's record now. Already spoiler-checked by the caller, so
   * a protected opponent returns nothing. */
  recordFor: (teamId: string) => string | undefined
  onSelect?: () => void
}) {
  const isHome = game.home.id === teamId
  const opponent = isHome ? game.away : game.home
  const teamScore = isHome ? game.homeScore : game.awayScore
  const oppScore = isHome ? game.awayScore : game.homeScore

  const decided = game.state === 'post' && teamScore !== undefined && oppScore !== undefined
  const result = decided ? (teamScore > oppScore ? 'W' : teamScore < oppScore ? 'L' : 'T') : undefined

  return (
    <button type="button" className="team-page__game" onClick={onSelect} disabled={!onSelect}>
      <span className="team-page__game-date ticker">{formatDayChip(game.startDate, zoneId)}</span>
      <span className="team-page__game-side">{isHome ? 'vs' : '@'}</span>
      <TeamLogo team={opponent} size={22} rank={opponent.rank} />
      <span className="team-page__game-opponent">{opponent.shortName}</span>
      {/* The opponent's record NOW, on every row — never the one ESPN puts
          on the row, which is their record *as of that game* and reads as
          a current record while being months out of date. A schedule is
          read to see who a team still has to play and how good those teams
          are, and "Georgia 6-0" beside a game in October answers neither.

          Withheld on a protected row: a record counts the games already
          played, so showing one gives away the result the rest of the row
          is hiding. */}
      {!isProtected && recordFor(opponent.id) && (
        <span className="team-page__game-record ticker">{recordFor(opponent.id)}</span>
      )}
      <span className={`team-page__game-outcome ticker${result ? ` team-page__game-outcome--${result.toLowerCase()}` : ''}`}>
        {result ? (
          <>
            <span className="team-page__result">{result}</span> {teamScore}–{oppScore}
          </>
        ) : game.state === 'in' ? (
          'LIVE'
        ) : isProtected && hasResult ? (
          // Played, but held back. A lock says so; a kickoff time would
          // claim the game is still to come.
          <LockIcon size={13} />
        ) : game.state === 'post' ? (
          // Played, but the payload carried no score to show. A kickoff
          // time here would be a straight lie — it reads as a fixture still
          // to come, which is how a 3-0 team's first three games came to be
          // listed as upcoming.
          'FINAL'
        ) : (
          game.timeTBD ? 'TBD' : formatKickoffTime(game.startDate, zoneId)
        )}
      </span>
    </button>
  )
}

interface TeamPageProps {
  team: Team
  /** Season the page shows — taken from the game it was opened from, so an
   * in-progress season isn't silently swapped for a completed one (this
   * endpoint does that when the year isn't forced). */
  year: number
  onBack: () => void
  /** Opens one of the schedule's games on top of this page. Takes the game
   * itself, not its id: a fixture in November is nowhere in the day the
   * scoreboard happens to be showing, so there would be nothing for an id
   * to resolve against. */
  onSelectGame?: (game: Game) => void
}

export function TeamPage({ team, year, onBack, onSelectGame }: TeamPageProps) {
  const { settings } = useSettings()
  const { stats, schedule, statsLoading, scheduleLoading, statsError, scheduleError, rankSource, ranksApply, record, recordFieldsSeen, currentRecords } =
    useTeamPage(team.id, year)
  // Defensive ranks come from the site payload and always resolve, so "any
  // rank at all" would never flag an empty offense column. The core source
  // is what fills the non-defensive rows, so that's what this reports on.
  const coreBackedRows = stats.filter((s) => s.section !== 'defense')
  // Withheld on purpose for an FCS team, so nothing to report there.
  const missingCoreRanks = ranksApply && coreBackedRows.length > 0 && !coreBackedRows.some((s) => s.rank)
  const safeSchedule = useSpoilerSafeGames(schedule)
  // One reveal for the whole schedule rather than a gate per row.
  //
  // A protected team's every game is protected, so the sanitized view left
  // this page with no results at all — a 3-0 team's season read as four
  // upcoming kickoff times. Hiding them row by row is also the wrong shape
  // for this screen: a team's schedule is a list of results, and you come
  // here on purpose to read them.
  //
  // Not persisted, for the same reason SpoilerGate isn't: leaving the page
  // and coming back hides them again.
  const [resultsRevealed, setResultsRevealed] = useState(false)
  // Only a played game has anything to hide. A protected fixture in
  // November would otherwise put a reveal button on a page with no results
  // behind it.
  const hidesResults = safeSchedule.some((entry) => entry.isProtected && entry.rawGame.state !== 'pre')
  const showResults = resultsRevealed || !hidesResults
  /**
   * This team's record NOW — never the one carried in on the team object.
   *
   * A team opened from a past game arrives with that game's record on it:
   * tapping Texas A&M from their September loss to LSU gave a page headed
   * "2-2", their record that day, while the same team on LSU's schedule
   * two rows up read 4-7. A team page is a page about a team, not about
   * the game you happened to arrive from, so the record on it is always
   * today's.
   *
   * The standings map first, which is the same source every schedule row
   * below uses, so the header and the rows cannot disagree. The page's own
   * schedule response is the backup; both are current. `team.record` is
   * not a fallback at all — when neither current source has an answer the
   * header shows nothing, because a stale record that reads as a current
   * one is worse than no record.
   *
   * Spoiler-gated on the team's own protection, not only on `showResults`.
   * The standings map is the raw current record for every team and knows
   * nothing about protection — reading it here without this check put a
   * protected team's 8-0 in the header of a page whose results are hidden,
   * which is the leak `recordFor` below exists to prevent on the rows. A
   * record counts the games already played, so it gives them away.
   *
   * `resultsRevealed` rather than `showResults` for the protected case:
   * `showResults` is also true for a protected team whose schedule has no
   * played games on it to hide, and their record is still a spoiler.
   */
  const headerRecord =
    showResults && (resultsRevealed || !hidesTeamSeason(team.id, settings.spoilers))
      ? (currentRecords.get(team.id)?.overall ?? record)
      : undefined

  /**
   * The opponent's record now, for every row.
   *
   * Guarded on the opponent's *own* protection rather than on this page's
   * reveal. The row-level guard covers a protected team's played games,
   * because those are what make the page hide its results — but a future
   * game against a protected opponent, on an unprotected team's page,
   * hides nothing, and this is the only thing standing between that and a
   * leak.
   */
  const recordFor = (teamId: string): string | undefined =>
    hidesTeamSeason(teamId, settings.spoilers) ? undefined : currentRecords.get(teamId)?.overall

  // Defence is not in the season stats response — see seasonDefenseRows. It
  // is added up from the other side of this team's own box scores, which
  // means fetching them, which the player totals below need anyway.
  const { rows: defenseRows } = useSeasonDefense(team.id, year)
  // Offence, then defence, then turnovers — the order the section headers
  // assume, since they are drawn wherever the section changes.
  const seasonRows = useMemo(
    () => [
      ...stats.filter((s) => s.section === 'offense'),
      ...defenseRows,
      ...stats.filter((s) => s.section !== 'offense' && s.section !== 'defense'),
    ],
    [stats, defenseRows],
  )

  return (
    <div className="team-page">
      <div className="team-page__bar">
        <button type="button" className="team-page__back" onClick={onBack}>
          ‹ Back
        </button>
      </div>

      <div className="team-page__header">
        <TeamLogo team={team} size={56} rank={team.rank} />
        <div className="team-page__identity">
          <h2 className="team-page__name">{team.name}</h2>
          {/* The record this page fetched for itself, ahead of the one
              carried by whatever opened the page: a team reached from a
              game in October carries its record *as of that game*, so
              Nebraska opened from their Indiana game read 5-1 in November.

              Withheld while the schedule below is, and for the same
              reason — a record counts the games already played, so printing
              8-1 above a list of locked results gives them away. The one
              reveal covers both. */}
          {headerRecord && <span className="team-page__record ticker">{headerRecord}</span>}
        </div>
      </div>

      <section className="team-page__section">
        <div className="team-page__title-row">
          <h3 className="team-page__title">{year} Schedule</h3>
          {hidesResults && !resultsRevealed && (
            <button type="button" className="team-page__reveal" onClick={() => setResultsRevealed(true)}>
              <LockIcon size={12} />
              Show results
            </button>
          )}
        </div>
        {scheduleLoading && <LoadingState label="Loading schedule…" />}
        {/* Only when the schedule came back with no readable record on any
            opponent: then it names what ESPN did send, so a missing column
            reports itself instead of being guessed at — the same thing the
            standings screen does with its stats. */}
        {recordFieldsSeen && (
          <p className="team-page__hint team-page__hint--records">
            No opponent records in ESPN&rsquo;s response. It sent: {recordFieldsSeen}.
          </p>
        )}
        {!scheduleLoading && safeSchedule.length === 0 && (
          <p className="team-page__hint">{scheduleError ? 'Couldn’t load the schedule.' : 'No schedule posted yet.'}</p>
        )}
        <div className="team-page__games">
          {safeSchedule.map(({ game, rawGame, isProtected }) => (
            <ScheduleRow
              key={game.id}
              // Once revealed, the real game — that is the whole point of
              // the reveal, and the sanitized copy has no result in it.
              game={showResults ? rawGame : game}
              teamId={team.id}
              zoneId={settings.timezoneId}
              isProtected={isProtected && !showResults}
              hasResult={rawGame.state !== 'pre'}
              recordFor={recordFor}
              // The raw game, so the panel it opens in sanitizes it the
              // same way it does one opened from the grid — passing the
              // already-sanitized view would strip the score for good.
              onSelect={onSelectGame ? () => onSelectGame(rawGame) : undefined}
            />
          ))}
        </div>
      </section>
      <SeasonPlayerStatsSection team={team} year={year} schedule={schedule} />

      <section className="team-page__section">
        <h3 className="team-page__title">{year} Season Stats</h3>
        {statsLoading && <LoadingState label="Loading season stats…" />}
        {!statsLoading && seasonRows.length === 0 && (
          <p className="team-page__hint">{statsError ? 'Couldn’t load season stats.' : `No ${year} season stats posted yet.`}</p>
        )}
        {seasonRows.length > 0 && <StatRows stats={seasonRows} />}
        {/* Only when the rank column is entirely empty: say what the rank
            source actually returned instead of leaving it a mystery. */}
        {missingCoreRanks && <p className="team-page__hint">Rank source: {rankSource}</p>}
      </section>

    </div>
  )
}

/**
 * Every player's season line for this team, added up from its own games.
 *
 * ESPN publishes no per-team source for these, and the one endpoint with the
 * right shape cannot be narrowed to a team. But the numbers are already in
 * reach: every game summary carries both teams' per-player lines, the
 * schedule above says which games have been played, and those summaries are
 * cached under the same key the expanded game view uses. So this is one
 * request per game played, most of them already in hand — and each one
 * fetched here makes opening that game instant later.
 *
 * No longer behind a button. The button was there because a team deep into
 * a season is a dozen requests — but the Defense rows above are built from
 * those same summaries, under those same keys, and they fetch on open. By
 * the time the button was on screen its requests had already been made, so
 * it gated nothing and only stood between the page and its own data.
 */
function SeasonPlayerStatsSection({ team, year, schedule }: { team: Team; year: number; schedule: Game[] }) {
  const { categories, isLoading, isError, gamesCounted, gamesAvailable } = useSeasonPlayerStats(
    team.id,
    team.abbreviation,
    schedule,
  )

  return (
    <section className="team-page__section">
      <h3 className="team-page__title">{year} Player Stats</h3>
      {gamesAvailable === 0 && <p className="team-page__hint">No games played yet.</p>}
      {isLoading && <LoadingState label="Reading this season&rsquo;s box scores…" />}
      {isError && <p className="team-page__hint">Couldn&rsquo;t load the box scores.</p>}
      {gamesAvailable > 0 && !isLoading && !isError && categories.length === 0 && (
        <p className="team-page__hint">No {year} player stats posted for this team yet.</p>
      )}
      {categories.map((category) => (
        <PlayerCategory key={category.name} category={category} />
      ))}
      {categories.length > 0 && (
        <p className="team-page__hint">
          Totals from {gamesCounted} of {gamesAvailable} game{gamesAvailable === 1 ? '' : 's'}. Yards per game is
          worked out from those totals; percentages and ratings are left out, since they can&rsquo;t be recovered by
          adding up per-game figures.
        </p>
      )}
    </section>
  )
}
