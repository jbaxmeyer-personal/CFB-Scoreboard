/**
 * A team's page lost its season the day the postseason began.
 *
 * ESPN's team-schedule endpoint, asked without a `seasontype`, serves
 * whichever season type is current. From bowl week onwards that is the
 * postseason, so Notre Dame's page showed a single row — their quarterfinal
 * — and, because the player-stat totals are added up from the box scores of
 * the games in that schedule, "No games played yet." under a 12-game season.
 *
 * The fault runs the other way the rest of the year: bowl and playoff games
 * are never in the regular-season payload, so a finished season's page left
 * them out entirely.
 *
 * These checks drive the real fetch against a stubbed `fetch`, because the
 * bug was in which URLs were asked for. A test over the merge alone would
 * have passed throughout.
 */
import { check, report } from '../helpers/check'
import { fetchTeamSchedule, mergeTeamSchedules, normalizeTeamSchedule } from '../../src/lib/espn'
import type { EspnEvent, EspnTeamScheduleResponse } from '../../src/types/espn'

function event(id: string, date: string, name: string): EspnEvent {
  return {
    id,
    date,
    name,
    shortName: name,
    status: { type: { state: 'post', completed: true, description: 'Final', detail: 'Final' } },
    competitions: [
      {
        id,
        date,
        competitors: [
          { id: '87', homeAway: 'home', team: { id: '87', abbreviation: 'ND', displayName: 'Notre Dame' } },
          { id: '99', homeAway: 'away', team: { id: '99', abbreviation: 'OPP', displayName: 'Opponent' } },
        ],
      },
    ],
  } as unknown as EspnEvent
}

// Twelve regular-season games, and the one playoff game that ESPN files
// under the postseason. The real payloads for Notre Dame, in miniature.
const REGULAR: EspnTeamScheduleResponse = {
  team: { id: '87', abbreviation: 'ND' } as EspnTeamScheduleResponse['team'],
  requestedSeason: { year: 2026, type: 2 },
  events: [event('1', '2026-09-06T23:30Z', 'Wisconsin at Notre Dame'), event('2', '2026-09-12T19:30Z', 'Rice at Notre Dame')],
}
const POST: EspnTeamScheduleResponse = {
  team: { id: '87', abbreviation: 'ND' } as EspnTeamScheduleResponse['team'],
  requestedSeason: { year: 2026, type: 3 },
  events: [event('9', '2027-01-01T17:00Z', 'Cotton Bowl')],
}

const requested: string[] = []
function stubFetch(responses: Record<number, EspnTeamScheduleResponse | 'error'>): void {
  requested.length = 0
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input)
    requested.push(url)
    const type = Number(new URL(url).searchParams.get('seasontype'))
    const body = responses[type]
    if (body === undefined || body === 'error') return { ok: false, status: 404 } as Response
    return { ok: true, status: 200, json: async () => body } as Response
  }) as typeof fetch

}

// The bug itself: every season type is asked for by name, so no request
// depends on what ESPN considers "now".
stubFetch({ 2: REGULAR, 3: POST })
const merged = await fetchTeamSchedule('87', 2026)
check('the regular season is requested explicitly', requested.some((u) => u.includes('seasontype=2')), true)
check('so is the postseason', requested.some((u) => u.includes('seasontype=3')), true)
check('both halves of the season are asked for', requested.length, 2)
check('the right season and team', new URL(requested[0]).pathname.endsWith('/teams/87/schedule'), true)
check(
  'the year is still sent',
  requested.every((u) => new URL(u).searchParams.get('season') === '2026'),
  true,
)

// The reported symptom, stated as the number a page would show: a season's
// games are there to count, not just the playoff game.
check('every game is on the page', merged.events?.length, 3)
check(
  'the playoff game among them',
  merged.events?.some((e) => e.name === 'Cotton Bowl'),
  true,
)
check('and the regular season it used to replace', merged.events?.[0]?.name, 'Wisconsin at Notre Dame')
check('games played, which the player stats are summed from', normalizeTeamSchedule(merged).length, 3)
check('the team object survives the merge', merged.team?.abbreviation, 'ND')

// A postseason request that fails costs a bowl row, not the whole season.
stubFetch({ 2: REGULAR, 3: 'error' })
const regularOnly = await fetchTeamSchedule('87', 2026)
check('a failed postseason request leaves the season standing', regularOnly.events?.length, 2)

// A failed regular-season request is the query's failure: there is no page
// without it, and react-query retries.
stubFetch({ 2: 'error', 3: POST })
let threw = ''
try {
  await fetchTeamSchedule('87', 2026)
} catch (err) {
  threw = (err as Error).message
}
check('a failed regular-season request is reported', threw, 'ESPN team schedule request failed: 404')

// An out-of-season year: ESPN answers the postseason request with no events
// at all, which must not disturb the schedule it is merged into.
check('an empty postseason adds nothing', mergeTeamSchedules(REGULAR, { events: [] }).events?.length, 2)
check('nor does a missing one', mergeTeamSchedules(REGULAR, undefined).events?.length, 2)

// ESPN has listed the same game under both types before (a bowl that moved
// weeks); a page must not show it twice.
check('a game in both payloads appears once', mergeTeamSchedules(REGULAR, REGULAR).events?.length, 2)

report()
