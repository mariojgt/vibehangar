import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import type { Page } from 'playwright-core'
import { pictureOf } from '../../shared/icon.ts'
import { png } from '../pictures.ts'
import { demo, open, startUi, unlock, type Ui } from './browser.ts'

let ui: Ui
before(async () => {
  ui = await startUi()
})
after(() => ui.stop())

/** Gives the page a file, as if somebody pasted it or dropped it there. */
const bring = (p: Page, how: 'paste' | 'drop', file: Uint8Array, name: string, type: string) =>
  p.getByRole('group', { name: 'Icon' }).evaluate((el, { how, file, name, type }) => {
    const data = new DataTransfer()
    data.items.add(new File([new Uint8Array(file)], name, { type }))
    el.dispatchEvent(how === 'paste' ? new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }) : new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }))
  }, { how, file: [...file], name, type })

test('an app gets its own icon, which then shows everywhere, and can go back to its letter', async () => {
  const { url, vault } = await demo(ui)
  const p = await ui.page()
  await unlock(p, url)
  const app = vault.data.apps.find((a) => a.slug === 'panela')!
  const saved = async () => (await vault.sync(), pictureOf(vault.data, app.id))
  await open(p, 'apps/panela')
  await p.getByRole('button', { name: 'Edit', exact: true }).first().click()
  const form = p.getByRole('dialog', { name: 'Edit app' })
  const field = form.getByRole('group', { name: 'Icon' })

  // A large one is made smaller in the browser.
  await form.getByLabel('Choose a picture').setInputFiles({ name: 'icon.png', mimeType: 'image/png', buffer: Buffer.from(png(900, 900, 'noise')) })
  await field.locator('img').waitFor()
  await bring(p, 'drop', new TextEncoder().encode('not a picture'), 'notes.png', 'image/png')
  await field.getByRole('alert').getByText('That picture cannot be used').waitFor()
  assert.equal(await saved(), undefined, 'nothing is saved before Save')
  await form.getByRole('button', { name: 'Save' }).click()
  await form.waitFor({ state: 'detached' })
  const first = (await saved())!
  assert.match(first, /^data:image\/webp/)
  assert.ok(first.length < 36000)
  const shown = () => p.evaluate((src) => [...document.images].filter((x) => x.getAttribute('src') === src && x.naturalWidth > 0).length, first)
  assert.ok((await shown()) >= 2, 'at the top of the page and in the side bar')
  for (const page of ['apps', 'map', 'costs', 'keys']) {
    await open(p, page)
    assert.ok((await shown()) >= 1, page)
  }

  // Pasted, and then the letter again.
  await open(p, 'apps/panela')
  await p.getByRole('button', { name: 'Edit', exact: true }).first().click()
  await field.locator('img').waitFor()
  await bring(p, 'paste', png(64, 64), 'image.png', 'image/png')
  await p.waitForFunction(() => document.querySelector('[aria-label=Icon] img')?.getAttribute('src')?.startsWith('data:image/png'))
  await form.getByRole('button', { name: 'Save' }).click()
  await form.waitFor({ state: 'detached' })
  assert.match((await saved())!, /^data:image\/png/)
  await p.getByRole('button', { name: 'Edit', exact: true }).first().click()
  await form.getByRole('button', { name: 'Use the letter' }).click()
  assert.equal(await field.locator('img').count(), 0)
  await form.getByRole('button', { name: 'Save' }).click()
  await form.waitFor({ state: 'detached' })
  assert.equal(await saved(), undefined)
  assert.equal(vault.data.icons.length, 1)
  assert.deepEqual(ui.problems, [])
})

test('a new app can have an icon from the start, and a scan in the page brings its own', async (t) => {
  const { url, vault } = await demo(ui)
  const p = await ui.page()
  await unlock(p, url)
  await open(p, 'apps')
  await p.getByRole('button', { name: 'Add app' }).first().click()
  const form = p.getByRole('dialog', { name: 'Add app' })
  await form.getByLabel('Name', { exact: true }).fill('Kite')
  await form.getByLabel('Choose a picture').setInputFiles({ name: 'icon.png', mimeType: 'image/png', buffer: Buffer.from(png(64, 64)) })
  await form.getByRole('button', { name: 'Add app' }).click()
  await form.waitFor({ state: 'detached' })
  await vault.sync()
  assert.match(pictureOf(vault.data, vault.data.apps.find((a) => a.name === 'Kite')!.id)!, /^data:image\/png/)

  const code = join(mkdtempSync(join(tmpdir(), 'vh-icons-')), 'code')
  t.after(() => rmSync(code, { recursive: true, force: true }))
  mkdirSync(join(code, 'lantern/public'), { recursive: true })
  writeFileSync(join(code, 'lantern/package.json'), '{"name":"lantern"}')
  writeFileSync(join(code, 'lantern/public/apple-touch-icon.png'), png(700, 700, 'noise'))
  await open(p, 'scan')
  await p.getByLabel('Folder', { exact: true }).setInputFiles(code)
  await p.getByRole('button', { name: /^(Save|Add)/ }).first().click()
  await p.waitForFunction(() => [...document.images].some((x) => x.src.startsWith('data:image/webp')))
  await vault.sync()
  const lantern = vault.data.apps.find((a) => a.name === 'lantern')!
  assert.match(pictureOf(vault.data, lantern.id)!, /^data:image\/webp/)
  assert.deepEqual(ui.problems, [])
})
