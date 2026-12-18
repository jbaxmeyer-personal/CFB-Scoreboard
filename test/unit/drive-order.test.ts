/**
 * The order plays are listed in, across drives.
 *
 * Reported live from Cincinnati at Alabama: the play-by-play showed
 * Alabama's 3rd & 6 at Q1 3:20 *below* the Cincinnati punt at 3:10 that
 * had handed Alabama the ball — a drive reading as if it happened before
 * the possession it belongs to.
 *
 * The clock was the lie. ESPN stamps a drive's plays with the clock the
 * drive began on while it is still in progress, backfilling the real times
 * afterwards, so all five Alabama plays carried 3:20 against the punt's
 * 3:10. Sorting the whole feed by clock put 3:20 first and sank the drive.
 *
 * The fixture is that payload: real sequence numbers, real clocks, real
 * text, taken from the live summary while the game was in the first
 * quarter.
 */
import { check, report } from '../helpers/check'
import { normalizePlays } from '../../src/lib/espn'

const play = (id: string, seq: number, clock: string, text: string, away = 0, home = 0) =>
  ({ id, sequenceNumber: String(seq), text, period: { number: 1 }, clock: { displayValue: clock }, awayScore: away, homeScore: home })

const live = normalizePlays({
  drives: {
    previous: [
      // Cincinnati go three-and-out and punt. Their clocks are finalized.
      {
        team: { id: '2132', abbreviation: 'CIN' },
        plays: [
          play('c1', 28, '4:00', 'Shotgun #3 C.Tabb rush middle for 6 yards loss to the CIN19'),
          play('c2', 29, '3:32', 'Shotgun #4 J.French IV pass incomplete short left'),
          play('c3', 30, '3:26', 'Shotgun #3 C.Tabb rush left for 3 yards gain to the CIN22'),
          play('c4', 30, '3:20', 'Timeout Cincinnati, clock 03:20'),
          play('c5', 31, '3:10', '#31 M.Fletcher punt 34 yards to the ALA44 fair catch by #7 R.Scott'),
        ],
      },
      // Alabama's drive off that punt, still live: every play stamped with
      // the clock the drive started on, which is 10 seconds BEFORE the
      // punt that began it.
      {
        team: { id: '333', abbreviation: 'ALA' },
        plays: [
          play('a1', 32, '3:20', 'Shotgun #17 T.Brown rush middle for 4 yards gain to the ALA48'),
          play('a2', 33, '3:20', 'Shotgun #12 K.Russell pass complete short right to #9 M.Pritchett'),
          play('a3', 34, '3:20', 'Shotgun #12 K.Russell rush middle for 3 yards gain to the CIN34'),
          play('a4', 35, '3:20', 'Shotgun #17 T.Brown rush middle for 1 yard gain to the CIN33'),
          play('a5', 36, '3:20', 'Shotgun #12 K.Russell pass incomplete short left to #7 R.Scott'),
          play('a6', 37, '0:37', '#31 C.Talty field goal attempt from 51 yards GOOD'),
        ],
      },
    ],
  },
} as never)

// The reported screen, stated as the order it should have been in.
check(
  'the drive follows the punt that started it',
  live.map((p) => p.id),
  ['c1', 'c2', 'c3', 'c4', 'c5', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6'],
)

const punt = live.findIndex((p) => /punt/i.test(p.text))
const thirdAndSix = live.findIndex((p) => /incomplete short left to #7 R.Scott/.test(p.text))
check('the punt is read before the drive it set up', punt < thirdAndSix, true)
check('and the stalled clock is still what ESPN said it was', live[thirdAndSix].clock, '3:20')

// Possession has to follow the drive, not the clock: the punting team's
// plays and the receiving team's must not interleave.
const sides = live.map((p) => (p.id.startsWith('c') ? 'CIN' : 'ALA'))
check('no play changes hands twice', sides.join(' '), 'CIN CIN CIN CIN CIN ALA ALA ALA ALA ALA ALA')

// Within one drive the clock still settles the order — a live payload once
// stamped a kickoff, a run and a penalty all 15:00, and only the sequence
// number separated them. That sort is unchanged; it is just no longer
// applied across drives.
const stalled = normalizePlays({
  drives: {
    previous: [
      {
        plays: [
          play('z', 3, '15:00', 'PENALTY False Start'),
          play('x', 1, '15:00', 'K.Rowe kickoff 65 yards'),
          play('y', 2, '15:00', 'J.Hayes rush for 10 yards'),
        ],
      },
    ],
  },
} as never)
check('a single drive is still put in order', stalled.map((p) => p.id), ['x', 'y', 'z'])

// A drive whose own plays arrive out of order is still repaired.
const jumbled = normalizePlays({
  drives: {
    previous: [
      {
        plays: [
          play('late', 2, '7:10', 'Second play'),
          play('early', 1, '7:45', 'First play'),
        ],
      },
    ],
  },
} as never)
check('and one that arrives jumbled is sorted', jumbled.map((p) => p.id), ['early', 'late'])

report()
