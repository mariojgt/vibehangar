import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { Page } from 'playwright-core'
import { demo, open, startUi, unlock, type Ui } from './browser.ts'

let ui: Ui
let url: string
let vault: Awaited<ReturnType<typeof demo>>['vault']
let p: Page
before(async () => {
  ui = await startUi()
  ;({ url, vault } = await demo(ui))
  p = await ui.page()
  await unlock(p, url)
})
after(() => ui.stop())
const cents = (text: string) => Math.round(Number(text.replace(/[^\d.-]/g, '')) * 100)
const names = async (q = p) => (await q.locator('main ul > li.brand a').evaluateAll((list) => list.map((a) => a.getAttribute('href')!.split('/').pop()!)))

test('apps are found by name and by what they use, and the list stays as it was', async () => {
  await open(p, '/apps')
  const find = p.getByLabel('Find an app')
  await find.fill('invocie')
  assert.deepEqual(await names(), ['invoice-fox'])
  await find.fill('supabase')
  assert.deepEqual((await names()).sort(), ['margin-notes', 'panela', 'tidewatch'])
  await p.getByRole('group', { name: 'Status' }).getByRole('button', { name: 'Paused 1' }).click()
  assert.deepEqual(await names(), ['margin-notes'])
  await p.getByRole('link', { name: /Margin Notes/ }).last().click()
  await p.getByRole('heading', { name: /^Margin Notes/, level: 1 }).waitFor()
  await p.goBack()
  assert.equal(await find.inputValue(), 'supabase')
  await find.fill('nothing like this')
  await p.getByText('No app fits these filters').waitFor()
  await p.getByRole('button', { name: 'Show all apps' }).click()
  assert.equal((await names()).length, 5)
})

test('the list has a line for each app, sorts by a click, and remembers it', async () => {
  await open(p, '/apps')
  await p.getByRole('group', { name: 'Show as' }).getByRole('button', { name: 'List' }).click()
  const sort = p.getByRole('group', { name: 'Sort by' })
  await sort.getByRole('button', { name: 'Goes out' }).click()
  const out = (await p.locator('main ul > li.brand a').evaluateAll((list) => list.map((a) => a.children[6]!.textContent!))).map(cents)
  assert.deepEqual(out, out.toSorted((a, b) => b - a))
  const total = cents((await p.getByRole('status').filter({ hasText: 'goes out' }).innerText()).match(/and (\S+) goes out/)![1]!)
  assert.equal(out.reduce((a, b) => a + b, 0), total, 'the lines add up to what stands above them')
  await sort.getByRole('button', { name: 'Left' }).click()
  assert.deepEqual((await names()).slice(0, 2), ['tidewatch', 'invoice-fox'])
  const q = await p.context().newPage()
  await unlock(q, url)
  await open(q, '/apps')
  assert.equal(await q.getByRole('group', { name: 'Sort by' }).getByRole('button', { name: 'Left' }).getAttribute('aria-pressed'), 'true')
  await q.close()
  // Only the choice is kept in the browser, never what somebody looked for or which apps there are.
  await p.getByLabel('Find an app').fill('tidewatch')
  await p.getByRole('link', { name: /Tidewatch/ }).last().click()
  await vault.sync()
  const kept = await p.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))
  assert.deepEqual(vault.data.apps.flatMap((a) => [a.id, a.slug, a.name]).filter((x) => kept.toLowerCase().includes(x.toLowerCase())), [])
  assert.deepEqual(await p.evaluate(() => [localStorage.getItem('view-apps'), localStorage.getItem('sort-apps')]), ['list', 'left'])
  await p.evaluate(() => (localStorage.removeItem('view-apps'), localStorage.removeItem('sort-apps')))
})

test('an app starts with what needs somebody, where everything is, and money that adds up', async () => {
  await open(p, '/apps')
  await p.getByRole('group', { name: 'Show as' }).getByRole('button', { name: 'Cards' }).click()
  const said = Number((await p.locator('main li.brand a[href="#/apps/tidewatch"]').innerText()).match(/(\d+) to look at/)![1])
  await open(p, '/apps/tidewatch')
  await p.getByRole('heading', { name: `${said} things to look at` }).waitFor()
  const money = p.locator('#money')
  const rows = (await money.locator('li button > span:last-child > span:last-child').allInnerTexts()).map(cents)
  const big = async (name: string) => cents(await money.locator('dl > div', { hasText: name }).locator('dd').innerText())
  assert.equal(rows.reduce((a, b) => a + b, 0), await big('Goes out'))
  assert.equal(await big('Left'), (await big('Comes in')) - (await big('Goes out')))
  await p.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await p.getByRole('button', { name: 'Copy .env.production of production' }).click()
  await p.getByText('.env.production of production copied').waitFor()
  assert.match(await p.evaluate(() => navigator.clipboard.readText()), /^STRIPE_SECRET_KEY=/m)
  await p.getByRole('link', { name: 'Open the map' }).click()
  await p.waitForFunction(() => location.hash === '#/apps/tidewatch/map')
  // From any tab, the numbers in the header lead to their parts.
  await p.getByRole('link', { name: /Goes out/ }).click()
  await p.waitForFunction(() => document.getElementById('money'))
  assert.deepEqual(ui.problems, [])
})

test('on a phone the filters are out of the way until somebody wants them', async () => {
  const phone = await ui.page({ viewport: { width: 375, height: 760 }, hasTouch: true, isMobile: true })
  await unlock(phone, url)
  await open(phone, '/apps')
  assert.equal(await phone.getByRole('group', { name: 'Status' }).count(), 0)
  await phone.getByRole('button', { name: 'Filters' }).click()
  await phone.getByRole('group', { name: 'Status' }).getByRole('button', { name: 'Live 3' }).click()
  assert.equal((await names(phone)).length, 3)
  await phone.getByRole('button', { name: 'Filters (1)' }).waitFor()
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  assert.deepEqual(ui.problems, [])
})
