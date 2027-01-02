import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { Page } from 'playwright-core'
import { demo, open, startUi, unlock, type Ui } from './browser.ts'

let ui: Ui
let p: Page
before(async () => {
  ui = await startUi()
  const { url } = await demo(ui)
  p = await ui.page({})
  await p.goto(url)
  await unlock(p, url)
})
after(() => ui.stop())

const row = (title: string) => p.locator('li').filter({ has: p.getByText(title, { exact: true }) }).last()
const inPlace = async () => /(\d+) of (\d+)/.exec((await p.getByText(/^\d+ of \d+/).first().textContent())!)!.slice(1).map(Number) as [number, number]

test('missing keys are filled in from one form', async () => {
  await open(p, '/apps/tidewatch/needs')
  const before = await inPlace()
  await p.getByRole('button', { name: 'Add 3 missing keys' }).click()
  const form = p.getByRole('dialog', { name: 'Missing keys of Tidewatch' })
  assert.equal(await form.getByLabel('Save them in').locator('option:checked').textContent(), 'production')
  await form.getByLabel('STRIPE_WEBHOOK_SECRET').fill('whsec_typed')
  await form.getByRole('button', { name: 'Create a random value for CRON_SECRET' }).click()
  assert.match(await form.getByLabel('CRON_SECRET', { exact: true }).inputValue(), /^[\w-]{40}$/)
  await form.getByRole('button', { name: 'Save 2 keys' }).click()
  await p.getByText('2 keys encrypted and saved').waitFor()
  await row('STRIPE_WEBHOOK_SECRET').getByText('Saved in production and local.').waitFor()
  assert.deepEqual(await inPlace(), [before[0] + 2, before[1]])
  await open(p, '/apps/tidewatch/variables')
  await p.getByRole('button', { name: 'Show STRIPE_WEBHOOK_SECRET' }).click()
  await p.getByText('whsec_typed').waitFor()
})

test('what does not apply can be hidden and brought back', async () => {
  await open(p, '/apps/tidewatch/needs')
  const [, all] = await inPlace()
  await p.getByRole('button', { name: 'MAPBOX_TOKEN does not apply' }).click()
  await p.getByRole('heading', { name: 'Does not apply' }).waitFor()
  assert.equal((await inPlace())[1], all - 1)
  await p.getByRole('button', { name: 'MAPBOX_TOKEN applies after all' }).click()
  await p.getByRole('heading', { name: 'Does not apply' }).waitFor({ state: 'detached' })
  assert.equal((await inPlace())[1], all)
})

test('a key that others may see is reported with what to do, and can be marked as fine', async () => {
  await open(p, '/')
  await p.getByText('Invoice Fox: a key that is still in use is in the history of the repository').waitFor()
  await open(p, '/security')
  const card = p.getByRole('region', { name: 'Written out in the code' })
  await card.getByText('VAT_CHECK_TOKEN in app/Services/Vat.php:14').waitFor()
  await card.getByRole('button', { name: 'This is fine: app/Services/Vat.php' }).click()
  await card.waitFor({ state: 'detached' })
  await p.getByRole('region', { name: 'In the history of the repository' }).getByRole('link', { name: 'Invoice Fox' }).click()
  await p.getByRole('button', { name: 'Show again' }).click()
  await card.getByText('VAT_CHECK_TOKEN').waitFor()
})

test('a phone app: signing passwords, a new signing key, and a test channel', async () => {
  await open(p, '/apps/panela/needs')
  const android = p.getByRole('region', { name: 'Android' })
  assert.equal(await android.getByRole('link', { name: 'Store page' }).getAttribute('href'), 'https://play.google.com/store/apps/details?id=com.example.panela')
  await android.getByRole('button', { name: 'Add: Signing passwords' }).click()
  await p.getByLabel('ANDROID_KEYSTORE_PASSWORD').fill('typed-password')
  await p.getByRole('button', { name: 'Save 1 key' }).click()
  await android.getByRole('button', { name: 'Add: Signing passwords' }).waitFor({ state: 'detached' })

  await open(p, '/apps/margin-notes/needs')
  await p.getByRole('button', { name: 'Edit' }).first().click()
  await p.getByLabel('Android package name').fill('com.example.margin')
  await p.getByRole('button', { name: 'Save', exact: true }).click()
  await android.getByText('com.example.margin').waitFor()
  await android.getByLabel('File for Signing key').setInputFiles({ name: 'margin.jks', mimeType: 'application/octet-stream', buffer: Buffer.from('fake keystore') })
  await android.getByText('margin.jks is saved.').waitFor()
  await android.getByRole('button', { name: 'Internal testing' }).click()
  await p.getByRole('button', { name: 'Add environment' }).click()
  await open(p, '/apps/margin-notes/setup')
  await p.getByText('Internal testing').first().waitFor()
})

test('logins are written down right on the overview', async () => {
  await open(p, '/needs')
  await p.getByLabel('Login for Sentry').fill('ana@example.com')
  await p.getByLabel('Login for Sentry').press('Enter')
  await p.getByText('Login for Sentry saved').waitFor()
  await p.getByLabel('Login for Sentry').waitFor({ state: 'detached' })
  assert.deepEqual(ui.problems, [])
})
