import { useMemo } from 'react'
import './PlayoffBracket.css'
import { TeamLogo } from '../shared/TeamLogo'
import { useSpoilerSafeGames } from '../../hooks/useSpoilerSafeGames'
import { useViewState } from '../../context/ViewStateContext'
import type { Bracket, BracketGame, BracketRound } from '../../lib/bracket'
import type { Game, Team } from '../../types/game'

/** Card height and the gap under it, in px. The columns position their
 * cards against these, so a later round can sit exactly between the two
 * that feed it — see `topFor`. Kept in step with the CSS. */
const CARD = 62
const GAP = 14
const STEP = CARD + GAP
/** The space between two columns, where the connecting lines are drawn.
 * Must equal the CSS column gap — there is a check on that, since a
 * mismatch leaves the lines stopping short of the cards they join. */
const CONNECTOR = 26

/** Where a card sits in its column, counting from the top of the bracket.
 *
 * The first round and the quarterfinals have four games each and line up
 * one to one, since each quarterfinal is fed by exactly one first-round
 * game plus a team on a bye. Each later round has half as many, and every
 * card sits centred between the two it is fed by — which is what makes
 * the connecting lines straight. */
function topFor(round: BracketRound, index: number): number {
  if (round === 'first' || round === 'quarterfinal') return index * STEP
  if (round === 'semifinal') return (index * 2 + 0.5) * STEP
  return 1.5 * STEP
}

const ROUND_LABEL: Record<BracketRound, string> = {
  first: 'First Round',
  quarterfinal: 'Quarterfinals',
  semifinal: 'Semifinals',
  championship: 'Championship',
}

interface Slot {
  team: Team
  seed?: number
  score?: number
  /** This team won, and saying so is allowed. */
  won: boolean
  /** Nothing about this slot may be shown — see `hiddenAdvancers`. */
  masked: boolean
}

function SlotRow({ slot }: { slot: Slot }) {
  if (slot.masked) {
    return (
      <div className="bracket__slot bracket__slot--tbd">
        <span className="bracket__seed" />
        <span className="bracket__team">TBD</span>
      </div>
    )
  }
  return (
    <div className={`bracket__slot${slot.won ? ' bracket__slot--won' : ''}`}>
      <span className="bracket__seed">{slot.seed ?? ''}</span>
      <TeamLogo team={slot.team} size={18} />
      <span className="bracket__team">{slot.team.abbreviation}</span>
      <span className="bracket__score ticker">{slot.score ?? ''}</span>
    </div>
  )
}

/**
 * The lines joining one round to the next.
 *
 * Drawn from the feeding round's own column, over the gap to its right,
 * from the same constants that place the cards — so a line cannot end up
 * somewhere a card isn't.
 *
 * Two shapes. The first round and the quarterfinals run one to one, so
 * each is a single straight line. Everywhere else two cards feed one, so
 * the pair needs a bracket: out of each card, a vertical joining them,
 * and one line on into the round that follows. The vertical is the bit
 * that makes it read as a bracket rather than a column of boxes.
 */
function Connectors({ round, count, nextCount }: { round: BracketRound; count: number; nextCount: number }) {
  if (count === 0 || nextCount === 0) return null
  const centre = (index: number): number => topFor(round, index) + CARD / 2
  const half = CONNECTOR / 2

  // One to one: straight across.
  if (count === nextCount) {
    return (
      <div className="bracket__links" style={{ width: `${CONNECTOR}px` }}>
        {Array.from({ length: count }, (_, i) => (
          <span key={i} className="bracket__link-h" style={{ top: `${centre(i)}px`, left: 0, width: `${CONNECTOR}px` }} />
        ))}
      </div>
    )
  }

  // Two into one.
  return (
    <div className="bracket__links" style={{ width: `${CONNECTOR}px` }}>
      {Array.from({ length: nextCount }, (_, j) => {
        const a = centre(j * 2)
        const b = centre(j * 2 + 1)
        return (
          <span key={j}>
            <span className="bracket__link-h" style={{ top: `${a}px`, left: 0, width: `${half}px` }} />
            <span className="bracket__link-h" style={{ top: `${b}px`, left: 0, width: `${half}px` }} />
            <span className="bracket__link-v" style={{ top: `${a}px`, height: `${b - a}px`, left: `${half}px` }} />
            <span className="bracket__link-h" style={{ top: `${(a + b) / 2}px`, left: `${half}px`, width: `${half}px` }} />
          </span>
        )
      })}
    </div>
  )
}

/**
 * One card. A button when the game behind it can be opened, a plain box
 * when it cannot — see `canOpen` below for which is which.
 */
function Matchup({
  away,
  home,
  round,
  index,
  onOpen,
}: {
  away: Slot
  home: Slot
  round: BracketRound
  index: number
  onOpen?: () => void
}) {
  const top = `${topFor(round, index)}px`
  const rows = (
    <>
      <SlotRow slot={away} />
      <SlotRow slot={home} />
    </>
  )
  if (!onOpen) {
    return (
      <div className="bracket__game" style={{ top }}>
        {rows}
      </div>
    )
  }
  return (
    <button
      type="button"
      className="bracket__game bracket__game--open"
      style={{ top }}
      onClick={onOpen}
      aria-label={`${away.masked ? 'TBD' : away.team.abbreviation} vs ${home.masked ? 'TBD' : home.team.abbreviation}`}
    >
      {rows}
    </button>
  )
}

const ROUNDS: BracketRound[] = ['first', 'quarterfinal', 'semifinal', 'championship']

/**
 * Teams whose arrival in a round would give away a protected result,
 * worked out per round.
 *
 * A protected game does not only hide its own score. Once it is played
 * ESPN fills the winner into the next round, and a bracket naming them
 * there says who won as plainly as 31-28 would. So a team that appeared
 * in a protected game is masked in every round AFTER it.
 *
 * Only after. Masking a team wherever it appears was the first attempt and
 * it hid the wrong people: protecting BYU made their quarterfinal
 * protected too, which blanked Georgia — a team on a bye, playing their
 * first game, whose presence reveals nothing at all. A team gives
 * something away by advancing, not by being drawn against someone hidden.
 */
function maskedByRound(
  entries: { game: Game; isProtected: boolean; round: BracketRound }[],
): Map<BracketRound, Set<string>> {
  const protectedIn = new Map<BracketRound, Set<string>>()
  for (const round of ROUNDS) protectedIn.set(round, new Set())
  for (const { game, isProtected, round } of entries) {
    if (!isProtected) continue
    protectedIn.get(round)?.add(game.home.id)
    protectedIn.get(round)?.add(game.away.id)
  }

  const masked = new Map<BracketRound, Set<string>>()
  const running = new Set<string>()
  for (const round of ROUNDS) {
    // Everything protected strictly before this round.
    masked.set(round, new Set(running))
    for (const id of protectedIn.get(round) ?? []) running.add(id)
  }
  return masked
}

export function PlayoffBracket({ bracket }: { bracket: Bracket }) {
  const rounds = ROUNDS
  // The same stack the standings table pushes a team onto. Standings
  // already mounts the panel that draws it, and that panel sanitizes
  // whatever it is handed, so the raw game is what goes on the stack.
  const { pushDetail } = useViewState()
  const games = useMemo(
    () => rounds.flatMap((round) => bracket[round]),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bracket],
  )
  // Every game goes through the same choke point as every other screen.
  const safe = useSpoilerSafeGames(games.map((g) => g.game))
  const byId = useMemo(() => new Map(safe.map((entry) => [entry.game.id, entry])), [safe])
  const roundById = useMemo(() => new Map(games.map((g) => [g.id, g.round])), [games])
  const masked = useMemo(
    () =>
      maskedByRound(
        safe.map((e) => ({
          game: e.rawGame,
          isProtected: e.isProtected,
          round: roundById.get(e.game.id) ?? 'first',
        })),
      ),
    [safe, roundById],
  )

  const slotFor = (bracketGame: BracketGame, side: 'home' | 'away'): Slot => {
    const entry = byId.get(bracketGame.id)
    const game = entry?.game ?? bracketGame.game
    const team = game[side]
    const seed = side === 'home' ? bracketGame.homeSeed : bracketGame.awaySeed
    const score = side === 'home' ? game.homeScore : game.awayScore
    const other = side === 'home' ? game.awayScore : game.homeScore
    // A winner only once the game is actually over, and never on a
    // protected one.
    //
    // The `isProtected` checks here and on the score below are deliberately
    // redundant: the sanitizer has already stripped the scores from
    // `entry.game`, so each guard alone is enough and removing either one
    // on its own changes nothing on screen. That is the point — this is the
    // easiest surface in the app to leak a result from, and it takes both
    // mistakes at once to do it. The suite checks that removing both is
    // caught.
    const won =
      !entry?.isProtected && game.state === 'post' && score !== undefined && other !== undefined && score > other
    // ESPN sends "0" for both sides of every game that has not kicked
    // off, so a scheduled quarterfinal arrived with a real zero rather
    // than nothing and the bracket printed it. Eight cards reading 0 — 0
    // left no way to see which game was actually being played.
    const started = game.state !== 'pre'
    return {
      team,
      seed,
      score: entry?.isProtected || !started ? undefined : score,
      won,
      // A placeholder slot has no team to name either: ESPN sends "TBD".
      masked: masked.get(bracketGame.round)?.has(team.id) ?? false,
    }
  }

  return (
    <section className="standings__conference bracket">
      <div className="standings__conference-head">
        <h2 className="standings__conference-name">Playoff</h2>
      </div>
      {/* Wider than the screen on purpose: a twelve-team bracket does not
          fit at phone width, so it scrolls sideways. */}
      <div className="bracket__scroll">
        <div className="bracket__columns">
          {rounds.map((round) => (
            <div className="bracket__round" key={round}>
              <div className="bracket__round-label">{ROUND_LABEL[round]}</div>
              <div className="bracket__round-body" style={{ height: `${4 * STEP - GAP}px` }}>
                {bracket[round].map((game, index) => {
                  const away = slotFor(game, 'away')
                  const home = slotFor(game, 'home')
                  // A masked slot is a team whose arrival here would say
                  // who won a protected game. The card prints TBD in its
                  // place — but the expanded game would print the real
                  // name at the top of the screen, so a card holding one
                  // does not open at all. A protected game of its own is
                  // a different thing and still opens: that is the same
                  // locked view every other screen gives it.
                  const canOpen = !away.masked && !home.masked
                  return (
                    <Matchup
                      key={game.id}
                      round={round}
                      index={index}
                      away={away}
                      home={home}
                      onOpen={canOpen ? () => pushDetail({ kind: 'game', game: game.game }) : undefined}
                    />
                  )
                })}
                <Connectors
                  round={round}
                  count={bracket[round].length}
                  nextCount={rounds[rounds.indexOf(round) + 1] ? bracket[rounds[rounds.indexOf(round) + 1]].length : 0}
                />
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
