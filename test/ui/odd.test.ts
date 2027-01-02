import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { Page } from 'playwright-core'
import type { App, Service } from '../../shared/model.ts'
import { demo, open, startUi, unlock, type Ui } from './browser.ts'

let ui: Ui
let p: Page
let url: string
let vault: Awaited<ReturnType<typeof demo>>['vault']
let db: Awaited<ReturnType<typeof demo>>['db']
before(async () => {
  ui = await startUi()
  ;({ url, vault, db } = await demo(ui))
  p = await ui.page()
})
after(() => ui.stop())
/** As when someone comes back to the window. */
const look = () => p.evaluate(() => void document.dispatchEvent(new Event('visibilitychange')))

test('an app that got more money back than it costs does not break the dashboard', async () => {
  const app = vault.data.apps.find((a) => a.slug === 'pingboard')!
  await vault.create({ kind: 'service', name: 'Refunds', provider: 'aws', category: 'hosting', appIds: [app.id], cost: { amount: -900, currency: 'USD', interval: 'usage' } } as Service)
  await unlock(p, url)
  await p.getByRole('button', { name: /^Supabase.*\$25\.00/ }).waitFor()
  await open(p, '/costs')
  await p.getByRole('region', { name: 'Where the money goes' }).getByRole('button', { name: /^Supabase/ }).waitFor()
  await p.getByText('Refunds').first().waitFor()
  await open(p, '/apps/pingboard')
  await p.getByRole('heading', { name: /Pingboard/ }).waitFor()
  assert.deepEqual(ui.problems, [])
})

test('the chart survives when what the pointer is on goes away', async () => {
  const id = await vault.create({ kind: 'service', name: 'Gone soon', provider: 'render', category: 'hosting', appIds: [vault.data.apps[0]!.id], cost: { amount: 400, currency: 'USD', interval: 'month' } } as Service)
  await open(p, '/costs')
  await look()
  const flow = p.getByRole('region', { name: 'Where the money goes' })
  await flow.getByRole('button', { name: /^Gone soon/ }).hover()
  await flow.getByText('Gone soon: $400 across 1 app').waitFor()
  await vault.commit([{ remove: id }])
  await look()
  await flow.getByText('Gone soon').first().waitFor({ state: 'hidden' })
  await p.mouse.move(0, 0)
  await flow.getByText(/ each month$/).waitFor()
  assert.deepEqual(ui.problems, [])
})

test('setup steps with unusual line breaks are shown', async () => {
  const app = vault.data.apps.find((a) => a.slug === 'panela')!
  await vault.patch<App>(app.id, { setup: '# Setup\u2028Steps\u2029\u2029## \n\nInstall it\r- one\r- two' })
  await look()
  await open(p, '/apps/panela/setup')
  await p.getByRole('heading', { name: 'Setup', exact: true }).waitFor()
  await p.getByText('Steps').first().waitFor()
  await p.getByRole('listitem').filter({ hasText: /^two$/ }).waitFor()
})

test('charges without an exchange rate are named, and not shown as nothing', async () => {
  await open(p, '/costs')
  await p.getByText(/^Really charged in /).waitFor()
  const { settings } = vault.data
  await vault.commit([{ id: 'settings', put: { ...settings, currency: 'EUR', rates: {} } }])
  await look()
  await p.getByText('Costs in USD are not in the total').waitFor()
  assert.equal(await p.getByText(/^Really charged in /).count(), 0)
  await vault.commit([{ id: 'settings', put: { ...vault.data.settings, currency: 'USD', rates: settings.rates } }])
  await look()
  await p.getByText(/^Really charged in /).waitFor()
})

test('a page that breaks leaves the others alone', async () => {
  const start = ui.problems.length
  await open(p, '/services')
  await p.evaluate(() => {
    const w = window as unknown as { sort: typeof Array.prototype.sort }
    w.sort = Array.prototype.sort
    Array.prototype.sort = () => { throw new Error('made up') }
  })
  await p.evaluate(() => void (location.hash = '#/keys'))
  await p.getByRole('heading', { name: 'This page stopped working' }).waitFor()
  await p.getByText('the other pages still work. The browser reported: made up').waitFor()
  await p.evaluate(() => void (Array.prototype.sort = (window as unknown as { sort: typeof Array.prototype.sort }).sort))
  await p.getByRole('button', { name: 'Try again' }).click()
  await p.getByLabel('Find a key, file or login').waitFor()
  assert.ok(ui.problems.splice(start).every((x) => /made up|Crash|error/i.test(x)))
})

test('an older value that the server sends is called that the moment it is shown', async () => {
  const s = vault.data.secrets.find((x) => x.key === 'RESEND_API_KEY')!
  const app = vault.data.apps.find((a) => a.id === s.appId)!
  const [before] = await db.all<{ secret: string }>('SELECT secret FROM records WHERE id = ?', s.id)
  await vault.commit([{ id: s.id, put: s, secret: 'another value of this key' }])
  await open(p, `/apps/${app.slug}/variables`)
  // The page has to know the newer one first.
  await Promise.all([p.waitForResponse(async (r) => r.url().includes('/records?since=') && (await r.text()).includes(s.id)), look()])
  await db.run('UPDATE records SET secret = ? WHERE id = ?', before!.secret, s.id)
  const warning = p.getByRole('alert').filter({ hasText: 'older or different copy of RESEND_API_KEY' })
  assert.equal(await warning.count(), 0)
  await p.getByRole('button', { name: 'Show all' }).first().click()
  await warning.waitFor()
  assert.deepEqual(ui.problems, [])
})
