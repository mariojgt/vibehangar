import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createVault } from '../../shared/auth.ts'
import { TERMS_VERSION } from '../../shared/legal.ts'
import { demo, open, startUi, unlock, type Ui } from './browser.ts'

let ui: Ui
before(async () => void (ui = await startUi()))
after(() => ui.stop())

const PAGES = ['Dashboard', 'Apps', 'Keys', 'Services', 'Costs', 'Map', 'Checklist', 'Releases', 'Security', 'Domains', 'Activity', 'Accounts', 'AI tools', 'Connect AI']

/** Some say how many things are wrong there. */
const named = (name: string) => new RegExp(`^${name}( ?\\d*, .*)?$`)

test('every page is in the menu, on a computer and on a phone', async () => {
  const { url } = await demo(ui)
  const p = await ui.page()
  await unlock(p, url)
  const side = p.getByRole('complementary')
  for (const name of [...PAGES, 'Settings', 'Help']) {
    const link = side.getByRole('link', { name: named(name) })
    await link.click()
    await side.locator('a[aria-current="page"]', { hasText: named(name) }).waitFor()
    await p.locator('main h1').waitFor()
  }
  assert.equal(await p.getByRole('navigation', { name: 'Shortcuts' }).isVisible(), false)

  const phone = await ui.page({ viewport: { width: 375, height: 700 }, hasTouch: true, isMobile: true })
  await unlock(phone, url)
  const bar = phone.getByRole('navigation', { name: 'Shortcuts' })
  await bar.getByRole('link', { name: 'Keys' }).click()
  await phone.getByRole('heading', { name: 'Keys', level: 1 }).waitFor()
  await bar.getByRole('button', { name: 'Menu' }).click()
  for (const name of PAGES) assert.ok(await phone.getByRole('complementary').getByRole('link', { name: named(name) }).isVisible(), name)
  await phone.keyboard.press('Escape')
  await phone.getByRole('complementary').waitFor({ state: 'hidden' })
  await bar.getByRole('button', { name: 'Menu' }).click()
  await phone.getByRole('complementary').getByRole('link', { name: named('Domains') }).click()
  await phone.getByRole('heading', { name: 'Domains', level: 1 }).waitFor()
  assert.equal(await phone.getByRole('complementary').isVisible(), false)
  await phone.getByRole('button', { name: 'Find anything' }).click()
  await phone.getByRole('dialog', { name: 'Find anything' }).waitFor()
  assert.deepEqual(ui.problems, [])
})

test('a slash opens the search, but not while somebody types', async () => {
  const { url } = await demo(ui)
  const p = await ui.page()
  await unlock(p, url)
  const search = p.getByRole('dialog', { name: 'Find anything' })
  await p.keyboard.press('/')
  await search.waitFor()
  await p.keyboard.type('a/b')
  assert.equal(await search.getByLabel(/^Find a key/).inputValue(), 'a/b')
  await p.keyboard.press('Escape')
  await search.waitFor({ state: 'detached' })
  await open(p, '/keys')
  await p.getByLabel('Find a key, file or login').fill('')
  await p.keyboard.type('/env')
  assert.equal(await p.getByLabel('Find a key, file or login').inputValue(), '/env')
  assert.equal(await search.count(), 0)
})

test('with many apps the menu keeps the ones that were opened last', async () => {
  const s = await ui.server()
  const { vault } = await createVault(s.url, 'test-code', 'correct horse battery', TERMS_VERSION)
  await vault.commit(Array.from({ length: 20 }, (_, i) => ({ put: { kind: 'app' as const, name: `App ${String(i + 1).padStart(2, '0')}`, slug: `app-${i + 1}`, status: 'live' as const } })))
  const p = await ui.page()
  await unlock(p, s.url, 'correct horse battery')
  const mine = p.getByRole('navigation', { name: 'Your apps' })
  assert.equal(await mine.getByText('App 19').count(), 0)
  await open(p, '/apps/app-19')
  await mine.getByRole('link', { name: 'App 19' }).waitFor()
  // Still there after locking, and the browser keeps nothing about it.
  await p.getByRole('button', { name: 'Lock', exact: true }).click()
  await p.getByLabel('Master password').fill('correct horse battery')
  await p.keyboard.press('Enter')
  await mine.getByRole('link', { name: 'App 19' }).waitFor()
  await vault.sync()
  const id = vault.data.apps.find((a) => a.slug === 'app-19')!.id
  assert.ok(!(await p.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).includes(id))
  await mine.getByRole('link', { name: 'All 20 apps' }).click()
  await p.getByRole('heading', { name: 'Apps', level: 1 }).waitFor()
  assert.deepEqual(ui.problems, [])
})
