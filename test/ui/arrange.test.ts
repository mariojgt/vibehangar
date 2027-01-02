import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { after, before, beforeEach, test } from 'node:test'
import type { Page } from 'playwright-core'
import { createVault } from '../../shared/auth.ts'
import { TERMS_VERSION } from '../../shared/legal.ts'
import type { Widget } from '../../shared/model.ts'
import type { Vault } from '../../shared/vault.ts'
import { layout, WIDGETS, type Size, type Type } from '../../shared/widgets.ts'
import { PASSWORD } from '../../scripts/demo-data.ts'
import { demo, startUi, unlock, type Ui } from './browser.ts'

let ui: Ui
let url: string
let vault: Vault
let p: Page
before(async () => {
  ui = await startUi()
  ;({ url, vault } = await demo(ui))
  p = await ui.page()
  await unlock(p, url)
})
after(() => ui.stop())

const save = async (dashboard: unknown) => {
  await vault.sync()
  await vault.commit([{ id: 'settings', put: { ...vault.data.settings, dashboard: dashboard as Widget[] } }])
}
const small = (...types: string[]): Widget[] => types.map((type) => ({ id: type, type, size: 'small' }))
const START = [...small('total', 'budget', 'prices', 'tasks', 'errors'), { id: 'note', type: 'note', size: 'small', text: 'Call the bank' }]
/** What is in the vault, read by another program. */
const stored = async () => {
  await vault.sync()
  return (vault.data.settings.dashboard ?? []).map((w) => w.id).join(' ')
}
const becomes = async (want: string) => {
  for (let i = 0; i < 40 && (await stored()) !== want; i++) await new Promise((r) => setTimeout(r, 100))
  assert.equal(await stored(), want)
}
const order = (p: Page) => p.locator('.deck > .bay').evaluateAll((all) => all.map((el) => (el as HTMLElement).dataset.id).join(' '))
const handle = (p: Page, name: string) => p.getByRole('button', { name: `Move ${name}`, exact: true })
const box = async (p: Page, id: string) => (await p.locator(`[data-id="${id}"]`).boundingBox())!
const said = (p: Page, text: string | RegExp) => p.getByRole('region', { name: 'Your widgets' }).getByRole('status').filter({ hasText: text }).waitFor({ state: 'attached' })
const arrange = async (p: Page) => {
  await p.getByRole('button', { name: 'Customize' }).click()
  await p.getByRole('toolbar', { name: 'Arrange the dashboard' }).waitFor()
}
beforeEach(async () => {
  await save(START)
  await p.reload()
  await unlock(p, url)
})

test('a card is dragged with the mouse, the others make room, and it is the same on another device', async () => {
  await arrange(p)
  const [from, to] = [await box(p, 'total'), await box(p, 'errors')]
  // From anywhere on the card, not only from its handle.
  await p.mouse.move(from.x + from.width / 2, from.y + from.height - 30)
  await p.mouse.down()
  await p.mouse.move(to.x + to.width / 2, to.y + to.height - 40, { steps: 12 })
  await p.locator('.ghost').waitFor()
  await p.waitForFunction(() => document.querySelector('[data-id="budget"]')!.getBoundingClientRect().left < document.querySelector('[data-id="prices"]')!.getBoundingClientRect().left - 200)
  assert.equal((await box(p, 'budget')).x, from.x, 'the second one took the first place')
  assert.equal(await stored(), START.map((w) => w.id).join(' '), 'nothing is saved before it is dropped')
  await p.mouse.up()
  await becomes('budget prices tasks errors total note')
  assert.equal(await order(p), 'budget prices tasks errors total note')
  await said(p, 'Costs each month is now at place 5 of 6')
  assert.equal(await p.locator('.ghost').count(), 0)

  // Escape puts it back where it was.
  const note = await box(p, 'note')
  await p.mouse.move(note.x + 200, note.y + 20)
  await p.mouse.down()
  await p.mouse.move(note.x - 300, note.y - 190, { steps: 8 })
  await p.locator('.ghost').waitFor()
  await p.keyboard.press('Escape')
  await said(p, 'Note is back at place 6 of 6')
  await p.mouse.up()
  await p.waitForFunction((x) => document.querySelector('[data-id="note"]')!.getBoundingClientRect().x === x, note.x)
  assert.deepEqual(await box(p, 'note'), note)
  assert.equal(await order(p), 'budget prices tasks errors total note')

  await p.getByRole('button', { name: 'Done' }).click()
  assert.equal(await p.evaluate(() => document.activeElement?.id), 'customize')
  const other = await ui.page()
  await unlock(other, url)
  await other.getByText('Call the bank').waitFor()
  assert.equal(await order(other), 'budget prices tasks errors total note')
  await other.context().close()
  assert.ok(!(await p.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).includes('budget'), 'the layout is only in the vault')
})

test('the keyboard does the same, says what happens and never loses its place', async () => {
  await arrange(p)
  await handle(p, 'Costs each month').focus()
  await p.keyboard.press('Enter')
  await said(p, /^Picked up Costs each month, place 1 of 6/)
  await p.keyboard.press('ArrowRight')
  await said(p, 'Place 2 of 6, after Budget')
  await p.keyboard.press('ArrowDown')
  await said(p, 'Place 5 of 6, after Open errors')
  assert.equal(await order(p), 'total budget prices tasks errors note', 'the page itself changes when it is put down')
  await p.keyboard.press('Escape')
  await said(p, 'Costs each month is back at place 1 of 6')
  await p.keyboard.press('ArrowRight')
  await p.keyboard.press(' ')
  await p.keyboard.press('ArrowLeft')
  await said(p, 'It cannot go further. Still place 1 of 6.')
  await p.keyboard.press('End')
  await p.keyboard.press(' ')
  await said(p, 'Costs each month is now at place 6 of 6')
  await becomes('budget prices tasks errors note total')
  assert.equal(await p.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Move Costs each month')
  // Going on with Tab puts it down where it is.
  await p.keyboard.press('Enter')
  await p.keyboard.press('Home')
  await p.keyboard.press('Tab')
  await becomes('total budget prices tasks errors note')
  await p.keyboard.press('ControlOrMeta+z')
  await becomes('budget prices tasks errors note total')
  await p.getByRole('button', { name: 'Undo' }).click()
  await becomes('total budget prices tasks errors note')
  assert.ok(await p.getByRole('button', { name: 'Undo' }).isDisabled())
})

test('the menu of a card moves it, changes its size and its settings, and takes it away with a way back', async () => {
  await arrange(p)
  const menu = async (name: string, ...pick: string[]) => {
    await p.getByRole('button', { name: `Change ${name}`, exact: true }).click()
    for (const x of pick) await p.getByRole('menu').getByRole(/^(Small|Wide|Full width)$/.test(x) ? 'menuitemradio' : 'menuitem', { name: x }).click()
  }
  await menu('Budget', 'Wide')
  await p.waitForFunction(() => document.querySelector<HTMLElement>('[data-id="budget"]')!.offsetWidth > 600)
  await menu('Budget')
  assert.equal(await p.getByRole('menuitemradio', { name: 'Wide' }).getAttribute('aria-checked'), 'true')
  await p.keyboard.press('ArrowDown')
  await p.keyboard.press('ArrowUp')
  await p.keyboard.press('ArrowUp')
  assert.equal(await p.evaluate(() => document.activeElement?.textContent), 'Remove')
  await p.keyboard.press('Escape')
  assert.equal(await p.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Change Budget')
  await menu('Budget', 'To the start')
  await becomes('budget total prices tasks errors note')
  await menu('Budget')
  assert.equal(await p.getByRole('menuitem', { name: 'One place back' }).getAttribute('aria-disabled'), 'true', 'the first one cannot go back')
  await p.keyboard.press('Escape')

  await menu('Costs each month', 'Settings')
  await p.getByRole('dialog').getByLabel('What for').selectOption({ label: 'Tidewatch' })
  await p.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await p.getByRole('heading', { name: 'Costs each month, Tidewatch' }).waitFor()
  await p.locator('[data-id="total"]').getByText('$34.70', { exact: true }).waitFor()

  await menu('Note', 'Remove')
  await becomes('budget total prices tasks errors')
  const toast = p.getByText('Note removed').locator('..')
  await toast.getByRole('button', { name: 'Undo' }).click()
  await becomes('budget total prices tasks errors note')
  assert.equal(vault.data.settings.dashboard!.at(-1)!.text, 'Call the bank')
  for (const name of ['Note', 'Budget', 'Costs each month, Tidewatch', 'Price changes', 'Open tasks', 'Open errors']) await menu(name, 'Remove')
  await p.getByText('No widgets').waitFor().catch(async () => {
    await vault.sync()
    assert.fail(`Not all are gone. In the vault: ${JSON.stringify(vault.data.settings.dashboard)}. The page says: ${(await p.locator('body').innerText()).slice(-1500)}`)
  })
  await p.reload()
  await unlock(p, url)
  await p.getByText('No widgets').waitFor()
  await p.getByRole('button', { name: 'Bring back the usual ones' }).click()
  await p.getByRole('heading', { name: 'Money', exact: true }).waitFor()
  await vault.sync()
  assert.equal(vault.data.settings.dashboard, undefined)
})

/** Whether all of an open menu can be clicked. */
const reachable = (p: Page) => p.getByRole('menu').evaluate((el) => {
  const all = [...el.querySelectorAll('button')]
  return all.filter((x) => {
    const r = x.getBoundingClientRect()
    return x.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
  }).length === all.length
})

const scrolled = (p: Page, top: number) => p.evaluate((top) => void (document.querySelector('main')!.scrollTop = top), top)
const up = (p: Page) => p.getByRole('menu').evaluate((el) => el.hasAttribute('data-up'))

test('all of an open menu can be clicked, also over the bar and when its card gets another place', async () => {
  await arrange(p)
  // The bar is in the middle of the screen, and the menu of a card right under it only fits above.
  await scrolled(p, 50)
  await p.getByRole('button', { name: 'Change Costs each month', exact: true }).click()
  assert.equal(await up(p), true)
  assert.ok(await reachable(p), 'over the bar')
  await p.keyboard.press('Escape')

  // The fourth one is in the second row. It goes up when another device removes the first.
  await scrolled(p, 200)
  await p.getByRole('button', { name: 'Change Open tasks', exact: true }).click()
  assert.equal(await up(p), true)
  await vault.sync()
  await vault.commit([{ id: 'settings', put: { ...vault.data.settings, dashboard: START.slice(1) } }])
  await p.locator('[data-id="total"]').waitFor({ state: 'detached' })
  assert.equal(await up(p), false, 'there is room below it now')
  assert.ok(await reachable(p), 'the card went up')
  await p.keyboard.press('Escape')
})

test('a menu opens for the place where its card is going, not for where it is on the way', async () => {
  const q = await ui.page({ reducedMotion: 'no-preference' })
  await unlock(q, url)
  await arrange(q)
  // It scrolls by itself first.
  await q.evaluate(async () => {
    const main = document.querySelector('main')!
    for (let still = 0, at = -1; still < 15; still = main.scrollTop === at ? still + 1 : 0) ((at = main.scrollTop), await new Promise(requestAnimationFrame))
  })
  await scrolled(q, 200)
  await q.getByRole('button', { name: 'Change Costs each month', exact: true }).click()
  const way = await q.evaluate(async () => {
    const card = document.querySelector<HTMLElement>('[data-id="tasks"]')!
    const at = () => card.getBoundingClientRect().top
    ;[...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent === 'Remove')!.click()
    for (let i = 0; i < 300 && !card.getAnimations().length; i++) await new Promise(requestAnimationFrame)
    const from = at()
    card.querySelector<HTMLElement>('[aria-haspopup="menu"]')!.click()
    // A card that is drawn again on the way begins anew from where it is.
    while (card.getAnimations().length) await new Promise(requestAnimationFrame)
    return from - at()
  })
  assert.ok(way > 60, `it still had ${Math.round(way)} px to go`)
  assert.equal(await up(q), false)
  assert.ok(await reachable(q))
  await q.context().close()
})

test('the gallery shows each widget with the data of this vault, and a ready-made dashboard is one click with a way back', async () => {
  await arrange(p)
  await p.getByRole('button', { name: 'Add widget' }).click()
  const gallery = p.getByRole('dialog')
  const entry = (name: string) => gallery.getByRole('listitem').filter({ has: p.getByRole('heading', { name, exact: true, includeHidden: false }) })
  await entry('Costs by type').getByText('$51.77').waitFor()
  await entry('Costs each month').getByText('On your dashboard.').waitFor()
  // For one app the same ones show only its part.
  await gallery.getByLabel('For').selectOption({ label: 'Tidewatch' })
  await entry('Costs each month').getByText('$34.70').first().waitFor()
  assert.equal(await entry('Costs each month').getByText('On your dashboard.').count(), 0)
  await gallery.getByRole('button', { name: 'Add Costs each month' }).click()
  await gallery.waitFor({ state: 'detached' })
  await p.getByRole('heading', { name: 'Costs each month, Tidewatch' }).waitFor()
  assert.equal(await p.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Move Costs each month, Tidewatch')
  await said(p, 'Costs each month, Tidewatch added')

  // A note is written right away. The sample text of the preview is not taken along.
  await p.getByRole('button', { name: 'Add widget' }).click()
  await gallery.getByRole('button', { name: 'Days and notes' }).click()
  await gallery.getByRole('button', { name: 'Add Note' }).click()
  const form = p.getByRole('dialog', { name: 'Note' })
  assert.equal(await form.getByLabel('Text').inputValue(), '')
  await form.getByLabel('Text').fill('Renew the passport')
  await form.getByRole('button', { name: 'Save' }).click()
  await p.locator('.bay').getByText('Renew the passport').waitFor()

  const own = (await order(p)).split(' ')
  assert.equal(own.length, START.length + 2)
  await p.getByRole('button', { name: 'Ready-made' }).click()
  await gallery.getByLabel('Which app').selectOption({ label: 'Panela' })
  await gallery.getByRole('button', { name: 'Use One app' }).click()
  await p.getByRole('heading', { name: 'One project, Panela' }).waitFor()
  await p.getByText('Dashboard changed to One app').locator('..').getByRole('button', { name: 'Undo' }).click()
  await becomes(own.join(' '))
  for (const [name, title] of [['Spending', 'Costs by service'], ['Income and profit', 'In, out and left'], ['Projects', 'Projects'], ['Security', 'What runs out'], ['Releases', 'Latest releases'], ['Overview', 'Calendar']] as const) {
    await p.getByRole('button', { name: 'Ready-made' }).click()
    await gallery.getByRole('button', { name: `Use ${name}`, exact: true }).click()
    await p.locator('.bay').getByRole('heading', { name: title, exact: true }).waitFor()
  }
  await p.getByRole('button', { name: 'Ready-made' }).click()
  await gallery.getByRole('listitem').filter({ hasText: 'A bit of everything' }).getByText('This is what you have').waitFor()
  await p.keyboard.press('Escape')
  await vault.sync()
  assert.equal(vault.data.settings.dashboard, undefined, 'the usual one grows with what is in the vault')
})

test('a finger drags by the handle, and scrolls everywhere else', async () => {
  const phone = await ui.page({ viewport: { width: 375, height: 700 }, hasTouch: true, isMobile: true })
  await unlock(phone, url)
  await arrange(phone)
  const cdp = await phone.context().newCDPSession(phone)
  const touch = (type: string, x?: number, y?: number) => cdp.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: x === undefined ? [] : [{ x, y: y! }] })
  const swipe = async (x: number, y: number, by: number, hold = 0) => {
    await touch('touchStart', x, y)
    for (let i = 1; i <= 10; i++) (await touch('touchMove', x, y + (by * i) / 10), await phone.waitForTimeout(16))
    await phone.waitForTimeout(hold)
    await touch('touchEnd')
    await phone.waitForTimeout(150)
  }
  const top = () => phone.evaluate(() => document.querySelector('main')!.scrollTop)
  await phone.locator('[data-id="budget"]').evaluate((el) => el.scrollIntoView({ block: 'center' }))
  const before = await top()
  const card = await box(phone, 'budget')
  await swipe(card.x + 150, card.y + 90, -120)
  assert.ok((await top()) > before + 50, 'the page scrolls')
  assert.equal(await order(phone), 'total budget prices tasks errors note')

  await phone.locator('[data-id="budget"]').evaluate((el) => el.scrollIntoView({ block: 'center' }))
  const grip = (await handle(phone, 'Budget').boundingBox())!
  await swipe(grip.x + 20, grip.y + 20, card.height + 20, 60)
  await becomes('total prices budget tasks errors note')
  assert.equal(await order(phone), 'total prices budget tasks errors note')

  // Held at the lower edge the page goes on, down to the last place.
  const again = (await handle(phone, 'Costs each month').boundingBox())
  await phone.locator('[data-id="total"]').evaluate((el) => el.scrollIntoView({ block: 'center' }))
  const first = (await handle(phone, 'Costs each month').boundingBox()) ?? again!
  await swipe(first.x + 20, first.y + 20, 640 - first.y, 1500)
  await becomes('prices budget tasks errors note total')
  assert.equal(await phone.evaluate(() => document.querySelector('main')!.scrollWidth - document.querySelector('main')!.clientWidth), 0)
  await phone.context().close()
})

test('a layout from a newer version or a broken one still opens, and what is unknown is kept', async () => {
  await save([{ id: 'x', type: 'hologram', size: 'huge', glow: 3 }, { id: 'total', type: 'total', size: 'enormous' }, { id: 'total', type: 'note', size: 'small', text: 'second' }, 7, { type: 'money' }, { id: 'gone', type: 'project', size: 'small', app: 'nobody' }])
  await p.getByText('second').waitFor()
  await p.getByText('The app this was about is gone.').waitFor()
  await p.getByRole('button', { name: 'Choose an app' }).click()
  await p.getByRole('dialog').getByLabel('What for').selectOption({ label: 'Panela' })
  await p.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await p.locator('.bay').getByRole('heading', { name: 'Panela' }).waitFor()
  await vault.sync()
  assert.deepEqual(vault.data.settings.dashboard!.find((w) => w.type === 'hologram'), { id: 'x', type: 'hologram', size: 'huge', glow: 3 })

  await save('nonsense')
  await p.getByRole('heading', { name: 'Money', exact: true }).waitFor()
  assert.equal(await order(p), layout('overview', vault.data).map((w) => w.id).join(' '))
  assert.deepEqual(ui.problems, [])
})

test('every widget in every size fits, can be read, and says what to do when there is nothing to show', async () => {
  const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')
  // A vault with one app that has only a name.
  const bare = await ui.server()
  const { vault: almost } = await createVault(bare.url, 'test-code', PASSWORD, TERMS_VERSION)
  await almost.create({ kind: 'app', name: 'First', slug: 'first', status: 'live' })
  const found: string[] = []
  for (const [look, options] of Object.entries({ light: { colorScheme: 'light' }, dark: { colorScheme: 'dark' }, phone: { viewport: { width: 320, height: 700 }, hasTouch: true } } as const)) for (const [v, at, what] of [[vault, url, 'demo'], [almost, bare.url, 'empty']] as const) {
    const q = await ui.page(options)
    // The first ones are there before the page opens, which is quicker than waiting until it looks for changes.
    for (const sizes of [['small', 'large'], ['wide']] as Size[][]) {
      const dashboard = sizes.flatMap((size) => (Object.keys(WIDGETS) as Type[]).filter((t) => WIDGETS[t].sizes[size]).map((type) => ({ id: `${type} ${size}`, type, size, ...(WIDGETS[type].app === 'must' && { app: v.data.apps[0]!.id }) })))
      await v.sync()
      await v.commit([{ id: 'settings', put: { ...v.data.settings, dashboard } }])
      if (sizes.length > 1) (await unlock(q, at), await q.evaluate(axe))
      await q.waitForFunction((n) => document.querySelectorAll('.bay').length === n, dashboard.length)
      const r = await q.evaluate(async () => {
        const main = document.querySelector('main')!
        const { violations } = await (window as unknown as { axe: { run: (o: object) => Promise<{ violations: { id: string; nodes: { target: string[]; failureSummary: string }[] }[] }> } }).axe.run({ runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] })
        return {
          wide: main.scrollWidth - main.clientWidth,
          issues: violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => `${n.target.join(' ')} ${n.failureSummary.split('\n')[1]?.trim()}`).join(' | ')}`),
          blank: [...document.querySelectorAll<HTMLElement>('.bay')].filter((el) => el.innerText.trim().split('\n').length < 2).map((el) => el.dataset.id),
        }
      })
      if (r.wide > 0) found.push(`${what} ${look}: ${r.wide}px too wide`)
      found.push(...r.issues.map((x) => `${what} ${look}: ${x}`), ...r.blank.map((x) => `${what} ${look}: ${x} is blank`))
    }
    await q.context().close()
  }
  assert.deepEqual(found, [])
})
