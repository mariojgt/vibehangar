import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { Page } from 'playwright-core'
import { demo, open, startUi, unlock, type Ui } from './browser.ts'

let ui: Ui
let url: string
let p: Page
before(async () => {
  ui = await startUi()
  url = (await demo(ui)).url
  p = await ui.page()
  await unlock(p, url)
})
after(() => ui.stop())
const box = (q: Page) => q.getByRole('dialog', { name: 'Find anything' })
const ask = (q: Page) => box(q).getByLabel(/^Find a key/)

test('before anything is typed, the search offers what was opened last, what can be done and where to go', async () => {
  await open(p, '/apps/pingboard')
  await p.keyboard.press('ControlOrMeta+k')
  await box(p).getByRole('region', { name: 'Opened last' }).getByRole('listitem').first().getByText('Pingboard', { exact: true }).waitFor()
  // An example fills in the question, and the answer is there at once.
  await box(p).getByRole('button', { name: 'ana@example.com', exact: true }).click()
  assert.equal(await ask(p).inputValue(), 'ana@example.com')
  await box(p).getByRole('listitem').first().getByText(/Login ana@example\.com/).waitFor()
  await box(p).getByRole('button', { name: 'Clear' }).click()
  await box(p).getByRole('region', { name: 'Do something' }).getByRole('button', { name: /^Add a domain/ }).click()
  await p.getByRole('dialog', { name: /domain/i }).waitFor()
  await p.keyboard.press('Escape')
  await p.keyboard.press('ControlOrMeta+k')
  await ask(p).fill('dark')
  await p.keyboard.press('Enter')
  assert.equal(await p.evaluate(() => document.documentElement.dataset.theme), 'dark')
  await p.evaluate(() => localStorage.removeItem('theme'))
  assert.deepEqual(ui.problems, [])
})

test('filters say how many there are, and lead back when theirs is empty', async () => {
  await open(p, '/')
  await p.keyboard.press('ControlOrMeta+k')
  const only = box(p).getByRole('group', { name: 'Show only' })
  await only.getByRole('button', { name: /^Domains 3$/ }).click()
  assert.equal(await box(p).getByRole('listitem').count(), 3)
  // The field keeps the focus, so that typing goes on.
  await p.keyboard.type('fox')
  assert.deepEqual(await box(p).getByRole('listitem').locator('mark').allInnerTexts(), ['fox', 'Fox'])
  await ask(p).fill('anthropic')
  await box(p).getByText('Nothing in Domains matches “anthropic”').waitFor()
  await box(p).getByRole('button', { name: /^Show \d+ in other places$/ }).click()
  await box(p).getByRole('listitem').first().getByText('Anthropic', { exact: true }).waitFor()
  await ask(p).fill('zzzzzz')
  await box(p).getByRole('button', { name: 'Add it as a service' }).click()
  assert.equal(await p.getByRole('dialog').getByLabel('Name', { exact: true }).inputValue(), 'zzzzzz')
  await p.keyboard.press('Escape')
  await p.getByRole('dialog').first().waitFor({ state: 'detached' })
  assert.deepEqual(ui.problems, [])
})

test('nothing that was typed is kept or goes into the address', async () => {
  await open(p, '/')
  await p.keyboard.press('ControlOrMeta+k')
  await ask(p).fill('verysecretword')
  await p.keyboard.press('Escape')
  const kept = await p.evaluate(() => location.href + document.title + JSON.stringify(localStorage) + JSON.stringify(sessionStorage))
  assert.ok(!kept.includes('verysecretword'))
})

test('on a phone the search has the whole screen, and the best key can be copied from there', async () => {
  const phone = await ui.page({ viewport: { width: 375, height: 760 }, hasTouch: true, isMobile: true })
  await unlock(phone, url)
  await phone.getByRole('button', { name: 'Find anything' }).click()
  // It slides in first.
  await phone.waitForFunction(() => { const r = document.querySelector('dialog.palette')!.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].join() === '0,0,375,760' })
  await ask(phone).fill('stripe secret tidewatch')
  await phone.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await box(phone).getByRole('button', { name: 'Copy STRIPE_SECRET_KEY from production' }).click()
  await phone.getByText('STRIPE_SECRET_KEY from production copied').waitFor()
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  assert.deepEqual(ui.problems, [])
})
