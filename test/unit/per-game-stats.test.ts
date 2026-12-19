/**
 * "First Downs Per Game" was the season's total.
 *
 * Reported from Iowa at Tennessee, where the row read 243 against 252 —
 * a whole season of first downs, sitting among six rows that really were
 * per-game. 243 in 12 games is 20.3.
 *
 * ESPN publishes `firstDowns` as a total and sends no per-game value with
 * it. The reader asked for the per-game value and quietly fell back to
 * `displayValue` when none came, so the number changed meaning while the
 * label did not.
 *
 * The per-game figure ESPN does publish cannot be used: `firstDownsPerGame`
 * comes back as 2025.00 for Iowa and 2100.00 for Tennessee — the real
 * number times a hundred — ranked "Tied-1st" for both. It is computed from
 * `firstDowns` and `gamesPlayed` instead, which are in the same payload and
 * divide exactly.
 *
 * Every number below is verbatim from the live 2026 statistics endpoint for
 * Iowa (2294) and Tennessee (2633).
 */
import { check, report } from '../helpers/check'
import { normalizeSeasonStats, normalizeTeamProfile } from '../../src/lib/espn'

const stat = (name: string, displayValue: string, value: number, extra: object = {}) =>
  ({ name, displayValue, value, ...extra })

/** The shape the endpoint really sends: first downs in `miscellaneous`
 * with no per-game field at all, games played over in `general`. */
const team = (firstDowns: number, games: number, pointsPerGame: string) => ({
  requestedSeason: { year: 2026, type: 2 },
  results: {
    stats: {
      categories: [
        { name: 'general', stats: [stat('gamesPlayed', String(games), games)] },
        { name: 'scoring', stats: [stat('totalPointsPerGame', pointsPerGame, Number(pointsPerGame))] },
        {
          name: 'miscellaneous',
          stats: [
            stat('firstDowns', String(firstDowns), firstDowns),
            // ESPN's own per-game field, exactly as it arrives. Wrong by a
            // factor of a hundred, and must not be what the row reads.
            stat('firstDownsPerGame', (firstDowns * 100 / games).toFixed(2), (firstDowns * 100) / games),
          ],
        },
      ],
    },
  },
})

const IOWA = team(243, 12, '28.6')
const TENN = team(252, 12, '30.6')

const lines = normalizeSeasonStats(TENN as never, IOWA as never, 2026)
const firstDowns = lines.find((l) => l.label === 'First Downs Per Game')

// The reported row, stated as the numbers it should carry.
check('Iowa: 243 first downs in 12 games', firstDowns?.awayValue, '20.3')
check('Tennessee: 252 in 12', firstDowns?.homeValue, '21.0')
// The exact values that were on screen must not be.
check('neither side shows the season total', [firstDowns?.awayValue, firstDowns?.homeValue].includes('243'), false)
check("and ESPN's hundredfold per-game value is not used either",
  [firstDowns?.awayValue, firstDowns?.homeValue].some((v) => v?.startsWith('20') === false && Number(v) > 100), false)

// The rows that always were per-game are untouched.
check('a genuine per-game row is unchanged', lines.find((l) => l.label === 'Points Per Game')?.awayValue, '28.6')

// A team with no games played yet divides by nothing: the row drops out
// rather than showing NaN, Infinity, or a total wearing a per-game label.
const unplayed = normalizeSeasonStats(team(0, 0, '0.0') as never, IOWA as never, 2026)
check('no games played, no row', unplayed.some((l) => l.label === 'First Downs Per Game'), false)

// The same rows feed a team's own page, which also shows a national rank.
const profile = normalizeTeamProfile(IOWA as never, 2026, new Map([['firstDowns', '70th']]))
const row = profile.find((r) => r.label === 'First Downs Per Game')
check('the team page shows the per-game figure too', row?.value, '20.3')
check('with the rank ESPN publishes for it', row?.rank, '70th')

report()
