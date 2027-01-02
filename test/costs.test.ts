import assert from 'node:assert/strict'
import { test } from 'node:test'
import { appCents, balance, billed, chargedMonth, costs, customers, groupCosts, groupsOf, share, waste, type CostsBy } from '../shared/costs.ts'
import { toData, type Rec } from '../shared/model.ts'
import { portfolioGraph } from '../shared/graph.ts'
import { costReport, forgotten, money, yearAhead } from '../shared/report.ts'

const rec = (o: object) => ({ rev: 1, updatedAt: 0, hasSecret: false, ...o }) as unknown as Rec
const service = (id: string, o: object) => rec({ id, kind: 'service', name: id, provider: id, category: 'other', appIds: [], ...o })
const app = (id: string, o: object = {}) => rec({ id, kind: 'app', name: id, slug: id, status: 'live', ...o })
const usd = (amount: number, interval = 'month', currency = 'USD') => ({ amount, currency, interval })
const sum = (list: { cents: number }[]) => list.reduce((n, x) => n + x.cents, 0)

test('cents are shared out so that nothing gets lost, and whole amounts stay as they are', () => {
  assert.deepEqual(share([33.333333, 33.333333, 33.333333]), [34, 33, 33])
  assert.deepEqual(share([9.99 * 100, 0.1 * 3 * 100]), [999, 30])
  assert.deepEqual(share([116.67, 2000, 116.67]), [117, 2000, 116])
  assert.deepEqual(share([-50.5, 20.25]), [-50, 20])
  assert.deepEqual(share([]), [])
  assert.deepEqual([share([10.5, 10.5], 21), share([10.5, 10.5], 21, 1)], [[11, 10], [10, 11]], 'by turns')
})

test('every way to put the costs together adds up to the same total', () => {
  // Seven apps and odd prices, so that almost nothing divides evenly.
  const apps = Array.from({ length: 7 }, (_, i) => `a${i}`)
  const d = toData([
    ...apps.map((a) => app(a)),
    ...Array.from({ length: 40 }, (_, i) => service(`s${i}`, { category: i % 2 ? 'hosting' : 'ai', account: i % 3 ? 'Me@Home.dev' : i % 2 ? 'me@home.dev' : undefined, cost: usd(3.33 + i * 1.17, ['month', 'year', 'usage'][i % 3]), appIds: apps.slice(0, i % 8) })),
    service('credit', { cost: usd(-4.99), appIds: ['a0', 'a1', 'a2'] }),
    service('once', { cost: usd(25, 'once'), appIds: ['a0'] }),
    service('pounds', { cost: usd(9, 'month', 'GBP'), appIds: ['a0'] }),
    rec({ id: 'd1', kind: 'domain', name: 'a.dev', appIds: ['a0', 'a1', 'a2'], cost: usd(14, 'year') }),
  ])
  for (const per of ['month', 'year'] as const) {
    const c = costs(d, per)
    const r = costReport(d)
    assert.equal(c.total, Math.round((per === 'month' ? r.monthly : r.yearly) * 100), 'the same total as everywhere else')
    assert.equal(sum(c.rows), c.total)
    assert.equal(sum(billed(c)), c.total)
    for (const row of c.rows) assert.equal(sum(row.parts), row.cents, row.name)
    for (const by of ['service', 'app', 'type', 'login'] satisfies CostsBy[]) {
      const groups = groupCosts(d, c, by)
      assert.equal(sum(groups), c.total, by)
      for (const g of groups) assert.equal(sum(g.items), g.cents, `${by} ${g.key}`)
    }
    for (const g of groupCosts(d, c, 'app')) if (g.key) assert.equal(appCents(d, g.key, per), g.cents)
    for (const a of apps) for (const by of ['service', 'type', 'login'] as const) {
      const mine = groupsOf(d, c, by, a)
      assert.equal(sum(mine), appCents(d, a, per), `${a} ${by}`)
      for (const g of mine) assert.equal(sum(g.items), g.cents)
    }
    assert.deepEqual([c.once.map((x) => x.name), c.unknown.map((x) => x.name)], [['once'], ['pounds']])
  }
  for (const n of portfolioGraph(d).nodes) if (n.type === 'app') assert.deepEqual(n.badges, appCents(d, n.id) ? [`${money(appCents(d, n.id) / 100, 'USD')}/mo`] : [], 'the map says the same')
  assert.deepEqual(groupCosts(d, costs(d), 'login').map((g) => g.name.toLowerCase()), ['me@home.dev', ''], 'one login, however it is written, and the rest at the end')
  assert.equal(costs(d).rows.find((x) => x.id === 'd1')!.cost.amount, 14)
  assert.equal(costs(d, 'year').rows.find((x) => x.id === 'd1')!.cents, 1400, 'a yearly price is exact when looking at a year')
})

test('a month of the year ahead is what its parts add up to', () => {
  const d = toData([service('a', { cost: usd(3.333) }), service('b', { cost: usd(7.005, 'usage') }), service('y', { cost: usd(99.99, 'year'), renewsOn: '2027-03-04' }), service('z', { cost: usd(14, 'year'), renewsOn: '2027-03-09' })])
  const { months } = yearAhead(d, Date.parse('2027-01-02T12:00:00'))
  for (const m of months) assert.equal(Math.round(m.total * 100), Math.round(m.recurring * 100) + m.renewals.reduce((n, r) => n + Math.round(r.amount * 100), 0), m.month)
  assert.equal(months[2]!.renewals.length, 2)
})

test('money that may be wasted is counted once, and only when no busy app needs it', () => {
  const now = Date.parse('2027-01-02T12:00:00')
  const long = { copies: [{ computer: 'x', path: '/x', seen: 0, worked: Date.parse('2026-01-01') }] }
  const d = toData([
    app('live'), app('paused', { status: 'paused' }), app('attic', { status: 'archived' }), app('quiet', { status: 'building', ...long }),
    service('none', { cost: usd(5) }), service('gone', { cost: usd(2), appIds: ['deleted'] }),
    service('rest', { cost: usd(7), appIds: ['paused', 'attic'] }), service('half', { cost: usd(9), appIds: ['paused', 'live'] }),
    service('old', { cost: usd(3), appIds: ['quiet'] }), service('credit', { cost: usd(-4) }),
    service('one', { provider: 'vercel', cost: usd(20), appIds: ['live'] }), service('two', { provider: 'vercel', cost: usd(20), appIds: ['live'] }),
  ])
  const w = waste(d, now)
  assert.deepEqual(w.items.map((x) => [x.row.name, x.why]).sort(), [['gone', 'unused'], ['none', 'unused'], ['old', 'forgotten'], ['rest', 'resting']])
  assert.equal(w.total, 1700)
  assert.deepEqual(w.twice.map((x) => [x.provider, x.rows.length]), [['vercel', 2]])
})

test('what was charged is only compared with prices that are saved', () => {
  const now = Date.parse('2027-02-10T12:00:00')
  const connection = (id: string, serviceId?: string) => rec({ id, kind: 'connection', provider: 'vercel', name: id, serviceId })
  const live = (id: string, total: number, currency = 'USD') => rec({ id: `l${id}`, kind: 'live', connectionId: id, account: id, at: 0, projects: [], events: [], alerts: [], costs: [{ month: '2027-01', total, currency, projects: [], items: [] }] })
  const d = toData([service('host', { cost: usd(20) }), connection('a', 'host'), live('a', 26.4), connection('b'), live('b', 3.1), connection('c'), live('c', 9, 'JPY')])
  assert.deepEqual(chargedMonth(d, now), { month: '2027-01', total: 2950, accounts: 2, saved: 2000, compared: 2640, missing: ['JPY'] })
})

test('a note about an app says the same amount as its page', () => {
  const worked = Date.parse('2026-01-01')
  const d = toData([app('old', { status: 'paused', copies: [{ computer: 'x', path: '/x', seen: 0, worked }] }), app('b'), app('c'), service('host', { cost: usd(20), appIds: ['old', 'b', 'c'] })])
  const [x] = forgotten(d, Date.parse('2027-01-02'))
  assert.equal(x!.monthly, appCents(d, 'old') / 100)
})

test('what is left is what comes in minus what goes out, for every app and in all', () => {
  const plan = (id: string, name: string, amount: number, currency = 'USD') => ({ id, name, part: true, income: { monthly: amount ? [{ currency, amount }] : [], paying: 1, late: 0, ending: 0, trials: 0 } })
  const last = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 1, 1)).toISOString().slice(0, 7)
  const money = { months: [{ month: last, currency: 'USD', in: 100, refunds: 0, disputes: 0, fees: -3.21, other: 0 }], balance: [], disputes: [], hooks: [] }
  const vault = (o: object = {}, projects: object[] = []) => toData([
    app('fox', { name: 'Fox' }), app('tide', { name: 'Tide' }), app('quiet', { name: 'Quiet' }),
    service('stripe', { appIds: ['fox', 'tide', 'quiet'], ...o }), service('host', { cost: usd(10), appIds: ['fox', 'tide', 'quiet'] }), service('ai', { cost: usd(100, 'year'), appIds: ['fox'] }), service('idle', { cost: usd(4) }),
    rec({ id: 'c', kind: 'connection', provider: 'stripe', name: 'Stripe', serviceId: 'stripe', projects: {} }),
    rec({ id: 'l', kind: 'live', connectionId: 'c', at: Date.now(), projects, events: [], costs: [], domains: [], alerts: [], notes: [], money }),
  ])
  const d = vault({}, [plan('p1', 'Fox', 33.335), plan('p2', 'Tide', 5), plan('p3', 'Somebody else', 1.005), plan('p4', 'Fox', 7, 'GBP')])
  for (const per of ['month', 'year'] as const) {
    const b = balance(d, per)!
    const all = [...b.apps, b]
    assert.ok(all.every((x) => x.left === x.in - x.out))
    assert.equal(b.in, [...b.apps, ...b.loose].reduce((n, x) => n + x.in, 0))
    assert.equal(b.out, costs(d, per).total)
    assert.equal(b.out, b.apps.reduce((n, x) => n + x.out, 0) + b.others.out)
    assert.deepEqual([b.apps.map((x) => x.app.name), b.others.apps, b.missing], [['Fox', 'Tide'], 1, ['GBP']])
  }
  assert.equal(balance(d)!.in, 3934)
  assert.deepEqual([customers(d)?.paying, customers(d, 'fox')?.paying, customers(d, 'quiet'), customers(toData([app('fox')]))], [4, 2, undefined, undefined])
  assert.equal(balance(d)!.fees, 321)
  assert.equal(balance(vault({ cost: usd(3.21, 'usage') }, [plan('p1', 'Fox', 10)]))!.fees, 0, 'they are a cost like any other')
  assert.equal(balance(vault()), undefined, 'single payments say nothing about next month')
  assert.equal(balance(toData([app('fox')])), undefined)
})
