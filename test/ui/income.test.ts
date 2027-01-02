import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { demo, open, startUi, unlock } from './browser.ts'

let ui: Awaited<ReturnType<typeof startUi>>
before(async () => void (ui = await startUi()))
after(() => ui.stop())

const key = (...start: string[]) => [...start, 'a1'.repeat(15)].join('_')
const now = () => Math.floor(Date.now() / 1000)

test('Stripe says what an app earns, and a key that can move money is refused before it is sent', async () => {
  const { url } = await demo(ui)
  const p = await ui.page()
  const asked: string[] = []
  await p.route('https://api.stripe.com/**', async (r) => {
    const q = r.request()
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,stripe-version', 'access-control-allow-methods': 'GET' }
    if (q.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors })
    const path = new URL(q.url()).pathname.replace('/v1/', '')
    asked.push(`${q.method()} ${path}`)
    const price = { product: 'prod_p', currency: 'usd', unit_amount: 1250, recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' } }
    const answers: Record<string, unknown> = {
      subscriptions: { data: [{ id: 'sub_1', status: 'active', currency: 'usd', items: { data: [{ quantity: 2, price }] } }] }, products: { data: [{ id: 'prod_p', name: 'Panela Plus', active: true }] },
      balance: { available: [{ amount: 4200, currency: 'usd' }], pending: [] }, balance_transactions: { data: [{ id: 'txn_1', amount: 2500, fee: 103, currency: 'usd', created: now(), reporting_category: 'charge' }] },
      disputes: { data: [{ id: 'dp_1', amount: 1250, currency: 'usd', status: 'needs_response', evidence_details: { due_by: now() + 86400 } }] },
    }
    return answers[path] ? r.fulfill({ headers: cors, json: answers[path] }) : path === 'account' ? r.fulfill({ status: 403, headers: cors, json: { error: { message: 'no' } } }) : r.fulfill({ headers: cors, json: { data: [] } })
  })
  await unlock(p, url)
  await open(p, '/accounts')
  await p.getByRole('button', { name: /What each app earns/ }).click()
  const form = p.getByRole('dialog', { name: 'Connect Stripe' })
  await form.getByLabel('Name (optional)').fill('Panela shop')
  await form.getByLabel('Token', { exact: true }).fill(key('sk', 'live'))
  await form.getByRole('button', { name: 'Check and connect' }).click()
  await form.getByText(/can do everything, also move money/).waitFor()
  assert.equal(asked.length, 0)
  await form.getByLabel('Token', { exact: true }).fill(key('rk', 'live'))
  await form.getByRole('button', { name: 'Check and connect' }).click()
  await form.waitFor({ state: 'hidden' })
  assert.ok(asked.length > 0 && asked.every((a) => a.startsWith('GET ')), asked.join())

  await open(p, '/costs')
  const mine = p.getByRole('article', { name: 'Panela shop' }).first()
  await mine.getByText('$25.00').first().waitFor()
  await mine.getByText('$23.97', { exact: true }).waitFor()
  await mine.getByText('1 dispute to answer').waitFor()
  // The new account is one line among what each app earns, costs and leaves, and the lines add up to what stands at the top.
  const apps = p.getByRole('region', { name: 'In and out, app by app' })
  await apps.getByRole('listitem').filter({ hasText: 'Panela' }).getByText('1 paying').waitFor()
  const amounts = (await apps.getByRole('listitem').filter({ hasText: 'left' }).or(apps.getByRole('listitem').filter({ hasText: 'missing' })).all()).slice(0)
  const rows = await Promise.all(amounts.map(async (li) => ['comes in', 'goes out', /left|missing/].map(async (what) => Number((await li.locator('> span', { has: p.getByText(what) }).last().innerText()).replace(/[^\d.-]/g, ''))).reduce(async (all, n) => [...(await all), await n], Promise.resolve<number[]>([]))))
  const total = rows.pop()!
  for (const i of [0, 1, 2]) assert.equal(Math.round(rows.reduce((n, r) => n + r[i]! * 100, 0)), Math.round(total[i]! * 100))
  assert.equal(Math.round(total[0]! * 100 - total[1]! * 100), Math.round(total[2]! * 100))
  await open(p, '/apps/panela')
  await p.getByRole('link', { name: /Comes in \$25 Goes out .* Missing/ }).waitFor()
  await p.close()
})
