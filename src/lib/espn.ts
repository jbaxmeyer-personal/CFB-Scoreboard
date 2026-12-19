import type {
  EspnBoxscorePlayerEntry,
  EspnStatus,
  EspnDrive,
  EspnCoreCompetitor,
  EspnCoreRef,
  EspnCoreCompetitorsResponse,
  EspnCorePlaysResponse,
  EspnCoreStatCategory,
  EspnCoreStatisticsResponse,
  EspnBoxscoreTeamEntry,
  EspnBroadcast,
  EspnCompetitor,
  EspnEvent,
  EspnLeaderCategory,
  EspnLogo,
  EspnPlay,
  EspnRecord,
  EspnScoreboardResponse,
  EspnSummaryLeadersEntry,
  EspnSummaryResponse,
  EspnTeamScheduleResponse,
  EspnTeamStatCategory,
  EspnTeamStatEntry,
  EspnTeamStatisticsResponse,
} from '../types/espn'
import { isScheduleMidnight, middayOnScheduleDay } from './timezone'
import { playoffRoundFromNotes } from './playoffRound'
import type { FieldSituation, Game, GameBoxScore, GamePlay, GameState, PlayerStatCategory, StatLeader, Team, TeamProfileSection, TeamStatLine } from '../types/game'

export const FBS_GROUP = 80

const SCOREBOARD_URL =
  'https://site.api.espn.com/apis/site/v2/sports/football/college-football/scoreboard'
const SUMMARY_URL = 'https://site.api.espn.com/apis/site/v2/sports/football/college-football/summary'

/**
 * ESPN's public gamecast page for a game. Slate links out rather than
 * duplicating everything ESPN shows, and the same id is what the summary
 * endpoint is keyed on, so one helper covers both the link and any hand
 * check of what the feed actually returned for a game.
 */
export function espnGameUrl(gameId: string): string {
  return `https://www.espn.com/college-football/game/_/gameId/${gameId}`
}

export function buildScoreboardUrl(dateParam: string, group = FBS_GROUP): string {
  const params = new URLSearchParams({
    dates: dateParam,
    groups: String(group),
    limit: '300',
  })
  return `${SCOREBOARD_URL}?${params.toString()}`
}

/**
 * Never let a live request be answered from the browser's HTTP cache.
 *
 * Without this a poll is only a *request to consider* fetching: the browser
 * may satisfy it from cache, off the network entirely, for as long as the
 * stored response is considered fresh. Polling every 30 seconds and getting
 * the same cached payload back looks exactly like a scoreboard that has
 * stopped moving, and it is invisible from the code — the query resolves,
 * the timestamps update, the data does not. A live scoreboard has to be
 * asking the network every time.
 *
 * `no-store` and nothing else: a Cache-Control *header* would make these
 * cross-origin requests preflight, and ESPN's endpoints don't answer
 * preflights, which would take the whole feed down rather than speed it up.
 */
const LIVE_FETCH: RequestInit = { cache: 'no-store' }

export async function fetchScoreboard(dateParam: string): Promise<EspnScoreboardResponse> {
  const res = await fetch(buildScoreboardUrl(dateParam), LIVE_FETCH)
  if (!res.ok) {
    throw new Error(`ESPN scoreboard request failed: ${res.status}`)
  }
  return res.json() as Promise<EspnScoreboardResponse>
}

// ESPN's CDN publishes a "-dark" logo variant for teams whose default mark
// has dark elements that disappear on a dark background (many others 404
// on this path) — e.g. .../teamlogos/ncaa/500/99.png -> .../500-dark/99.png.
// TeamLogo tries this first and falls back to the regular logo on error.
//
// Exported because the static team table in src/data/teams.ts builds its
// own logo URLs and needs the same dark marks. It used to carry only the
// light one, so every surface fed from that table — the Settings pickers,
// and then the whole Standings screen — drew the light-background logos on
// a dark page while the rest of the app drew the dark ones. One derivation,
// used by both, rather than the "-dark" path written down twice.
export function deriveDarkVariant(url: string): string | undefined {
  const match = url.match(/^(.*\/ncaa\/)500(\/.*)$/)
  return match ? `${match[1]}500-dark${match[2]}` : undefined
}

function pickLogos(logos: EspnLogo[] | undefined, singleLogo: string | undefined): { logoLight?: string; logoDark?: string } {
  if (logos && logos.length > 0) {
    const dark = logos.find((l) => l.rel.includes('dark'))
    const full = logos.find((l) => l.rel.includes('full')) ?? logos[0]
    return { logoLight: full?.href, logoDark: dark?.href ?? full?.href }
  }
  // The scoreboard endpoint gives just this single (light-background) URL.
  if (singleLogo) return { logoLight: singleLogo, logoDark: deriveDarkVariant(singleLogo) ?? singleLogo }
  return {}
}

const LEADER_CATEGORY_MATCHERS: { category: StatLeader['category']; pattern: RegExp }[] = [
  { category: 'passing', pattern: /passing/i },
  { category: 'rushing', pattern: /rushing/i },
  { category: 'receiving', pattern: /receiving/i },
]

/** Best-effort parse of ESPN's per-team season leaders (passing/rushing/
 * receiving), shown pre-game only — the category naming isn't something
 * this session could verify live, so an unmatched shape just yields []. */
function parseSeasonLeaders(leaders: EspnLeaderCategory[] | undefined): StatLeader[] {
  if (!leaders) return []
  const result: StatLeader[] = []
  for (const { category, pattern } of LEADER_CATEGORY_MATCHERS) {
    const found = leaders.find((l) => pattern.test(l.name) || (l.displayName && pattern.test(l.displayName)))
    const leader = found?.leaders?.[0]
    // Skip rather than show a placeholder name — ESPN's scoreboard payload
    // doesn't always carry athlete data for every matchup (e.g. smaller
    // programs), and a blank/"Unknown" row is worse than no row.
    if (leader?.athlete?.displayName) result.push({ category, playerName: leader.athlete.displayName, displayValue: leader.displayValue })
  }
  return result
}

function isNetworkName(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

/**
 * Who is showing the game, from whichever shape the endpoint used.
 *
 * The scoreboard sends `names: ["NBC"]`. A team's schedule sends no `names`
 * at all — reading that key alone put a bare `undefined` in this list, and
 * the first thing to call `.trim()` on it took down the whole app the moment
 * a schedule game could be opened. So the names are filtered to actual
 * non-empty strings, and a broadcast with none of them contributes nothing
 * rather than a hole.
 */
function broadcastNames(broadcasts: EspnBroadcast[] | undefined): string[] {
  const out: string[] = []
  for (const broadcast of broadcasts ?? []) {
    const named = (broadcast.names ?? []).filter(isNetworkName)
    // `names` when it's there, and only then the singular spellings — so a
    // scoreboard broadcast doesn't list the same network twice.
    const values = named.length > 0 ? named : [broadcast.shortName, broadcast.media?.shortName, broadcast.media?.callLetters, broadcast.name, broadcast.media?.name].filter(isNetworkName)
    for (const value of values) out.push(value.trim())
  }
  return [...new Set(out)]
}

function toTeam(competitor: EspnCompetitor): Team {
  const { team, curatedRank, leaders } = competitor
  const rank = curatedRank?.current
  // Both keys ESPN uses for the same array — see EspnCompetitor.record.
  const overallRecord = overallRecordFrom(competitor.records ?? competitor.record)
  return {
    id: team.id,
    name: team.displayName,
    shortName: team.shortDisplayName,
    abbreviation: team.abbreviation,
    color: team.color ? `#${team.color}` : undefined,
    alternateColor: team.alternateColor ? `#${team.alternateColor}` : undefined,
    rank: rank && rank > 0 && rank <= 25 ? rank : undefined,
    record: overallRecord,
    seasonLeaders: parseSeasonLeaders(leaders),
    ...pickLogos(team.logos, team.logo),
  }
}

/**
 * A competitor's score, from either shape ESPN uses: the scoreboard sends
 * `"38"`, the team-schedule endpoint sends `{value: 38, displayValue: "38"}`.
 * Reading only the first shape turned every completed game on a team's
 * schedule into `NaN-NaN` (and, since NaN compares false both ways, a tie).
 * Anything that doesn't yield a real number comes back undefined so callers
 * treat it as "no score" rather than rendering NaN.
 */
function parseScore(score: EspnCompetitor['score']): number | undefined {
  if (score === undefined || score === null) return undefined
  const raw = typeof score === 'object' ? (score.value ?? score.displayValue) : score
  if (raw === undefined || raw === '') return undefined
  const parsed = Number(raw)
  return Number.isFinite(parsed) ? parsed : undefined
}

/** A record entry's value, from either spelling. The scoreboard sends
 * `summary`, the team-schedule endpoint sends `displayValue`, and reading
 * only the first is why a team's schedule showed no opponent records. */
function recordValue(entry: EspnRecord): string | undefined {
  for (const value of [entry.summary, entry.displayValue]) {
    if (typeof value === 'string' && /^\d{1,3}-\d{1,3}(-\d{1,3})?$/.test(value.trim())) return value.trim()
  }
  return undefined
}

/** Keys naming a *split* rather than a season: a home record is not "the
 * record", and showing one as though it were is the mistake this list
 * exists to prevent. */
const SPLIT_RECORD_KEYS = /^(home|road|away|neutral|vs ?conf|conference|division|vs ?div|last ?ten|streak)/i

/**
 * A team's overall record out of ESPN's record array.
 *
 * Picked by name where there is one, and only then by position — and a
 * split is never taken as the overall record even when it is the only
 * entry present. An entry whose value isn't won-lost shaped is skipped, so
 * a "Streak" or "Points For" row can't end up rendered as a record.
 */
export function overallRecordFrom(records: EspnRecord[] | undefined): string | undefined {
  if (!records || records.length === 0) return undefined
  const named = records.find(
    (r) => r.type === 'total' || r.type === 'overall' || r.name === 'overall' || r.name === 'total',
  )
  const fromNamed = named ? recordValue(named) : undefined
  if (fromNamed) return fromNamed
  const unsplit = records.find((r) => !SPLIT_RECORD_KEYS.test(r.type ?? r.name ?? '') && recordValue(r) !== undefined)
  return unsplit ? recordValue(unsplit) : undefined
}

function toGameState(state: string): GameState {
  if (state === 'in') return 'in'
  if (state === 'post') return 'post'
  return 'pre'
}

/**
 * Whether the game has been played, from whatever the payload actually
 * says — not from `type.state` alone.
 *
 * `toGameState` answers "pre" for anything it doesn't recognise, including
 * a missing value, so one differently-shaped status turns a whole season of
 * finished games into fixtures. That is not hypothetical: a team's schedule
 * showed a 3-0 team's first three games as upcoming kickoff times.
 *
 * So the explicit state is trusted first, then ESPN's own `completed` flag,
 * and finally the winner mark, which is only ever set on a game that has
 * been decided. Each is a positive signal; none of them invents a result
 * where the payload doesn't claim one.
 */
function resolveGameState(status: EspnStatus | undefined, competitors: EspnCompetitor[]): GameState {
  const declared = status?.type?.state
  if (declared === 'in' || declared === 'post') return declared
  if (status?.type?.completed === true) return 'post'
  if (competitors.some((c) => c.winner !== undefined)) return 'post'
  return 'pre'
}

export function normalizeEvent(event: EspnEvent): Game | null {
  const competition = event.competitions?.[0]
  if (!competition) return null

  const home = competition.competitors.find((c) => c.homeAway === 'home')
  const away = competition.competitors.find((c) => c.homeAway === 'away')
  if (!home || !away) return null

  const status = competition.status ?? event.status
  const broadcasts = broadcastNames(competition.broadcasts)
  const sit = competition.situation
  const possessionId = sit?.possession
  const possession =
    possessionId === home.team.id ? 'home' : possessionId === away.team.id ? 'away' : undefined
  const situation =
    sit?.down !== undefined && sit?.distance !== undefined && sit?.yardLine !== undefined
      ? {
          down: sit.down,
          distance: sit.distance,
          yardLine: sit.yardLine,
          possessionText: sit.possessionText ?? '',
          isRedZone: sit.isRedZone ?? false,
          // The short form first: it is the "2nd & 3" the row has space
          // for, where the long form repeats the yard line already drawn
          // on the bar beside it.
          downDistanceText: sit.shortDownDistanceText?.trim() || sit.downDistanceText?.trim() || undefined,
        }
      : undefined

  // Postseason only, and undefined for everything else — see playoffRound.
  const playoffRound = playoffRoundFromNotes(competition.notes)

  // ESPN's own flag first; the midnight-Eastern placeholder behind it, for
  // a payload that doesn't carry the flag.
  const timeTBD = competition.timeValid === false || isScheduleMidnight(event.date)

  return {
    id: event.id,
    competitionId: competition.id ?? event.id,
    // A game with no kickoff time announced is moved off ESPN's midnight
    // placeholder to midday, so the date it carries is the day it is played
    // in every zone rather than the evening before in every zone west of
    // Eastern. Games with a real kickoff time are untouched.
    startDate: timeTBD ? middayOnScheduleDay(event.date) : event.date,
    timeTBD,
    shortName: event.shortName,
    venue: competition.venue?.fullName,
    home: toTeam(home),
    away: toTeam(away),
    homeScore: parseScore(home.score),
    awayScore: parseScore(away.score),
    state: resolveGameState(status, [home, away]),
    statusDetail: status.type.shortDetail || status.type.detail,
    period: status.period,
    clock: status.displayClock,
    possession,
    broadcasts,
    situation,
    playoffRound,
  }
}

export function normalizeScoreboard(response: EspnScoreboardResponse): Game[] {
  return response.events
    .map(normalizeEvent)
    .filter((g): g is Game => g !== null)
    .sort((a, b) => a.startDate.localeCompare(b.startDate))
}

// --- Per-game box score (live/final only) ---------------------------------
// A separate endpoint, fetched only for the one game currently expanded once
// it's live or final. Field names here are best-effort from general
// knowledge of ESPN's site API, not verified against a live response in
// this environment — everything is optional-chained so an unmatched shape
// just yields empty sections instead of crashing.

export async function fetchGameSummary(eventId: string): Promise<EspnSummaryResponse> {
  const res = await fetch(`${SUMMARY_URL}?event=${eventId}`, LIVE_FETCH)
  if (!res.ok) {
    throw new Error(`ESPN summary request failed: ${res.status}`)
  }
  return res.json() as Promise<EspnSummaryResponse>
}

function statByName(stats: { name: string; displayValue: string }[] | undefined, name: string): string | undefined {
  return stats?.find((s) => s.name === name)?.displayValue
}

/**
 * The full set of stat names ESPN's CFB *team* box score actually carries
 * (per sportsdataverse's espn_cfb_team_box schema, which this endpoint
 * feeds): firstDowns, thirdDownEff, fourthDownEff, totalYards,
 * netPassingYards, completionAttempts, yardsPerPass, rushingYards,
 * rushingAttempts, yardsPerRushAttempt, totalPenaltiesYards, turnovers,
 * fumblesLost, interceptions, possessionTime.
 *
 * Notably absent, which is why guessing at their names never worked:
 * there is no total-plays or yards-per-play field, and no red zone field
 * at all. Both are derived below instead — yards/play from the attempt
 * counts that *are* here, red zone from the drive data in the same
 * response (see redZoneEfficiency).
 */

/** The trailing half of an "X-Y" pair, e.g. completionAttempts "18-25" →
 * 25 attempts. */
function attemptsFromPair(value: string | undefined): number | undefined {
  const match = value?.match(/^(\d+)-(\d+)$/)
  return match ? Number(match[2]) : undefined
}

/** Yards per play, derived from the attempt counts the box score does
 * carry: pass attempts (the back half of completionAttempts) plus rushing
 * attempts. That matches the NCAA convention, where a sack counts as a
 * rushing attempt rather than a pass play. */
function boxYardsPerPlay(stats: { name: string; displayValue: string }[] | undefined): string | undefined {
  const yards = Number(statByName(stats, 'totalYards'))
  const passAttempts = attemptsFromPair(statByName(stats, 'completionAttempts'))
  const rushAttempts = Number(statByName(stats, 'rushingAttempts'))
  if (!Number.isFinite(yards) || passAttempts === undefined || !Number.isFinite(rushAttempts)) return undefined
  const plays = passAttempts + rushAttempts
  if (plays === 0) return undefined
  return (yards / plays).toFixed(1)
}

/**
 * Red zone scoring as "made-trips", counted off the drive data in this
 * same response since the team box score has no red zone stat of its own.
 * A drive counts as a trip once any of its snaps starts inside the
 * opponent's 20 (start.yardsToEndzone), and as a score when the drive
 * ended in points (isScore) — so a 60-yard touchdown that never ran a
 * play inside the 20 correctly counts as neither.
 */
function redZoneEfficiency(response: EspnSummaryResponse, teamId: string, teamAbbreviation: string): string | undefined {
  const drives = [...(response.drives?.previous ?? []), ...(response.drives?.current ? [response.drives.current] : [])]
  if (drives.length === 0) return undefined

  let trips = 0
  let scores = 0
  for (const drive of drives) {
    const driveTeam = drive.team
    const isThisTeam = driveTeam?.id !== undefined ? driveTeam.id === teamId : driveTeam?.abbreviation === teamAbbreviation
    if (!isThisTeam) continue
    const reachedRedZone = (drive.plays ?? []).some((p) => {
      const toGoal = p.start?.yardsToEndzone
      return toGoal !== undefined && toGoal <= 20
    })
    if (!reachedRedZone) continue
    trips += 1
    if (drive.isScore) scores += 1
  }

  // A team that simply hasn't reached the red zone yet is 0-0, not missing
  // data — returning undefined there would drop the row for *both* teams
  // until each had been inside the 20, so it would blink in and out during
  // a game. Only a response with no drive data at all hides the row.
  return `${scores}-${trips}`
}

/** One team's slice of the summary response, for stats that need more
 * than the flat statistics array (red zone reads the drive data). */
interface BoxScoreTeamContext {
  stats: { name: string; displayValue: string }[] | undefined
  response: EspnSummaryResponse
  teamId: string
  teamAbbreviation: string
}

interface BoxScoreStatDef {
  label: string
  // Turnovers is the one box-score row where fewer is better — flips
  // which team's bar segment reads as "ahead", same as the season stats.
  invert?: boolean
  get: (ctx: BoxScoreTeamContext) => string | undefined
}

// Every name below is a real key from ESPN's CFB team box score (see the
// schema note above boxYardsPerPlay); the two rows with no such key —
// Yards/Play and Red Zone % — are derived rather than looked up.
// 3rd Down % and Red Zone % both come as an "X-Y" pair, which the bar
// compares as a success *rate* — see parseStatMagnitude.
const BOX_SCORE_STAT_DEFS: BoxScoreStatDef[] = [
  { label: 'Total Yards', get: ({ stats }) => statByName(stats, 'totalYards') },
  { label: 'Passing Yards', get: ({ stats }) => statByName(stats, 'netPassingYards') },
  { label: 'Rushing Yards', get: ({ stats }) => statByName(stats, 'rushingYards') },
  { label: 'Yards/Play', get: ({ stats }) => boxYardsPerPlay(stats) },
  { label: 'Passing Yards/Play', get: ({ stats }) => statByName(stats, 'yardsPerPass') },
  { label: 'Rushing Yards/Play', get: ({ stats }) => statByName(stats, 'yardsPerRushAttempt') },
  { label: '3rd Down %', get: ({ stats }) => statByName(stats, 'thirdDownEff') },
  { label: 'First Downs', get: ({ stats }) => statByName(stats, 'firstDowns') },
  { label: 'Red Zone %', get: (ctx) => redZoneEfficiency(ctx.response, ctx.teamId, ctx.teamAbbreviation) },
  { label: 'Turnovers', invert: true, get: ({ stats }) => statByName(stats, 'turnovers') },
  // Both from one key, split — and split rather than passed through
  // because "7-55" reaching the bar would be read as a *rate*, the way
  // 3rd Down % and Red Zone % are, and drawn as 13%.
  { label: 'Penalties', invert: true, get: ({ stats }) => penaltyCount(statByName(stats, 'totalPenaltiesYards')) },
  { label: 'Penalty Yards', invert: true, get: ({ stats }) => penaltyYards(statByName(stats, 'totalPenaltiesYards')) },
  { label: 'Time of Possession', get: ({ stats }) => statByName(stats, 'possessionTime') },
]

/**
 * ESPN reports penalties as one "7-55" string: seven penalties for
 * fifty-five yards. The two are separate rows, because a team can be
 * flagged often for little or rarely for a lot, and the bar can only
 * compare one number at a time.
 *
 * Anything not shaped like that yields nothing rather than a guess — a
 * row is only drawn when both teams produced a value, so an unreadable
 * pair simply leaves the rows out.
 */
const PENALTIES = /^(\d{1,3})-(\d{1,3})$/

function penaltyCount(value: string | undefined): string | undefined {
  return PENALTIES.exec(value?.trim() ?? '')?.[1]
}

function penaltyYards(value: string | undefined): string | undefined {
  return PENALTIES.exec(value?.trim() ?? '')?.[2]
}

function statValue(labels: string[], stats: string[], label: string): string | undefined {
  const idx = labels.findIndex((l) => l.toLowerCase() === label.toLowerCase())
  return idx >= 0 ? stats[idx] : undefined
}

function summarizePlayerStat(labels: string[], stats: string[]): string {
  const yds = statValue(labels, stats, 'YDS')
  const td = statValue(labels, stats, 'TD')
  if (yds && td) return `${yds} yds, ${td} TD`
  if (yds) return `${yds} yds`
  return stats.join(' / ')
}

/** "kickReturns" -> "Kick Returns".
 *
 * Derived from ESPN's category key rather than read from the `text` field
 * alongside it: the key is a stable identifier, while `text` is prose whose
 * length and wording this session has no live sample of. A heading built
 * from the key is predictable for every category, including ones that
 * haven't been seen. */
export function playerCategoryLabel(name: string): string {
  const spaced = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim()
  if (!spaced) return name
  return spaced
    .split(/\s+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')
}

/**
 * Every individual's line for one team, by category.
 *
 * Categories are kept in the order ESPN sent them and with the column
 * headers it sent, rather than being mapped onto a fixed schema — which
 * categories appear varies by game (no punt returns, no punt-return
 * category), and a schema would silently drop whatever it didn't know
 * about. Empty categories are dropped, since a heading over no rows is
 * just noise.
 *
 * Rows are padded or trimmed to the header count. A row that disagrees
 * with its own headers would otherwise shift every value one column left
 * and read as a different stat entirely.
 */
export function normalizePlayerStats(entry: EspnBoxscorePlayerEntry | undefined): PlayerStatCategory[] {
  const categories: PlayerStatCategory[] = []
  for (const category of entry?.statistics ?? []) {
    const columns = category.labels ?? []
    const rows = (category.athletes ?? [])
      .filter((a) => a.athlete?.displayName)
      .map((a) => ({
        playerName: a.athlete.displayName,
        stats: columns.map((_, i) => a.stats?.[i] ?? '—'),
      }))
    if (rows.length === 0 || columns.length === 0) continue
    categories.push({ name: category.name, label: playerCategoryLabel(category.name), columns, rows })
  }
  return categories
}

function parseGameLeaders(entry: EspnBoxscorePlayerEntry | undefined): StatLeader[] {
  if (!entry) return []
  const result: StatLeader[] = []
  for (const { category, pattern } of LEADER_CATEGORY_MATCHERS) {
    const cat = entry.statistics.find((s) => pattern.test(s.name) || (s.text && pattern.test(s.text)))
    const athlete = cat?.athletes?.[0]
    if (athlete) {
      result.push({ category, playerName: athlete.athlete.displayName, displayValue: summarizePlayerStat(cat.labels, athlete.stats) })
    }
  }
  return result
}

// --- Play-by-play (live/final only) ---------------------------------------

/** ESPN's own play text still marks a redundant "1ST DOWN" on a touchdown's
 * description (the play technically satisfies the down-tracking rule, but
 * the drive is already over — there's no down left to convert) — confirmed
 * live, strip it so a scoring play doesn't also claim a first down. The
 * clause sits mid-string, not necessarily at the end — the same play's
 * text often continues on into the extra-point attempt ("...TOUCHDOWN,
 * clock 09:43, 1ST DOWN #99 D.Morris kick attempt good...") — so this
 * removes it wherever it appears rather than anchoring to the end. Left
 * untouched for every other play, where a real first down is exactly what
 * happened. */
function cleanPlayText(text: string, isScoringPlay: boolean): string {
  if (!isScoringPlay) return text
  return text.replace(/,?\s*1ST DOWN\b\.?/gi, '').replace(/\s{2,}/g, ' ').trim()
}

const ORDINALS = ['', '1st', '2nd', '3rd', '4th']

/**
 * "2nd & 7" from the numbers, when ESPN doesn't hand us its own version.
 *
 * Goal-to-go reads "& Goal" rather than a yard count, the way a broadcast
 * says it, and a distance of zero is inches — a fresh set is never zero
 * yards away, so zero means the ball is on the line.
 */
function formatDownDistance(down: number | undefined, distance: number | undefined, isGoalToGo?: boolean): string | undefined {
  if (!down || down < 1 || down > 4) return undefined
  const ordinal = ORDINALS[down]
  if (isGoalToGo) return `${ordinal} & Goal`
  if (distance === undefined) return ordinal
  if (distance <= 0) return `${ordinal} & inches`
  return `${ordinal} & ${distance}`
}

/**
 * Plays that carry no down, whatever the feed says.
 *
 * ESPN leaves `down` and `distance` set to the previous snap's values on
 * anything that isn't a scrimmage play, so a kickoff and an end-of-quarter
 * marker both arrived labelled "1st & 10". Checking the numbers can't catch
 * that — they are a real down, just not this play's — so the description is
 * what rules them out.
 *
 * Only whole words at the front, or the word kickoff anywhere, so a punt
 * (which is a real fourth down) and a play that merely mentions the end of
 * something are left alone.
 */
function hasNoDown(text: string | undefined): boolean {
  if (!text) return true
  return (
    /\bkickoff\b/i.test(text) ||
    /^end of\b/i.test(text) ||
    /^(start|beginning) of\b/i.test(text) ||
    /^timeout\b/i.test(text) ||
    /^two[- ]minute warning\b/i.test(text) ||
    /^coin toss\b/i.test(text)
  )
}

/** Down and distance at the snap. ESPN's own preformatted text wins when
 * present — it already handles goal-to-go and any convention we'd otherwise
 * guess at — falling back to the raw numbers, and to nothing on a play that
 * has no down. */
function playDownDistance(play: EspnPlay): string | undefined {
  if (hasNoDown(play.text)) return undefined
  const start = play.start
  if (!start) return undefined
  const preformatted = start.shortDownDistanceText?.trim()
  if (preformatted) return preformatted
  return formatDownDistance(start.down, start.distance, start.isGoalToGo)
}

/**
 * Formations ESPN prefixes nearly every play text with. They repeat on
 * essentially every snap, which makes them noise rather than information,
 * and they occupy the position the play row now gives to down and distance.
 *
 * Matched only at the very start of the text and only as whole phrases, so
 * a formation named inside a description ("...on the Wildcat snap") is left
 * alone. Anything not on this list survives untouched — an unknown prefix
 * is better shown than silently eaten.
 */
const FORMATION_PREFIXES = [
  'No Huddle-Shotgun',
  'No Huddle Shotgun',
  'No-Huddle Shotgun',
  'Shotgun-No Huddle',
  'No Huddle',
  'No-Huddle',
  'Shotgun',
  'Under Center',
  'Pistol',
  'Wildcat',
]

/**
 * Strips ESPN's leading "(5:16)" snap clock and formation prefix from a play
 * description.
 *
 * The clock goes because the row already prints the play's time in its own
 * column, so it was the same number twice; the formation goes because the
 * row now leads with down and distance instead. Both are removed only from
 * the front of the string, and the rest of the description is never touched.
 */
export function stripPlayPrefix(text: string): string {
  let out = text.trim().replace(/^\(\d{1,2}:\d{2}\)\s*/, '')
  for (const formation of FORMATION_PREFIXES) {
    if (out.toLowerCase().startsWith(formation.toLowerCase())) {
      out = out.slice(formation.length).trimStart()
      break
    }
  }
  return out.length > 0 ? out : text.trim()
}

/**
 * Names a two-point conversion as one.
 *
 * ESPN appends the conversion attempt to the touchdown's own play text and
 * describes it the same way it describes an extra point: "#3 D.Dorwart pass
 * attempt Successful". Only the verb separates them — `kick` is the extra
 * point, `pass`/`rush`/`run` is a two-point try — so a successful two-point
 * conversion read as an ordinary PAT, with nothing on the row saying the
 * team had gone for it and got it.
 *
 * Only the attempt clause is rewritten; the touchdown it hangs off is left
 * exactly as it was. `kick attempt` deliberately doesn't match — an extra
 * point is already described correctly. Nothing here infers a conversion
 * from the score alone: it renames a clause ESPN actually sent.
 */
export function labelTwoPointConversions(text: string): string {
  return text.replace(
    /\b(pass|rush|run)\s+attempt\s+(successful|good|failed|no\s+good|unsuccessful)\b/gi,
    (_match, kind: string, outcome: string) => {
      const good = /^(successful|good)$/i.test(outcome.trim())
      return `TWO-POINT CONVERSION ${good ? 'GOOD' : 'FAILED'} (${kind.toLowerCase()})`
    },
  )
}

/**
 * Tidies the end of a touchdown description.
 *
 * ESPN writes a score as "...for 38 yards to the ORE00 TOUCHDOWN, clock
 * 10:14". Both halves of that are noise. "ORE00" is the goal line — the
 * only place a touchdown can end, so saying it tells you nothing — and the
 * clock repeats the time the row already prints in its own column, the same
 * duplication the leading snap clock was removed for.
 *
 * What's left reads the way it would be called: "for 38 yards, TOUCHDOWN!".
 *
 * Anchored on the word TOUCHDOWN rather than on the yard line, so it only
 * ever fires on a score; a yard line mentioned anywhere else in the
 * description is untouched.
 */
export function tidyTouchdownText(text: string): string {
  return text.replace(
    /\s+to the\s+[A-Za-z]{2,6}\s?\d{1,2}\s+TOUCHDOWN\b(,?\s*clock\s+\d{1,2}:\d{2})?/gi,
    ', TOUCHDOWN!',
  )
}

/**
 * Drops ESPN's penalty shorthand.
 *
 * A flag arrives as "PENALTY ORE UNS: Unsportsmanlike Conduct (#1
 * B.Alexander) 15 yards...". The token before the colon is ESPN's code for
 * the foul — UNS, OH, DPI, FST — and the words immediately after it are the
 * same foul spelled out, so the code is only ever read twice.
 *
 * Only fires on the exact shape "PENALTY <team> <code>:", with the code a
 * short run of capitals and the colon right behind it. A flag written any
 * other way, or one with no code at all, is left alone — and even a wrong
 * match would drop a token whose meaning is restated in the next three
 * words.
 */
export function stripPenaltyCode(text: string): string {
  return text.replace(/\bPENALTY\s+([A-Z][A-Z&.'-]{1,5})\s+[A-Z]{2,5}:/g, 'PENALTY $1:')
}

/**
 * The snap time ESPN embeds at the front of a play's own description.
 *
 * Every play carries two clocks and they mean different things. The `clock`
 * field is the time at the *end* of the play; this parenthetical is the time
 * at the snap. They agree exactly on a play that stops the clock — an
 * incompletion, a score — and differ when it runs: "(12:25) M.Nelson rush
 * left for 1 yard gain" carries a `clock` of 12:17.
 *
 * A play-by-play is a list of snaps, so the snap time is the one that
 * belongs beside each row. Returned normalized to the same shape the clock
 * field uses ("5:16", not "05:16") so the column doesn't change style
 * depending on which source a row got.
 */
export function snapClockFromText(text: string | undefined): string | undefined {
  const match = text?.trim().match(/^\((\d{1,2}):(\d{2})\)/)
  if (!match) return undefined
  return `${Number(match[1])}:${match[2]}`
}

/** How soon the previous maximum has to come back for a dip to read as a
 * stale snapshot rather than points actually coming off the board. Two
 * plays: the case this was measured on recovered on the very next one. */
const STALE_SCORE_LOOKAHEAD = 2

/**
 * One side's score on a play, once it's clear whether a decrease was a stale
 * snapshot or a real one. `rolledBack` says the points are genuinely gone.
 */
function settledScore(
  games: GamePlay[],
  index: number,
  side: 'homeScore' | 'awayScore',
  max: number,
): { value: number; rolledBack: boolean } {
  const raw = games[index][side]
  if (raw >= max) return { value: raw, rolledBack: false }

  const until = Math.min(index + STALE_SCORE_LOOKAHEAD, games.length - 1)
  for (let j = index + 1; j <= until; j += 1) {
    // The board comes back to where it was, so nothing actually came off it.
    if (games[j][side] >= max) return { value: max, rolledBack: false }
  }
  return { value: raw, rolledBack: true }
}

/**
 * Walks back over the plays already credited with points that have just been
 * taken off the board, so a called-back touchdown stops reading as one.
 *
 * Only the run immediately before it can be affected: everything earlier was
 * at or below the score being returned to.
 */
function uncredit(games: GamePlay[], index: number, side: 'homeScore' | 'awayScore', value: number, team: 'home' | 'away'): void {
  for (let j = index - 1; j >= 0 && games[j][side] > value; j -= 1) {
    games[j][side] = value
    if (games[j].scoringTeam === team) {
      games[j].isScoringPlay = false
      games[j].scoringTeam = undefined
    }
  }
}

/**
 * The situation a play left behind, for the header to read instead of the
 * scoreboard's live one.
 *
 * Built only when ESPN sent `possessionText` ("ARIZ 47"), because that is
 * what the field bar actually positions the ball from. Its numeric
 * `yardLine` is NOT the same frame as the scoreboard's — the scoreboard
 * measures from the home team's goal line, while a play measures yards to
 * the opponent's end zone — so leaving the text out and falling back to
 * the number would mirror the ball into the wrong half. Without the text
 * there is no situation, and the bar simply doesn't draw.
 */
/**
 * Whether this play ended the live situation outright — a score, where the
 * next snap is a kickoff and there is no down to show in between.
 *
 * ESPN says so with `down: -1`, which it uses for "there is no down here"
 * rather than for "this play carried none". A timeout carries `down: 0`
 * and means the opposite: nothing changed, the previous down still stands.
 * Verified across 878 plays of real feeds — all 48 scoring plays carried
 * -1, all 47 timeouts carried 0, with no crossover.
 */
function playClearsSituation(play: EspnPlay): boolean {
  return play.end?.down === -1
}

function playEndSituation(play: EspnPlay): FieldSituation | undefined {
  const end = play.end
  const spot = end?.possessionText?.trim()
  if (!end || !spot) return undefined
  const text = end.shortDownDistanceText?.trim() || end.downDistanceText?.trim() || undefined
  // A real down is 1-4; ESPN writes -1 when there isn't one (between a
  // score and the kickoff, end of quarter).
  const down = typeof end.down === 'number' ? end.down : -1
  const distance = typeof end.distance === 'number' ? end.distance : -1
  if (!text && !(down >= 1 && down <= 4)) return undefined
  return {
    down,
    distance,
    // Kept in the play's own frame and never read: possessionText above is
    // what positions the ball, and this exists only to satisfy the shape.
    yardLine: typeof end.yardsToEndzone === 'number' ? end.yardsToEndzone : 50,
    possessionText: spot,
    isRedZone: typeof end.yardsToEndzone === 'number' && end.yardsToEndzone <= 20,
    downDistanceText: text,
  }
}

function toGamePlay(play: EspnPlay, driveTeam?: { id?: string; abbreviation?: string }): GamePlay | null {
  if (!play.text || play.homeScore === undefined || play.awayScore === undefined) return null
  // isScoringPlay (and the text cleanup that depends on it) is corrected
  // below in normalizePlays, once the real signal — an actual score change
  // versus the previous play — is known; ESPN's own scoringPlay flag isn't
  // reliable enough to use directly (see normalizePlays for why).
  return {
    id: play.id,
    text: stripPenaltyCode(labelTwoPointConversions(tidyTouchdownText(stripPlayPrefix(play.text)))),
    downDistance: playDownDistance(play),
    // The play's own team wins: a drive can contain a snap the other side
    // ran — an interception return, a kickoff — and the drive's team would
    // put the wrong crest beside it.
    offenseTeamId: play.start?.team?.id ?? driveTeam?.id,
    offenseTeamAbbr: play.start?.team?.abbreviation ?? driveTeam?.abbreviation,
    after: playEndSituation(play),
    afterPossessionTeamId: play.end?.team?.id,
    clearsSituation: playClearsSituation(play),
    period: play.period?.number ?? 0,
    // The snap, not the end of the play — see snapClockFromText. Plays with
    // no parenthetical are the ones that don't move the clock anyway
    // (penalties, timeouts, end of quarter), so the fallback agrees.
    clock: snapClockFromText(play.text) ?? play.clock?.displayValue ?? '',
    // The clock once the play was over, which is what the header shows —
    // see clockAfter. ESPN's own field is already the end of the play; the
    // snap is the parenthetical the row uses above.
    clockAfter: play.clock?.displayValue,
    homeScore: play.homeScore,
    awayScore: play.awayScore,
    isScoringPlay: false,
  }
}

/**
 * Flattens ESPN's drives into a single chronological play list. `previous` is
 * assumed oldest-drive-first and each drive's own plays oldest-first (the
 * usual convention for this endpoint, unverified in this environment) — so
 * the feed is every previous drive's plays followed by the in-progress
 * drive's plays. A scoring play sometimes shows up in
 * both the drive it ended *and* as the lead-in to the next (kickoff) drive
 * — confirmed live, and confirmed under a *different* play id each time
 * (an id-based dedupe alone didn't catch it), so this dedupes by the
 * play's actual content — period + clock + text — instead, keeping the
 * first (oldest) occurrence.
 */
/**
 * A play that cannot itself have scored: the clock-management and
 * ball-changing-hands rows a game is full of.
 *
 * This is needed because the score a play carries is a *snapshot*, and the
 * snapshot lags. A safety showed 31-20 and the free kick after it showed
 * 33-20, so crediting whichever play first reports the higher number put a
 * kickoff under the Scoring filter with the safety nowhere in it. Points
 * belong to the play that scored them, not to the next row to notice.
 *
 * Checked positively first: a kickoff *returned* for a touchdown is a
 * scoring play whose text says "kickoff", and a blocked punt returned for
 * one is the same. Only once nothing in the text claims a score does the
 * administrative vocabulary rule the play out.
 */
function cannotHaveScored(text: string): boolean {
  if (/\btouchdown\b|\bsafety\b/i.test(text)) return false
  // "Field Goal GOOD" scores; "Field Goal MISSED" or blocked does not.
  if (/field goal/i.test(text) && !/no good|missed|blocked/i.test(text)) return false
  if (/(extra point|two[- ]point|pat).{0,20}(good|success)/i.test(text)) return false
  return /\b(kickoff|punt|timeout|penalty|end of|two[- ]minute warning|coin toss|kneel|spike)\b/i.test(text)
}

/** How far back to look for the play a lagging score really belongs to.
 * A snapshot trails by a row or two, not by a drive. */
const SCORE_LAG_LOOKBACK = 5

/** "12:04" / "0:37" -> seconds remaining in the period. */
function clockSeconds(display: string | undefined): number | undefined {
  const match = display?.match(/^(\d+):(\d{2})$/)
  return match ? Number(match[1]) * 60 + Number(match[2]) : undefined
}

/**
 * Chronological order, which everything downstream assumes and ESPN does
 * not guarantee. Confirmed live: the core plays feed returned a Q4 timeout
 * at 0:41 *after* the touchdown at 0:37, which made the running score step
 * backwards (14-13 -> 7-13) and so registered as a scoring play — putting
 * timeouts and touchbacks under the "Scoring" filter.
 *
 * Sorts on ESPN's own sequenceNumber when every play carries one, else on
 * period ascending and game clock descending. When neither is fully
 * available the original order is kept rather than half-sorted, and the
 * sort is stable, so plays sharing a key keep their incoming order.
 */
function sortPlaysChronologically(plays: EspnPlay[]): EspnPlay[] {
  if (plays.length < 2) return plays

  // The quarter and the clock decide the order, and ESPN's sequenceNumber
  // only breaks a tie between plays that share both.
  //
  // It used to be the other way round, and sequenceNumber is not reliable
  // enough for that: in a real payload the safety at Q4 13:11 carried
  // sequence 170, the highest number in the game, which sorted it after
  // "End of 4th quarter." at 0:00 — the last row of the feed for a play
  // with eleven minutes still to go. It also left every play after the
  // safety reporting 31-20 on a game that was at 33-20.
  //
  // The clock is still not enough on its own: it stalls, and a kickoff, a
  // 10-yard run and a false start were all stamped 15:00 in one live
  // payload, so plays sharing a clock need the sequence number to separate
  // them. Hence one as the ordering and the other as the tie-break.
  const byClock = plays.every((p) => p.period?.number !== undefined && clockSeconds(p.clock?.displayValue) !== undefined)
  if (byClock) {
    return [...plays].sort((a, b) => {
      const periodDiff = (a.period?.number ?? 0) - (b.period?.number ?? 0)
      if (periodDiff !== 0) return periodDiff
      // Later in a period means less time on the clock.
      const clockDiff = (clockSeconds(b.clock?.displayValue) ?? 0) - (clockSeconds(a.clock?.displayValue) ?? 0)
      if (clockDiff !== 0) return clockDiff
      return playSequence(a) - playSequence(b)
    })
  }

  // No usable clock on every play — then the sequence number is all there
  // is, and it is better than leaving the feed in the order the drives
  // happened to arrive in.
  if (plays.every((p) => Number.isFinite(Number(p.sequenceNumber)))) {
    return [...plays].sort((a, b) => Number(a.sequenceNumber) - Number(b.sequenceNumber))
  }

  return plays
}

function playSequence(play: EspnPlay): number {
  const value = Number(play.sequenceNumber)
  return Number.isFinite(value) ? value : 0
}

/** Where the drive in progress began, for the field bar. */
export interface CurrentDrive {
  teamId?: string
  teamAbbr?: string
  /** Where the drive began, as the feed writes it: "ORE 25".
   *
   * Text only, never a number. Both numbers ESPN offers for this were tried
   * against a real drive that plainly started at Oregon's own 25:
   * `yardsToEndzone` read 100 and `yardLine` read 0. Each drew the fill to
   * the goal line — the exact thing the field bar was changed to stop
   * doing. Text says which side its number counts from and can be checked
   * against the two teams in the game, so it is trusted and they are not. */
  startText?: string
}

/** A game's live status — state, quarter and clock — from whichever
 * endpoint reported it. */
export interface LiveStatus {
  state: GameState
  statusDetail: string
  period?: number
  clock?: string
}

/**
 * The summary endpoint's own view of the clock.
 *
 * The scoreboard endpoint covers a whole day of games and the summary covers
 * one, and the per-game feed moves first. Watched live: the play-by-play had
 * already posted "End of 4th quarter." while the scoreboard was still
 * announcing Q4 1:41, so the header sat on a finished game showing time
 * remaining. The score never showed this because it is already taken from
 * the newest play; the clock and the game state were not.
 */
export function normalizeSummaryStatus(response: EspnSummaryResponse | undefined): LiveStatus | undefined {
  const status = response?.header?.competitions?.[0]?.status
  const state = status?.type?.state
  if (!status || !state) return undefined
  return {
    state: toGameState(state),
    statusDetail: status.type?.shortDetail || status.type?.detail || '',
    period: status.period,
    clock: status.displayClock,
  }
}

/**
 * Whether `candidate` describes a later moment in the game than `current`.
 *
 * Used to pick between the two endpoints, so it must only ever move the
 * clock forward: a stalled or rewound feed can never drag the header back to
 * a quarter the game has already left. Ordering is state first (a final game
 * outranks a live one), then quarter, then time remaining, and an
 * unreadable clock on either side is treated as no evidence rather than as
 * zero.
 */
export function isStatusAhead(candidate: LiveStatus, current: LiveStatus): boolean {
  const rank = (state: GameState): number => (state === 'post' ? 2 : state === 'in' ? 1 : 0)
  if (rank(candidate.state) !== rank(current.state)) return rank(candidate.state) > rank(current.state)

  const candidatePeriod = candidate.period ?? 0
  const currentPeriod = current.period ?? 0
  if (candidatePeriod !== currentPeriod) return candidatePeriod > currentPeriod

  const candidateClock = clockSeconds(candidate.clock)
  const currentClock = clockSeconds(current.clock)
  if (candidateClock === undefined || currentClock === undefined) return false
  return candidateClock < currentClock
}

/** Where a drive began, taken from its own plays rather than from the
 * drive's `start`.
 *
 * From a live payload: on an Oregon drive that began at their own 25 after
 * a fair catch, ESPN sent `start: { yardLine: 0, text: "ORE 0" }`. That is
 * a placeholder rather than a spot, and it is why the fill kept starting at
 * the goal line — "ORE 0" parses cleanly, it is just wrong. The plays in
 * that same drive carried the real thing: each one has `possessionText`
 * ("ORE 25", "ORE 35") on both `start` and `end`, already in the
 * side-named form the field bar reads.
 *
 * A drive's first play is often a kickoff, whose `start` belongs to the
 * kicking team — so for each play in order, take the snap spot when the
 * offense is the drive's team, and otherwise the spot the ball ended at
 * when possession was theirs. The first hit is where the drive started.
 */
function driveStartText(drive: EspnDrive): string | undefined {
  const teamId = drive.team?.id
  const teamAbbr = drive.team?.abbreviation
  const isDriveTeam = (team?: { id?: string; abbreviation?: string }): boolean =>
    team !== undefined &&
    ((teamId !== undefined && team.id === teamId) || (teamAbbr !== undefined && team.abbreviation === teamAbbr))

  if (teamId !== undefined || teamAbbr !== undefined) {
    for (const play of sortPlaysChronologically(drive.plays ?? [])) {
      if (play.start?.possessionText && isDriveTeam(play.start.team)) return play.start.possessionText
      if (play.end?.possessionText && isDriveTeam(play.end.team)) return play.end.possessionText
    }
  }
  // Last resort, and knowingly the weaker source: a drive whose plays say
  // nothing about possession still names a start, and the field bar rejects
  // the placeholder form on its own.
  return drive.start?.text
}

/**
 * The in-progress drive's team and starting field position.
 *
 * Everything is optional. A response whose drive says nothing usable about
 * where it started yields an object with no start text, and the field bar
 * draws no drive at all rather than a made-up one.
 */
export function normalizeCurrentDrive(response: EspnSummaryResponse | undefined): CurrentDrive | undefined {
  const drive = response?.drives?.current
  if (!drive) return undefined
  return {
    teamId: drive.team?.id,
    teamAbbr: drive.team?.abbreviation,
    startText: driveStartText(drive),
  }
}

/**
 * ESPN's own account of the scoring, keyed by play id — ground truth for
 * the running score, when it can be shown to be complete.
 *
 * The drives feed's per-play scores are not reliable. Confirmed against a
 * real payload (Miami at Wake Forest): Miami went 21 to 24 on a field goal
 * at the end of the 2nd, then 24 to 31 on a touchdown in the 3rd, and was
 * never on 27 at any point in the game — yet "End of 2nd quarter." and the
 * first six plays of the 3rd all carry 27-7. That is not a snapshot lagging
 * behind, it is a scoreline that never existed, and it put three of Miami's
 * points in the wrong quarter of the box score.
 *
 * `scoringPlays` was right for all nine scores in that same payload, and
 * every one of its ids appears in the drives list, so the scores can simply
 * be grafted back on.
 *
 * The completeness check is what makes this safe to trust: the last scoring
 * play must agree with the official score in the header. If a score is
 * missing from the list, it won't, and the caller keeps its existing
 * heuristics rather than freezing the game at a stale total. That holds for
 * a live game too, where the "final" score is simply the current one.
 */
function authoritativeScores(response: EspnSummaryResponse): Map<string, { home: number; away: number }> | null {
  const scoring = response.scoringPlays
  if (!Array.isArray(scoring) || scoring.length === 0) return null

  const competitors = response.header?.competitions?.[0]?.competitors
  const officialHome = officialScore(competitors?.find((c) => c?.homeAway === 'home')?.score)
  const officialAway = officialScore(competitors?.find((c) => c?.homeAway === 'away')?.score)
  if (officialHome === undefined || officialAway === undefined) return null

  const byId = new Map<string, { home: number; away: number }>()
  for (const play of scoring) {
    const id = play?.id
    const home = play?.homeScore
    const away = play?.awayScore
    if (!id || typeof home !== 'number' || typeof away !== 'number') return null
    byId.set(String(id), { home, away })
  }

  const last = scoring[scoring.length - 1]
  if (last?.homeScore !== officialHome || last?.awayScore !== officialAway) return null
  return byId
}

function officialScore(value: string | number | undefined): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (typeof value !== 'string' || !/^\d+$/.test(value.trim())) return undefined
  return Number(value.trim())
}

/**
 * Rewrites every play's running score from ESPN's scoring plays.
 *
 * Each play carries the score as of the last scoring play at or before it,
 * which is what a running score means. The scoring flags come from the same
 * source, so the Scoring filter and the crest beside a play agree with the
 * box score by construction instead of by two sets of heuristics happening
 * to land in the same place.
 */
function applyAuthoritativeScores(games: GamePlay[], byId: Map<string, { home: number; away: number }>): void {
  let home = 0
  let away = 0
  for (const play of games) {
    const scored = byId.get(play.id)
    if (scored) {
      play.isScoringPlay = true
      // Whichever side's total went up is who scored, whoever had the ball.
      play.scoringTeam = scored.home > home ? 'home' : 'away'
      home = scored.home
      away = scored.away
    } else {
      play.isScoringPlay = false
      play.scoringTeam = undefined
    }
    play.homeScore = home
    play.awayScore = away
  }
}

export function normalizePlays(response: EspnSummaryResponse): GamePlay[] {
  // Which drive each play came from, so the possessing team survives the
  // flattening. Keyed on the play object itself, which sorting and dedup
  // below pass through by reference rather than copying.
  const driveTeamByPlay = new Map<EspnPlay, { id?: string; abbreviation?: string }>()
  const collect = (drive: EspnDrive | undefined): EspnPlay[] => {
    const plays = drive?.plays ?? []
    if (drive?.team) for (const play of plays) driveTeamByPlay.set(play, drive.team)
    // Sorted inside the drive, and only inside it — see below.
    return sortPlaysChronologically(plays)
  }

  const previousPlays = (response.drives?.previous ?? []).flatMap(collect)
  const currentPlays = collect(response.drives?.current)
  const fromDrives = [...previousPlays, ...currentPlays]

  // Fallback: some responses come back with no usable drive data even for a
  // game that has plainly been scored in. The summary carries a separate
  // top-level scoringPlays array, so rather than showing nothing, fall back
  // to that — a scoring-plays-only feed beats an empty panel. Its entries
  // are play objects like the ones inside drives, and everything below is
  // optional-chained, so a response without it just yields [] as before.
  const usingScoringPlaysOnly = fromDrives.length === 0 && (response.scoringPlays?.length ?? 0) > 0

  // The drives are the spine, and they are not sorted against each other.
  //
  // ESPN stamps a live drive's plays with the clock the drive *began* on
  // and backfills the real times later. Caught in Cincinnati at Alabama:
  // five plays of an Alabama drive all carried Q1 3:20, while the
  // Cincinnati punt that handed them the ball — the play immediately
  // before — carried 3:10. Sorted as one list by clock, 3:20 is earlier
  // than 3:10, so the whole drive sank below the punt that started it and
  // the feed read as if Alabama had been driving before they had the ball.
  //
  // A drive already knows what the clock here does not. ESPN publishes
  // them in the order they were played, with each one's plays in the order
  // they happened, so that order is kept as it arrives and the sort above
  // settles only the plays within a single drive — which is every case it
  // was written for. The scoring-plays fallback has no drives to go on, so
  // it is still sorted as one list.
  const ordered = usingScoringPlaysOnly ? sortPlaysChronologically([...(response.scoringPlays ?? [])]) : fromDrives

  const seen = new Set<string>()
  const deduped = ordered.filter((p) => {
    // ESPN's own play id first. Confirmed live that the in-progress drive
    // arrives twice — as `drives.current` and as the last entry of
    // `drives.previous`, same drive id — so every one of its plays is in
    // this list twice. Text and clock caught that only while both copies
    // read identically, and they need not: each play carries a `modified`
    // stamp, and ESPN does revise wording, so a play revised in one copy
    // and not the other showed up as two plays.
    const key = p.id || `${p.period?.number ?? ''}|${p.clock?.displayValue ?? ''}|${p.text ?? ''}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  const games = deduped.map((p) => toGamePlay(p, driveTeamByPlay.get(p))).filter((p): p is GamePlay => p !== null)

  // ESPN's own scoringPlay flag isn't reliable — confirmed live, it was set
  // on plays whose score hadn't actually changed (a kickoff and a later
  // first-down completion both showing up under the "Scoring" filter, well
  // after the field goal that actually scored). Derive it ourselves instead,
  // walking forward through `games`, which is still oldest-first here.
  //
  // A score that goes *down* between plays is two completely different
  // things, and both were seen within a day of each other:
  //
  //  - A stale snapshot. On a finished game a touchdown carried 14-28 with
  //    its two-point try already counted, the timeout thirteen seconds
  //    later carried 14-26, and the penalty after that was back at 14-28.
  //    Nothing happened; that middle row just hadn't caught up.
  //  - Points actually coming off. A touchdown was called back — "TOUCHDOWN!
  //    nullified by penalty ... NO PLAY" — and the six points went with it,
  //    for good.
  //
  // What tells them apart is whether the higher score ever comes back. A
  // stale row is a dip: the very next play or two is back where it was. A
  // nullified score is a step down that stays down. So a decrease is only
  // ignored when the previous maximum returns within the next couple of
  // plays; otherwise it is taken at face value, the baseline drops with it,
  // and the plays that had already been credited with those points are
  // walked back and uncredited — the touchdown itself included, since it is
  // no longer a scoring play and no longer shows six points it didn't get.
  //
  // The baseline starts at 0-0, which is where every football game starts.
  // That lets the very first play count — a kickoff returned for a
  // touchdown is a real thing — and it makes the scoring-plays fallback
  // work without a special case, since every entry in that list scored by
  // definition.
  // ESPN's own scoring plays, when they add up to the official score, say
  // exactly what the score was after every play. Everything below this is
  // the fallback for when they don't: heuristics that infer the scoring
  // from the drives feed's own running score, which is what has to be done
  // when there is nothing better to go on.
  const authoritative = authoritativeScores(response)
  if (authoritative && !usingScoringPlaysOnly) {
    applyAuthoritativeScores(games, authoritative)
    for (const play of games) {
      if (play.isScoringPlay) play.text = cleanPlayText(play.text, true)
    }
    return games
  }

  let maxHomeScore = 0
  let maxAwayScore = 0
  for (let i = 0; i < games.length; i += 1) {
    const play = games[i]
    const home = settledScore(games, i, 'homeScore', maxHomeScore)
    const away = settledScore(games, i, 'awayScore', maxAwayScore)

    const homeScored = home.value > maxHomeScore
    const awayScored = away.value > maxAwayScore
    const scored = homeScored || awayScored

    // The score went up on a row that cannot have scored — a lagging
    // snapshot. Give the points to the most recent play that could have
    // scored them, and carry the new score forward from there so the rows
    // in between stop reporting the old one.
    let creditIndex = i
    if (scored && cannotHaveScored(play.text)) {
      for (let j = i - 1; j >= 0 && i - j <= SCORE_LAG_LOOKBACK; j -= 1) {
        // Never across a quarter boundary: points moved into the previous
        // quarter come straight off the box score, which is worked out from
        // these same snapshots.
        if (games[j].period !== play.period) break
        if (!cannotHaveScored(games[j].text)) {
          creditIndex = j
          break
        }
      }
    }

    if (scored) {
      const scorer = games[creditIndex]
      scorer.isScoringPlay = true
      // Who the crest beside it belongs to. The team whose score went up
      // scored, whoever happened to have the ball.
      scorer.scoringTeam = homeScored ? 'home' : 'away'
      for (let j = creditIndex; j < i; j += 1) {
        games[j].homeScore = home.value
        games[j].awayScore = away.value
      }
    }

    if (home.rolledBack) uncredit(games, i, 'homeScore', home.value, 'home')
    if (away.rolledBack) uncredit(games, i, 'awayScore', away.value, 'away')

    play.homeScore = home.value
    play.awayScore = away.value
    maxHomeScore = home.value
    maxAwayScore = away.value
  }

  // Applied only once the flags above are settled: a play that gets
  // uncredited must not keep the wording of a scoring play.
  for (const play of games) {
    if (play.isScoringPlay) play.text = cleanPlayText(play.text, true)
  }

  // Chronological, oldest first: the order the game was played in. It used
  // to be reversed here for a newest-first feed, which meant the play-by-play
  // read backwards — Q4 before Q3, and inside a quarter the later play above
  // the earlier one.
  return games
}

/** What the summary response actually contained, for the "what came back?"
 * detail in an empty stats panel. ESPN's API isn't reachable from the build
 * environment, so this is how a real payload's shape gets reported from the
 * device that can reach it — facts instead of a guess about why a panel is
 * empty. */
export interface SummaryDiagnostics {
  eventId: string
  competitionId: string
  /** Filled in by useGameSummary from the core-API fallback requests. */
  coreStats?: string
  coreCompetitors?: string
  corePlays?: string
  pbpSource: string
  plays: string
  wantTeams: string
  boxTeams: string
  boxPlayers: string
  statNames: string
  leaders: string
  keys: string
  /** Exactly what the in-progress drive says about where it began. The field
   * bar's drive fill depends on this and nothing here can see a live
   * response, so it is reported rather than assumed. */
  currentDrive: string
}

/** "59/GT:14" — how a section identifies a team, and how much it carries.
 * Reported side by side with the ids Slate is matching on, because a
 * section that has two entries while the panel renders nothing is either a
 * failed match or genuinely empty statistics, and only these two lines
 * together tell them apart. */
function describeEntries(
  entries: { team: { id: string; abbreviation?: string }; statistics?: unknown[] }[] | undefined,
): string {
  if (!entries) return '(absent)'
  if (entries.length === 0) return '0'
  return entries.map((e) => `${e.team.id}/${e.team.abbreviation ?? '?'}:${e.statistics?.length ?? 0}`).join(' ')
}

/** Per-team player categories that actually carry athletes, e.g.
 * "38/COLO: passing:1 rushing:4". A category list with no athletes in it is
 * a skeleton ESPN sends whether or not it has data, so the athlete count —
 * not the category count — is what says whether anything is recoverable. */
function describePlayerEntries(entries: EspnBoxscorePlayerEntry[] | undefined): string {
  if (!entries) return '(absent)'
  if (entries.length === 0) return '0'
  return entries
    .map((entry) => {
      const categories = entry.statistics ?? []
      const label = `${entry.team.id}/${entry.team.abbreviation ?? '?'}`
      const populated = categories.filter((c) => (c.athletes?.length ?? 0) > 0)
      if (populated.length === 0) return `${label}: ${categories.length} cats, 0 athletes`
      return `${label}: ${populated.map((c) => `${c.name}:${c.athletes.length}`).join(' ')}`
    })
    .join(' · ')
}

function describeLeaderEntries(entries: EspnSummaryLeadersEntry[] | undefined): string {
  if (!entries) return '(absent)'
  if (entries.length === 0) return '0'
  return entries
    .map((entry) => {
      const categories = entry.leaders ?? []
      const label = `${entry.team?.id ?? '?'}/${entry.team?.abbreviation ?? '?'}`
      if (categories.length === 0) return `${label}: none`
      return `${label}: ${categories.map((c) => `${c.name}:${c.leaders?.length ?? 0}`).join(' ')}`
    })
    .join(' · ')
}

/** The in-progress drive's start, verbatim, for the diagnostics panel: which
 * keys it carries and what they say. A drive fill that looks wrong is
 * answerable from this line alone. */
function describeCurrentDrive(drive: EspnDrive | undefined): string {
  if (!drive) return '(no current drive)'
  const start = drive.start
  if (!start) return `team ${drive.team?.abbreviation ?? drive.team?.id ?? '?'}, no start`
  const parts = Object.entries(start).map(([k, v]) => `${k}=${JSON.stringify(v)}`)
  return `team ${drive.team?.abbreviation ?? drive.team?.id ?? '?'} · start{ ${parts.join(' ')} }`
}

export function summaryDiagnostics(
  response: EspnSummaryResponse,
  eventId: string,
  competitionId: string,
  home: TeamIdentity,
  away: TeamIdentity,
): SummaryDiagnostics {
  const drives = (response.drives?.previous?.length ?? 0) + (response.drives?.current ? 1 : 0)
  const teams = response.boxscore?.teams
  const firstWithStats = teams?.find((t) => (t.statistics?.length ?? 0) > 0)
  return {
    eventId,
    competitionId,
    pbpSource: response.header?.competitions?.[0]?.playByPlaySource ?? '(absent)',
    plays: `${drives} drives, ${response.scoringPlays?.length ?? 0} scoring`,
    wantTeams: `${home.id}/${home.abbreviation ?? '?'} vs ${away.id}/${away.abbreviation ?? '?'}`,
    boxTeams: describeEntries(teams),
    boxPlayers: describePlayerEntries(response.boxscore?.players),
    statNames:
      firstWithStats?.statistics
        ?.slice(0, 4)
        .map((st) => st.name)
        .join(', ') ?? '(no stats)',
    leaders: describeLeaderEntries(response.leaders),
    keys: Object.keys(response).join(', ') || '(none)',
    currentDrive: describeCurrentDrive(response.drives?.current),
  }
}

// --- ESPN core API fallback (sports.core.api.espn.com) --------------------
// Reached for only when the summary endpoint comes back empty. Confirmed
// necessary against a real game whose summary returned nothing but empty
// containers; this is a different backing store, not a different spelling
// of the same one.

const CORE_URL = 'https://sports.core.api.espn.com/v2/sports/football/leagues/college-football'

/** The competition id equals the event id for CFB (sportsdataverse defaults
 * `cid` to `event_id` for exactly this reason). */
function coreCompetitionPath(eventId: string, competitionId: string): string {
  return `${CORE_URL}/events/${eventId}/competitions/${competitionId}`
}

/** ESPN hands back `$ref` links as http://, which a page served over https
 * refuses to load as mixed content. Upgrade them rather than silently
 * losing every linked resource. */
function upgradeRef(url: string): string {
  return url.replace(/^http:\/\//, 'https://')
}

/** Requests that back a visible loading state get a deadline. Without one a
 * stalled connection leaves the panel spinning indefinitely with no way
 * back — an error at least settles into a message and a retry. */
const REQUEST_TIMEOUT_MS = 12_000

function timeoutSignal(): AbortSignal | undefined {
  // Safari gained AbortSignal.timeout in 16.4; older browsers simply get
  // the previous no-deadline behaviour rather than a crash.
  return typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(REQUEST_TIMEOUT_MS) : undefined
}

async function getCoreJson<T>(url: string, label: string): Promise<T> {
  const res = await fetch(upgradeRef(url), { ...LIVE_FETCH, signal: timeoutSignal() })
  if (!res.ok) throw new Error(`${label} HTTP ${res.status}`)
  return res.json() as Promise<T>
}

/** Core `$ref` URLs end in the resource id, e.g. .../teams/59?lang=en. */
function idFromRef(ref: string | undefined, resource: string): string | undefined {
  return ref?.match(new RegExp(`/${resource}/(\\d+)`))?.[1]
}

function competitorTeamId(competitor: EspnCoreCompetitor): string | undefined {
  return competitor.team?.id ?? idFromRef(competitor.team?.$ref, 'teams')
}

export interface CoreTeamStatsPair {
  home?: EspnCoreStatisticsResponse
  away?: EspnCoreStatisticsResponse
  /** What the competitors collection actually contained, for the details
   * panel — reported rather than inferred, same as everything else here. */
  competitorSummary: string
}

/**
 * Both teams' core statistics, resolved by following ESPN's own links
 * instead of constructing a path.
 *
 * The previous version built `/competitors/{teamId}/statistics` directly,
 * which assumes a competitor is addressed by its *team* id — a guess, and
 * one that 404s while `/plays` on the same competition returns 200. The
 * competitors collection gives each competitor's own id and a link to its
 * statistics, so use those. Collection items are often `{$ref}` stubs, so
 * unresolved ones are fetched. One call covers both teams, so the shared
 * competitors request isn't made twice.
 */
export async function fetchCoreTeamStats(
  eventId: string,
  competitionId: string,
  homeTeamId: string,
  awayTeamId: string,
): Promise<CoreTeamStatsPair> {
  const list = await getCoreJson<EspnCoreCompetitorsResponse>(
    `${coreCompetitionPath(eventId, competitionId)}/competitors`,
    'core competitors',
  )
  const items = list.items ?? []

  const resolved = await Promise.all(
    items.map(async (item) => {
      if (item.statistics || item.team) return item
      if (!item.$ref) return item
      return getCoreJson<EspnCoreCompetitor>(item.$ref, 'core competitor').catch(() => item)
    }),
  )

  const competitorSummary =
    resolved.length === 0
      ? 'no competitors'
      : resolved
          .map((c) => `${c.id ?? '?'}/team ${competitorTeamId(c) ?? '?'}${c.statistics?.$ref ? '' : ' (no stats link)'}`)
          .join(' · ')

  const statsFor = async (teamId: string): Promise<EspnCoreStatisticsResponse | undefined> => {
    const match = resolved.find((c) => competitorTeamId(c) === teamId)
    const ref = match?.statistics?.$ref
    if (!ref) return undefined
    return getCoreJson<EspnCoreStatisticsResponse>(ref, 'core statistics').catch(() => undefined)
  }

  const [home, away] = await Promise.all([statsFor(homeTeamId), statsFor(awayTeamId)])
  return { home, away, competitorSummary }
}

export async function fetchCorePlays(eventId: string, competitionId: string): Promise<EspnCorePlaysResponse> {
  return getCoreJson<EspnCorePlaysResponse>(`${coreCompetitionPath(eventId, competitionId)}/plays?limit=1000`, 'core plays')
}

/** This API varies its container shapes between endpoints, so nothing here
 * assumes a field is an array just because it usually is. */
function asArray<T>(value: T[] | T | undefined): T[] {
  if (value === undefined || value === null) return []
  return Array.isArray(value) ? value : [value]
}

/**
 * The stat categories from a core statistics response, whichever shape it
 * arrived in: `splits` as a list, `splits` as a single object, or
 * `categories` at the top level.
 *
 * The single-object form is what season team statistics actually return,
 * and treating it as a list crashed the app with "(e.splits ?? []).flatMap
 * is not a function" — a blank screen, since this runs during render.
 * Every core-stats consumer goes through here so that can't diverge again.
 */
function coreCategories(response: EspnCoreStatisticsResponse | undefined): EspnCoreStatCategory[] {
  if (!response) return []
  const fromSplits = asArray(response.splits).flatMap((split) => asArray(split?.categories))
  return fromSplits.length > 0 ? fromSplits : asArray(response.categories)
}

/**
 * Flattens the core API's split/category/stat nesting into the same flat
 * `{name, displayValue}` list the summary's box score uses, so the existing
 * BOX_SCORE_STAT_DEFS work against it unchanged. Core and site occasionally
 * spell the same stat differently (yardsPerPassAttempt vs yardsPerPass), so
 * the site spelling is added as an alias where they diverge rather than
 * duplicating the stat definitions.
 */
const CORE_STAT_ALIASES: Record<string, string> = {
  yardsPerPassAttempt: 'yardsPerPass',
  yardsPerRushingAttempt: 'yardsPerRushAttempt',
  netTotalYards: 'totalYards',
  totalOffensiveYards: 'totalYards',
}

export function flattenCoreStats(response: EspnCoreStatisticsResponse | undefined): { name: string; displayValue: string }[] {
  const flat: { name: string; displayValue: string }[] = []
  const seen = new Set<string>()
  const push = (name: string | undefined, displayValue: string | undefined) => {
    if (!name || displayValue === undefined || seen.has(name)) return
    seen.add(name)
    flat.push({ name, displayValue })
  }
  for (const category of coreCategories(response)) {
    for (const stat of asArray(category.stats)) {
      const displayValue = stat.displayValue ?? (stat.value !== undefined ? String(stat.value) : undefined)
      push(stat.name, displayValue)
      const alias = stat.name ? CORE_STAT_ALIASES[stat.name] : undefined
      push(alias, displayValue)
    }
  }
  return flat
}

/** Builds the same GameBoxScore shape from core stats, so the UI renders it
 * identically to a summary-sourced one. Leaders aren't available here — the
 * core equivalent is a separate per-team request — so they stay empty. */
export function boxScoreFromCoreStats(
  home: EspnCoreStatisticsResponse | undefined,
  away: EspnCoreStatisticsResponse | undefined,
  response: EspnSummaryResponse,
  homeTeamId: string,
  awayTeamId: string,
): GameBoxScore {
  const homeStats = flattenCoreStats(home)
  const awayStats = flattenCoreStats(away)
  const teamStats: TeamStatLine[] = []
  for (const def of BOX_SCORE_STAT_DEFS) {
    const homeValue = def.get({ stats: homeStats, response, teamId: homeTeamId, teamAbbreviation: '' })
    const awayValue = def.get({ stats: awayStats, response, teamId: awayTeamId, teamAbbreviation: '' })
    if (homeValue !== undefined && awayValue !== undefined) {
      teamStats.push({ label: def.label, homeValue, awayValue, invert: def.invert })
    }
  }
  // The core API fallback carries team totals only — no per-athlete lines —
  // so the player sections stay empty and simply don't render.
  return { teamStats, homeLeaders: [], awayLeaders: [], homePlayers: [], awayPlayers: [] }
}

/** Core plays are the same objects the summary nests inside drives, so this
 * reuses the summary path wholesale — dedupe, score-delta scoring detection
 * and the 1ST DOWN cleanup all apply identically. */
export function normalizeCorePlays(response: EspnCorePlaysResponse | undefined): GamePlay[] {
  if (!response?.items?.length) return []
  return normalizePlays({ drives: { previous: [{ plays: response.items }] } })
}

/** Names the core API actually returned, for the empty-panel details — the
 * same "report it, don't infer it" loop that identified this problem. */
export function describeCoreStats(response: EspnCoreStatisticsResponse | undefined): string {
  if (!response) return '(not fetched)'
  const categories = coreCategories(response)
  if (categories.length === 0) return 'no categories'
  const total = categories.reduce((n, c) => n + (c.stats?.length ?? 0), 0)
  return `${categories.length} cats, ${total} stats: ${categories.map((c) => c.name ?? '?').join(' ')}`
}

// --- Season-long team stats (pre-game only) --------------------------------
// A separate per-team endpoint, fetched only pre-game for the season stat
// comparison shown alongside season leaders. Shape confirmed against a real
// response (site.api.espn.com/.../teams/{id}/statistics): results.stats.
// categories is the team's own offensive/special-teams production;
// results.opponent is the *same* category shape but for what opponents did
// against this team — that's where "allowed" (defensive) numbers come
// from, since this endpoint has no separate offense-vs-defense split of
// its own. Note: results.opponent only carries passing/rushing/receiving/
// general/scoring categories (no miscellaneous/defensive), so allowed-side
// first downs and 3rd-down% aren't available here.

const TEAMS_URL = 'https://site.api.espn.com/apis/site/v2/sports/football/college-football/teams'

/** ESPN's CFB season spans Aug-Jan; a game in Jan-Jun belongs to the season
 * that started the previous fall (bowls/playoffs run into January). */
export function seasonYearFromDate(iso: string): number {
  const d = new Date(iso)
  const month = d.getUTCMonth() // 0 = Jan
  return month <= 5 ? d.getUTCFullYear() - 1 : d.getUTCFullYear()
}

/** Without an explicit season, this endpoint silently falls back to the
 * most recently *completed* season instead of the in-progress one (seen
 * live: a request in the 2026 season returned full 2025 postseason stats,
 * 12 games played, with no error) — so the year must be forced. seasontype
 * 2 = regular season, matching what's actually in progress right now. */
export async function fetchTeamSeasonStats(teamId: string, year: number): Promise<EspnTeamStatisticsResponse> {
  const res = await fetch(`${TEAMS_URL}/${teamId}/statistics?season=${year}&seasontype=2`, { signal: timeoutSignal() })
  // A team that hasn't played yet has no statistics resource at all. That's
  // an empty season, not a failure — returning an empty response lets the
  // page say "no stats posted yet" instead of "couldn't load".
  if (res.status === 404) return {}
  if (!res.ok) {
    throw new Error(`ESPN team statistics request failed: ${res.status}`)
  }
  return res.json() as Promise<EspnTeamStatisticsResponse>
}

function flattenStatCategories(categories: EspnTeamStatCategory[] | undefined): Map<string, EspnTeamStatEntry> {
  const map = new Map<string, EspnTeamStatEntry>()
  for (const category of categories ?? []) {
    for (const stat of category.stats ?? []) {
      // First occurrence wins: a few stat names (e.g. totalPointsPerGame)
      // repeat across categories with the same value, except "scoring",
      // which computes it differently — categories are ordered with
      // passing/rushing/receiving first, so this always keeps the
      // consistent value.
      if (!map.has(stat.name)) map.set(stat.name, stat)
    }
  }
  return map
}

function statDisplay(map: Map<string, EspnTeamStatEntry>, name: string): string | undefined {
  return map.get(name)?.displayValue
}

/**
 * A season total divided by games played, to one decimal.
 *
 * For the rows ESPN publishes only as a total. This used to be a flag on
 * `statDisplay` that preferred `perGameDisplayValue` and fell back to
 * `displayValue` — which meant a stat ESPN sends no per-game value for
 * printed its season total under a "Per Game" label and said nothing. In
 * Iowa at Tennessee that read "First Downs Per Game 243 / 252", the whole
 * season's worth, against rows beside it that really were per-game.
 *
 * Computed rather than read, because ESPN's own `firstDownsPerGame` is
 * wrong: it comes back as 2025.00 for Iowa and 2100.00 for Tennessee —
 * the real figure multiplied by a hundred — and ranks every team tied
 * first. `firstDowns` and `gamesPlayed` are both in this payload and
 * divide exactly.
 */
function perGameDisplay(map: Map<string, EspnTeamStatEntry>, name: string): string | undefined {
  const total = map.get(name)?.value
  const games = map.get('gamesPlayed')?.value
  if (total === undefined || games === undefined || games <= 0) return undefined
  return (total / games).toFixed(1)
}

/**
 * A season total of seconds, as an average game's mm:ss.
 *
 * Time of possession is the one row that cannot be a decimal: 1837.5
 * seconds a game means nothing, and 30:38 is the number people compare.
 * The comparison bar parses mm:ss already, so this reads the same as the
 * live game's own Time of Possession row.
 */
function perGameClock(map: Map<string, EspnTeamStatEntry>, name: string): string | undefined {
  const total = map.get(name)?.value
  const games = map.get('gamesPlayed')?.value
  if (total === undefined || games === undefined || games <= 0) return undefined
  const seconds = Math.round(total / games)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

interface SeasonStatDef {
  label: string
  section: TeamProfileSection
  /** The ESPN stat this row reads, used to look up a national rank on the
   * team page. Optional so a derived row — one with no single underlying
   * stat, and so no rank — remains expressible. */
  rankKey?: string
  // Lower is better for allowed/defense stats (and for turnovers) — flips
  // which team's bar segment reads as "ahead" rather than just "bigger".
  invert?: boolean
  get: (own: Map<string, EspnTeamStatEntry>) => string | undefined
}

const SEASON_STAT_DEFS: SeasonStatDef[] = [
  // Offense
  { label: 'Points Per Game', section: 'offense', rankKey: 'totalPointsPerGame', get: (own) => statDisplay(own, 'totalPointsPerGame') },
  // "yardsPerGame" lives inside ESPN's passing category despite meaning
  // total offensive yards per game — confirmed against the real payload.
  { label: 'Total Yards Per Game', section: 'offense', rankKey: 'yardsPerGame', get: (own) => statDisplay(own, 'yardsPerGame') },
  { label: 'Passing Yards Per Game', section: 'offense', rankKey: 'passingYardsPerGame', get: (own) => statDisplay(own, 'passingYardsPerGame') },
  { label: 'Rushing Yards Per Game', section: 'offense', rankKey: 'rushingYardsPerGame', get: (own) => statDisplay(own, 'rushingYardsPerGame') },
  // Per game is computed here; see perGameDisplay. The rank stays ESPN's
  // rank for the season total, which is the only sound one they publish —
  // teams have played 12 or 13 games, so it orders all but identically.
  { label: 'First Downs Per Game', section: 'offense', rankKey: 'firstDowns', get: (own) => perGameDisplay(own, 'firstDowns') },
  { label: 'Passing Yards Per Play', section: 'offense', rankKey: 'yardsPerPassAttempt', get: (own) => statDisplay(own, 'yardsPerPassAttempt') },
  { label: 'Rushing Yards Per Play', section: 'offense', rankKey: 'yardsPerRushAttempt', get: (own) => statDisplay(own, 'yardsPerRushAttempt') },
  // Sent as "69-159", the same converted-of-attempted pair the live game's
  // own 3rd Down % row shows — and the form the comparison bar reads as a
  // rate. The percentage ESPN also sends (`thirdDownConvPct`, "43.40")
  // would be printed with a % sign, which the bar cannot parse at all, so
  // the row would arrive with no bar under it.
  { label: '3rd Down %', section: 'offense', rankKey: 'thirdDownConvPct', get: (own) => statDisplay(own, 'thirdDownEff') },
  // Defence is not in this response. It used to be read from
  // `results.opponent` — what opponents did against this team — which does
  // not exist: the real payload carries `results.stats` and nothing else,
  // and every allowed-yardage row silently evaluated to undefined, so the
  // whole Defense block was missing from both screens that show these.
  // Those rows are derived from the other side of a team's own box scores
  // now; see seasonDefenseRows. Nothing defensive belongs in this list.
  // Turnovers — giving the ball away is bad (fewer is better), taking it
  // away is good (more is better), so only Turnovers inverts.
  { label: 'Turnovers', section: 'turnovers', invert: true, rankKey: 'totalGiveaways', get: (own) => statDisplay(own, 'totalGiveaways') },
  { label: 'Takeaways', section: 'turnovers', rankKey: 'totalTakeaways', get: (own) => statDisplay(own, 'totalTakeaways') },
  // The rows the live game has and this did not. All three are totals in
  // the feed, so they are divided by games played for a block whose every
  // other number is per game.
  //
  // Red Zone %, the one other row the live game shows, is not here and
  // cannot be: ESPN's four season red-zone fields (redzoneScoringPct,
  // redzoneEfficiencyPct, redzoneTouchdownPct, redzoneFieldGoalPct) all
  // come back as 0.00 for every team checked. A row of zeroes is worse
  // than no row.
  { label: 'Penalties Per Game', section: 'discipline', invert: true, rankKey: 'totalPenalties', get: (own) => perGameDisplay(own, 'totalPenalties') },
  { label: 'Penalty Yards Per Game', section: 'discipline', invert: true, rankKey: 'totalPenaltyYards', get: (own) => perGameDisplay(own, 'totalPenaltyYards') },
  { label: 'Time of Possession Per Game', section: 'discipline', get: (own) => perGameClock(own, 'possessionTimeSeconds') },
]

/** The response echoes back which season it actually served under
 * `requestedSeason` — if that doesn't match what was asked for (ESPN
 * ignored the query params, or fell back again for some other reason),
 * treat it as no data rather than silently showing a stale year. */
export function normalizeSeasonStats(
  homeStats: EspnTeamStatisticsResponse,
  awayStats: EspnTeamStatisticsResponse,
  expectedYear: number,
): TeamStatLine[] {
  if (homeStats.requestedSeason?.year !== expectedYear || awayStats.requestedSeason?.year !== expectedYear) return []

  const homeOwn = flattenStatCategories(homeStats.results?.stats?.categories)
  const awayOwn = flattenStatCategories(awayStats.results?.stats?.categories)

  const lines: TeamStatLine[] = []
  for (const def of SEASON_STAT_DEFS) {
    const homeValue = def.get(homeOwn)
    const awayValue = def.get(awayOwn)
    if (homeValue !== undefined && awayValue !== undefined) {
      lines.push({ label: def.label, homeValue, awayValue, section: def.section, invert: def.invert })
    }
  }
  return lines
}

/**
 * Does ESPN have a live stats feed for this game at all? `playByPlaySource`
 * is ESPN's own flag and can literally be "none" — when it is, the payload
 * carries no drives and no team statistics no matter how far along the game
 * is, so an empty box score means "ESPN isn't covering this game" rather
 * than "Slate failed to parse it". Anything else (including a missing
 * field) is treated as "should have data", since only the explicit "none"
 * is a definite negative.
 */
export function summaryHasPlayByPlay(response: EspnSummaryResponse): boolean {
  return response.header?.competitions?.[0]?.playByPlaySource !== 'none'
}

/**
 * Finds one team's entry in a summary section keyed by ESPN team id. A
 * single id mismatch would silently blank *every* stat row, so when the id
 * lookup misses, fall back to elimination: these sections always carry
 * exactly the two teams in this game, so if the *other* team matched by id,
 * the remaining entry can only be this one. Deliberately gives up rather
 * than guessing by array position when neither id matches — showing one
 * team's stats under the other team's column would be worse than showing
 * none, and the UI now says so explicitly instead of rendering nothing.
 */
function findTeamEntry<T extends { team: { id: string; abbreviation?: string } }>(
  entries: T[] | undefined,
  team: TeamIdentity,
  otherTeam: TeamIdentity,
): T | undefined {
  if (!entries) return undefined

  const byId = entries.find((e) => e.team.id === team.id)
  if (byId) return byId

  // Abbreviation is a real identifier, not a positional guess, so it can't
  // silently swap the two columns the way an index would.
  const wantAbbreviation = team.abbreviation?.toUpperCase()
  const byAbbreviation = wantAbbreviation
    ? entries.find((e) => e.team.abbreviation?.toUpperCase() === wantAbbreviation)
    : undefined
  if (byAbbreviation) return byAbbreviation

  if (entries.length !== 2) return undefined
  const otherAbbreviation = otherTeam.abbreviation?.toUpperCase()
  const otherIndex = entries.findIndex(
    (e) => e.team.id === otherTeam.id || (otherAbbreviation !== undefined && e.team.abbreviation?.toUpperCase() === otherAbbreviation),
  )
  return otherIndex === -1 ? undefined : entries[1 - otherIndex]
}

/** Enough of a team to be recognised in a summary section — the id ESPN
 * usually keys on, plus the abbreviation to fall back to when it doesn't. */
export interface TeamIdentity {
  id: string
  abbreviation?: string
}

/** Game leaders from the summary's own top-level `leaders` array, used when
 * the player box score doesn't yield any — a real response was confirmed to
 * carry `leaders` while carrying no drives at all. */
function leadersFromSummary(response: EspnSummaryResponse, team: TeamIdentity, otherTeam: TeamIdentity): StatLeader[] {
  const entries = response.leaders
  if (!entries) return []
  const wantAbbreviation = team.abbreviation?.toUpperCase()
  const otherAbbreviation = otherTeam.abbreviation?.toUpperCase()
  const otherIndex = entries.findIndex(
    (e) => e.team?.id === otherTeam.id || (otherAbbreviation !== undefined && e.team?.abbreviation?.toUpperCase() === otherAbbreviation),
  )
  const match =
    entries.find((e) => e.team?.id === team.id) ??
    (wantAbbreviation ? entries.find((e) => e.team?.abbreviation?.toUpperCase() === wantAbbreviation) : undefined) ??
    (entries.length === 2 && otherIndex !== -1 ? entries[1 - otherIndex] : undefined)
  return parseSeasonLeaders(match?.leaders)
}

export function normalizeBoxScore(response: EspnSummaryResponse, home: TeamIdentity, away: TeamIdentity): GameBoxScore {
  const homeTeamId = home.id
  const awayTeamId = away.id
  const teams = response.boxscore?.teams
  const homeEntry = findTeamEntry<EspnBoxscoreTeamEntry>(teams, home, away)
  const awayEntry = findTeamEntry<EspnBoxscoreTeamEntry>(teams, away, home)

  const teamStats: TeamStatLine[] = []
  for (const def of BOX_SCORE_STAT_DEFS) {
    const homeValue = def.get({
      stats: homeEntry?.statistics,
      response,
      teamId: homeTeamId,
      teamAbbreviation: homeEntry?.team.abbreviation ?? '',
    })
    const awayValue = def.get({
      stats: awayEntry?.statistics,
      response,
      teamId: awayTeamId,
      teamAbbreviation: awayEntry?.team.abbreviation ?? '',
    })
    if (homeValue !== undefined && awayValue !== undefined) {
      teamStats.push({ label: def.label, homeValue, awayValue, invert: def.invert })
    }
  }

  const players = response.boxscore?.players
  const homePlayers = findTeamEntry<EspnBoxscorePlayerEntry>(players, home, away)
  const awayPlayers = findTeamEntry<EspnBoxscorePlayerEntry>(players, away, home)

  // The player box score is the richer source (it carries stat lines), so
  // it wins; the summary's own leaders array is the fallback for a response
  // that has one and not the other.
  const homeLeaders = parseGameLeaders(homePlayers)
  const awayLeaders = parseGameLeaders(awayPlayers)

  return {
    homeColor: homeEntry?.team.color ? `#${homeEntry.team.color}` : undefined,
    awayColor: awayEntry?.team.color ? `#${awayEntry.team.color}` : undefined,
    teamStats,
    homeLeaders: homeLeaders.length > 0 ? homeLeaders : leadersFromSummary(response, home, away),
    awayLeaders: awayLeaders.length > 0 ? awayLeaders : leadersFromSummary(response, away, home),
    homePlayers: normalizePlayerStats(homePlayers),
    awayPlayers: normalizePlayerStats(awayPlayers),
  }
}

// --- Team page: schedule + single-team season profile ----------------------

/**
 * The set of FBS team ids for a season, read from the core API's group-80
 * membership (80 is FBS — the same group the scoreboard already filters
 * on). Collection items are `$ref` pointers, and the team id is the
 * trailing path segment, so membership is established without fetching
 * each team.
 *
 * Used to suppress national ranks on FCS team pages: those ranks are
 * computed over FBS, so showing one next to an FCS team's numbers implies
 * a comparison that wasn't made.
 */
export async function fetchFbsTeamIds(year: number): Promise<Set<string>> {
  const ids = new Set<string>()
  let page = 1
  // Bounded rather than while(true): one page covers FBS at limit=500, and
  // a malformed pageCount shouldn't spin.
  for (let guard = 0; guard < 5; guard++) {
    const body = await getCoreJson<{ items?: (EspnCoreRef & { id?: string })[]; pageCount?: number; pageIndex?: number }>(
      `${CORE_URL}/seasons/${year}/types/2/groups/${FBS_GROUP}/teams?limit=500&page=${page}`,
      'core FBS teams',
    )
    for (const item of body.items ?? []) {
      const id = item.id ?? idFromRef(item.$ref, 'teams')
      if (id) ids.add(id)
    }
    const pageCount = body.pageCount ?? 1
    const pageIndex = body.pageIndex ?? page
    if (pageIndex >= pageCount || (body.items ?? []).length === 0) break
    page = pageIndex + 1
  }
  return ids
}

/**
 * A team's season statistics from the core API, used purely as a rank
 * source. The site endpoint's own-team categories carry no rank on any
 * copy of any stat — established by scanning every occurrence and finding
 * none — while its opponent categories do, which is why defensive rows had
 * ranks and offensive ones never could.
 *
 * Resolved by following links rather than composing a path, the same way
 * the in-game core fallback does: fetch the season team object, then its
 * statistics.$ref. Constructing the sub-path directly is what 404'd the
 * first time that API was used here.
 */
export async function fetchCoreTeamSeasonStats(teamId: string, year: number): Promise<EspnCoreStatisticsResponse> {
  const team = await getCoreJson<{ statistics?: EspnCoreRef }>(
    // Team objects sit directly under the season, NOT under a season type:
    // seasons/{year}/teams/{id}. Composing .../types/2/teams/{id} is what
    // returned "core season team HTTP 404" on a device. The statistics link
    // is then followed rather than composed, for the same reason.
    `${CORE_URL}/seasons/${year}/teams/${teamId}`,
    'core season team',
  )
  const ref = team.statistics?.$ref
  if (!ref) throw new Error('core season team has no statistics link')
  return getCoreJson<EspnCoreStatisticsResponse>(ref, 'core season statistics')
}

/**
 * name -> rank, for every core stat that carries one. Values are ignored
 * here: the site endpoint remains the source of truth for what's displayed,
 * so the two can't disagree on a number. This only fills in the rank column.
 */
export function coreRankMap(response: EspnCoreStatisticsResponse | undefined): Map<string, string> {
  const ranks = new Map<string, string>()
  if (!response) return ranks
  for (const category of coreCategories(response)) {
    for (const stat of asArray(category.stats)) {
      if (!stat.name || ranks.has(stat.name)) continue
      if (stat.rankDisplayValue) ranks.set(stat.name, stat.rankDisplayValue)
      else if (typeof stat.rank === 'number' && stat.rank > 0) ranks.set(stat.name, ordinal(stat.rank))
    }
  }
  return ranks
}

/** What the core rank source actually returned, so a still-empty rank
 * column reports itself instead of being guessed at a fourth time. */
export function describeRankSource(response: EspnCoreStatisticsResponse | undefined, error: string | undefined): string {
  if (error) return error
  if (!response) return '(not fetched)'
  const ranks = coreRankMap(response)
  if (ranks.size > 0) return `${ranks.size} ranks`
  const categories = coreCategories(response)
  const names = categories.flatMap((c) => asArray(c.stats).map((st) => st.name ?? '?')).slice(0, 6)
  return categories.length === 0 ? 'no categories' : `0 ranks in ${categories.length} cats: ${names.join(', ')}`
}

/**
 * A team's full season schedule. The events come back in the same shape the
 * scoreboard uses — competitions with competitors, status, broadcasts and a
 * venue — so normalizeEvent handles them unchanged rather than needing a
 * second parser that could drift from the first.
 */
export const REGULAR_SEASON = 2
export const POSTSEASON = 3

async function fetchScheduleSeason(teamId: string, year: number, seasonType: number): Promise<EspnTeamScheduleResponse> {
  const url = `${TEAMS_URL}/${teamId}/schedule?season=${year}&seasontype=${seasonType}`
  const res = await fetch(url, { signal: timeoutSignal() })
  if (!res.ok) throw new Error(`ESPN team schedule request failed: ${res.status}`)
  return res.json() as Promise<EspnTeamScheduleResponse>
}

/**
 * Both halves of a team's season, merged.
 *
 * Asked without a `seasontype`, this endpoint serves *whichever one is
 * current* — so from bowl week onwards a team's page showed one row, its
 * playoff game, and nothing else. Twelve games of schedule disappeared, and
 * with them every box score the player-stat totals are added up from, which
 * is why a team with a full season behind it read "No games played yet."
 * The reverse was true all season too, quietly: a finished season's bowl and
 * playoff games were never in the regular-season payload, so they were
 * missing from every past team page.
 *
 * Conference championships need no third request — ESPN files them in the
 * regular season, as week 15.
 */
export function mergeTeamSchedules(
  regular: EspnTeamScheduleResponse,
  postseason: EspnTeamScheduleResponse | undefined,
): EspnTeamScheduleResponse {
  const events = [...(regular.events ?? [])]
  const seen = new Set(events.map((event) => event.id))
  for (const event of postseason?.events ?? []) {
    if (seen.has(event.id)) continue
    seen.add(event.id)
    events.push(event)
  }
  return { ...regular, events }
}

export async function fetchTeamSchedule(teamId: string, year: number): Promise<EspnTeamScheduleResponse> {
  const [regular, postseason] = await Promise.all([
    fetchScheduleSeason(teamId, year, REGULAR_SEASON),
    // The regular season is the spine of the page: lose it and there is
    // nothing to show, so that failure is the query's. A postseason request
    // that fails costs at most a bowl row, and failing the whole schedule
    // over it would be the bug above all over again in the other direction.
    fetchScheduleSeason(teamId, year, POSTSEASON).catch(() => undefined),
  ])
  return mergeTeamSchedules(regular, postseason)
}

/**
 * The team's own current record, from the team object the schedule
 * endpoint returns alongside the events.
 *
 * Preferred over the record carried by whatever opened the page. A team
 * reached from a game in October carries its record *as of that game*, so
 * Nebraska's page opened from their Indiana game would read 5-1 in
 * November. This is the team's record now, which is what a page about the
 * team should say.
 */
export function teamRecordFromSchedule(response: EspnTeamScheduleResponse | undefined): string | undefined {
  return overallRecordFrom(response?.team?.record?.items)
}

/**
 * Which record fields ESPN actually sent on a schedule's competitors.
 *
 * Shown on the page only when no opponent has a readable record, for the
 * same reason the standings screen names its stats: the payload cannot be
 * opened from the build environment, so without this a missing column is
 * another round of guessing. One competitor's entries are enough to
 * identify the shape.
 */
export function describeScheduleRecords(response: EspnTeamScheduleResponse | undefined): string {
  for (const event of response?.events ?? []) {
    for (const competitor of event.competitions?.[0]?.competitors ?? []) {
      const entries = competitor.records ?? competitor.record
      if (!entries || entries.length === 0) continue
      return entries
        .slice(0, 6)
        .map((e) => `${e.type ?? e.name ?? '?'}=${e.summary ?? e.displayValue ?? '?'}`)
        .join(', ')
    }
  }
  return ''
}

export function normalizeTeamSchedule(response: EspnTeamScheduleResponse | undefined): Game[] {
  return (response?.events ?? [])
    .map(normalizeEvent)
    .filter((g): g is Game => g !== null)
    .sort((a, b) => a.startDate.localeCompare(b.startDate))
}

/** One row on a team's own season profile: the value, and its national rank
 * when ESPN actually supplies one. */
export interface TeamProfileStat {
  label: string
  value: string
  section: TeamProfileSection
  rank?: string
}

/**
 * A stat's national rank, searched across every category rather than the
 * deduped value map.
 *
 * flattenStatCategories keeps the *first* occurrence of a repeated stat
 * name, deliberately, because the categories disagree on the value. But
 * ranks aren't always on that first copy: a team's own stats came back with
 * ranks only on the later duplicates, so reading through the map showed
 * ranks for every defensive row (whose categories barely duplicate) and
 * none at all on offense. Scanning every occurrence can only find a rank
 * the map would have missed — it never changes the displayed value.
 *
 * Still returns undefined when no copy carries one, rather than inventing a
 * placeholder that reads as data.
 */
function statRank(categories: EspnTeamStatCategory[] | undefined, name: string): string | undefined {
  for (const category of categories ?? []) {
    for (const stat of category.stats ?? []) {
      if (stat.name !== name) continue
      if (stat.rankDisplayValue) return stat.rankDisplayValue
      if (typeof stat.rank === 'number' && stat.rank > 0) return ordinal(stat.rank)
    }
  }
  return undefined
}

function ordinal(n: number): string {
  const rem100 = n % 100
  if (rem100 >= 11 && rem100 <= 13) return `${n}th`
  const suffix = ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'
  return `${n}${n % 10 <= 3 ? suffix : 'th'}`
}

/**
 * The same stat set the pre-game comparison uses, rendered for one team on
 * its own. Reusing SEASON_STAT_DEFS keeps the two surfaces from drifting —
 * a stat added to the matchup comparison shows up here too.
 */
export function normalizeTeamProfile(
  response: EspnTeamStatisticsResponse | undefined,
  expectedYear: number,
  coreRanks?: Map<string, string>,
  /** National ranks are computed over FBS, so an FCS team gets none at all
   * — a rank beside its numbers would imply a comparison nobody made. */
  showRanks = true,
): TeamProfileStat[] {
  if (!response) return []
  // Same guard as the comparison: this endpoint silently serves a completed
  // season when the requested one has no data yet, and stale numbers are
  // worse than none.
  if (response.requestedSeason?.year !== expectedYear) return []

  const ownCategories = response.results?.stats?.categories
  const own = flattenStatCategories(ownCategories)

  const rows: TeamProfileStat[] = []
  for (const def of SEASON_STAT_DEFS) {
    const value = def.get(own)
    if (value === undefined) continue
    // The site payload's own-team categories carry no ranks, so a row falls
    // back to the core API's season ranks.
    const rank = showRanks && def.rankKey ? (statRank(ownCategories, def.rankKey) ?? coreRanks?.get(def.rankKey)) : undefined
    rows.push({ label: def.label, value, section: def.section, rank })
  }
  return rows
}
