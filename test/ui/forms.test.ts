import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { Page } from 'playwright-core'
import { PASSWORD } from '../../scripts/demo-data.ts'
import { dayOf } from '../../shared/report.ts'
import type { Domain, Secret, Service } from '../../shared/model.ts'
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

test('typed text is not thrown away by Escape, a click beside the form, Back or the search shortcut', async () => {
  await open(p, '/apps')
  await open(p, '/domains')
  await p.getByRole('button', { name: 'Add domain' }).first().click()
  const form = p.getByRole('dialog', { name: 'Add domain' })
  const name = form.getByLabel('Domain', { exact: true })
  assert.ok(await name.evaluate((e) => e === document.activeElement), 'starts in the first field')
  // Nothing typed yet, so it just closes.
  await p.keyboard.press('Escape')
  await form.waitFor({ state: 'detached' })

  await p.getByRole('button', { name: 'Add domain' }).first().click()
  await name.fill('typed.example')
  const question = p.getByRole('dialog', { name: 'Discard what you typed?' })
  const keep = async () => {
    await question.getByRole('button', { name: 'Keep editing' }).click()
    await question.waitFor({ state: 'detached' })
    assert.equal(await name.inputValue(), 'typed.example')
  }
  await p.keyboard.press('Escape')
  await keep()
  await p.keyboard.press('Escape')
  await p.keyboard.press('Escape')
  await p.waitForTimeout(150)
  assert.equal(await name.inputValue(), 'typed.example', 'two times Escape only closes the question')
  await p.mouse.click(300, 500)
  await keep()
  await p.keyboard.press('ControlOrMeta+k')
  await p.waitForTimeout(150)
  assert.equal(await p.getByRole('dialog', { name: 'Find anything' }).count(), 0)
  await p.goBack()
  await keep()
  assert.match(p.url(), /#\/domains$/)
  await p.goBack()
  await question.getByRole('button', { name: 'Discard' }).click()
  await p.getByRole('heading', { name: 'Apps', exact: true }).waitFor()
  assert.equal(await form.count(), 0)
  await other.sync()
  assert.ok(!other.data.domains.some((x) => x.name === 'typed.example'))

  // A form without changes closes when the page behind it changes.
  await p.getByRole('button', { name: 'Add app' }).first().click()
  await p.getByRole('dialog', { name: 'Add app' }).waitFor()
  await open(p, '/domains')
  assert.equal(await p.getByRole('dialog', { name: 'Add app' }).count(), 0)
})

test('editing a variable does not show its value until asked, and can replace it unseen', async () => {
  const app = other.data.apps.find((a) => a.name === 'Tide Clock')!
  const env = other.data.environments.find((e) => e.appId === app.id && e.name === 'production')!
  const key = other.data.secrets.find((x) => x.environmentId === env.id && x.hasSecret)!
  const saved = (await other.readSecrets([key.id])).get(key.id)!
  await open(p, '/apps/tide-clock/variables')
  await p.getByRole('button', { name: `Edit ${key.key}` }).click()
  const form = p.getByRole('dialog', { name: 'Edit variable' })
  const value = form.getByLabel('Value', { exact: true })
  assert.equal(await value.inputValue(), '')
  await form.getByLabel('Note').fill('Only a note')
  await form.getByRole('button', { name: 'Save', exact: true }).click()
  await form.waitFor({ state: 'detached' })
  const read = async () => (await other.sync(), (await other.readSecrets([key.id])).get(key.id))
  assert.equal(await read(), saved)
  assert.equal(other.get<Secret>(key.id)!.note, 'Only a note')

  await p.getByRole('button', { name: `Edit ${key.key}` }).click()
  await form.getByRole('button', { name: 'Show value' }).click()
  await p.waitForFunction((v) => document.querySelector<HTMLTextAreaElement>('dialog[open] textarea')?.value === v, saved)
  await form.getByRole('button', { name: 'Hide value' }).click()
  assert.equal(await value.inputValue(), '')
  await value.fill('typed over it')
  await form.getByRole('button', { name: 'Save', exact: true }).click()
  await form.waitFor({ state: 'detached' })
  assert.equal(await read(), 'typed over it')
})

test('prices can be written in more than one way, and 0 means free', async () => {
  const id = await other.create({ kind: 'service', name: 'Priced', provider: 'custom', category: 'other', appIds: [] })
  await open(p, '/services')
  const row = p.getByRole('link', { name: /^Priced/ })
  await row.getByText('No price').waitFor()
  const price = async (text: string, shows: string) => {
    await open(p, `/services/${id}`)
    await p.getByRole('button', { name: 'Edit', exact: true }).click()
    const form = p.getByRole('dialog', { name: 'Edit service' })
    await form.getByLabel('Amount').fill(text)
    await form.getByLabel('Amount').blur()
    assert.equal(await form.getByLabel('Amount').inputValue(), shows)
    await form.getByRole('button', { name: 'Save', exact: true }).click()
    return form
  }
  for (const [text, shows, amount] of [['1,299.00', '1299', 1299], ['9,50', '9.50', 9.5], ['0', '0', 0]] as const) {
    await (await price(text, shows)).waitFor({ state: 'detached' })
    await other.sync()
    assert.equal(other.get<Service>(id)!.cost!.amount, amount)
  }
  await open(p, '/services')
  await row.getByText('Free').waitFor()
  const form = await price('1.2.3', '1.2.3')
  await form.getByText('The price is not a number').waitFor()
  await form.getByRole('button', { name: 'Cancel' }).click()
})

test('locking closes an open form, and nothing of it is left after signing in again', async () => {
  await open(p, '/domains')
  await p.getByRole('button', { name: 'Add domain' }).first().click()
  await p.getByLabel('Domain', { exact: true }).fill('left.example')
  await p.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Lock')!.click())
  await p.getByRole('heading', { name: /^(Unlock|Sign in as) / }).waitFor()
  await p.getByLabel('Master password').fill(PASSWORD)
  await p.keyboard.press('Enter')
  await p.getByRole('heading', { name: 'Domains', exact: true }).waitFor()
  assert.equal(await p.getByRole('dialog').count(), 0)
})

test('a service is found by a part of its name, and the list closes before the form does', async () => {
  const before = ui.problems.length
  const p = await ui.page()
  const { url } = await demo(ui)
  await unlock(p, url)
  await open(p, '/services')
  await p.getByRole('button', { name: 'Add service' }).first().click()
  const field = p.getByRole('combobox', { name: 'Provider' })
  const list = p.getByRole('listbox', { name: 'Services' })
  assert.equal(await list.count(), 0, 'it does not cover the form before anyone asks')
  await field.pressSequentially('lova')
  await p.keyboard.press('Enter')
  assert.equal(await field.inputValue(), 'Lovable')
  assert.equal(await list.count(), 0)
  assert.equal(await p.getByLabel('Dashboard', { exact: true }).inputValue(), 'https://lovable.dev/dashboard')
  // One name can be the beginning of others.
  await field.fill('cloudflare')
  assert.deepEqual((await list.getByRole('option').allInnerTexts()).map((x) => x.split('\n')[0]), ['Cloudflare', 'Cloudflare R2', 'Cloudflare Turnstile'])
  await p.keyboard.press('ArrowDown')
  await p.keyboard.press('Escape')
  assert.equal(await list.count(), 0)
  assert.ok(await field.isVisible(), 'the form is still there')
  await field.fill('datab')
  await list.getByRole('option', { name: 'Databricks' }).click()
  assert.equal(await p.getByRole('combobox', { name: 'Category' }).inputValue(), 'database')
  // Anything else may be typed as well.
  await field.fill('My own server')
  assert.equal(await list.count(), 0)
  await p.getByRole('dialog').getByRole('button', { name: 'Add service' }).click()
  await p.getByText('My own server').first().waitFor()
  assert.deepEqual(ui.problems.slice(before), [])
  await p.context().close()
})

test('a key and a signing file can have a last day, and it shows before it is there', async () => {
  const before = ui.problems.length
  const p = await ui.page()
  const { url, vault } = await demo(ui)
  const soon = dayOf(Date.now() + 9 * 86400000)
  await unlock(p, url)
  await open(p, '/apps/tidewatch/variables')
  await p.getByRole('button', { name: 'Edit SENTRY_DSN' }).click()
  const form = p.getByRole('dialog', { name: 'Edit variable' })
  await form.getByLabel('Last day it works').fill(soon)
  await form.getByRole('button', { name: 'Save' }).click()
  await p.getByText('Works for 9 more days').waitFor()

  // A value that says so itself needs no typing.
  await p.getByRole('button', { name: 'Edit SENTRY_DSN' }).click()
  const token = [{ alg: 'none' }, { exp: Date.parse('2031-05-06T12:00:00') / 1000 }].map((x) => Buffer.from(JSON.stringify(x)).toString('base64url')).join('.') + '.c2ln'
  assert.equal(await form.getByLabel('Last day it works').inputValue(), soon)
  await form.getByRole('button', { name: 'Create a random value' }).click()
  assert.equal(await form.getByLabel('Last day it works').inputValue(), '', 'a new random value has no end')
  await form.getByLabel('Last day it works').fill(soon)
  await form.getByLabel('Value').fill('something else')
  assert.equal(await form.getByLabel('Last day it works').inputValue(), '', 'the date belonged to the old value')
  await form.getByLabel('Value').fill(token)
  await form.getByText('Read from the value.').waitFor()
  assert.equal(await form.getByLabel('Last day it works').inputValue(), '2031-05-06')
  await form.getByRole('button', { name: 'Save' }).click()
  await form.waitFor({ state: 'hidden' })
  await vault.sync()
  assert.ok(vault.data.secrets.some((s) => s.key === 'SENTRY_DSN' && s.expiresOn === '2031-05-06'))

  const file = vault.data.files[0]!
  const app = vault.data.apps.find((a) => a.id === file.appId)!
  await open(p, `/apps/${app.slug}/files`)
  await p.getByRole('button', { name: `Edit ${file.name}` }).click()
  const edit = p.getByRole('dialog', { name: file.name })
  await edit.getByLabel('What it is for').fill('Uploads to the store')
  await edit.getByLabel('Last day it works').fill(soon)
  await edit.getByRole('button', { name: 'Save' }).click()
  await p.getByText('Uploads to the store').waitFor()
  await p.getByText('Works for 9 more days').waitFor()
  await open(p, '/')
  await p.getByRole('button', { name: /^Show all \d+$/ }).click()
  await p.getByRole('button', { name: new RegExp(`${file.name} of ${app.name} stops working in 9 days`) }).first().click()
  await p.getByRole('button', { name: `Edit ${file.name}` }).waitFor()
  assert.deepEqual(ui.problems.slice(before), [])
  await p.context().close()
})

test('the end date of a domain comes from its registry, for one and for all', async () => {
  const before = ui.problems.length
  const end = (name: string, date: string, status: string[] = []) => ({ ldhName: name, status, events: [{ eventAction: 'expiration', eventDate: `${date}T10:00:00Z` }], nameservers: [{ ldhName: 'ns1.vercel-dns.com' }], entities: [{ roles: ['registrar'], vcardArray: ['vcard', [['fn', {}, 'text', 'Porkbun LLC']]] }] })
  const asked: string[] = []
  await p.route('https://pubapi.registry.google/**', (r) => {
    const name = r.request().url().split('/domain/')[1]!
    asked.push(name)
    return r.fulfill({ headers: { 'access-control-allow-origin': '*' }, ...(name === 'lost.dev' ? { json: end(name, '2031-02-03', ['pending delete']) } : name === 'nobody.dev' ? { status: 404, json: {} } : { json: end(name, '2031-05-06') }) })
  })
  await open(p, '/domains')
  await p.getByRole('button', { name: 'Add domain' }).first().click()
  const form = p.getByRole('dialog', { name: 'Add domain' })
  const name = form.getByLabel('Domain', { exact: true })
  await name.fill('firma.de')
  assert.equal(await form.getByRole('button', { name: 'Look up the date' }).count(), 0, 'its registry does not tell')
  await name.fill('nobody.dev')
  await form.getByRole('button', { name: 'Look up the date' }).click()
  await form.getByText('does not know nobody.dev').waitFor()
  await name.fill('www.mine.dev')
  await form.getByText('somebody asked about mine.dev').waitFor()
  await form.getByRole('button', { name: 'Look up the date' }).click()
  await form.getByText('mine.dev ends on').waitFor()
  assert.deepEqual([await form.getByLabel('Expires on').inputValue(), await form.getByLabel('Registrar').inputValue(), await form.getByLabel('DNS').inputValue()], ['2031-05-06', 'Porkbun LLC', 'Vercel'])
  await form.getByRole('button', { name: 'Add domain' }).click()
  await form.waitFor({ state: 'hidden' })

  await other.commit([{ put: { kind: 'domain', name: 'lost.dev', appIds: [] } as Domain }])
  // Every other registry is out of reach here, and each domain says so.
  await p.route(/^https:\/\/(?!pubapi)[^/]*(rdap|verisign|registry)[^/]*\//, (r) => r.abort())
  await p.evaluate(() => void document.dispatchEvent(new Event('visibilitychange')))
  await p.getByText('lost.dev').waitFor()
  await p.getByRole('button', { name: 'Look up the dates' }).click()
  await p.getByText('lost.dev ran out and is about to be deleted').waitFor()
  await other.sync()
  assert.equal(other.data.domains.find((x) => x.name === 'lost.dev')!.expiresOn, '2031-02-03')
  assert.deepEqual(asked.filter((x) => !x.endsWith('.dev')), [])
  ui.problems.splice(before)
})
