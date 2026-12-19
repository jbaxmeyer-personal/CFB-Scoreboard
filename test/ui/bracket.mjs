/**
 * The playoff bracket, above the Top 25 on Standings.
 *
 * Every matchup, seed and round label below is verbatim from ESPN's
 * postseason feed for the 2026 season (seasontype=3), which is where the
 * real thing comes from. ESPN has no bracket endpoint: the playoff games
 * sit in the same list as the Boca Raton Bowl and are told apart only by
 * the headline on their competition note, so this fixture carries a
 * non-playoff bowl too.
 *
 * Run: npm run dev -- --port 5199   then   node test/ui/bracket.mjs
 */
import { chromium } from '/opt/node22/lib/node_modules/playwright/index.mjs'

const PORT = process.env.PORT || 5199
const DAY = 86400000
const iso = (o) => new Date(Date.now() + o * DAY).toISOString().slice(0, 10)

const IDS = {
  UGA: '61', UTAH: '254', ND: '87', WAKE: '154', TEX: '251', TENN: '2633',
  MIA: '2390', BYU: '252', IU: '84', TTU: '2641', IOWA: '2294', BOIS: '68',
  TBD: '-1', TOL: '2649', GASO: '290',
}
const team = (abbr) => ({
  id: IDS[abbr], location: abbr, name: abbr, abbreviation: abbr,
  displayName: `${abbr} Full`, shortDisplayName: abbr, color: '0C2340',
})
const final = { type: { id: '3', name: 'STATUS_FINAL', state: 'post', completed: true, description: 'Final', detail: 'Final', shortDetail: 'Final' } }
const scheduled = { type: { id: '1', name: 'STATUS_SCHEDULED', state: 'pre', completed: false, description: 'Scheduled', detail: 'Sat', shortDetail: 'Sat' } }
const live = { type: { id: '2', name: 'STATUS_IN_PROGRESS', state: 'in', completed: false, description: 'In Progress', detail: 'Q2 8:14', shortDetail: 'Q2 8:14' } }

/** `curatedRank.current` is the seed; 99 is ESPN's "nobody yet". */
/**
 * `curatedRank.current` is the seed; 99 is ESPN's "nobody yet".
 *
 * Both competitors always carry a score, because the real feed does: a
 * game that has not kicked off comes back as "0" against "0", not as a
 * game with no score. Checked against the live postseason scoreboard,
 * where every `pre` game reads 0 and so did the one that was `in`.
 */
const game = (id, headline, home, away, homeSeed, awaySeed, date, hs, as, status) => {
  const st = status ?? (hs === undefined ? scheduled : final)
  return {
    id, date, name: 'x', shortName: `${away} @ ${home}`, status: st,
    competitions: [{
      id, date, status: st,
      notes: [{ type: 'event', headline }],
      venue: { fullName: 'Stadium' }, broadcasts: [{ names: ['ESPN'] }],
      competitors: [
        { id: `${id}h`, homeAway: 'home', team: team(home), curatedRank: { current: homeSeed }, score: String(hs ?? 0) },
        { id: `${id}a`, homeAway: 'away', team: team(away), curatedRank: { current: awaySeed }, score: String(as ?? 0) },
      ],
    }],
  }
}

const FIRST = 'College Football Playoff First Round Game'
const QUARTER = (bowl) => `College Football Playoff Quarterfinal at the ${bowl}`
const SEMI = (bowl) => `College Football Playoff Semifinal at the ${bowl}`
const TITLE = 'College Football Playoff National Championship Presented by AT&T'

// The first round is played: BYU beat Indiana, and the rest are finals too.
// Everything after is still to come.
const postseason = {
  season: { year: 2026, type: 3 },
  events: [
    // A bowl that is not a playoff game, to prove the headline is what
    // picks them out rather than merely being in the postseason list.
    game('b1', 'StaffDNA Cure Bowl', 'TOL', 'GASO', 99, 99, `${iso(-2)}T19:00Z`, 24, 17),
    game('f1', FIRST, 'BYU', 'IU', 8, 9, `${iso(-3)}T19:00Z`, 31, 28),
    game('f2', FIRST, 'TEX', 'BOIS', 5, 12, `${iso(-3)}T23:00Z`, 45, 10),
    game('f3', FIRST, 'MIA', 'TTU', 7, 10, `${iso(-2)}T19:00Z`, 21, 24),
    game('f4', FIRST, 'TENN', 'IOWA', 6, 11, `${iso(-3)}T21:00Z`, 17, 20),
    game('q1', QUARTER('Chick-fil-A Peach Bowl'), 'UGA', 'BYU', 1, 8, `${iso(10)}T17:00Z`),
    game('q2', QUARTER('Rose Bowl Presented by Prudential'), 'WAKE', 'TEX', 4, 5, `${iso(11)}T17:00Z`),
    game('q3', QUARTER('Vrbo Fiesta Bowl'), 'UTAH', 'TTU', 2, 10, `${iso(0)}T17:00Z`, 7, 3, live),
    game('q4', QUARTER('Goodyear Cotton Bowl Classic'), 'ND', 'IOWA', 3, 11, `${iso(10)}T21:00Z`),
    game('s1', SEMI('Capital One Orange Bowl'), 'TBD', 'TBD', 99, 99, `${iso(24)}T19:00Z`),
    game('s2', SEMI('Allstate Sugar Bowl'), 'TBD', 'TBD', 99, 99, `${iso(25)}T19:00Z`),
    game('c1', TITLE, 'TBD', 'TBD', 99, 99, `${iso(35)}T19:00Z`),
  ],
}

const browser = await chromium.launch({ args: ['--no-sandbox'] })
const page = await browser.newPage({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true })
const errs = []
page.on('pageerror', (e) => errs.push(e.message))
await page.route('**/site.api.espn.com/**', (r) => {
  const u = r.request().url()
  if (u.includes('seasontype=3')) return r.fulfill({ json: postseason })
  if (u.includes('/standings') || u.includes('/rankings')) return r.fulfill({ json: {} })
  if (u.includes('/summary?')) return r.fulfill({ json: { header: { competitions: [{ playByPlaySource: 'none' }] }, boxscore: {} } })
  return r.fulfill({ json: { season: { year: 2026, type: 2 }, events: [] } })
})
await page.route('**/sports.core.api.espn.com/**', (r) => r.fulfill({ json: { items: [] } }))
await page.route('**/a.espncdn.com/**', (r) => r.abort())

let fails = 0
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) fails += 1
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}: ${JSON.stringify(actual)}${ok ? '' : ` !== ${JSON.stringify(expected)}`}`)
}

const readBracket = () =>
  page.evaluate(() => {
    const root = document.querySelector('.bracket')
    if (!root) return null
    return {
      rounds: [...root.querySelectorAll('.bracket__round-label')].map((l) => l.textContent.trim()),
      games: [...root.querySelectorAll('.bracket__round')].map((col) =>
        [...col.querySelectorAll('.bracket__game')].map((g) => ({
          top: Math.round(parseFloat(g.style.top)),
          slots: [...g.querySelectorAll('.bracket__slot')].map((s) => ({
            seed: s.querySelector('.bracket__seed').textContent.trim(),
            team: s.querySelector('.bracket__team').textContent.trim(),
            score: s.querySelector('.bracket__score')?.textContent.trim() ?? '',
            won: s.classList.contains('bracket__slot--won'),
          })),
        })),
      ),
      scrolls: getComputedStyle(root.querySelector('.bracket__scroll')).overflowX,
      // The connecting lines, and the gap they have to span. A line that
      // stops short of the next card is the thing this catches.
      links: [...root.querySelectorAll('.bracket__round')].map((col) => ({
        h: col.querySelectorAll('.bracket__link-h').length,
        v: col.querySelectorAll('.bracket__link-v').length,
      })),
      columnGap: parseFloat(getComputedStyle(root.querySelector('.bracket__columns')).columnGap),
      linkSpan: (() => {
        const box = root.querySelector('.bracket__links')
        return box ? Math.round(box.getBoundingClientRect().width) : 0
      })(),
      // Typography, which has to match a game card's rather than drift.
      team: (() => {
        const s = getComputedStyle(root.querySelector('.bracket__team'))
        return { family: s.fontFamily.split(',')[0].replace(/['"]/g, ''), size: s.fontSize, weight: s.fontWeight }
      })(),
      // Does every card fit inside the bracket, or is one clipped off the
      // bottom? The first round has the lowest card, and sizing the column
      // rather than the card area once cut it off by the label's height.
      clipped: (() => {
        const body = root.querySelector('.bracket__round-body')
        const box = body.getBoundingClientRect()
        return [...body.querySelectorAll('.bracket__game')]
          .filter((g) => g.getBoundingClientRect().bottom > box.bottom + 1).length
      })(),
      wider: (() => {
        const sc = root.querySelector('.bracket__scroll')
        return sc.scrollWidth > sc.clientWidth
      })(),
    }
  })

await page.goto(`http://localhost:${PORT}/CFB-Scoreboard/`, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(600)
await page.click('.tab-bar__item:has-text("Standings")')
await page.waitForSelector('.bracket', { timeout: 10000 })
await page.waitForTimeout(700)

const b = await readBracket()
console.log('   rounds:', JSON.stringify(b.rounds))
console.log('   first round:', JSON.stringify(b.games[0]))

// --- Structure ------------------------------------------------------------
check('all four rounds are drawn', b.rounds, ['First Round', 'Quarterfinals', 'Semifinals', 'Championship'])
check('with 4, 4, 2 and 1 games', b.games.map((c) => c.length), [4, 4, 2, 1])
// The bowl in the fixture is not a playoff game and must not be in here.
const everyTeam = b.games.flat().flatMap((g) => g.slots.map((s) => s.team))
check('a non-playoff bowl is left out', everyTeam.includes('TOL'), false)

// --- Seeding order --------------------------------------------------------
// Quarterfinals run 1, 4, 2, 3 down the page so the 1 and 4 halves sit
// above the 2 and 3 halves, which is what puts the right pairs together.
check('quarterfinals are in bracket order', b.games[1].map((g) => g.slots[1].seed), ['1', '4', '2', '3'])
// Each first-round game sits beside the quarterfinal it feeds: 8/9 under
// 1, 5/12 under 4, 7/10 under 2, 6/11 under 3.
check('and the first round follows them', b.games[0].map((g) => g.slots[1].seed), ['8', '5', '7', '6'])

// --- The lines line up ----------------------------------------------------
// A semifinal sits exactly between the two quarterfinals feeding it, which
// is the whole reason the connectors are straight.
const qTops = b.games[1].map((g) => g.top)
const sTops = b.games[2].map((g) => g.top)
check('each semifinal is centred on its two quarterfinals', sTops, [
  Math.round((qTops[0] + qTops[1]) / 2), Math.round((qTops[2] + qTops[3]) / 2),
])
check('and the final is centred on the semifinals', b.games[3][0].top, Math.round((sTops[0] + sTops[1]) / 2))

// --- It scrolls sideways --------------------------------------------------
check('the bracket scrolls horizontally', b.scrolls, 'auto')
check('and is wider than the screen', b.wider, true)
check('no game is clipped off the bottom', b.clipped, 0)

// --- The lines that make it a bracket -------------------------------------
// First round to quarterfinals is one to one: four straight lines, no
// verticals. Each two-into-one join is three horizontals — one out of
// each card and one on into the next — plus the vertical between them.
check('each round is joined to the next', b.links.map((l) => [l.h, l.v]), [[4, 0], [6, 2], [3, 1], [0, 0]])
// A line has to reach the next column, not stop halfway across the gap.
check('the lines span the whole gap', b.linkSpan, b.columnGap)

// Counting lines only says they exist. This says they are in the right
// place: every vertical runs between the middles of the two cards it
// joins, and meets the middle of the card it feeds.
const geometry = await page.evaluate(() => {
  const mid = (el) => { const r = el.getBoundingClientRect(); return Math.round(r.top + r.height / 2) }
  const cols = [...document.querySelectorAll('.bracket__round')]
  const out = []
  for (let c = 0; c < cols.length - 1; c += 1) {
    const from = [...cols[c].querySelectorAll('.bracket__game')].map(mid)
    const to = [...cols[c + 1].querySelectorAll('.bracket__game')].map(mid)
    for (const v of cols[c].querySelectorAll('.bracket__link-v')) {
      const r = v.getBoundingClientRect()
      out.push({
        // Does it start and end on the two cards it is drawn between?
        endsOnCards: from.includes(Math.round(r.top)) && from.includes(Math.round(r.bottom)),
        // Is its midpoint the card in the next round it feeds?
        meetsNext: to.includes(Math.round(r.top + r.height / 2)),
      })
    }
  }
  return out
})
console.log('   verticals:', JSON.stringify(geometry))
check('every vertical runs between the two cards it joins', geometry.filter((g) => !g.endsOnCards).length, 0)
check('and meets the card it feeds', geometry.filter((g) => !g.meetsNext).length, 0)
check('there are three of them', geometry.length, 3)

// --- Typography matches the rest of the app -------------------------------
// At weight 400 on a dimmed colour this read as a different typeface from
// every other team abbreviation in the app.
check('team names use the app font', b.team.family, 'Inter')
check('at the same size a game card uses', b.team.size, '13px')
check('and the same weight', b.team.weight, '600')

// --- Results --------------------------------------------------------------
const byu = b.games[0][0]
console.log('   BYU/IU:', JSON.stringify(byu.slots))
check('a played game shows its score', byu.slots.map((s) => s.score), ['28', '31'])

// --- A game that has not kicked off has no score -------------------------
/**
 * ESPN sends "0" against "0" for every game still to come, so the bracket
 * printed a real zero on eight cards at once and there was no telling
 * which game was being played. A card shows a number only once its game
 * has started.
 */
const scores = b.games.map((col) => col.map((g) => g.slots.map((s) => s.score)))
console.log('   scores by round:', JSON.stringify(scores))
check('the three scheduled quarterfinals are blank',
  [scores[1][0], scores[1][1], scores[1][3]], [['', ''], ['', ''], ['', '']])
check('and so are the semifinals and the final',
  [...scores[2], ...scores[3]], [['', ''], ['', ''], ['', '']])
// The one in progress keeps its score — that is how a live game is told
// apart from one still to come.
check('the game being played shows its score', scores[1][2], ['3', '7'])
check('and is not marked as won by anyone', b.games[1][2].slots.map((s) => s.won), [false, false])
// A finished game still shows both, with the winner marked.
check('a finished game keeps its score and its winner',
  [scores[0][0], b.games[0][0].slots.map((s) => s.won)], [['28', '31'], [false, true]])
check('and the winner is marked', byu.slots.map((s) => s.won), [false, true])

// --- Above the Top 25 -----------------------------------------------------
const order = await page.evaluate(() => {
  const nodes = [...document.querySelectorAll('.standings__conference')]
  return nodes.map((n) => n.classList.contains('bracket') ? 'bracket' : 'other')
})
check('the bracket comes first on the screen', order[0], 'bracket')

await page.screenshot({ path: '/tmp/claude-0/s/204651631197/scratchpad/bracket.png' })

// --- Spoilers -------------------------------------------------------------
/**
 * A bracket is a list of who won, so it is the easiest thing in the app to
 * leak with. Two separate things have to be withheld for a protected team:
 *
 *   the score on their own game, like anywhere else; and
 *   their NAME in the round after it — because ESPN fills the winner into
 *   the quarterfinal as soon as the first-round game ends, and a bracket
 *   that says "BYU vs Georgia" has said who won just as plainly as 31-28.
 *
 * BYU is protected here. They beat Indiana in the first round.
 */
await page.evaluate(() =>
  localStorage.setItem('slate.settings.v1', JSON.stringify({
    spoilers: { globalEnabled: false, protectedGameIds: [], protectedTeamIds: ['252'] },
  })),
)
await page.reload({ waitUntil: 'domcontentloaded' })
await page.waitForTimeout(500)
await page.click('.tab-bar__item:has-text("Standings")')
await page.waitForSelector('.bracket')
await page.waitForTimeout(800)
const prot = await readBracket()
console.log('   protected first round:', JSON.stringify(prot.games[0][0].slots))
console.log('   protected quarterfinal:', JSON.stringify(prot.games[1][0].slots))

check('the protected game still shows the matchup', prot.games[0][0].slots.map((s) => s.team), ['IU', 'BYU'])
check('but no score on it', prot.games[0][0].slots.map((s) => s.score), ['', ''])
check('and no winner marked', prot.games[0][0].slots.map((s) => s.won), [false, false])
// The leak the round after: BYU must not appear in the quarterfinal.
check('the winner is not named in the next round', prot.games[1][0].slots.map((s) => s.team), ['TBD', 'UGA'])
// Everyone else is untouched.
check('an unprotected game keeps its score', prot.games[0][1].slots.map((s) => s.score), ['10', '45'])
check('and its winner', prot.games[0][1].slots.map((s) => s.won), [false, true])
// Texas won and is not protected, so naming them in the quarterfinal is fine.
check('an unprotected winner is still named onward', prot.games[1][1].slots.map((s) => s.team), ['TEX', 'WAKE'])

// --- Global no-spoilers ---------------------------------------------------
// Everything is protected, so no score and no winner anywhere, and no
// first-round winner named in a quarterfinal.
await page.evaluate(() =>
  localStorage.setItem('slate.settings.v1', JSON.stringify({
    spoilers: { globalEnabled: true, protectedGameIds: [], protectedTeamIds: [] },
  })),
)
await page.reload({ waitUntil: 'domcontentloaded' })
await page.waitForTimeout(500)
await page.click('.tab-bar__item:has-text("Standings")')
await page.waitForSelector('.bracket')
await page.waitForTimeout(800)
const all = await readBracket()
const everySlot = all.games.flat().flatMap((g) => g.slots)
console.log('   global: quarterfinals', JSON.stringify(all.games[1].map((g) => g.slots.map((s) => s.team))))
check('no score survives anywhere', everySlot.filter((s) => s.score !== '').length, 0)
check('and nothing is marked as having won', everySlot.filter((s) => s.won).length, 0)
// Every first-round team is masked in the later rounds, so a quarterfinal
// shows only the team that was already there on a bye.
check('no first-round winner is named onward',
  all.games[1].map((g) => g.slots[0].team), ['TBD', 'TBD', 'TBD', 'TBD'])
check('the bye teams are still shown', all.games[1].map((g) => g.slots[1].team), ['UGA', 'WAKE', 'UTAH', 'ND'])

// --- Tapping a card opens the game ---------------------------------------
/**
 * Every card in the bracket is a way into that game, the same expanded
 * view the Slate and Scoreboard open — except where opening one would say
 * something the bracket itself is withholding.
 */
const openCards = async () =>
  page.evaluate(() =>
    [...document.querySelectorAll('.bracket__game')].map((g) => ({
      tag: g.tagName,
      teams: [...g.querySelectorAll('.bracket__team')].map((t) => t.textContent.trim()).join(' v '),
    })),
  )
const panel = () =>
  page.evaluate(() => {
    const p = document.querySelector('.game-detail-panel')
    if (!p) return null
    return {
      teams: [...p.querySelectorAll('.expanded-game__name > span:first-child')].map((n) => n.textContent.trim()),
      scores: [...p.querySelectorAll('.expanded-game__led')].map((n) => n.textContent.trim()),
      back: p.querySelector('.game-detail-panel__back') !== null,
    }
  })

await page.evaluate(() =>
  localStorage.setItem('slate.settings.v1', JSON.stringify({
    spoilers: { globalEnabled: false, protectedGameIds: [], protectedTeamIds: [] },
  })),
)
await page.reload({ waitUntil: 'domcontentloaded' })
await page.waitForTimeout(500)
await page.click('.tab-bar__item:has-text("Standings")')
await page.waitForSelector('.bracket')
await page.waitForTimeout(800)

const cards = await openCards()
console.log('   cards:', JSON.stringify(cards.map((c) => `${c.tag} ${c.teams}`)))
check('with nothing hidden, every card is a button', cards.filter((c) => c.tag !== 'BUTTON').length, 0)
check('and there is one per game', cards.length, 11)

// A played first-round game: the expanded view, with its result.
await page.click('.bracket__round:nth-child(1) .bracket__game:nth-of-type(2)')
await page.waitForSelector('.game-detail-panel')
await page.waitForTimeout(600)
const played = await panel()
console.log('   opened:', JSON.stringify(played))
check('tapping a card opens that game', played.teams, ['BOIS', 'TEX'])
check('with its score', played.scores, ['10', '45'])
check('and a way back', played.back, true)

await page.click('.game-detail-panel__back')
await page.waitForTimeout(500)
check('back returns to the bracket', await page.evaluate(() => document.querySelector('.game-detail-panel') === null), true)
check('which is still there', await page.evaluate(() => document.querySelectorAll('.bracket__game').length), 11)

// A game still to come opens too — it is where the kickoff and the
// network live.
await page.click('.bracket__round:nth-child(2) .bracket__game:nth-of-type(1)')
await page.waitForSelector('.game-detail-panel')
await page.waitForTimeout(600)
const upcoming = await panel()
console.log('   upcoming:', JSON.stringify(upcoming))
check('an unplayed game opens as well', upcoming.teams, ['BYU', 'UGA'])
await page.click('.game-detail-panel__back')
await page.waitForTimeout(400)

// --- and does not open where that would give the result away ------------
/**
 * BYU is protected and won their first-round game, so the quarterfinal
 * card prints TBD rather than their name. The card itself must not open:
 * the expanded game would print "BYU" across the top, which is the very
 * thing the TBD is there to withhold. Their own first-round game still
 * opens — that is the ordinary locked view, with the matchup shown and
 * the score withheld.
 */
await page.evaluate(() =>
  localStorage.setItem('slate.settings.v1', JSON.stringify({
    spoilers: { globalEnabled: false, protectedGameIds: [], protectedTeamIds: ['252'] },
  })),
)
await page.reload({ waitUntil: 'domcontentloaded' })
await page.waitForTimeout(500)
await page.click('.tab-bar__item:has-text("Standings")')
await page.waitForSelector('.bracket')
await page.waitForTimeout(800)

const guardedCards = await openCards()
console.log('   guarded cards:', JSON.stringify(guardedCards.map((c) => `${c.tag} ${c.teams}`)))
const masked = guardedCards.filter((c) => c.teams.includes('TBD') && c.teams !== 'TBD v TBD')
check('the card hiding a winner is not a button', masked.map((c) => c.tag), ['DIV'])
check('and it is the quarterfinal BYU reached', masked.map((c) => c.teams), ['TBD v UGA'])
check('every other card still opens', guardedCards.filter((c) => c.tag === 'BUTTON').length, 10)

// Clicking it does nothing at all.
await page.click('.bracket__round:nth-child(2) .bracket__game:nth-of-type(1)')
await page.waitForTimeout(600)
check('tapping it opens nothing', await page.evaluate(() => document.querySelector('.game-detail-panel') === null), true)

// The protected game itself opens, locked.
await page.click('.bracket__round:nth-child(1) .bracket__game:nth-of-type(1)')
await page.waitForSelector('.game-detail-panel')
await page.waitForTimeout(600)
const locked = await panel()
console.log('   locked:', JSON.stringify(locked))
check('a protected game still opens', locked.teams, ['IU', 'BYU'])
// IU 28, BYU 31 in the fixture. The locked view shows neither.
check('with no score in it', locked.scores.filter((v) => /\d/.test(v)), [])
await page.click('.game-detail-panel__back')
await page.waitForTimeout(400)

if (errs.length) { fails += 1; console.log('PAGE ERRORS:', errs) }
await browser.close()
console.log(fails === 0 ? 'ALL PASS' : `${fails} FAILURES`)
process.exit(fails === 0 ? 0 : 1)
