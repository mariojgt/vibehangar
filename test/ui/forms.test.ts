import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { Page } from 'playwright-core'
import type { Service } from '../../shared/model.ts'
import type { Vault } from '../../shared/vault.ts'
import { demo, open, startUi, unlock, type Ui } from './browser.ts'

let ui: Ui
let p: Page
/** An AI tool or another device that changes the same vault. */
let other: Vault
before(async () => {
  ui = await startUi()
  const { url, vault } = await demo(ui)
  other = vault
  p = await ui.page()
  await unlock(p, url)
})
after(() => ui.stop())

test('an open form keeps what an AI tool changed meanwhile, and a second click does not add twice', async () => {
  const service = other.data.services.find((x) => x.name === 'Stripe')!
  await open(p, '/apps/tidewatch/map')
  await p.getByRole('button', { name: /^Service: Stripe / }).focus()
  await p.keyboard.press('Enter')
  const form = p.getByRole('dialog', { name: 'Edit service' })
  await form.getByLabel('Plan').fill('Typed here')
  await other.patch<Service>(service.id, { notes: 'Written by a tool', plan: 'From a tool' })

  // Cancel in the question only closes the question.
  await form.getByRole('button', { name: 'Delete service' }).click()
  await p.getByRole('dialog', { name: 'Delete service?' }).getByRole('button', { name: 'Cancel' }).click()
  assert.equal(await form.getByLabel('Plan').inputValue(), 'Typed here')

  await form.getByRole('button', { name: 'Save', exact: true }).click()
  await form.getByText('something else changed: plan').waitFor()
  await form.getByRole('button', { name: 'Save', exact: true }).click()
  await form.waitFor({ state: 'detached' })
  await other.sync()
  const now = other.get<Service>(service.id)!
  assert.deepEqual([now.notes, now.plan], ['Written by a tool', 'Typed here'])

  await open(p, '/apps/tidewatch/tasks')
  await p.getByLabel('New task').fill('Only once')
  await p.getByRole('button', { name: 'Add', exact: true }).evaluate((b: HTMLButtonElement) => (b.click(), b.click()))
  await p.getByText('Only once').waitFor()
  await p.waitForTimeout(300)
  await other.sync()
  assert.equal(other.data.tasks.filter((t) => t.title === 'Only once').length, 1)
})

test('renaming an app stays on its page', async () => {
  await open(p, '/apps/tidewatch/tasks')
  await p.getByRole('button', { name: 'Edit', exact: true }).first().click()
  const form = p.getByRole('dialog', { name: 'Edit app' })
  await form.getByLabel('Name', { exact: true }).fill('Tide Clock')
  await form.getByRole('button', { name: 'Save', exact: true }).click()
  await p.getByRole('heading', { name: 'Tide Clock' }).waitFor()
  assert.match(p.url(), /#\/apps\/tide-clock\/tasks$/)
  // The browser logs the refusal of an outdated save, which the form then sorts out.
  assert.deepEqual(ui.problems.filter((x) => !x.includes('409 (Conflict)')), [])
})
