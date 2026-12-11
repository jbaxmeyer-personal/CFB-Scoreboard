/**
 * Which playoff round a postseason game belongs to, if any.
 *
 * ESPN does not flag a playoff game. It arrives in the postseason list
 * beside the Boca Raton Bowl, and the only thing that distinguishes one is
 * the headline on its competition note:
 *
 *   "College Football Playoff First Round Game"
 *   "College Football Playoff Quarterfinal at the Vrbo Fiesta Bowl"
 *   "College Football Playoff Semifinal at the Capital One Orange Bowl"
 *   "College Football Playoff National Championship Presented by AT&T"
 *
 * Its own module because two very different things need the same answer:
 * the bracket, which draws the playoff games, and the week tabs, which
 * have to keep them out of the Bowls tab. ESPN's own calendar is no help
 * there — "Bowls" runs 13 December to 28 January and "CFP" 18 December to
 * 28 January, so the two ranges overlap almost entirely and every playoff
 * game is inside both.
 */
export type PlayoffRound = 'first' | 'quarterfinal' | 'semifinal' | 'championship'

/**
 * Matched on the words rather than the whole string, because the bowl
 * sponsor is in there and changes every year. Checked most specific
 * first, so "Semifinal" is not caught by something looser.
 */
export function playoffRoundFromHeadline(headline: string | undefined): PlayoffRound | undefined {
  const text = (headline ?? '').toLowerCase()
  // Every headline the real feed sends contains "College Football
  // Playoff", the championship's included, so the second test is
  // belt-and-braces against a season where the title game is labelled on
  // its own name. Nothing exercises it today and no test claims to.
  if (!text.includes('playoff') && !text.includes('national championship')) return undefined
  if (text.includes('national championship')) return 'championship'
  if (text.includes('semifinal')) return 'semifinal'
  if (text.includes('quarterfinal')) return 'quarterfinal'
  if (text.includes('first round')) return 'first'
  return undefined
}

/** The first round any of a competition's notes describes. */
export function playoffRoundFromNotes(notes: { headline?: string }[] | undefined): PlayoffRound | undefined {
  for (const note of notes ?? []) {
    const round = playoffRoundFromHeadline(note.headline)
    if (round) return round
  }
  return undefined
}
