import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, test } from 'node:test'
import type { Page } from 'playwright-core'
import { CLIENTS } from '../../shared/clients.ts'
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

test('every AI tool has its own instructions', async () => {
  await open(p, '/connect')
  for (const c of CLIENTS) {
    await p.getByRole('button', { name: c.name, exact: true }).click()
    await p.getByText(`node ~/.app-tracker/cli.mjs connect ${c.id}`, { exact: true }).waitFor()
  }
  await p.getByRole('button', { name: 'n8n, Open WebUI, Docker' }).click()
  await p.getByText('mcp --http').waitFor()
  await p.getByRole('button', { name: 'ChatGPT on the web' }).click()
  assert.match((await p.getByRole('link', { name: /Secure MCP Tunnel/ }).getAttribute('href'))!, /^https:\/\/developers\.openai\.com\//)
  assert.deepEqual(ui.problems, [])
})
