/**
 * The Bowls and CFP tabs, and the one that should not exist.
 *
 * Reported: the CFP tab listed the Boca Raton Bowl and the Gasparilla
 * Bowl, and the Bowls tab listed playoff games. Plus an "All-Star" tab on
 * the end of the strip.
 *
 * The calendar below is ESPN's own, verbatim:
 *
 *   Bowls     2026-12-13 -> 2027-01-28
 *   CFP       2026-12-18 -> 2027-01-28
 *   All-Star  2027-01-28 -> 2027-02-01   (section "Off Season")
 *
 * The two postseason ranges overlap almost entirely, so no date can
 * separate them — every playoff game sits inside Bowls and every late
 * bowl inside CFP. That is the whole bug, and it is why the fixture keeps
 * ESPN's real dates rather than tidy ones.
 *
 * Run: npm run dev -- --port 5199   then   node test/ui/postseason-weeks.mjs
 */
import { chromium } from '/opt/node22/lib/node_modules/playwright/index.mjs'

const PORT = process.env.PORT || 5199
const IDS = { CONN: '41', FAU: '2226', IU: '84', BYU: '252', TEX: '251', BOIS: '68', UGA: '61', TOL: '2649' }
const team = (abbr) => ({
  id: IDS[abbr], location: abbr, name: abbr, abbreviation: abbr,
  displayName: `${abbr} Full`, shortDisplayName: abbr, color: '0C2340',
})
const scheduled = { type: { id: '1', name: 'STATUS_SCHEDULED', state: 'pre', completed: false, description: 'Scheduled', detail: 'Sat', shortDetail: 'Sat' } }

const game = (id, headline, home, away, date) => ({
  id, date: `${date}T19:00Z`, name: 'x', shortName: `${away} @ ${home}`, status: scheduled,
  competitions: [{
    id, date: `${date}T19:00Z`, status: scheduled,
    ...(headline ? { notes: [{ type: 'event', headline }] } : {}),
    venue: { fullName: 'Stadium' }, broadcasts: [{ names: ['ESPN'] }],
    competitors: [
      { id: `${id}h`, homeAway: 'home', team: team(home) },
      { id: `${id}a`, homeAway: 'away', team: team(away) },
    ],
  }],
})

const FIRST = 'College Football Playoff First Round Game'
const TITLE = 'College Football Playoff National Championship Presented by AT&T'

// ESPN's calendar, unchanged — overlapping ranges and the off-season
// section that was putting an All-Star tab on the end.
const calendar = [
  { label: 'Regular Season', startDate: '2026-08-22T07:00Z', endDate: '2026-12-13T07:00Z',
    entries: [{ label: 'Week 15', startDate: '2026-12-07T07:00Z', endDate: '2026-12-13T06:59Z' }] },
  { label: 'Postseason', startDate: '2026-12-13T07:00Z', endDate: '2027-01-28T07:00Z',
    entries: [
      { label: 'Bowls', startDate: '2026-12-13T07:00Z', endDate: '2027-01-28T06:59Z' },
      { label: 'CFP', startDate: '2026-12-18T07:00Z', endDate: '2027-01-28T06:59Z' },
    ] },
  { label: 'Off Season', startDate: '2027-01-28T07:00Z', endDate: '2027-02-01T07:00Z',
    entries: [{ label: 'All-Star', startDate: '2027-01-28T07:00Z', endDate: '2027-02-01T06:59Z' }] },
]

// Both kinds of game on the same days, which is what makes dates useless.
const events = [
  game('b1', null, 'FAU', 'CONN', '2026-12-18'),          // Boca Raton Bowl
  game('b2', null, 'TOL', 'UGA', '2026-12-22'),           // an ordinary bowl
  game('p1', FIRST, 'BYU', 'IU', '2026-12-18'),           // playoff, same day as a bowl
  game('p2', FIRST, 'TEX', 'BOIS', '2026-12-19'),
  game('p3', TITLE, 'UGA', 'TEX', '2027-01-26'),
]

const browser = await chromium.launch({ args: ['--no-sandbox'] })
const page = await browser.newPage({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true })
const errs = []
page.on('pageerror', (e) => errs.push(e.message))
await page.route('**/site.api.espn.com/**', (r) => {
  const u = r.request().url()
  if (u.includes('/standings') || u.includes('/rankings')) return r.fulfill({ json: {} })
  if (u.includes('/summary?')) return r.fulfill({ json: { header: { competitions: [{ playByPlaySource: 'none' }] }, boxscore: {} } })
  return r.fulfill({ json: { leagues: [{ calendar }], season: { year: 2026, type: 3 }, week: { number: 1 }, events } })
})
await page.route('**/sports.core.api.espn.com/**', (r) => r.fulfill({ json: { items: [] } }))
await page.route('**/a.espncdn.com/**', (r) => r.abort())

let fails = 0
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) fails += 1
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}: ${JSON.stringify(actual)}${ok ? '' : ` !== ${JSON.stringify(expected)}`}`)
}

const tabs = () => page.evaluate(() => [...document.querySelectorAll('.week-tabs__tab')].map((t) => t.textContent.trim()))
const openWeek = async (label) => {
  await page.evaluate((name) => {
    const tab = [...document.querySelectorAll('.week-tabs__tab')].find((t) => t.textContent.trim() === name)
    tab.click()
  }, label)
  await page.waitForTimeout(900)
}
const shown = () =>
  page.evaluate(() =>
    [...document.querySelectorAll('.game-card')].map((c) =>
      [...c.querySelectorAll('.game-card__team-name')].map((n) => n.textContent.trim()).join('/'),
    ),
  )

await page.goto(`http://localhost:${PORT}/CFB-Scoreboard/`, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(600)
await page.click('.tab-bar__item:has-text("Scoreboard")')
await page.waitForSelector('.week-tabs__tab')
await page.waitForTimeout(800)

// --- The tab that should be gone -----------------------------------------
const strip = await tabs()
console.log('   tabs:', JSON.stringify(strip))
check('there is no All-Star tab', strip.some((t) => /all.?star/i.test(t)), false)
check('but the real weeks are still there', ['Week 15', 'Bowls', 'CFP'].every((w) => strip.includes(w)), true)

// --- CFP shows only playoff games ----------------------------------------
await openWeek('CFP')
const cfp = await shown()
console.log('   CFP:', JSON.stringify(cfp))
const cfpText = cfp.join(' ')
check('the CFP tab names its teams at all', cfp.every((c) => c.length > 0), true)
check('the CFP tab has the playoff games', /IU/.test(cfpText) && /BOIS/.test(cfpText), true)
// The reported bug: a bowl on 18 December sat inside the CFP range.
check('and not the bowl played the same day', /CONN/.test(cfpText), false)
check('nor any other bowl', /TOL/.test(cfpText), false)

// --- Bowls shows only bowls ----------------------------------------------
await openWeek('Bowls')
const bowls = await shown()
console.log('   Bowls:', JSON.stringify(bowls))
const bowlText = bowls.join(' ')
check('the Bowls tab names its teams at all', bowls.every((c) => c.length > 0), true)
check('the Bowls tab has the bowls', /CONN/.test(bowlText) && /TOL/.test(bowlText), true)
// The other half of the report: playoff games inside the Bowls range.
check('and no playoff games', /IU|BOIS/.test(bowlText), false)
// The championship too. Its headline does contain "College Football
// Playoff", like the rest, so this is the same rule rather than a special
// case — but it is the one game whose name alone might tempt a looser
// match into treating it as a bowl.
check('including the championship', /UGA\/TEX|TEX\/UGA/.test(bowlText), false)

await page.screenshot({ path: '/tmp/claude-0/s/204651631197/scratchpad/weeks.png' })
if (errs.length) { fails += 1; console.log('PAGE ERRORS:', errs) }
await browser.close()
console.log(fails === 0 ? 'ALL PASS' : `${fails} FAILURES`)
process.exit(fails === 0 ? 0 : 1)
