import assert from 'node:assert/strict'
import { test } from 'node:test'
import { looksRight, readAccount } from '../shared/connectors.ts'
import { appFor } from '../shared/live.ts'
import { mend } from '../shared/mend.ts'
import type { Data, Live } from '../shared/model.ts'
import { findIssues, incomeReport } from '../shared/report.ts'
import { addEntries, fromCoins, incomeOf, leftOf, type StEntry, type StSubscription } from '../shared/stripe.ts'

const NOW = Date.parse('2027-03-10T12:00:00Z')
// In pieces, so that nothing takes them for real ones.
const key = (...start: string[]) => [...start, 'a1'.repeat(15)].join('_')
const KEY = key('rk', 'live')
const at = (day: string) => Date.parse(`${day}T10:00:00Z`) / 1000

const price = (product: string, unit_amount: number | null, interval = 'month', extra = {}) => ({ product, currency: 'usd', unit_amount, recurring: { interval, interval_count: 1, usage_type: 'licensed' }, ...extra })
const sub = (id: string, status: string, items: [ReturnType<typeof price>, number?][], extra = {}): StSubscription => ({ id, status, currency: 'usd', items: { data: items.map(([p, quantity = 1]) => ({ price: p, quantity })) }, ...extra })

test('subscriptions become what comes in each month', () => {
  const r = incomeOf([
    sub('1', 'active', [[price('pro', 900)]]),
    sub('2', 'active', [[price('pro', 9000, 'year')]]),
    sub('3', 'past_due', [[price('pro', 900), 3]]),
    sub('4', 'trialing', [[price('pro', 900)]]),
    sub('5', 'active', [[price('pro', 900)]], { cancel_at_period_end: true }),
    sub('6', 'canceled', [[price('pro', 900)]]),
    sub('7', 'unpaid', [[price('pro', 900)]]),
    sub('8', 'active', [[price('pro', 0)]]),
    sub('9', 'active', [[price('pro', 900)]], { pause_collection: { behavior: 'void' } }),
    sub('10', 'active', [[price('team', 2000), 2], [price('extra', 1000)]], { discounts: [{ coupon: { percent_off: 50, duration: 'forever' } }] }),
    sub('11', 'active', [[price('calls', null, 'month', { billing_scheme: 'tiered', recurring: { interval: 'month', usage_type: 'metered' } })]]),
  ])
  // 9 + 7.50 + 27 + 9
  assert.deepEqual(r.get('pro'), { monthly: [{ currency: 'USD', amount: 52.5 }], paying: 4, late: 1, ending: 1, trials: 1 })
  assert.deepEqual(r.get('team')!.monthly, [{ currency: 'USD', amount: 20 }])
  assert.deepEqual(r.get('extra')!.monthly, [{ currency: 'USD', amount: 5 }])
  assert.deepEqual(r.get('calls'), { monthly: [], paying: 1, late: 0, ending: 0, trials: 0, more: true })
})

test('discounts count in every shape Stripe sends, but not those for one invoice', () => {
  const with1 = (discounts: unknown) => incomeOf([sub('1', 'active', [[price('p', 1000)]], { discounts })]).get('p')?.monthly[0]?.amount
  assert.equal(with1(['di_1']), 10)
  assert.equal(with1([{ coupon: { amount_off: 300, duration: 'repeating' } }]), 7)
  assert.equal(with1([{ source: { coupon: { percent_off: 20, duration: 'forever' } } }]), 8)
  assert.equal(with1([{ source: { coupon: 'co_1' } }]), 10)
  assert.equal(with1([{ coupon: { percent_off: 100, duration: 'once' } }]), 10)
  // Somebody who pays nothing is not a paying customer.
  assert.equal(incomeOf([sub('1', 'active', [[price('p', 1000)]], { discounts: [{ coupon: { percent_off: 100, duration: 'forever' } }] })]).get('p')!.paying, 0)
  const odd = incomeOf([sub('1', 'active', [[price('p', 1200, 'month', { recurring: { interval: 'month', interval_count: 3 } })]]), sub('2', 'active', [[price('w', 100, 'week')]])])
  assert.equal(odd.get('p')!.monthly[0]!.amount, 4)
  assert.equal(odd.get('w')!.monthly[0]!.amount, 4.33)
})

test('not every currency has a hundred coins', () => {
  assert.equal(fromCoins(500, 'jpy'), 500)
  assert.equal(fromCoins(500, 'usd'), 5)
  assert.equal(fromCoins(5000, 'KWD'), 5)
  assert.equal(incomeOf([{ ...sub('1', 'active', [[price('p', 800)]]), currency: 'jpy' }]).get('p')!.monthly[0]!.amount, 800)
})

const entry = (id: string, day: string, amount: number, fee: number, reporting_category: string, currency = 'usd'): StEntry => ({ id, amount, fee, currency, created: at(day), reporting_category })
test('the books are added up by month, without payouts', () => {
  const all = [entry('5', '2027-03-02', 2000, 88, 'charge'), entry('4', '2027-02-20', -50000, 0, 'payout'), entry('3', '2027-02-11', -1000, 0, 'refund'), entry('2', '2027-02-10', 1000, 59, 'charge'), entry('1', '2027-02-09', -900, 1500, 'dispute'), entry('0', '2027-02-09', -200, 0, 'fee'), entry('x', '2027-02-09', 5, 0, 'something_new'), entry('y', '2027-02-09', -5000, 0, 'risk_reserved_funds'), entry('z', '2027-02-08', -700, 41, 'payout')]
  const months = addEntries([], all)
  assert.deepEqual(months, [{ month: '2027-02', currency: 'USD', in: 10, refunds: -10, disputes: -9, fees: -18, other: 0.05 }, { month: '2027-03', currency: 'USD', in: 20, refunds: 0, disputes: 0, fees: -0.88, other: 0 }])
  assert.equal(leftOf(months[1]!), 19.12)
  // In two goes it is the same, and what was there is not changed.
  const first = addEntries([], all.slice(3))
  const copy = structuredClone(first)
  assert.deepEqual(addEntries(first, all.slice(0, 3)), months)
  assert.deepEqual(first, copy)
})

const PRODUCTS: { id: string; name: string; active: boolean; url?: string | null }[] = [{ id: 'prod_tide', name: 'Tidewatch Pro', active: true, url: null }, { id: 'prod_fox', name: 'Fox', active: true, url: 'https://fox.example/buy' }, { id: 'prod_old', name: 'Old', active: false }]
interface Ask { path: string; query: URLSearchParams; method: string; headers: Headers }
/** A small Stripe: lists come in pages and can be walked both ways. */
function stripe(o: { books?: StEntry[]; refuse?: string[]; page?: number; expand?: boolean; account?: unknown } = {}) {
  const asked: Ask[] = []
  const error = (status: number, message: string) => Response.json({ error: { message } }, { status })
  const walk = (list: { id: string }[], q: URLSearchParams) => {
    const n = o.page ?? 100
    const after = q.get('starting_after')
    const before = q.get('ending_before')
    const i = list.findIndex((x) => x.id === (after ?? before))
    if ((after || before) && i < 0) return error(400, `No such object: ${after ?? before}`)
    // Before means newer, and the page is the one right next to it.
    const part = before ? list.slice(Math.max(0, i - n), i) : list.slice(after ? i + 1 : 0).slice(0, n)
    return Response.json({ data: part, has_more: before ? i > n : (after ? i + 1 : 0) + n < list.length })
  }
  const fetch = (async (url: string, init: RequestInit = {}) => {
    const u = new URL(url)
    const path = u.pathname.replace('/v1/', '')
    asked.push({ path, query: u.searchParams, method: init.method ?? 'GET', headers: new Headers(init.headers) })
    if (o.refuse?.includes(path)) return error(403, 'The provided key does not have the required permissions')
    const q = u.searchParams
    switch (path) {
      case 'account': return o.account ? Response.json(o.account) : error(403, 'no')
      case 'subscriptions':
        if (o.expand === false && q.has('expand[0]')) return error(403, 'no coupons')
        return walk([
          { ...sub('s1', 'active', [[price('prod_tide', 900)]]), customer: 'cus_secret', discounts: q.has('expand[0]') ? [{ coupon: { percent_off: 50, duration: 'forever' } }] : ['di_1'] } as StSubscription,
          { ...sub('s2', 'past_due', [[price('prod_tide', 900)]]), customer: { id: 'cus_2', email: 'ana@example.com', name: 'Ana' } } as StSubscription,
          sub('s3', 'active', [[price('prod_gone', 400)]]),
        ], q)
      case 'products': return walk(PRODUCTS, q)
      case 'balance': return Response.json({ available: [{ amount: 11840, currency: 'usd' }, { amount: 0, currency: 'eur' }], pending: [{ amount: 7620, currency: 'usd' }] })
      case 'balance_transactions': return walk((o.books ?? []).filter((e) => e.created >= Number(q.get('created[gte]'))), q)
      case 'payouts': return Response.json({ data: [{ id: 'po_2', amount: 24116, currency: 'usd', arrival_date: at('2027-03-12'), status: 'in_transit', created: at('2027-03-09') }, { id: 'po_1', amount: 100, currency: 'usd', arrival_date: at('2027-03-01'), status: 'paid', created: at('2027-02-27') }] })
      case 'disputes': return Response.json({ data: [{ id: 'dp_1', amount: 900, currency: 'usd', status: 'needs_response', reason: 'product_not_received', evidence_details: { due_by: at('2027-03-12') } }, { id: 'dp_2', amount: 900, currency: 'usd', status: 'won' }] })
      case 'webhook_endpoints': return Response.json({ data: [{ url: 'https://tidewatch.example/api/stripe?token=hush-hush', status: 'disabled' }, { url: 'https://fox.example/hook', status: 'enabled' }, { url: 'https://fox.example/old', status: 'disabled' }] })
      default: return error(404, 'Unrecognized request URL')
    }
  }) as typeof globalThis.fetch
  return { asked, fetch }
}
const BOOKS = [entry('t5', '2027-03-02', 2000, 88, 'charge'), entry('t4', '2027-02-20', -1700, 0, 'payout'), entry('t3', '2027-02-11', -1000, 0, 'refund'), entry('t2', '2027-02-10', 3000, 117, 'charge'), entry('t1', '2026-06-01', 1000, 59, 'charge'), entry('t0', '2025-06-01', 1000, 59, 'charge')]
const read = (s: ReturnType<typeof stripe>, before?: Partial<Live>, now = NOW) => readAccount('stripe', KEY, { now, fetch: s.fetch, before: before as Live | undefined })

test('a Stripe account says what comes in', async () => {
  const s = stripe({ books: BOOKS, account: { settings: { dashboard: { display_name: 'Tides Ltd' } } } })
  const r = await read(s)
  assert.equal(r.account, 'Tides Ltd')
  assert.deepEqual(r.notes, [])
  assert.deepEqual(r.projects.map((p) => [p.id, p.name, p.income?.monthly[0]?.amount, p.income?.paying]), [['account', 'Tides Ltd', undefined, undefined], ['prod_tide', 'Tidewatch Pro', 13.5, 2], ['prod_gone', 'prod_gone', 4, 1], ['prod_fox', 'Fox', undefined, undefined]])
  assert.ok(r.projects.every((p) => p.part))
  assert.deepEqual(r.money, {
    months: [{ month: '2026-06', currency: 'USD', in: 10, refunds: 0, disputes: 0, fees: -0.59, other: 0 }, { month: '2027-02', currency: 'USD', in: 30, refunds: -10, disputes: 0, fees: -1.17, other: 0 }, { month: '2027-03', currency: 'USD', in: 20, refunds: 0, disputes: 0, fees: -0.88, other: 0 }],
    newest: 't5', balance: [{ currency: 'USD', available: 118.4, pending: 76.2 }], payout: { amount: 241.16, currency: 'USD', at: at('2027-03-12') * 1000 },
    disputes: [{ amount: 9, currency: 'USD', due: at('2027-03-12') * 1000, reason: 'product not received' }], hooks: [{ host: 'tidewatch.example', off: true }, { host: 'fox.example' }],
  })
  assert.deepEqual(r.costs.at(-1), { month: '2027-03', currency: 'USD', total: 0.88, items: [{ name: 'Fees', amount: 0.88 }], projects: [] })
  // It only ever reads, asks little, and keeps nothing about a customer.
  assert.ok(s.asked.every((a) => a.method === 'GET' && a.headers.get('authorization') === `Bearer ${KEY}` && a.headers.get('stripe-version')))
  assert.ok(s.asked.length <= 9, `${s.asked.length} requests`)
  const text = JSON.stringify(r)
  for (const word of ['cus_', 'ana@', 'Ana', 'hush', KEY]) assert.ok(!text.includes(word), word)
  assert.deepEqual(mend({ kind: 'live', connectionId: 'c', at: NOW, ...structuredClone(r) }), { kind: 'live', connectionId: 'c', at: NOW, ...JSON.parse(text) })
})

test('only keys that cannot move money are taken, and others are not even sent', async () => {
  const s = stripe()
  const use = (k: string) => readAccount('stripe', k, { now: NOW, fetch: s.fetch })
  await assert.rejects(use(key('sk', 'live')), /move money/)
  await assert.rejects(use(key('sk', 'test')), /move money/)
  await assert.rejects(use(key('rk', 'test')), /test payments/)
  await assert.rejects(use(key('pk', 'live')), /starts with rk_live_/)
  assert.equal(s.asked.length, 0)
  assert.equal(looksRight('stripe', KEY), true)
  assert.equal(looksRight('stripe', key('sk', 'live')), false)
})

test('a later look only reads what is new, and counts nothing twice', async () => {
  const first = await read(stripe({ books: BOOKS }))
  const more = [entry('t7', '2027-03-09', 500, 30, 'charge'), entry('t6', '2027-03-08', 500, 30, 'charge'), ...BOOKS]
  const s = stripe({ books: more, page: 1 })
  const second = await read(s, { money: first.money })
  assert.deepEqual(s.asked.filter((a) => a.path === 'balance_transactions').map((a) => a.query.get('ending_before')), ['t5', 't6'])
  assert.deepEqual(second.money!.months, (await read(stripe({ books: more }))).money!.months)
  assert.equal(second.money!.newest, 't7')
  // Nothing new, and a year later the old months are gone.
  const third = await read(stripe({ books: more }), { money: second.money })
  assert.deepEqual(third.money!.months, second.money!.months)
  const later = await read(stripe({ books: more }), { money: second.money }, Date.parse('2028-02-10T12:00:00Z'))
  assert.deepEqual(later.money!.months.map((m) => m.month), ['2027-03'])
})

test('very many payments are read bit by bit, and a month counts when it is complete', async () => {
  const many = Array.from({ length: 50 }, (_, i) => entry(`m${i}`, `2027-0${3 - Math.floor(i / 20)}-0${1 + (i % 7)}`, 1000, 0, 'charge'))
  const s = stripe({ books: many, page: 1 })
  const first = await read(s)
  assert.equal(s.asked.filter((a) => a.path === 'balance_transactions').length, 20)
  assert.deepEqual([first.money!.oldest, first.money!.since], ['m19', '2027-04'])
  assert.match(first.notes.join(), /bit by bit/)
  const second = await read(stripe({ books: many, page: 1 }), { money: first.money })
  assert.equal(second.money!.since, '2027-03')
  const third = await read(stripe({ books: many, page: 1 }), { money: second.money })
  assert.deepEqual([third.money!.oldest, third.money!.since, third.notes.length], [undefined, undefined, 0])
  assert.deepEqual(third.money!.months.map((m) => [m.month, m.in]), [['2027-01', 100], ['2027-02', 200], ['2027-03', 200]])
})

test('a key for another account starts again', async () => {
  const r = await read(stripe({ books: BOOKS }), { money: { months: [{ month: '2027-02', currency: 'USD', in: 999, refunds: 0, disputes: 0, fees: 0, other: 0 }], newest: 'somebody_else', balance: [], disputes: [], hooks: [] } })
  assert.equal(r.money!.months.find((m) => m.month === '2027-02')!.in, 30)
})

test('a key with fewer permissions shows what it can', async () => {
  const some = await read(stripe({ books: BOOKS, refuse: ['payouts', 'disputes', 'webhook_endpoints', 'products'] }))
  assert.deepEqual(some.notes, ['This key may not read disputes, payouts, products and webhook endpoints, so that is missing here.'])
  assert.equal(some.projects.find((p) => p.id === 'prod_tide')!.income!.paying, 2)
  const noCoupons = await read(stripe({ books: BOOKS, expand: false }))
  assert.match(noCoupons.notes.join(), /discounts could not be read/)
  assert.equal(noCoupons.projects.find((p) => p.id === 'prod_tide')!.income!.monthly[0]!.amount, 18)
  const noBooks = await read(stripe({ refuse: ['balance', 'balance_transactions'] }))
  assert.deepEqual(noBooks.notes, ['This key may not read the balance, so that is missing here.'])
  assert.deepEqual(noBooks.money!.months, [])
  await assert.rejects(read(stripe({ refuse: ['balance', 'balance_transactions', 'subscriptions'] })), /neither subscriptions nor the balance/)
  await assert.rejects(readAccount('stripe', KEY, { now: NOW, fetch: (async () => Response.json({ error: { message: 'Invalid API Key' } }, { status: 401 })) as typeof fetch }))
})

const row = (o: object) => ({ rev: 1, updatedAt: NOW, hasSecret: false, ...o })
async function data(o: { appIds?: string[]; rates?: Record<string, number>; money?: object } = {}): Promise<Data> {
  const r = await read(stripe({ books: BOOKS }))
  const none = { secrets: [], files: [], tasks: [], computers: [], icons: [], unknown: [] }
  return {
    ...none, settings: { kind: 'settings', currency: 'USD', rates: o.rates ?? {} },
    apps: [{ id: 'a1', kind: 'app', name: 'Tidewatch', slug: 'tidewatch', status: 'live' }, { id: 'a2', kind: 'app', name: 'Foxes', slug: 'foxes', status: 'live' }].map(row),
    environments: [row({ id: 'e1', kind: 'environment', appId: 'a1', name: 'Production', type: 'production', url: 'https://www.tidewatch.example' }), row({ id: 'e2', kind: 'environment', appId: 'a2', name: 'Production', type: 'production', url: 'https://fox.example' })],
    services: [row({ id: 's1', kind: 'service', name: 'Stripe', provider: 'stripe', category: 'payments', appIds: o.appIds ?? ['a1', 'a2'] })], domains: [],
    connections: [row({ id: 'c1', kind: 'connection', provider: 'stripe', name: 'Stripe', serviceId: 's1', projects: {} })], live: [row({ id: 'l1', kind: 'live', connectionId: 'c1', at: NOW, ...r, money: { ...r.money, ...o.money } })],
  } as unknown as Data
}

test('products find their app, by address, by name or because it is the only one', async () => {
  const d = await data()
  const r = incomeReport(d, NOW)!
  assert.deepEqual(r.apps.map((x) => [x.app.name, x.income.monthly, x.income.late]), [['Tidewatch', 13.5, 1]])
  assert.deepEqual(r.loose.map((x) => x.id), ['prod_gone'])
  assert.equal(r.monthly, 17.5)
  assert.equal(r.accounts[0]!.last!.in, 30)
  const only = incomeReport(await data({ appIds: ['a2'] }), NOW)!
  assert.deepEqual(only.apps.map((x) => x.app.name), ['Tidewatch', 'Foxes'])
  assert.deepEqual(only.loose, [])
  // Somebody said that it is none of their apps.
  d.connections[0]!.projects = { prod_tide: null }
  assert.equal(appFor(d, d.connections[0]!, { id: 'prod_tide', name: 'Tidewatch Pro' }), undefined)
  assert.equal(incomeReport({ ...d, connections: [], live: [] }, NOW), undefined)
})

test('what cannot wait is said under "needs attention"', async () => {
  const titles = (d: Data, now = NOW) => findIssues(d, now).map((i) => `${i.level}: ${i.title}`)
  const now = titles(await data())
  assert.ok(now.some((t) => /^critical: A customer wants \$9\.00 back, answer by 2027-03-12$/.test(t)), now.join('\n'))
  assert.ok(now.includes('warning: Tidewatch: Stripe no longer tells it about payments'))
  assert.ok(now.includes('info: Tidewatch: 1 customer is late with paying'))
  // One of the two at this address still works.
  assert.ok(!now.some((t) => t.startsWith('warning: Foxes: Stripe')))
  assert.ok(!titles(await data(), NOW + 9 * 86400000).some((t) => t.includes('wants')))
  assert.ok(titles(await data({ money: { payout: { at: NOW, amount: 50, currency: 'USD', failed: true } } })).includes('critical: Stripe could not pay out $50.00'))
})
