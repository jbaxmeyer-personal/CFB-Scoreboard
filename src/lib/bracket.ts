/**
 * The College Football Playoff bracket, read out of the postseason
 * scoreboard.
 *
 * ESPN has no bracket endpoint. The playoff games arrive in the same list
 * as the Boca Raton Bowl, and the only thing marking one is the headline
 * on its competition note:
 *
 *   "College Football Playoff First Round Game"
 *   "College Football Playoff Quarterfinal at the Vrbo Fiesta Bowl"
 *   "College Football Playoff Semifinal at the Capital One Orange Bowl"
 *   "College Football Playoff National Championship Presented by AT&T"
 *
 * Seeds come from each competitor's `curatedRank`, where 99 is ESPN's
 * stand-in for a slot nobody has reached yet.
 *
 * The shape of the bracket is the format's, not the feed's: the feed shows
 * a quarterfinal as "Georgia vs TBD" and never says which first-round game
 * feeds it. Twelve teams, four byes:
 *
 *   first round   5v12  6v11  7v10  8v9
 *   quarterfinal  seed N plays the winner of the game whose top seed is 9-N
 *                 so 1 faces 8/9, 2 faces 7/10, 3 faces 6/11, 4 faces 5/12
 *   semifinal     the 1 and 4 halves meet; the 2 and 3 halves meet
 *
 * That is derived from the seeds rather than written down as a table of
 * bowls, because the bowls rotate every year and the seeding does not.
 */
import type { EspnCompetitor, EspnScoreboardResponse } from '../types/espn'
import type { Game } from '../types/game'
import { normalizeScoreboard } from './espn'

export type BracketRound = 'first' | 'quarterfinal' | 'semifinal' | 'championship'

export interface BracketGame {
  id: string
  round: BracketRound
  /** The game itself — teams, scores, state, kickoff. Normalized by the
   * same code every other screen uses, so it can go through the spoiler
   * sanitizer unchanged. */
  game: Game
  /** Undefined where the slot is still to be decided. */
  homeSeed?: number
  awaySeed?: number
}

export interface Bracket {
  first: BracketGame[]
  quarterfinal: BracketGame[]
  semifinal: BracketGame[]
  championship: BracketGame[]
}

export const EMPTY_BRACKET: Bracket = { first: [], quarterfinal: [], semifinal: [], championship: [] }

/** ESPN's placeholder for "nobody has reached this slot". A real seed in a
 * twelve-team field is 1-12, so anything above that is not a seed. */
const MAX_SEED = 12

/**
 * Which round a note's headline describes.
 *
 * Matched on the words rather than the whole string, because the bowl
 * sponsor is in there and changes — "Quarterfinal at the Vrbo Fiesta Bowl"
 * this season, something else the next. Checked longest-first so
 * "Semifinal" is not caught by a looser pattern.
 */
function roundFrom(headline: string | undefined): BracketRound | undefined {
  const text = (headline ?? '').toLowerCase()
  if (!text.includes('playoff') && !text.includes('national championship')) return undefined
  if (text.includes('national championship')) return 'championship'
  if (text.includes('semifinal')) return 'semifinal'
  if (text.includes('quarterfinal')) return 'quarterfinal'
  if (text.includes('first round')) return 'first'
  return undefined
}

function seedOf(competitor: EspnCompetitor | undefined): number | undefined {
  const seed = competitor?.curatedRank?.current
  return typeof seed === 'number' && seed >= 1 && seed <= MAX_SEED ? seed : undefined
}

/** The better (numerically lower) of a game's two seeds, for ordering. */
function topSeed(game: BracketGame): number {
  const seeds = [game.homeSeed, game.awaySeed].filter((s): s is number => s !== undefined)
  return seeds.length > 0 ? Math.min(...seeds) : Number.POSITIVE_INFINITY
}

/**
 * Top to bottom down the bracket, by the seed that holds each slot.
 *
 * 1 and 4 are the top half and 2 and 3 the bottom, which is what puts the
 * two halves either side of the final. The first round follows its
 * quarterfinal: 8/9 under 1, 5/12 under 4, and so on.
 */
const QUARTERFINAL_ORDER = [1, 4, 2, 3]
const FIRST_ROUND_ORDER = QUARTERFINAL_ORDER.map((seed) => 9 - seed)

function byOrder(games: BracketGame[], order: number[]): BracketGame[] {
  const rank = (game: BracketGame): number => {
    const index = order.indexOf(topSeed(game))
    // A game whose seeds the feed hasn't filled in sorts to the end rather
    // than to the front, where it would look like the top of the bracket.
    return index === -1 ? order.length : index
  }
  return [...games].sort((a, b) => rank(a) - rank(b) || a.game.startDate.localeCompare(b.game.startDate))
}

/**
 * The bracket, or empty if this response has no playoff games in it.
 *
 * Empty is the normal state for most of the year — the postseason list is
 * bowls only until the field is announced in December — and the screen
 * draws nothing rather than an empty frame.
 */
export function bracketFrom(response: EspnScoreboardResponse | undefined): Bracket {
  const events = response?.events ?? []
  const games = new Map(normalizeScoreboard(response ?? ({ events: [] } as unknown as EspnScoreboardResponse)).map((g) => [g.id, g]))

  const parsed: BracketGame[] = []
  for (const event of events) {
    const competition = event.competitions?.[0]
    if (!competition) continue
    const round = competition.notes?.map((n) => roundFrom(n.headline)).find((r) => r !== undefined)
    if (!round) continue
    const game = games.get(event.id)
    if (!game) continue
    const home = competition.competitors?.find((c) => c.homeAway === 'home')
    const away = competition.competitors?.find((c) => c.homeAway === 'away')
    parsed.push({ id: event.id, round, game, homeSeed: seedOf(home), awaySeed: seedOf(away) })
  }

  const of = (round: BracketRound): BracketGame[] => parsed.filter((g) => g.round === round)
  const byDate = (games: BracketGame[]): BracketGame[] =>
    [...games].sort((a, b) => a.game.startDate.localeCompare(b.game.startDate))

  return {
    first: byOrder(of('first'), FIRST_ROUND_ORDER),
    quarterfinal: byOrder(of('quarterfinal'), QUARTERFINAL_ORDER),
    // Both semifinals are "TBD vs TBD" until the quarterfinals are played,
    // so there are no seeds to order them by. Date is the only thing that
    // separates them, and the earlier one is the half the format puts
    // first. If ESPN ever schedules them the other way round, the lines
    // joining quarterfinals to semifinals are the thing to re-check.
    semifinal: byDate(of('semifinal')),
    championship: byDate(of('championship')),
  }
}

/** Whether there is anything to draw. */
export function hasBracket(bracket: Bracket): boolean {
  return bracket.first.length > 0 || bracket.quarterfinal.length > 0
}
