import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, test } from 'node:test'
import type { Page } from 'playwright-core'
import { CLIENTS } from '../../shared/clients.ts'
import { replaceValue } from '../../shared/replace.ts'
import { demo, open, startUi, unlock, type Ui } from './browser.ts'

let ui: Ui
let p: Page
let vault: Awaited<ReturnType<typeof demo>>['vault']
before(async () => {
  ui = await startUi()
  const d = await demo(ui)
  vault = d.vault
  p = await ui.page({ permissions: ['clipboard-read', 'clipboard-write'] })
  await unlock(p, d.url)
})
after(() => ui.stop())
const clipboard = () => p.evaluate(() => navigator.clipboard.readText())

test('any key, .env, signing file or login of any app is found from one box', async () => {
  await open(p, '/keys')
  const box = p.getByLabel('Find a key, file or login')
  const stripe = vault.data.secrets.find((s) => s.key === 'STRIPE_SECRET_KEY' && s.hasSecret)!
  const value = (await vault.readSecrets([stripe.id])).get(stripe.id)!
  const app = vault.data.apps.find((a) => a.id === stripe.appId)!
  const env = vault.data.environments.find((e) => e.id === stripe.environmentId)!

  // Values are not on the page until asked for.
  assert.ok(!(await p.locator('main').innerText()).includes(value))
  await box.fill('stripe secret')
  await p.getByRole('button', { name: `Copy STRIPE_SECRET_KEY of ${app.name}, ${env.name}` }).click()
  await p.getByText(`STRIPE_SECRET_KEY from ${env.name} copied`).waitFor()
  assert.equal(await clipboard(), value)
  await p.getByRole('button', { name: `Show STRIPE_SECRET_KEY of ${app.name}` }).click()
  await p.getByText(value).first().waitFor()
  await p.getByRole('button', { name: `Hide STRIPE_SECRET_KEY of ${app.name}` }).click()
  await p.getByText(value).first().waitFor({ state: 'detached' })

  // Signing files, with the bytes that were saved.
  await box.fill('signing')
  const file = vault.data.files[0]!
  const owner = vault.data.apps.find((a) => a.id === file.appId)!
  const [got] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: `Download ${file.name} of ${owner.name}` }).click()])
  assert.deepEqual(new Uint8Array(readFileSync(await got.path())), new Uint8Array(await vault.downloadFile(file.id)))

  await box.fill('')
  await p.getByRole('button', { name: /^\.env files/ }).or(p.getByRole('radio', { name: /^\.env files/ })).first().click()
  await p.getByRole('button', { name: `Copy .env of ${app.name}, ${env.name}` }).click()
  await p.getByText('Copied as .env').waitFor()
  assert.match(await clipboard(), /^STRIPE_SECRET_KEY=/m)
  assert.equal(await p.getByRole('heading', { name: 'Logins' }).count(), 0)

  await p.getByLabel('App', { exact: true }).selectOption({ label: 'Panela' })
  assert.equal(await p.getByRole('button', { name: /^Copy \.env of (?!Panela)/ }).count(), 0)
  await box.fill('zzz')
  await p.getByText('Nothing matches "zzz"').waitFor()
  assert.deepEqual(ui.problems, [])
})

test('a key is replaced everywhere at once, and the page says what is left to do', async () => {
  const all = vault.data.secrets.filter((s) => s.key === 'RESEND_API_KEY')
  const ids = all.map((s) => s.id)
  // Another page first, because the filters of the test before are still set.
  await open(p, '/apps')
  await open(p, '/keys')
  await p.getByLabel('Find a key, file or login').fill('resend_api')
  await p.getByRole('button', { name: 'Replace RESEND_API_KEY of Tidewatch' }).click()
  const box = p.getByRole('dialog', { name: 'Replace RESEND_API_KEY' })
  assert.equal(await box.getByRole('link', { name: 'Open Resend' }).getAttribute('href'), 'https://resend.com/api-keys')
  const places = box.getByRole('checkbox')
  assert.equal(await places.count(), all.length)
  // One of them stays as it is.
  await places.last().uncheck()
  await box.getByRole('heading', { name: `Save it in ${all.length - 1} of ${all.length} places` }).waitFor()
  await places.last().check()
  const fresh = 'a-made-up-value-for-this-test'
  await box.getByLabel('New value').fill(`  ${fresh}\n`)
  // What was typed is not lost by accident.
  await p.keyboard.press('Escape')
  await p.getByRole('button', { name: 'Keep editing' }).click()
  await box.getByRole('button', { name: 'Save new value' }).click()
  await box.getByText(`Saved in ${all.length} places`).waitFor()
  await box.getByText('Switch the old key off').waitFor()
  await box.getByText('node ~/.vibehangar/cli.mjs env update tidewatch local', { exact: true }).waitFor()
  assert.ok(!(await box.innerText()).includes(fresh), 'the value itself is not on the page')
  await box.getByRole('button', { name: 'Copy new value' }).click()
  assert.equal(await clipboard(), fresh)
  await vault.sync()
  assert.deepEqual([...new Set((await vault.readSecrets(ids)).values())], [fresh])
  await box.getByRole('button', { name: 'Done' }).click()
  await p.getByRole('dialog').first().waitFor({ state: 'hidden' })

  // A key with another value in production: say which one.
  await p.getByLabel('Find a key, file or login').fill('stripe_secret_key')
  await p.getByRole('button', { name: 'Replace STRIPE_SECRET_KEY of Tidewatch' }).click()
  await p.getByText('has different values').waitFor()
  await p.keyboard.press('Escape')

  // And from the place where a leak is shown.
  await open(p, '/security')
  await p.getByRole('button', { name: 'Replace STRIPE_SECRET of Invoice Fox' }).first().click()
  await p.getByRole('dialog', { name: 'Replace STRIPE_SECRET' }).getByText('Keep the old one until the last step').waitFor()
  await p.keyboard.press('Escape')
  assert.deepEqual(ui.problems, [])
})

test('a key that another device replaces while the window is open is not overwritten without a word', async () => {
  const before = ui.problems.length
  const key = vault.data.secrets.find((s) => s.key === 'RESEND_API_KEY')!
  await open(p, '/apps')
  await open(p, '/keys')
  await p.getByLabel('Find a key, file or login').fill('resend_api')
  await p.getByRole('button', { name: 'Replace RESEND_API_KEY of Tidewatch' }).click()
  const box = p.getByRole('dialog', { name: 'Replace RESEND_API_KEY' })
  const save = box.getByRole('button', { name: 'Save new value' })
  await box.getByLabel('New value').fill('a-value-from-this-page')
  await vault.sync()
  await replaceValue(vault, vault.data.secrets.filter((s) => s.key === key.key), 'a-value-from-elsewhere')
  // The page looks for changes every few seconds, and at once when somebody comes back to it.
  await p.evaluate(() => void document.dispatchEvent(new Event('visibilitychange')))
  await box.getByText('RESEND_API_KEY got another value while this window was open').waitFor()
  assert.ok(await save.isDisabled())
  await box.getByRole('button', { name: 'Replace it anyway' }).click()

  // The answer to the save arrives, and what comes after it does not.
  await p.route('**/api/batch', async (r) => {
    const response = await r.fetch()
    await p.route('**/api/records**', (x) => x.abort())
    await r.fulfill({ response })
  })
  await save.click()
  await box.getByText('Switch the old key off').waitFor()
  await p.unroute('**/api/batch')
  await p.unroute('**/api/records**')
  await vault.sync()
  assert.equal((await vault.readSecrets([key.id])).get(key.id), 'a-value-from-this-page')
  await box.getByRole('button', { name: 'Done' }).click()

  await p.route('**/api/secrets/read', (r) => r.fulfill({ status: 503, json: { error: 'The server is busy. Try again.' } }))
  await open(p, '/apps/tidewatch/variables')
  await p.getByRole('button', { name: 'Copy value of SENTRY_DSN' }).click()
  await p.getByText('The server is busy. Try again.').waitFor()
  await p.unroute('**/api/secrets/read')
  ui.problems.splice(before)
})

test('a key that its service refused is marked wherever it is shown', async () => {
  await open(p, '/security')
  await p.getByText('This command asks 25 services').waitFor()
  await vault.sync()
  const keys = vault.data.secrets.filter((s) => s.hasSecret && s.appId === vault.data.apps.find((a) => a.slug === 'panela')!.id)
  await vault.commit(keys.map((s) => ({ id: s.id, put: { ...s, checkedAt: Date.now() + 1000, works: s.key !== 'ANTHROPIC_API_KEY' } })))
  await p.evaluate(() => void document.dispatchEvent(new Event('visibilitychange')))
  await p.getByText('1 of 2 keys still works.').waitFor()
  await p.getByText('Panela, local. Its service refused it').waitFor()
  await p.getByRole('button', { name: 'Replace ANTHROPIC_API_KEY of Panela' }).first().waitFor()
  await open(p, '/apps/panela/variables')
  await p.getByText('No longer works, asked').waitFor()
  await open(p, '/keys')
  await p.getByLabel('Find a key, file or login').fill('anthropic')
  await p.getByText('local: no longer works').waitFor()
  await open(p, '/')
  await p.getByRole('button', { name: /^Show all \d+/ }).first().click()
  await p.getByText('ANTHROPIC_API_KEY of Panela no longer works').waitFor()
  assert.deepEqual(ui.problems, [])
})

test('every AI tool has its own instructions', async () => {
  await open(p, '/connect')
  for (const c of CLIENTS) {
    await p.getByRole('button', { name: c.name, exact: true }).click()
    await p.getByText(`node ~/.vibehangar/cli.mjs connect ${c.id}`, { exact: true }).waitFor()
  }
  await p.getByRole('button', { name: 'n8n, Open WebUI, Docker' }).click()
  await p.getByText('mcp --http').waitFor()
  await p.getByRole('button', { name: 'ChatGPT on the web' }).click()
  assert.match((await p.getByRole('link', { name: /Secure MCP Tunnel/ }).getAttribute('href'))!, /^https:\/\/developers\.openai\.com\//)
  assert.deepEqual(ui.problems, [])
})

test('help is in the menu and in the search, and a link goes straight to the answer', async () => {
  const before = ui.problems.length
  await open(p, '/')
  await p.keyboard.press('ControlOrMeta+k')
  await p.getByLabel(/^Find a key/).fill('forgot password')
  await p.getByRole('button', { name: /^You forgot your master password/ }).waitFor()
  await p.keyboard.press('Enter')
  const answer = p.getByRole('main').getByRole('heading', { name: 'You forgot your master password' })
  await answer.waitFor()
  await p.waitForFunction(() => location.hash === '#/help/you-forgot-your-master-password' && document.querySelector('main')!.scrollTop > 100)
  assert.ok((await answer.boundingBox())!.y < 200)
  await p.getByRole('navigation', { name: 'Topics' }).getByRole('link', { name: 'Make a backup' }).click()
  await p.waitForFunction(() => document.getElementById('make-a-backup')!.getBoundingClientRect().top < 300)
  assert.deepEqual(ui.problems.slice(before), [])
})
