import type { PlayoffRound } from '../lib/playoffRound'

// Normalized domain types the UI actually renders. Keeping these separate
// from the raw ESPN response means the rest of the app (and a future
// native port) never has to know ESPN's response shape directly.

export interface Team {
  id: string
  name: string
  shortName: string
  abbreviation: string
  color?: string
  alternateColor?: string
  logoLight?: string
  logoDark?: string
  rank?: number
  /** Overall win-loss record entering/during this game, e.g. "7-1". */
  record?: string
  /** Season stat leaders (passing/rushing/receiving), shown pre-game only. */
  seasonLeaders?: StatLeader[]
}

export interface StatLeader {
  category: 'passing' | 'rushing' | 'receiving'
  playerName: string
  displayValue: string
}

/** Which block of a team's season profile a stat belongs to. Shared by the
 * matchup comparison and the team page so the two can't drift apart. */
export type TeamProfileSection = 'offense' | 'defense' | 'turnovers' | 'discipline'

export interface TeamStatLine {
  label: string
  homeValue: string
  awayValue: string
  /** Season-comparison-only: groups the row under an Offense/Defense/
   * Turnovers subheader, and (for allowed/defense stats, where a lower
   * value is better) flips which team's bar segment reads as "ahead". */
  section?: TeamProfileSection
  invert?: boolean
}

/** One category of a team's individual stats for a game — passing, rushing,
 * defensive, kick returns, whatever ESPN sends for that game.
 *
 * The columns are ESPN's own headers for the category, carried through
 * rather than mapped onto a fixed set of fields: the categories differ by
 * sport and by game (a game with no punt returns has no punt-return
 * category at all), and inventing a schema for them would mean dropping
 * whatever didn't fit it. */
export interface PlayerStatCategory {
  /** ESPN's key for the category, e.g. "kickReturns". Also the React key. */
  name: string
  /** What to show as the section heading, derived from the key. */
  label: string
  /** Column headers, e.g. ["C/ATT", "YDS", "AVG", "TD", "INT"]. */
  columns: string[]
  rows: { playerName: string; stats: string[] }[]
}

/** This-game box score — only ever fetched/shown once a game is live or
 * final, and only rendered behind the same spoiler gate as the score. */
export interface GameBoxScore {
  teamStats: TeamStatLine[]
  /** Team colours as the box score carried them — a second source for the
   * comparison bars, for when the scoreboard's own team objects came
   * without one. Undefined when this payload had none either. */
  homeColor?: string
  awayColor?: string
  homeLeaders: StatLeader[]
  awayLeaders: StatLeader[]
  /** Every individual's line, by category. The leaders above are the first
   * athlete of three of these categories; this is the rest of the box
   * score. Empty when ESPN sent no player stats for the game. */
  homePlayers: PlayerStatCategory[]
  awayPlayers: PlayerStatCategory[]
}

/** One play from the live play-by-play feed — same spoiler-gating rules as
 * the box score (only ever shown once a game is live or final). */
export interface GamePlay {
  id: string
  text: string
  /** Down and distance at the snap, e.g. "2nd & 7" — shown in place of the
   * formation the play text used to lead with. Absent on plays that have no
   * down at all (kickoffs, extra points, end of quarter). */
  downDistance?: string
  /** Who had the ball, as ESPN identified them. Kept as the raw id and
   * abbreviation rather than a resolved 'home' | 'away' because the play
   * normalizer never sees the game's two teams — the screen matches these
   * against them. Either may be absent; a drive without a team id is why
   * the abbreviation is carried too. */
  offenseTeamId?: string
  offenseTeamAbbr?: string
  period: number
  clock: string
  homeScore: number
  awayScore: number
  isScoringPlay: boolean
  /** The situation this play left behind: down, distance and spot for the
   * next snap, and who will have the ball.
   *
   * The header reads this rather than the scoreboard's live `situation`
   * while a game is in progress. The two describe the same thing, but the
   * scoreboard's is whatever the last poll saw and routinely runs ahead of
   * the play feed — so the down and distance above the play list could
   * describe a snap two plays further on than the newest row, which is the
   * ending printed above the page it happens on. This one belongs to a
   * play you can read. */
  after?: FieldSituation
  /** Who has the ball after this play, as ESPN's team id. */
  afterPossessionTeamId?: string
  /**
   * This play ended the live situation rather than leaving a new one:
   * there is no down, no spot and no possession until the next kickoff.
   *
   * Distinct from simply having no `after`. A timeout carries no situation
   * either, but it changes nothing — the down and distance before it still
   * stand. A score ends the series outright, and showing the 4th & Goal
   * that preceded it describes a down nobody is going to play.
   *
   * ESPN marks the difference itself: a scoring play's `end` carries
   * `down: -1`, a timeout's carries `down: 0`. Checked across 878 plays
   * from a day's games, where all 48 scores and all 47 timeouts split
   * exactly that way.
   */
  clearsSituation?: boolean
  /**
   * The clock once this play was over, where `clock` above is the snap.
   *
   * The play row wants the snap — that is when the play happened. The
   * header wants this one, because it is what the clock reads now: a field
   * goal snapped at 14:13 and was good at 14:10, and 14:10 is the time on
   * the stadium clock while everyone waits for the kickoff.
   */
  clockAfter?: string
  /** Which side's score went up, on a scoring play. Not the same as who had
   * the ball: a pick-six or a kick return is scored by the team that was on
   * defence, and putting the offence's crest beside it names the wrong team.
   * 'home'/'away' rather than an id because the play normalizer never sees
   * the game's two teams. */
  scoringTeam?: 'home' | 'away'
}

export type GameState = 'pre' | 'in' | 'post'

/** Live down/distance/field-position, when the game is in progress.
 * yardLine is 0-100 from the possessing team's own goal line. */
/** Timeouts left for each side. Derived from the play-by-play rather than
 * carried on a Game — see lib/timeouts. */
export interface TeamTimeouts {
  home: number
  away: number
}

export interface FieldSituation {
  down: number
  distance: number
  yardLine: number
  possessionText: string
  isRedZone: boolean
  /** ESPN's own "2nd & 3", when it sent one. Shown in preference to
   * formatting `down` and `distance`, which are not always set while this
   * is — see the note on the raw type. */
  downDistanceText?: string
}

export interface Game {
  /** The kickoff time isn't set yet, so `startDate` is ESPN's placeholder —
   * midnight Eastern on the day of the game — rather than a real time. Such
   * a game shows TBD, and is grouped by its Eastern date: converting the
   * placeholder to a zone west of Eastern moves it to the day before, which
   * is how five Saturday games came to be listed under Friday. */
  timeTBD: boolean
  id: string
  /** ESPN's competition id. Usually equal to the event id, but it is a
   * distinct field and the core API addresses games by
   * events/{eventId}/competitions/{competitionId} — so assuming they match
   * is a guess, and a wrong one 404s the whole core fallback. Read from the
   * payload instead; falls back to the event id only when absent. */
  competitionId: string
  startDate: string // ISO 8601, UTC
  shortName: string
  venue?: string
  home: Team
  away: Team
  homeScore?: number
  awayScore?: number
  state: GameState
  statusDetail: string // e.g. "7:30 PM", "Q3 4:12", "FINAL"
  period?: number
  clock?: string
  possession?: 'home' | 'away'
  broadcasts: string[]
  situation?: FieldSituation
  /** Which playoff round this is, for a postseason game that is one.
   *
   * ESPN's calendar cannot separate the playoff from the bowls — its
   * "Bowls" and "CFP" ranges overlap almost entirely — so the week tabs
   * read this instead of the date. Undefined for every regular-season
   * game and every ordinary bowl. */
  playoffRound?: PlayoffRound
}
