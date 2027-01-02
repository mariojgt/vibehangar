import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { Page } from 'playwright-core'
import { demo, open, startUi, unlock, type Ui } from './browser.ts'

let ui: Ui
let p: Page
before(async () => {
  ui = await startUi()
  const { url } = await demo(ui)
  p = await ui.page()
  await unlock(p, url)
})
after(() => ui.stop())
const cents = (text: string) => Math.round(Number(text.replace(/[^\d.-]/g, '')) * 100)
const sum = (list: string[]) => list.reduce((n, x) => n + cents(x), 0)

test('every total opens into parts that add up to it, however they are put together', async () => {
  await open(p, '/costs')
  const all = p.getByRole('region', { name: 'All together' })
  const parts = p.getByRole('region', { name: 'What you pay for' })
  for (const per of ['A month', 'A year']) {
    await all.getByRole('button', { name: per }).click()
    const big = (name: RegExp) => all.locator('dl > div', { has: p.getByText(name) }).locator('dd').first().innerText().then(cents)
    const total = await big(/^Goes out$/)
    assert.equal(await big(/^Left$/), (await big(/^Comes in each/)) - total)
    // Paid every month, estimated usage and paid once a year are the same money again.
    const kinds = await Promise.all(['Paid every month', 'Estimated usage', 'Paid once a year'].map((name) => all.locator('dl > div', { hasText: name }).locator('dd').evaluate((x) => x.firstChild!.textContent!)))
    assert.equal(sum(kinds), total, per)
    for (const by of ['Service', 'App', 'Type', 'Login']) {
      await parts.getByRole('button', { name: by, exact: true }).click()
      const rows = parts.locator('button[aria-expanded]')
      assert.equal(sum(await rows.locator('> span:last-child').allInnerTexts()), total, `${per}, ${by}`)
      assert.equal(cents(await parts.locator('p').last().locator('span').last().innerText()), total)
      await parts.getByRole('button', { name: 'Open all' }).click()
      for (const row of await parts.locator('> ul > li').all()) {
        const inside = await row.locator('div[id] li').evaluateAll((list) => list.map((li) => (li.querySelector('button') ?? li).lastElementChild!.textContent!))
        assert.equal(sum(inside), cents(await row.locator('> button > span:last-child').innerText()), `${per}, ${by}, ${await row.locator('> button').innerText()}`)
      }
    }
  }
  assert.deepEqual(ui.problems, [])
})

test('what was chosen is still there after looking at a service', async () => {
  await open(p, '/costs')
  const parts = p.getByRole('region', { name: 'What you pay for' })
  await parts.getByRole('button', { name: 'App', exact: true }).click()
  await parts.getByRole('button', { name: /^Invoice Fox/ }).click()
  await parts.getByRole('button', { name: /^Hetzner.*Only for this app/ }).click()
  await p.getByRole('heading', { name: 'Hetzner', exact: true }).waitFor()
  await p.goBack()
  assert.equal(await parts.getByRole('button', { name: 'App', exact: true }).getAttribute('aria-pressed'), 'true')
})

test('a month opens into what it charges, and money for nothing is named', async () => {
  await open(p, '/costs')
  await p.getByRole('listitem', { name: /including Apple Developer \$99/ }).getByRole('button').click()
  await p.getByText('Apple Developer, paid once a year').waitFor()
  const save = p.locator('section', { has: p.getByRole('heading', { name: 'Where you may save' }) })
  await save.getByRole('button', { name: /^DigitalOcean.*No app uses it.*\$6\.00/ }).waitFor()
  assert.deepEqual(ui.problems, [])
})

test('a budget is set, warns on the dashboard when it is over, and is gone when it is deleted', async () => {
  await open(p, '/costs')
  const card = p.locator('section', { has: p.getByRole('heading', { name: 'Budgets' }) })
  await card.getByText('Say how much you want to pay').waitFor()
  await card.getByRole('button', { name: 'Set a budget' }).click()
  const form = p.getByRole('dialog', { name: 'Set a budget' })
  await form.getByLabel('What for').selectOption({ label: 'One app' })
  await form.getByLabel('App', { exact: true }).selectOption({ label: 'Invoice Fox' })
  // $31.40 of prices, with 38% of Anthropic because that is what its workspace used, and $4 that Stripe has charged this month without a saved price.
  await form.getByText(/^Now it is \$35\.40 a month\.$/).waitFor()
  await form.getByRole('button', { name: 'Save' }).click()
  await form.getByText('Type an amount, such as 50.').waitFor()
  await form.getByLabel(/^Limit each month/).fill('1.200,50')
  await form.getByRole('button', { name: 'Save' }).click()
  await form.waitFor({ state: 'detached' })
  const mine = card.getByRole('button', { name: /^Invoice Fox, each month/ })
  assert.match(await mine.innerText(), /\$35\.40\s*of \$1,200\.50[^]*\$4 more than planned/)
  await mine.getByText('$1,165.10 left').waitFor()
  await mine.click()
  const change = p.getByRole('dialog', { name: 'Change the budget' })
  await change.getByLabel(/^Limit each month/).fill('30')
  await change.getByRole('button', { name: 'Save' }).click()
  await mine.getByText('$5.40 over').waitFor()

  await open(p, '/')
  const tower = p.getByRole('region', { name: 'Is everything all right' })
  await tower.getByRole('button', { name: /^Money/ }).click()
  await tower.getByRole('button', { name: /Invoice Fox is \$5\.40 over its budget/ }).click()
  await p.getByRole('heading', { name: 'Costs', level: 1 }).waitFor()
  await mine.click()
  await change.getByRole('button', { name: 'Delete' }).click()
  await card.getByText('Say how much you want to pay').waitFor()
  assert.deepEqual(ui.problems, [])
})
