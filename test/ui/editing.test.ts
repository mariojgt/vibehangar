import assert from 'node:assert/strict'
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
  await p.getByRole('button', { name: 'Unlock' }).click()
  await p.getByText('Wrong password.').waitFor()
  await unlock(p, url)
})
after(() => ui.stop())

const node = (name: string) => p.getByRole('button', { name: new RegExp(`^(Service|Environment): ${name} `) })
const box = async (name: string) => (await node(name).boundingBox())!

test('the map: move a box, connect two, disconnect them, tidy up, add a service', async () => {
  await open(p, '/apps/tidewatch/map')
  const start = await box('local')
  await p.mouse.move(start.x + 60, start.y + 20)
  await p.mouse.down()
  await p.mouse.move(start.x + 90, start.y + 120, { steps: 6 })
  await p.mouse.up()
  await p.getByRole('button', { name: 'Tidy layout' }).waitFor()
  assert.ok(Math.abs((await box('local')).y - start.y - 100) < 6)

  const from = await box('Stripe')
  const to = await box('Resend')
  await p.mouse.move(from.x + 60, from.y + 20)
  await p.mouse.move(from.x + from.width, from.y + from.height / 2)
  await p.mouse.down()
  await p.mouse.move(to.x + 40, to.y + 30, { steps: 6 })
  await p.mouse.up()
  const remove = p.getByRole('button', { name: 'Remove connection' })
  await remove.click()
  await remove.waitFor({ state: 'detached' })
  await p.getByRole('button', { name: 'Tidy layout' }).click()
  await p.getByText('Layout tidied').waitFor()
  assert.ok(Math.abs((await box('local')).y - start.y) < 3)

  await p.getByLabel('Search services').fill('posthog')
  await p.getByRole('button', { name: 'PostHog', exact: true }).click()
  await p.getByLabel('Amount').fill('9,50')
  await p.getByRole('button', { name: 'Add service', exact: true }).click()
  await node('PostHog').getByText('$9.50/mo').waitFor()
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
  await p.getByRole('button', { name: 'Paste .env' }).first().click()
  await p.getByLabel('.env content').fill('# Uploads\nR2_SECRET="abc def"\nCRON_SECRET=xyz')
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
  await p.getByRole('dialog').waitFor({ state: 'detached' })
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

test('search finds a service by app and opens it with the keyboard', async () => {
  await p.keyboard.press('ControlOrMeta+k')
  await p.getByLabel(/Search apps/).fill('stripe tide')
  await p.keyboard.press('Enter')
  await p.getByRole('dialog', { name: 'Edit service' }).waitFor()
  await p.keyboard.press('Escape')
})

test('the yearly chart names what renews in a month', async () => {
  await open(p, '/costs')
  const month = p.getByRole('listitem', { name: /including Apple Developer \$99/ })
  await month.hover()
  await month.getByRole('tooltip').getByText('Apple Developer').waitFor()
  assert.equal(await p.getByRole('listitem', { name: /^(January|February|March|April|May|June|July|August|September|October|November|December) \d{4}: \$/ }).count(), 12)
})

test('nothing was logged as an error, and locking hides everything', async () => {
  assert.deepEqual(ui.problems, [])
  await p.getByRole('button', { name: 'Lock' }).click()
  await p.getByRole('heading', { name: 'Unlock App Tracker' }).waitFor()
  assert.ok(!(await p.content()).includes('Tidewatch'))
})
