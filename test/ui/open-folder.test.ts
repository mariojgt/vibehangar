import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { demo, open, startUi, unlock, type Ui } from './browser.ts'

let ui: Ui
before(async () => void (ui = await startUi()))
after(() => ui.stop())

test('the folder of an app opens in the program that was used last', async () => {
  const { url } = await demo(ui)
  const p = await ui.page()
  await unlock(p, url)
  await open(p, '/apps/tidewatch')
  await p.getByRole('button', { name: 'Open in…' }).click()
  const cursor = p.getByRole('dialog').getByRole('link', { name: 'Cursor' })
  const href = await cursor.getAttribute('href')
  assert.match(href!, /^cursor:\/\/file\/.+\/$/)
  // No program answers here. What matters is that the choice stays.
  await p.evaluate(() => document.addEventListener('click', (e) => e.preventDefault(), { capture: true, once: true }))
  await cursor.click()
  assert.equal(await p.getByRole('link', { name: 'Open in Cursor' }).getAttribute('href'), href)
  await p.getByRole('button', { name: 'Open with another program' }).click()
  await p.getByRole('dialog').getByRole('link', { name: /^Cursor/ }).getByLabel('Used last').waitFor()
  assert.deepEqual(ui.problems, [])
})
