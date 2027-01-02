import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { budgetState, budgetStates } from '../shared/budgets.ts'
import { aiCosts, priceChanges } from '../shared/costs.ts'
import { DEFAULT_SETTINGS, toData, type Budget, type Rec } from '../shared/model.ts'
import { overview } from '../shared/overview.ts'
import { findIssues } from '../shared/report.ts'

const now = new Date(2027, 2, 10, 12).getTime()
const rec = (o: object) => ({ rev: 1, updatedAt: 0, hasSecret: false, ...o }) as unknown as Rec
const app = (id: string) => rec({ id, kind: 'app', name: id.toUpperCase(), slug: id, status: 'live', repos: [{ url: 'x' }] })
const service = (id: string, category: string, amount: number | null, appIds: string[], o: object = {}) => rec({ id, kind: 'service', name: id, provider: id, category, appIds, cost: amount === null ? null : { amount, currency: 'USD', interval: 'month' }, ...o })
const costs = (...m: [string, number, object[]?][]) => m.map(([month, total, items = []]) => ({ month, currency: 'USD', total, items, projects: [] }))
const account = (id: string, serviceId: string | undefined, list: object[], provider = 'aws') => [rec({ id, kind: 'connection', provider, name: id, serviceId, projects: {} }), rec({ id: `${id}-live`, kind: 'live', connectionId: id, at: now, account: '', notes: [], projects: [], events: [], costs: list, domains: [], alerts: [] })]
const limit = (of: string, n: number, key?: string, currency = 'USD'): Budget => ({ id: `${of}-${key ?? ''}`, of, key, limit: n, currency })
const vault = (budgets: Budget[], more: Rec[] = []) => toData([app('a'), app('b'), service('openai', 'ai', 30, ['a', 'b']), service('vercel', 'hosting', 20, ['a']), ...more, rec({ id: 'settings', ...DEFAULT_SETTINGS, rates: { EUR: 1.1 }, budgets })])

test('a budget is compared with everything, one app, one type or one service', () => {
  const d = vault([limit('all', 60), limit('app', 35, 'a'), limit('app', 16, 'b'), limit('type', 29.99, 'ai'), limit('service', 50, 'vercel'), limit('all', 50, undefined, 'EUR')])
  assert.deepEqual(budgetStates(d, now).map((b) => [b.name, b.planned, b.limit, b.state]), [['', 5000, 6000, 'ok'], ['A', 3500, 3500, 'close'], ['B', 1500, 1600, 'close'], ['AI', 3000, 2999, 'over'], ['vercel', 2000, 5000, 'ok'], ['', 5000, 5500, 'close']])
  for (const gone of [limit('app', 5, 'deleted'), limit('service', 5, 'deleted'), limit('type', 5, 'weather'), limit('weekday', 5, 'mon'), limit('all', 0), limit('all', -4), limit('all', 5, undefined, 'JPY')]) assert.equal(budgetState(d, gone, now), undefined, JSON.stringify(gone))
})

test('what was charged this month counts as soon as it is more than the saved price', () => {
  const aws = (thisMonth: number, price: number | null = 10) => [service('aws', 'hosting', price, ['a', 'b']), ...account('c', 'aws', costs(['2027-02', 12], ['2027-03', thisMonth]))]
  const at = (b: Budget, more: Rec[]) => { const s = budgetState(vault([b], more), b, now)!; return [s.planned, s.extra, s.state] }
  assert.deepEqual(at(limit('service', 15, 'aws'), aws(4)), [1000, 0, 'ok'], 'the month is not over yet')
  assert.deepEqual(at(limit('service', 15, 'aws'), aws(25)), [1000, 1500, 'over'])
  assert.deepEqual(at(limit('app', 40, 'a'), aws(25)), [4000, 750, 'over'], 'an app pays its part of it')
  assert.deepEqual(at(limit('type', 100, 'hosting'), aws(25)), [3000, 1500, 'ok'])
  assert.deepEqual(at(limit('type', 100, 'ai'), aws(25)), [3000, 0, 'ok'])
  assert.deepEqual(at(limit('all', 70), aws(25)), [6000, 1500, 'over'])
  assert.deepEqual(at(limit('app', 40, 'b'), aws(25, null)), [1500, 1250, 'ok'], 'also without a saved price')
  // Two accounts of one service, and one that belongs to none.
  assert.deepEqual(at(limit('service', 15, 'aws'), [...aws(6), ...account('c2', 'aws', costs(['2027-03', 7])), ...account('c3', undefined, costs(['2027-03', 99]))]), [1000, 300, 'ok'])
  assert.deepEqual(at(limit('all', 500), [...aws(6), ...account('c3', undefined, costs(['2027-03', 99]))]), [6000, 9900, 'ok'])
})

test('a budget that is over is something to look at, and one that is close is a note', () => {
  const d = vault([limit('all', 40), limit('app', 36, 'a'), limit('type', 100, 'ai')])
  const mine = findIssues(d, now).filter((i) => i.title.includes('budget'))
  assert.deepEqual(mine.map((i) => [i.level, i.area, i.title, i.detail, i.appId]), [
    ['warning', 'costs', 'You pay $10 a month more than your budget', '$50 of $40 a month.', undefined],
    ['info', 'costs', 'A is close to its budget', '$35 of $36 a month.', 'a'],
  ])
  assert.deepEqual(overview(d, now, now).lamps.find((l) => l.area === 'costs'), { area: 'costs', light: 'look', n: 1, text: '1 to look at' })
  const more = vault([limit('service', 15, 'aws')], [service('aws', 'hosting', 10, ['a']), ...account('c', 'aws', costs(['2027-03', 25.5]))])
  assert.equal(findIssues(more, now).find((i) => i.title.includes('budget'))!.detail, '$25.50 of $15 a month. $15.50 of it was charged this month on top of the saved prices.')
})

test('a note on the dashboard that holds a key is urgent', () => {
  const at = (text: string) => findIssues(toData([app('a'), rec({ id: 'settings', ...DEFAULT_SETTINGS, dashboard: [{ id: 'n', type: 'note', size: 'small', text }] })]), now).filter((i) => i.title.startsWith('A note on the dashboard'))
  assert.equal(at('Ask about the invoice').length, 0)
  assert.equal(at(`use ${['sk', 'live', createHash('sha256').update('a note').digest('hex').slice(0, 24)].join('_')}`)[0]?.level, 'critical')
})

test('price changes compare the last two complete months, and say what moved most', () => {
  const d = vault([], [
    service('aws', 'hosting', 10, ['a']),
    ...account('big', 'aws', costs(['2027-01', 10, [{ name: 'S3', amount: 4 }, { name: 'Lambda', amount: 6 }]], ['2027-02', 22, [{ name: 'S3', amount: 3 }, { name: 'Lambda', amount: 19 }]], ['2027-03', 90])),
    ...account('less', undefined, costs(['2027-01', 8], ['2027-02', 5]), 'vercel'), ...account('same', undefined, costs(['2027-01', 8], ['2027-02', 8])),
    ...account('gap', undefined, costs(['2026-11', 8], ['2027-02', 80])), ...account('young', undefined, costs(['2027-02', 5])), ...account('old', undefined, costs(['2026-08', 5], ['2026-09', 9])),
  ])
  assert.deepEqual(priceChanges(d, now).map((x) => [x.name, x.month, x.before, x.last, x.why]), [['aws', '2027-02', 10, 22, { name: 'Lambda', by: 13 }], ['less', '2027-02', 8, 5, undefined]])
})

test('what AI costs is put together from all AI accounts, by month and by model', () => {
  const item = (name: string, amount: number) => ({ name, amount })
  const openai = account('o', undefined, costs(['2026-09', 99], ['2027-01', 4], ['2027-02', 10, [item('big', 7), item('small', 3)]], ['2027-03', 2, [item('small', 2)]]), 'openai')
  const claude = account('c', undefined, costs(['2027-02', 5.5, [item('big', 5.5), item('unused', 0)]]), 'anthropic')
  const second = account('o2', undefined, costs(['2027-02', 1, [item('big', 1)]]), 'openai')
  const d = vault([], [...openai, ...claude, ...second, ...account('aws', undefined, costs(['2027-02', 400, [item('S3', 400)]]))])
  const ai = aiCosts(d, now)!
  assert.deepEqual(ai.months.map((m) => [m.month, m.cents]), [['2026-10', 0], ['2026-11', 0], ['2026-12', 0], ['2027-01', 400], ['2027-02', 1650], ['2027-03', 200]])
  assert.deepEqual([ai.month, ai.cents, ai.unknown], ['2027-02', 1650, []], 'the last month that is complete')
  assert.deepEqual(ai.models.map((m) => [m.provider, m.name, m.cents]), [['openai', 'big', 800], ['anthropic', 'big', 550], ['openai', 'small', 300]], 'the same name at two companies is not the same model')
  const first = aiCosts(vault([], account('o', undefined, costs(['2027-03', 2, [item('small', 2)]]), 'openai')), now)!
  assert.deepEqual([first.month, first.models.length], ['2027-03', 1], 'the running month as long as there is no other')
  const yen = aiCosts(vault([], account('o', undefined, [{ month: '2027-02', currency: 'JPY', total: 900, items: [item('big', 900)], projects: [] }], 'openai')), now)!
  assert.deepEqual([yen.cents, yen.models, yen.unknown], [0, [], ['JPY']])
  assert.equal(aiCosts(vault([]), now), undefined)
  assert.equal(aiCosts(vault([], account('o', undefined, [], 'openai')), now), undefined)
})
