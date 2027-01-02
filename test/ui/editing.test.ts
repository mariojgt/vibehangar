import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, test } from 'node:test'
import type { Page } from 'playwright-core'
import { demo, open, startUi, unlock, type Ui } from './browser.ts'

let ui: Ui
let p: Page
before(async () => {
  ui = await startUi()
  const { url } = await demo(ui)
  p = await ui.page({ colorScheme: 'dark' })
  await p.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: url })
  await p.goto(url)
  await p.getByLabel('Master password').fill('wrong password')
  await p.getByRole('button', { name: /^(Unlock|Sign in)$/ }).click()
  await p.getByText('Wrong password.').waitFor()
  await unlock(p, url)
})
after(() => ui.stop())

const node = (name: string) => p.getByRole('button', { name: new RegExp(`^(Service|Environment): ${name} `) })
const box = async (name: string) => (await node(name).boundingBox())!

test('the map: move a box, connect two, disconnect them, tidy up, add a service', async () => {
  await open(p, '/apps/tidewatch/map')
  // Next to another box, because a click on a button below the map may scroll the page.
  const below = async () => (await box('local')).y - (await box('production')).y
  const first = await below()
  const start = await box('local')
  await p.mouse.move(start.x + 60, start.y + 20)
  await p.mouse.down()
  await p.mouse.move(start.x + 90, start.y + 120, { steps: 6 })
  await p.mouse.up()
  await p.getByRole('button', { name: 'Tidy layout' }).waitFor()
  assert.ok(Math.abs((await box('local')).y - start.y - 100) < 6)

  const wire = async (a: string, b: string) => {
    const [from, to] = [await box(a), await box(b)]
    await p.mouse.move(from.x + 60, from.y + 20)
    await p.mouse.move(from.x + from.width, from.y + from.height / 2)
    await p.mouse.down()
    await p.mouse.move(to.x + 40, to.y + 30, { steps: 6 })
    await p.mouse.up()
  }
  await wire('Stripe', 'Resend')
  const remove = p.getByRole('button', { name: 'Remove connection' })
  await remove.click()
  await remove.waitFor({ state: 'detached' })
  await p.getByRole('button', { name: 'Tidy layout' }).click()
  await p.getByText('Layout tidied').waitFor()
  assert.ok(Math.abs((await below()) - first) < 3)

  await p.getByLabel('Search services').fill('posthog')
  await p.getByRole('button', { name: 'PostHog', exact: true }).click()
  await p.getByLabel('Amount').fill('9,50')
  await p.getByRole('button', { name: 'Add service', exact: true }).click()
  await node('PostHog').getByText('$9.50/mo').waitFor()

  // It has no key yet, so its line is a guess. Drawing over that makes a real one.
  await p.getByRole('dialog').first().waitFor({ state: 'detached' })
  await wire('production', 'PostHog')
  await remove.waitFor()
  await wire('production', 'PostHog')
  await p.getByText('These two are connected already.').waitFor()
  await remove.click()
  await remove.waitFor({ state: 'detached' })
})

test('a box opens with the keyboard', async () => {
  await open(p, '/apps/tidewatch/map')
  await node('Supabase').focus()
  await p.keyboard.press('Enter')
  await p.getByRole('dialog', { name: 'Edit service' }).waitFor()
  await p.keyboard.press('Escape')
})

test('variables: paste, reveal, copy, change, bring back, delete and restore', async () => {
  await open(p, '/apps/tidewatch/variables')
  await p.getByRole('button', { name: 'Paste', exact: true }).first().click()
  await p.getByLabel('Names and values').fill('# Uploads\nR2_SECRET="abc def"\nCRON_SECRET=xyz')
  await p.getByText('2 variables found').waitFor()
  await p.getByRole('button', { name: 'Save variables' }).click()
  await p.getByText('2 added, 0 changed').waitFor()
  const value = p.locator('li code', { hasText: 'abc def' })
  assert.equal(await value.count(), 0, 'values are hidden until asked for')
  await p.getByRole('button', { name: 'Show R2_SECRET' }).click()
  await value.waitFor()
  await p.getByRole('button', { name: 'Copy value of R2_SECRET' }).click()
  await p.getByText('R2_SECRET copied').waitFor()
  assert.equal(await p.evaluate(() => navigator.clipboard.readText()), 'abc def')

  const edit = p.getByRole('button', { name: 'Edit R2_SECRET' })
  await edit.click()
  await p.getByRole('button', { name: 'Create a random value' }).click()
  await p.getByRole('button', { name: 'Save', exact: true }).click()
  await p.getByRole('dialog').first().waitFor({ state: 'detached' })
  await edit.click()
  await p.getByRole('button', { name: 'Earlier versions' }).click()
  await p.getByRole('button', { name: 'Restore' }).first().click()
  await p.getByText('Earlier version restored').waitFor()
  await p.getByRole('button', { name: 'Show R2_SECRET' }).click()
  await value.waitFor()

  await edit.click()
  await p.getByRole('button', { name: 'Delete variable' }).click()
  await p.getByRole('dialog', { name: 'Delete variable?' }).getByRole('button', { name: 'Delete variable' }).click()
  await p.getByText('Moved to trash').waitFor()
  await open(p, '/activity')
  await p.getByRole('button', { name: /^Trash/ }).click()
  await p.getByText('R2_SECRET', { exact: true }).waitFor()
  await p.getByRole('button', { name: 'Restore' }).first().click()
  await p.getByText('The trash is empty').waitFor()
})

test('paste: a list from somewhere else, and a key that has no name', async () => {
  const before = ui.problems.length
  await open(p, '/apps/tidewatch/variables')
  const paste = p.getByRole('button', { name: 'Paste', exact: true }).first()
  await paste.click()
  const box = p.getByLabel('Names and values')
  await box.fill('just some words')
  await p.getByText('No names with values found').waitFor()
  assert.ok(await p.getByRole('button', { name: 'Save variables' }).isDisabled())
  await box.fill('{"QUEUE_URL": "https://queue.example.com", "QUEUE_SIZE": 5, "QUEUE_NOTE": ""}')
  await p.getByText('3 variables found, read as JSON').waitFor()
  const row = (key: string) => p.getByRole('list', { name: 'Found' }).getByRole('listitem').filter({ hasText: key })
  await row('QUEUE_NOTE').getByText('is empty').waitFor()
  await row('QUEUE_URL').getByText('https://queue.example.com', { exact: true }).waitFor()
  // What is not understood is named, and the button does not save a guess.
  await box.fill('env:\n  QUEUE_PASS: !vault secret/queue')
  await p.getByText(/^Not read: QUEUE_PASS\./).waitFor()
  assert.ok(await p.getByRole('button', { name: 'Save variables' }).isDisabled())
  await box.fill('{"QUEUE_URL": "https://queue.example.com", "QUEUE_SIZE": 5, "QUEUE_NOTE": ""}')
  await p.getByRole('button', { name: 'Save variables' }).click()
  await p.getByText('3 added, 0 changed').waitFor()
  await p.getByRole('listitem').filter({ has: p.getByTitle('QUEUE_NOTE') }).getByText('Empty', { exact: true }).waitFor()

  await paste.click()
  const value = `gh${'p'}_${'aZ3kQ9xV7mB2'.repeat(3)}`
  await box.fill(value)
  const name = p.getByRole('dialog').getByLabel('Name', { exact: true })
  assert.equal(await name.inputValue(), 'GITHUB_TOKEN')
  await name.fill('not a name')
  assert.ok(await p.getByRole('button', { name: 'Save variable' }).isDisabled())
  await name.fill('QUEUE_URL')
  await p.getByText('QUEUE_URL is saved already and will get the new value').waitFor()
  await name.fill('GH_DEPLOY_TOKEN')
  await p.getByRole('button', { name: 'Save variable' }).click()
  await p.getByText('1 added, 0 changed').waitFor()
  await p.getByRole('button', { name: 'Show GH_DEPLOY_TOKEN' }).click()
  await p.locator('li code', { hasText: value }).waitFor()

  // A text with several environments: the one with the same name is chosen, and otherwise nothing is.
  await paste.click()
  await box.fill('{"envs": [{"key": "QUEUE_MODE", "value": "live-one", "target": ["production"]}, {"key": "QUEUE_MODE", "value": "test-one", "target": ["development"]}]}')
  const which = p.getByLabel('Which values are for production?')
  assert.equal(await which.inputValue(), 'production')
  await box.fill('services:\n  web:\n    environment:\n      QUEUE_MODE: one\n  worker:\n    environment:\n      QUEUE_MODE: two\n      QUEUE_PART: x')
  assert.equal(await which.inputValue(), '')
  assert.ok(await p.getByRole('button', { name: 'Save variables' }).isDisabled())
  await which.selectOption('worker')
  await p.getByText('2 variables found, read as YAML').waitFor()
  await p.getByRole('button', { name: 'Save variables' }).click()
  await p.getByText('2 added, 0 changed').waitFor()
  await p.getByRole('button', { name: 'Show QUEUE_MODE' }).click()
  await p.locator('li code', { hasText: /^two$/ }).waitFor()
  assert.deepEqual(ui.problems.slice(before), [])
})

test('what the host has and this vault does not is shown until it is marked as fine', async () => {
  await open(p, '/apps/tidewatch/variables')
  const only = p.getByRole('region', { name: 'Only on Vercel' })
  assert.match(await only.innerText(), /not saved here for production[^]*STRIPE_WEBHOOK_SECRET/)
  assert.match(await p.getByRole('region', { name: 'Not on Vercel' }).innerText(), /SENTRY_DSN/)
  // Vercel is asked from the page itself, so its answers can be made up here.
  const json = (x: unknown) => ({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, body: JSON.stringify(x) })
  await p.route('https://api.vercel.com/**', (r) => {
    const { pathname } = new URL(r.request().url())
    return r.fulfill(json(pathname === '/v2/teams' ? { teams: [] } : pathname.endsWith('/env') ? { envs: [{ id: 'e1', key: 'STRIPE_WEBHOOK_SECRET', type: 'encrypted', target: ['production'] }] } : { key: 'STRIPE_WEBHOOK_SECRET', type: 'encrypted', decrypted: true, value: 'from the host' }))
  })
  await only.getByRole('button', { name: 'Save it here' }).click()
  await p.getByText('1 key saved').waitFor()
  await only.waitFor({ state: 'detached' })
  await p.getByRole('button', { name: 'Show STRIPE_WEBHOOK_SECRET' }).click()
  await p.getByText('from the host').waitFor()
  await p.getByRole('button', { name: 'This is fine: Not on Vercel' }).click()
  await p.getByText('Vercel has the same keys').waitFor()

  // GitHub shows nobody what its builds use, so this can only say what is missing here.
  const builds = p.getByRole('region', { name: 'Only on GitHub' })
  assert.match(await builds.innerText(), /EXPO_TOKEN\s+STORE_UPLOAD_KEY/)
  await p.getByText('RESEND_API_KEY is saved here too').waitFor()
  await p.keyboard.press('ControlOrMeta+k')
  await p.getByLabel(/^Find a key/).fill('store upload')
  await p.getByText('Only on GitHub Actions (tidewatch), for Tidewatch. Not saved here').waitFor()
  await p.keyboard.press('Escape')
  await p.getByRole('dialog').first().waitFor({ state: 'detached' })
})

test('search answers a question and opens a service with the keyboard', async () => {
  await p.keyboard.press('ControlOrMeta+k')
  const ask = p.getByLabel(/^Find a key/)
  const first = p.getByRole('dialog', { name: 'Find anything' }).getByRole('listitem').first()
  await ask.fill('where is my strpie key')
  await first.getByText('STRIPE_SECRET_KEY').waitFor()
  assert.match(await first.innerText(), /In Tidewatch: local, production/)
  // Without leaving the search, and from the environment that the button names.
  const clip = () => p.evaluate(() => navigator.clipboard.readText())
  await p.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await first.getByRole('button', { name: 'Copy STRIPE_SECRET_KEY from production' }).click()
  await p.getByText('STRIPE_SECRET_KEY from production copied').waitFor()
  const live = await clip()
  await p.keyboard.press('ControlOrMeta+k')
  await ask.fill('stripe secret tidewatch')
  await first.getByText('STRIPE_SECRET_KEY').waitFor()
  await p.keyboard.press('ControlOrMeta+Enter')
  await p.getByText('STRIPE_SECRET_KEY from local copied').waitFor()
  assert.notEqual(await clip(), live)
  await p.keyboard.press('ControlOrMeta+k')
  await ask.fill('.env tidewatch production')
  await first.getByRole('button', { name: 'Copy .env.production of Tidewatch, production' }).click()
  await p.getByText('.env.production of Tidewatch copied').waitFor()
  assert.match(await clip(), /^STRIPE_SECRET_KEY=/m)
  await p.evaluate(() => localStorage.setItem('editor', 'vscode'))
  await p.keyboard.press('ControlOrMeta+k')
  await ask.fill('tidewatch')
  await first.getByRole('button', { name: 'Open Tidewatch in VS Code' }).waitFor()
  await ask.fill('netlify')
  await first.getByText('Add Netlify').waitFor()
  await ask.fill('stripe tide')
  await p.keyboard.press('Enter')
  await p.getByRole('heading', { name: 'Stripe', exact: true }).waitFor()
})

test('the yearly chart names what renews in a month', async () => {
  await open(p, '/costs')
  const month = p.getByRole('listitem', { name: /including Apple Developer \$99/ })
  await month.hover()
  await month.getByRole('tooltip').getByText('Apple Developer').waitFor()
  assert.equal(await p.getByRole('listitem', { name: /^(January|February|March|April|May|June|July|August|September|October|November|December) \d{4}: \$/ }).count(), 12)
})

test('the money flow, and the calendar, log and checklist of the dashboard', async () => {
  await open(p, '/costs')
  const flow = p.getByRole('region', { name: 'Where the money goes' })
  const tile = (await flow.boundingBox())!
  const chart = (await flow.locator('[data-flow]').boundingBox())!
  assert.ok(chart.y >= tile.y && chart.y + chart.height <= tile.y + tile.height, 'the chart stays inside its tile')
  await flow.getByRole('button', { name: /^Supabase/ }).hover()
  await flow.getByText('Supabase: $25 across 3 apps').waitFor()

  await open(p, '/')
  const month = (n: number) => new Date(Date.UTC(new Date().getFullYear(), new Date().getMonth() + n, 1)).toLocaleDateString('en', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  await p.getByRole('heading', { name: month(0) }).waitFor()
  await p.getByRole('button', { name: 'Next month' }).click()
  await p.getByRole('heading', { name: month(1) }).waitFor()
  // Vercel is billed monthly, so it is in every month.
  await p.getByRole('button', { name: 'Vercel charges $20' }).first().click()
  await p.getByRole('dialog', { name: 'Edit service' }).waitFor()
  await p.keyboard.press('Escape')

  // The same dates for a calendar on a phone.
  await p.getByRole('button', { name: 'Get reminders in your own calendar' }).click()
  const [file] = await Promise.all([p.waitForEvent('download'), p.getByRole('dialog', { name: 'Your own calendar' }).getByRole('button', { name: 'Download the file' }).click()])
  assert.equal(file.suggestedFilename(), 'vibehangar.ics')
  assert.match(readFileSync(await file.path(), 'utf8'), /^BEGIN:VCALENDAR[\s\S]*SUMMARY:invoicefox\.example expires\r\n[\s\S]*END:VCALENDAR\r\n$/)

  await p.getByRole('region', { name: 'Latest entries' }).getByText('You created the vault').waitFor()
  await p.getByRole('button', { name: 'Invoice Fox, Domain: invoicefox.example is about to expire' }).click()
  await p.getByRole('heading', { name: /Invoice Fox/ }).waitFor()
})

test('the log can be filtered and read further back', async () => {
  await open(p, '/activity')
  await p.getByText(/^You signed in/).first().waitFor()
  await p.getByRole('button', { name: 'AI tools' }).click()
  await p.getByRole('button', { name: 'Key reads' }).click()
  await p.getByText(/^(Claude Code|Cursor) read the value of/).first().waitFor()
  assert.equal(await p.getByText(/^You /).count(), 0)
  const before = await p.getByText(/read the value of/).count()
  await p.getByRole('button', { name: 'Show older' }).click()
  await p.waitForFunction((n) => document.body.innerText.split('read the value of').length - 1 > n, before)
})

test('the page of a service shows its login, its apps, its keys and its price', async () => {
  await open(p, '/services')
  await p.getByRole('link', { name: /^Supabase/ }).click()
  await p.getByRole('heading', { name: 'Supabase', exact: true }).waitFor()
  const part = (title: string) => p.locator('section').filter({ has: p.getByRole('heading', { name: title, exact: true }) })
  assert.match(await part('Account').innerText(), /ana@example\.com[\s\S]*\$25 a month/)
  assert.match(await part('Used by').innerText(), /Panela[\s\S]*Tidewatch[\s\S]*2 keys/)
  const keys = part('Keys')
  assert.equal(await keys.getByText('STRIPE').count(), 0)
  await keys.getByRole('button', { name: 'Show SUPABASE_SERVICE_ROLE_KEY of Tidewatch' }).click()
  await keys.getByText('production: ').waitFor()
  await keys.getByRole('button', { name: 'Hide SUPABASE_SERVICE_ROLE_KEY of Tidewatch' }).click()
  await p.getByRole('button', { name: 'Edit' }).click()
  await p.getByRole('dialog', { name: 'Edit service' }).waitFor()
  await p.keyboard.press('Escape')
  await open(p, '/services/none')
  await p.getByText('This service does not exist').waitFor()
})

test('nothing was logged as an error, and locking hides everything', async () => {
  assert.deepEqual(ui.problems, [])
  await p.getByRole('button', { name: 'Lock' }).click()
  await p.getByRole('heading', { name: /^(Unlock|Sign in as) / }).waitFor()
  assert.ok(!(await p.content()).includes('Tidewatch'))
})
