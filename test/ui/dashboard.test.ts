import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { Page } from 'playwright-core'
import { createVault } from '../../shared/auth.ts'
import { TERMS_VERSION } from '../../shared/legal.ts'
import type { App } from '../../shared/model.ts'
import { demo, open, startUi, unlock, type Ui } from './browser.ts'

let ui: Ui
let p: Page
let url: string
before(async () => {
  ui = await startUi()
  ;({ url } = await demo(ui))
  p = await ui.page()
  await unlock(p, url)
})
after(() => ui.stop())
const cents = (text: string) => Math.round(Number(text.replace(/[^\d.-]/g, '')) * 100)

test('the dashboard says first what needs somebody, and a lamp shows only its part', async () => {
  const tower = p.getByRole('region', { name: 'Is everything all right' })
  await tower.getByRole('heading', { name: '4 things need you now' }).waitFor()
  assert.equal(await tower.getByRole('listitem').filter({ has: p.getByLabel('Urgent') }).count(), 4, 'the urgent ones are in view without a click')
  const domains = tower.getByRole('button', { name: /^Domains/ })
  await domains.click()
  assert.equal(await domains.getAttribute('aria-pressed'), 'true')
  await tower.getByText('invoicefox.example expires in').waitFor()
  assert.equal(await tower.getByRole('button', { name: /Tidewatch: 1 serious security alert/ }).count(), 0)
  await tower.getByRole('link', { name: 'Open the page' }).click()
  await p.getByRole('heading', { name: 'Domains', level: 1 }).waitFor()
  await open(p, '/')
  await tower.getByRole('button', { name: /^Show all \d+$/ }).click()
  assert.ok((await tower.getByLabel('Note').count()) > 0)
  // Every app is there with its own light.
  await p.getByRole('navigation', { name: 'Apps and their state' }).getByRole('link', { name: /^Margin Notes ?: nothing to do$/ }).click()
  await p.getByRole('heading', { name: /Margin Notes/ }).waitFor()
})

test('a row stays the same one when the answer about the backup comes late', async () => {
  let answer = () => {}
  await p.route('**/api/backup/last', async (r) => (await new Promise<void>((done) => (answer = done)), r.continue()), { times: 1 })
  await p.reload()
  await unlock(p, url)
  const tower = p.getByRole('region', { name: 'Is everything all right' })
  await tower.getByRole('button', { name: /^Show all \d+$/ }).click()
  assert.equal(await tower.getByText('There is no backup yet').count(), 0)
  const last = (await tower.getByRole('listitem').getByRole('button').last().elementHandle())!
  const was = await last.innerText()
  answer()
  await tower.getByText('There is no backup yet').waitFor()
  assert.equal(await last.innerText(), was)
})

test('the money on the dashboard adds up, by service and by app', async () => {
  await open(p, '/')
  const card = p.locator('section', { has: p.getByRole('heading', { name: 'Money', exact: true }) })
  const big = (name: string) => card.locator('dl > div', { has: p.getByText(name, { exact: true }) }).locator('dd').first().innerText().then(cents)
  const total = await big('Goes out')
  assert.equal(await big('Left'), (await big('Comes in')) - total)
  for (const by of ['By service', 'By app']) {
    await card.getByRole('button', { name: by }).click()
    const rows = await card.locator('li button > span:last-child > span:last-child').allInnerTexts()
    assert.ok(rows.length >= 5)
    assert.equal(rows.reduce((n, x) => n + cents(x), 0), total, by)
  }
  assert.deepEqual(ui.problems, [])
})

test('a new vault shows what to do next, until somebody hides it', async () => {
  const s = await ui.server()
  const { vault } = await createVault(s.url, 'test-code', 'correct horse battery', TERMS_VERSION)
  await vault.create({ kind: 'app', name: 'First', slug: 'first', status: 'building' } as App)
  const q = await ui.page()
  await unlock(q, s.url, 'correct horse battery')
  await q.getByRole('heading', { name: 'Set up: 1 of 6 done' }).waitFor()
  await q.getByText('Nobody has looked yet').waitFor()
  await q.getByRole('link', { name: /^Save their keys/ }).click()
  await q.getByRole('heading', { name: 'Keys', level: 1 }).waitFor()
  await open(q, '/')
  await q.getByRole('button', { name: 'Hide' }).click()
  await unlock(q, s.url, 'correct horse battery')
  assert.equal(await q.getByText(/^Set up:/).count(), 0)
})
