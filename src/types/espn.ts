// Shape of the (unofficial) ESPN college football scoreboard response.
// Only the fields Slate actually reads are typed here — the real payload
// carries a lot more. See README for the endpoint caveat.

export interface EspnLogo {
  href: string
  width: number
  height: number
  alt?: string
  rel: string[]
}

export interface EspnTeam {
  id: string
  location: string
  name?: string
  abbreviation: string
  displayName: string
  shortDisplayName: string
  color?: string
  alternateColor?: string
  // The scoreboard endpoint typically gives a single `logo` URL; the richer
  // `logos` array (with rel tags like "dark") shows up on other ESPN
  // endpoints (e.g. /teams/{id}) and occasionally here too — handle both.
  logo?: string
  logos?: EspnLogo[]
  /** Present on the team-schedule endpoint's own `team` object, where it is
   * the team's current record rather than its record as of some game. */
  record?: { items?: EspnRecord[] }
}

export interface EspnCurrentRank {
  current: number
}

export interface EspnRecord {
  name?: string
  type?: string
  /** The scoreboard spells the record `summary`; the team-schedule endpoint
   * spells the same thing `displayValue`. Both optional, because an entry
   * carrying neither is one this app can't read — see overallRecordFrom.
   *
   * This is the third ESPN field to come in two spellings (scores, the
   * `record`/`records` key, now this), and reading only the first is what
   * left a team's schedule with no opponent records on it. */
  summary?: string
  displayValue?: string
}

export interface EspnLeaderAthlete {
  displayValue: string
  athlete?: { displayName: string }
}

export interface EspnLeaderCategory {
  name: string
  displayName?: string
  leaders?: EspnLeaderAthlete[]
}

export interface EspnCompetitor {
  id: string
  homeAway: 'home' | 'away'
  winner?: boolean
  team: EspnTeam
  /** The scoreboard sends a plain string; the team-schedule endpoint sends
   * an object. Both are handled — reading only the string shape produced
   * NaN scores on a team's schedule. */
  score?: string | number | { value?: number; displayValue?: string }
  curatedRank?: EspnCurrentRank
  records?: EspnRecord[]
  /** Same data under a different key: the scoreboard sends `records`, the
   * team-schedule endpoint sends `record`. Reading only the first is why a
   * team's schedule had no opponent records to show. */
  record?: EspnRecord[]
  leaders?: EspnLeaderCategory[]
}

export interface EspnStatusType {
  id: string
  name: string
  state: 'pre' | 'in' | 'post'
  completed: boolean
  description: string
  detail: string
  shortDetail: string
}

export interface EspnStatus {
  clock?: number
  displayClock?: string
  period?: number
  type: EspnStatusType
}

/** Who is showing the game. The scoreboard sends `names: ["NBC"]`; a team's
 * schedule sends no `names` at all, carrying the network on the broadcast
 * itself or under `media`. Every field is optional because any of them can
 * be the one that's missing. */
export interface EspnBroadcast {
  market?: string | { id?: string; type?: string }
  names?: string[]
  shortName?: string
  name?: string
  media?: { shortName?: string; callLetters?: string; name?: string }
}

export interface EspnSituation {
  possession?: string
  // Field-position fields — best-effort/unverified, same caveat as the
  // play-by-play and box score shapes below. yardLine is assumed to be
  // 0-100 measured from the possessing team's own goal line (the usual
  // convention for this endpoint).
  down?: number
  distance?: number
  yardLine?: number
  possessionText?: string
  isRedZone?: boolean
  /** ESPN's own formatted down and distance — "2nd & 3" and "2nd & 3 at
   * UK 38". Carried because the numeric `down` beside them is not always
   * populated when these are: during a timeout it came back outside 1-4
   * while ESPN's own app went on showing "2nd & 3". Preferred over
   * formatting the numbers ourselves for that reason. */
  shortDownDistanceText?: string
  downDistanceText?: string
}

export interface EspnCompetitionNote {
  /** "College Football Playoff Quarterfinal at the Vrbo Fiesta Bowl" — how
   * a postseason game says which round it is. The only place the feed says
   * so: nothing else on the event distinguishes a playoff game from the
   * Boca Raton Bowl. */
  headline?: string
  type?: string
}

export interface EspnCompetition {
  id: string
  date: string
  notes?: EspnCompetitionNote[]
  competitors: EspnCompetitor[]
  status: EspnStatus
  broadcasts?: EspnBroadcast[]
  /** False when the kickoff time isn't set yet. ESPN still sends a `date`
   * for such a game — midnight Eastern on the day it will be played — which
   * is a placeholder, not a time. */
  timeValid?: boolean
  situation?: EspnSituation
  venue?: { fullName?: string }
}

export interface EspnEvent {
  id: string
  date: string
  name: string
  shortName: string
  competitions: EspnCompetition[]
  status: EspnStatus
}

export interface EspnScoreboardResponse {
  events: EspnEvent[]
  // Present when the scoreboard is fetched without an explicit date/week
  // (i.e. "what's the current week right now") — used to bootstrap the
  // season week-navigator. Field names are best-effort/unverified.
  week?: { number: number }
  season?: { year: number; type: number }
}

// Shape of the separate per-game summary endpoint
// (.../summary?event={id}), fetched only for an expanded live/final game —
// this is where box score team/player stats for that specific game live.
export interface EspnBoxscoreStat {
  name: string
  displayValue: string
  label?: string
}

export interface EspnBoxscoreTeamEntry {
  /** abbreviation is the fallback key for matching drives to a team, since
   * ESPN's drive objects don't always carry a team id. The colours are
   * best-effort: a second place the team's own colour can turn up when the
   * scoreboard didn't carry one, used only if it's actually there. */
  team: { id: string; abbreviation?: string; color?: string; alternateColor?: string }
  statistics: EspnBoxscoreStat[]
}

export interface EspnBoxscorePlayerAthlete {
  athlete: { displayName: string }
  stats: string[]
}

export interface EspnBoxscorePlayerCategory {
  name: string
  text?: string
  labels: string[]
  athletes: EspnBoxscorePlayerAthlete[]
}

export interface EspnBoxscorePlayerEntry {
  team: { id: string; abbreviation?: string }
  statistics: EspnBoxscorePlayerCategory[]
}

export interface EspnBoxscore {
  teams?: EspnBoxscoreTeamEntry[]
  players?: EspnBoxscorePlayerEntry[]
}

// Play-by-play. ESPN's summary endpoint groups plays into drives;
// `current` is the in-progress drive, `previous` is every completed drive.
// The drive/play field names below (isScore, team, start.yardsToEndzone)
// are taken from sportsdataverse's ESPN CFB parser, which extracts exactly
// these keys from this endpoint — not guessed.
export interface EspnPlay {
  id: string
  /** ESPN's own ordering key. Plays do not arrive in chronological order —
   * sportsdataverse sorts on this before any derived logic for the same
   * reason Slate has to: scoring is detected from score *changes* between
   * consecutive plays, so a misordered list invents scoring plays. */
  sequenceNumber?: string
  text?: string
  type?: { text?: string }
  period?: { number: number }
  clock?: { displayValue: string }
  homeScore?: number
  awayScore?: number
  scoringPlay?: boolean
  /** State at the snap. `yardsToEndzone` is the red zone signal (<= 20),
   * since the team box score carries no red zone stat. The down/distance
   * fields drive the play row's "2nd & 7" label — ESPN's own preformatted
   * text is preferred when present, with the numbers as the fallback, since
   * which of these a response actually carries could not be checked live. */
  start?: {
    yardsToEndzone?: number
    down?: number
    distance?: number
    isGoalToGo?: boolean
    shortDownDistanceText?: string
    downDistanceText?: string
    /** Who had the ball at the snap. Preferred over the drive's team when
     * present, since a drive can contain a play the other side ran (a
     * turnover return, a kickoff). Matched by id, with abbreviation as the
     * fallback — ESPN's drive objects don't always carry an id. */
    team?: { id?: string; abbreviation?: string }
    /** Where the ball was, written the way the rest of the feed writes a
     * spot: "ORE 25". Read to find where a drive actually began, since the
     * drive's own start field can't be trusted for it (see driveStartText). */
    possessionText?: string
  }
  /** State when the play ended. Same shape and frame as `start`. Read for
   * the drive-start derivation: after a kickoff, this is the first place
   * the receiving team had the ball. */
  end?: {
    team?: { id?: string; abbreviation?: string }
    possessionText?: string
    /** Down and distance for the NEXT snap, and where the ball now is.
     * This is the live situation as of this play — the same thing the
     * scoreboard's `situation` reports, but tied to a play in the list
     * rather than to whatever moment the scoreboard was last polled at.
     * Read so the header can show a situation the play-by-play has
     * actually reached. */
    down?: number
    distance?: number
    yardsToEndzone?: number
    shortDownDistanceText?: string
    downDistanceText?: string
  }
}

export interface EspnDrive {
  id?: string
  plays?: EspnPlay[]
  /** True when the drive ended in points (touchdown or field goal). */
  isScore?: boolean
  team?: { id?: string; abbreviation?: string }
  /** Where the drive began. Same shape and frame as a play's `start`, whose
   * yardsToEndzone this app already reads for the red zone — so this is the
   * same bet rather than a new one. Optional throughout: a response without
   * it just means the field bar can't show how far the drive has come. */
  start?: { yardLine?: number; yardsToEndzone?: number; text?: string }
}

export interface EspnDrives {
  previous?: EspnDrive[]
  current?: EspnDrive
}

/** ESPN's own flag for whether it has a live stats/play-by-play feed for a
 * game at all. Confirmed to literally take the value "none" — every
 * sportsdataverse ESPN parser (CFB, NBA, MBB) gates all drive/play parsing
 * on `playByPlaySource != "none"` before touching `drives`. When it's
 * "none" ESPN still updates the score and clock by hand, but carries no
 * drives, no team statistics, and no down/distance situation — which is
 * exactly the case where Slate would otherwise render a blank card with no
 * explanation. */
/** A side in the summary header. `linescores` is ESPN's own points-per-
 * quarter for that team: one entry per period played, in order. */
export interface EspnSummaryHeaderCompetitor {
  id?: string
  homeAway?: string
  team?: { id?: string; abbreviation?: string }
  score?: string | number
  linescores?: { value?: number; displayValue?: string }[]
}

export interface EspnSummaryHeaderCompetition {
  playByPlaySource?: string
  /** The two sides as the summary's own header describes them, which is
   * where a per-quarter line carries if ESPN publishes one. Not confirmed
   * present from where Slate is built — ESPN is unreachable here — so it is
   * read if it arrives and ignored if it doesn't, never assumed. */
  competitors?: EspnSummaryHeaderCompetitor[]
  /** The summary's own view of period, clock and game state.
   *
   * The two endpoints poll at different rates and can disagree, and the
   * disagreement is not symmetric: this one is per-game and updates first.
   * A game that had ended — play-by-play showing "End of 4th quarter." —
   * was still being announced as Q4 1:41 by the scoreboard, so this is read
   * to correct the header rather than only to describe it. */
  status?: {
    displayClock?: string
    period?: number
    type?: { state?: string; completed?: boolean; detail?: string; shortDetail?: string }
  }
}

export interface EspnSummaryResponse {
  boxscore?: EspnBoxscore
  drives?: EspnDrives
  header?: { competitions?: EspnSummaryHeaderCompetition[] }
  /** Top-level scoring-plays array — a separate section from `drives`, and
   * one of the keys sportsdataverse's CFB parser expects on every summary
   * response. Used as a fallback feed when `drives` comes back empty, so a
   * game whose drive data is missing can still show its scoring plays
   * rather than nothing at all. */
  scoringPlays?: EspnPlay[]
  /** Top-level per-team leaders. Confirmed present on a real response that
   * carried no drives at all (see the `keys` list a device reported back),
   * so this is the fallback source for Game Leaders when the player box
   * score doesn't resolve. Same category shape as the scoreboard's
   * competitor.leaders. */
  leaders?: EspnSummaryLeadersEntry[]
}

export interface EspnSummaryLeadersEntry {
  team?: { id?: string; abbreviation?: string }
  leaders?: EspnLeaderCategory[]
}

// Shape of the separate per-team season-statistics endpoint
// (.../teams/{id}/statistics), fetched only pre-game for the season stat
// comparison shown alongside season leaders. Confirmed against a real
// response — see lib/espn.ts for how `results.stats.categories` (this
// team's own production) and `results.opponent` (what opponents did
// against this team, i.e. this team's "allowed" numbers) are used.
export interface EspnTeamStatEntry {
  name: string
  value?: number
  displayValue: string
  perGameValue?: number
  perGameDisplayValue?: string
  /** National rank for this stat. Not confirmed present on this endpoint —
   * the archived schema doesn't enumerate the stat fields and no parser
   * reads one — so it is rendered only when it actually arrives, never
   * fabricated. */
  rank?: number
  rankDisplayValue?: string
}

export interface EspnTeamStatCategory {
  name?: string
  stats?: EspnTeamStatEntry[]
}

export interface EspnTeamStatisticsResponse {
  results?: {
    stats?: { categories?: EspnTeamStatCategory[] }
    opponent?: EspnTeamStatCategory[]
  }
  // Which season the endpoint actually served — confirmed to silently
  // differ from what was asked for when the current season doesn't have
  // enough data yet. Used to detect and hide that fallback rather than
  // show stale stats.
  requestedSeason?: { year: number; type: number }
}

// --- ESPN "core" API (sports.core.api.espn.com) ---------------------------
// A separate backing store from the site API's summary endpoint, and the one
// ESPN's own surfaces fall back on. Confirmed necessary: for at least one
// real game the summary endpoint returned every container present and empty
// (team statistics 0, player categories with 0 athletes, leaders with 0
// leaders, no drives at all) while the game itself was fully played. These
// shapes are taken from sportsdataverse's ESPN core-v2 parsers, which read
// exactly these keys — not guessed.

export interface EspnCoreStat {
  name?: string
  abbreviation?: string
  value?: number
  displayValue?: string
  /** Season-level core stats are the rank source for the team page — the
   * site endpoint's own-team categories carry no rank on any copy of any
   * stat. Optional because the event-level core stats don't carry one. */
  rank?: number
  rankDisplayValue?: string
}

export interface EspnCoreStatCategory {
  name?: string
  displayName?: string
  stats?: EspnCoreStat[]
}

export interface EspnCoreStatSplit {
  name?: string
  displayName?: string
  categories?: EspnCoreStatCategory[]
}

/** Some core endpoints nest stats under `splits`, others expose
 * `categories` directly — sportsdataverse handles both, so this does too.
 *
 * `splits` itself comes back either as a list of splits or as a single
 * split object. Season team statistics send the object form, which crashed
 * a device with "(e.splits ?? []).flatMap is not a function" once that
 * endpoint started resolving. Both are accepted now. */
export interface EspnCoreStatisticsResponse {
  splits?: EspnCoreStatSplit[] | EspnCoreStatSplit
  categories?: EspnCoreStatCategory[]
}

/** The core API is hypermedia: collection `items` are frequently just
 * `{"$ref": url}` pointers, and objects link to their sub-resources the
 * same way. sportsdataverse follows these links rather than constructing
 * paths, and so does Slate — a hand-built path is a guess about ESPN's
 * addressing scheme, and a wrong one 404s. */
export interface EspnCoreRef {
  $ref?: string
}

export interface EspnCoreCompetitor extends EspnCoreRef {
  id?: string
  homeAway?: string
  /** Either an inline id or a `$ref` whose URL ends in /teams/{id}. */
  team?: EspnCoreRef & { id?: string }
  statistics?: EspnCoreRef
}

export interface EspnCoreCompetitorsResponse {
  items?: EspnCoreCompetitor[]
}

/** Core plays are the same play objects the summary nests inside drives,
 * served as a flat paged list. */
export interface EspnCorePlaysResponse {
  items?: EspnPlay[]
  pageCount?: number
  pageIndex?: number
}

/** Shape of the per-team schedule endpoint
 * (.../teams/{id}/schedule?season={year}). `events` carries the same
 * event/competition shape as the scoreboard, which is why the schedule can
 * reuse normalizeEvent wholesale. Confirmed via sportsdataverse's
 * parse_team_schedule, which documents the payload as
 * {"events": [...], "season": {...}, "team": {...}, "requestedSeason": {...}}. */
export interface EspnTeamScheduleResponse {
  /** The team the schedule belongs to. Carries the fuller team record —
   * including the colour the scoreboard's competitors come without. */
  team?: EspnTeam
  events?: EspnEvent[]
  requestedSeason?: { year: number; type: number }
}
