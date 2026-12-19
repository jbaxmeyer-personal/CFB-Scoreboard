/**
 * The same stats on a game whether it has kicked off or not.
 *
 * Reported side by side: the expanded view of a live or finished game
 * shows 3rd Down %, Penalties, Penalty Yards and Time of Possession, and
 * the season comparison shown before kickoff showed none of them; the
 * season comparison shows First Downs and the live game did not.
 *
 * Every number below is verbatim from the live 2026 endpoints for Iowa
 * (2294) and Tennessee (2633), and from a real CFB box score.
 */
import { check, report } from '../helpers/check'
import { normalizeBoxScore, normalizeSeasonStats } from '../../src/lib/espn'
import type { EspnSummaryResponse } from '../../src/types/espn'

// --- Before kickoff: the season comparison -------------------------------

const stat = (name: string, displayValue: string, value: number) => ({ name, displayValue, value })

/** The shape the statistics endpoint really sends: totals, no per-game
 * field on any of them, games played off in `general`. */
const team = (v: {
  games: number
  firstDowns: number
  thirdDownEff: string
  penalties: number
  penaltyYards: number
  possessionSeconds: number
}) => ({
  requestedSeason: { year: 2026, type: 2 },
  results: {
    stats: {
      categories: [
        { name: 'general', stats: [stat('gamesPlayed', String(v.games), v.games)] },
        {
          name: 'miscellaneous',
          stats: [
            stat('firstDowns', String(v.firstDowns), v.firstDowns),
            stat('thirdDownEff', v.thirdDownEff, 0),
            stat('thirdDownConvPct', '43.40', 43.4),
            stat('totalPenalties', String(v.penalties), v.penalties),
            stat('totalPenaltyYards', String(v.penaltyYards), v.penaltyYards),
            stat('possessionTimeSeconds', String(v.possessionSeconds), v.possessionSeconds),
            // ESPN's season red-zone fields, exactly as they arrive for
            // every team checked. Nothing may be built on these.
            stat('redzoneScoringPct', '0.00', 0),
            stat('redzoneEfficiencyPct', '0.00', 0),
          ],
        },
      ],
    },
  },
})

const IOWA = team({ games: 12, firstDowns: 243, thirdDownEff: '69-159', penalties: 62, penaltyYards: 508, possessionSeconds: 22050 })
const TENN = team({ games: 12, firstDowns: 252, thirdDownEff: '61-173', penalties: 89, penaltyYards: 738, possessionSeconds: 22892 })

const season = normalizeSeasonStats(TENN as never, IOWA as never, 2026)
const seasonRow = (label: string) => season.find((l) => l.label === label)

// 62 penalties in 12 games is 5.2; 89 is 7.4.
check('penalties per game are there now', [seasonRow('Penalties Per Game')?.awayValue, seasonRow('Penalties Per Game')?.homeValue], ['5.2', '7.4'])
check('and fewer is better', seasonRow('Penalties Per Game')?.invert, true)
check('penalty yards too', [seasonRow('Penalty Yards Per Game')?.awayValue, seasonRow('Penalty Yards Per Game')?.homeValue], ['42.3', '61.5'])

// 22050 seconds over 12 games is 30:37.5, which rounds to 30:38.
const top = seasonRow('Time of Possession Per Game')
check('time of possession, as a clock rather than a decimal', [top?.awayValue, top?.homeValue], ['30:38', '31:48'])

// The converted-of-attempted pair, not the percentage: "43.40%" cannot be
// parsed by the comparison bar, and "69-159" is read as a rate.
const third = seasonRow('3rd Down %')
check('third downs, in the form the bar can compare', [third?.awayValue, third?.homeValue], ['69-159', '61-173'])
check('not the percentage, which would lose the bar', third?.awayValue.includes('%'), false)

// Red zone cannot be shown: ESPN sends 0.00 for every team.
check('no red zone row, rather than a row of zeroes', seasonRow('Red Zone %'), undefined)

// --- After kickoff: the game's own box score -----------------------------

const HOME = { id: '2633', abbreviation: 'TENN', name: 'Tennessee' }
const AWAY = { id: '238', abbreviation: 'VAN', name: 'Vanderbilt' }
const boxTeam = (id: string, abbr: string, firstDowns: string) => ({
  team: { id, abbreviation: abbr, displayName: abbr },
  statistics: [
    { name: 'firstDowns', displayValue: firstDowns },
    { name: 'thirdDownEff', displayValue: '8-18' },
    { name: 'totalYards', displayValue: '396' },
    { name: 'turnovers', displayValue: '1' },
    { name: 'possessionTime', displayValue: '39:08' },
  ],
})
const box = normalizeBoxScore(
  { boxscore: { teams: [boxTeam(HOME.id, 'TENN', '22'), boxTeam(AWAY.id, 'VAN', '13')] } } as unknown as EspnSummaryResponse,
  HOME,
  AWAY,
).teamStats

const labels = box.map((r) => r.label)
const firstDowns = box.find((r) => r.label === 'First Downs')
check('the live game shows first downs now', [firstDowns?.awayValue, firstDowns?.homeValue], ['13', '22'])
// Where the report asked for it: directly under 3rd Down %.
check('right after third downs', labels[labels.indexOf('3rd Down %') + 1], 'First Downs')
// More is better here, unlike penalties.
check('and more is better on it', firstDowns?.invert, undefined)

report()
