/**
 * The share button, in the header of every screen.
 *
 * A phone gets the system share sheet, which is the only route that
 * reaches Messages in one tap. Everywhere else the link goes to the
 * clipboard and the button says so for a moment.
 *
 * The three cases that matter are the three this drives: the sheet when
 * the device has one, the clipboard when it does not, and a dismissed
 * sheet — which must not quietly copy instead, or the link lands on the
 * clipboard of someone who changed their mind.
 *
 * Run: npx vite preview --port 5199   then   node test/ui/share.mjs
 */
import { chromium } from '/opt/node22/lib/node_modules/playwright/index.mjs'

const PORT = process.env.PORT || 5199
const BASE = `http://localhost:${PORT}/CFB-Scoreboard/`

let fails = 0
const check = (label, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (!ok) fails += 1
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}: ${JSON.stringify(actual)}${ok ? '' : ` !== ${JSON.stringify(expected)}`}`)
}

const browser = await chromium.launch({ args: ['--no-sandbox'] })
const context = await browser.newContext({
  viewport: { width: 402, height: 874 },
  deviceScaleFactor: 2,
  hasTouch: true,
  isMobile: true,
  permissions: ['clipboard-read', 'clipboard-write'],
})
const page = await context.newPage()
const errs = []
page.on('pageerror', (e) => errs.push(e.message))
await page.route('**/site.api.espn.com/**', (r) =>
  r.fulfill({ json: { season: { year: 2026, type: 2 }, events: [], children: [] } }),
)
await page.route('**/sports.core.api.espn.com/**', (r) => r.fulfill({ json: { items: [] } }))
await page.route('**/a.espncdn.com/**', (r) => r.abort())

/** No `navigator.share`, as on a desktop browser: the clipboard path. */
await page.addInitScript(() => {
  delete Object.getPrototypeOf(navigator).share
  window.__shared = []
})
await page.goto(BASE, { waitUntil: 'domcontentloaded' })
await page.waitForSelector('.app-header')
await page.waitForTimeout(600)

// Every screen, because the button lives in the shared header.
const tabs = ['Slate', 'Scoreboard', 'Standings', 'Settings']
const present = []
for (const tab of tabs) {
  await page.click(`.tab-bar__item:has-text("${tab}")`)
  await page.waitForTimeout(350)
  present.push(await page.evaluate(() => document.querySelectorAll('.share-button').length))
}
check('the button is on every screen, once', present, [1, 1, 1, 1])

/**
 * It must sit in the corner, not between the wordmark and the section
 * name — both of those claim the free space themselves.
 *
 * Checked on both bars, because Standings does not use the shared header:
 * it builds its own, and the button had to be added there separately.
 */
const edge = async (tab, bar) => {
  await page.click(`.tab-bar__item:has-text("${tab}")`)
  await page.waitForTimeout(350)
  return page.evaluate(
    ([barSel]) => {
      const row = document.querySelector(barSel)
      const share = document.querySelector('.share-button')
      return Math.round(row.getBoundingClientRect().right - share.getBoundingClientRect().right)
    },
    [bar],
  )
}
check('it sits against the right edge of the shared header', (await edge('Scoreboard', '.app-header__row')) <= 1, true)
// Standings has a "Show records" button beside it when anything is
// hidden; the share button is still the one on the edge.
check('and of the Standings bar, which builds its own', (await edge('Standings', '.standings__bar')) <= 1, true)

// --- No share sheet: the link is copied ---------------------------------
await page.click('.share-button')
await page.waitForTimeout(400)
const copied = await page.evaluate(async () => ({
  clipboard: await navigator.clipboard.readText(),
  outcome: document.querySelector('.share-button').dataset.outcome,
  label: document.querySelector('.share-button').getAttribute('aria-label'),
}))
console.log('   copied:', JSON.stringify(copied))
// The app's own address, not whatever is on the end of the current one.
check('the link is on the clipboard', copied.clipboard, BASE)
check('and the button says so', [copied.outcome, copied.label], ['copied', 'Link copied'])

// It goes back to offering a share rather than staying on the tick.
await page.waitForTimeout(2200)
check('the tick clears itself', await page.evaluate(() => document.querySelector('.share-button').dataset.outcome), 'idle')

// --- A share sheet: it is used, and nothing is copied -------------------
await page.addInitScript(() => {
  window.__shared = []
  Object.getPrototypeOf(navigator).share = async (data) => {
    window.__shared.push(data)
  }
})
await page.reload({ waitUntil: 'domcontentloaded' })
await page.waitForSelector('.share-button')
await page.waitForTimeout(600)
await page.evaluate(() => navigator.clipboard.writeText('untouched'))
await page.click('.share-button')
await page.waitForTimeout(400)
const shared = await page.evaluate(async () => ({
  calls: window.__shared,
  clipboard: await navigator.clipboard.readText(),
  outcome: document.querySelector('.share-button').dataset.outcome,
}))
console.log('   shared:', JSON.stringify(shared))
check('the system sheet gets the link', shared.calls, [{ title: 'Slate', url: BASE }])
check('the clipboard is left alone', shared.clipboard, 'untouched')
// The sheet has already shown itself; a tick under it would be noise.
check('and no second confirmation is shown', shared.outcome, 'idle')

// --- A dismissed sheet copies nothing -----------------------------------
/**
 * The case that is easy to get wrong: dismissing the sheet rejects with
 * an AbortError, and treating that as a failure falls through to the
 * clipboard — putting the link on the clipboard of someone who had just
 * decided not to share it.
 */
await page.addInitScript(() => {
  Object.getPrototypeOf(navigator).share = async () => {
    const err = new Error('cancelled')
    err.name = 'AbortError'
    throw err
  }
})
await page.reload({ waitUntil: 'domcontentloaded' })
await page.waitForSelector('.share-button')
await page.waitForTimeout(600)
await page.evaluate(() => navigator.clipboard.writeText('untouched'))
await page.click('.share-button')
await page.waitForTimeout(400)
const cancelled = await page.evaluate(async () => ({
  clipboard: await navigator.clipboard.readText(),
  outcome: document.querySelector('.share-button').dataset.outcome,
}))
console.log('   cancelled:', JSON.stringify(cancelled))
check('dismissing the sheet copies nothing', cancelled.clipboard, 'untouched')
check('and says nothing', cancelled.outcome, 'idle')

// --- The link shared is the app's, not the current address -------------
/**
 * The app keeps no state in the URL, so whatever is hanging off the end
 * of the current one — a tracking parameter from the link that opened
 * it, a fragment left by a redirect — is noise that would be passed on
 * to whoever it was sent to. The address shared is the one that opens
 * the app from scratch.
 */
await page.addInitScript(() => {
  delete Object.getPrototypeOf(navigator).share
})
await page.goto(`${BASE}?utm_source=somewhere#leftover`, { waitUntil: 'domcontentloaded' })
await page.waitForSelector('.share-button')
await page.waitForTimeout(600)
const dirty = await page.evaluate(() => window.location.href)
await page.click('.share-button')
await page.waitForTimeout(400)
const cleaned = await page.evaluate(() => navigator.clipboard.readText())
console.log('   opened at:', dirty)
check('the page really was opened with junk on the end', dirty.includes('utm_source'), true)
check('and the link shared is clean', cleaned, BASE)

if (errs.length) { fails += 1; console.log('PAGE ERRORS:', errs) }
await browser.close()
console.log(fails === 0 ? 'ALL PASS' : `${fails} FAILURES`)
process.exit(fails === 0 ? 0 : 1)
