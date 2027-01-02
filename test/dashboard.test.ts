import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AuditCount, AuditEntry } from '../shared/api.ts'
import { createToken, createVault } from '../shared/auth.ts'
import { toData, type Rec } from '../shared/model.ts'
import { checklist, datesBetween, moneyFlow, renewals } from '../shared/report.ts'
import { Vault } from '../shared/vault.ts'
import { startServer } from './helpers.ts'

const rec = (o: object) => ({ rev: 1, updatedAt: 0, hasSecret: false, ...o }) as unknown as Rec
const service = (id: string, o: object) => rec({ id, kind: 'service', name: id, provider: id, category: 'other', appIds: [], ...o })
const app = (id: string, o: object = {}) => rec({ id, kind: 'app', name: id, slug: id, status: 'live', ...o })
const usd = (amount: number, interval = 'month') => ({ amount, currency: 'USD', interval })

test('dates repeat as often as they are billed, and short months are handled', () => {
  const d = toData([
    service('monthly', { cost: usd(5), renewsOn: '2026-01-31' }),
    service('yearly', { cost: usd(99, 'year'), renewsOn: '2025-02-10' }),
    service('once', { cost: usd(25, 'once'), renewsOn: '2027-02-12' }),
    service('old-once', { cost: usd(25, 'once'), renewsOn: '2026-02-12' }),
    service('undated', { cost: usd(3) }),
    rec({ id: 'd', kind: 'domain', name: 'a.dev', appIds: [], expiresOn: '2027-02-28' }),
    rec({ id: 't', kind: 'task', appId: 'a', title: 'Ship', done: false, due: '2027-02-01', createdAt: 0 }),
    rec({ id: 't2', kind: 'task', appId: 'a', title: 'Shipped', done: true, due: '2027-02-02', createdAt: 0 }),
  ])
  const list = datesBetween(d, '2027-02-01', '2027-02-28', [{ name: 'Claude', expiresAt: Date.parse('2027-02-20T10:00:00Z') }, { name: 'Forever', expiresAt: null }])
  assert.deepEqual(list.map((e) => `${e.date} ${e.type} ${e.title}`), ['2027-02-01 task Ship', '2027-02-10 payment yearly', '2027-02-12 payment once', '2027-02-20 access Claude', '2027-02-28 domain a.dev', '2027-02-28 payment monthly'])
  assert.equal(list.find((e) => e.type === 'domain')!.urgent, true)
  assert.deepEqual(datesBetween(d, '2027-12-15', '2028-01-31').map((e) => e.date), ['2027-12-31', '2028-01-31'])
})

test('a service whose date has passed renews again', () => {
  const d = toData([service('monthly', { cost: usd(5), renewsOn: '2026-01-31' }), service('yearly', { cost: usd(99, 'year'), renewsOn: '2025-02-10' }), service('once', { cost: usd(25, 'once'), renewsOn: '2026-02-12' })])
  assert.deepEqual(renewals(d, 90, Date.parse('2027-02-01T12:00:00')).map((r) => [r.name, r.date, r.days]), [['yearly', '2027-02-10', 9], ['monthly', '2027-02-28', 27]])
})

test('the money flow adds up on both sides', () => {
  const d = toData([
    app('a'), app('b'),
    ...Array.from({ length: 12 }, (_, i) => service(`s${i}`, { cost: usd(i + 1), appIds: i % 3 ? ['a', 'b'] : i ? ['a'] : ['gone'] })),
    rec({ id: 'd1', kind: 'domain', name: 'a.dev', appIds: ['a'], cost: usd(12, 'year') }),
    rec({ id: 'd2', kind: 'domain', name: 'b.dev', appIds: ['b'], cost: usd(24, 'year') }),
  ])
  const f = moneyFlow(d, 5)
  const sum = (list: { value: number }[]) => Math.round(list.reduce((n, x) => n + x.value, 0) * 100) / 100
  assert.deepEqual([sum(f.from), sum(f.to), sum(f.links), Math.round(f.total * 100) / 100], [81, 81, 81, 81])
  assert.deepEqual(f.from.map((x) => x.name), ['s11', 's10', 's9', 's8', 'Domains', 'Other services'])
  for (const side of ['from', 'to'] as const) for (const x of f[side]) assert.ok(Math.abs(sum(f.links.filter((l) => l[side] === x.id)) - x.value) < 0.02, x.name)
  assert.equal(f.to.at(-1)!.name, 'No app')
})

test('with many apps the small ones are put together, and nothing gets lost', () => {
  const apps = Array.from({ length: 20 }, (_, i) => `a${i}`)
  const d = toData([...apps.map((a) => app(a)), service('shared', { cost: usd(10), appIds: apps }), service('big', { cost: usd(30.01), appIds: ['a3', 'a4', 'a5'] }), service('lost', { cost: usd(1) })])
  const f = moneyFlow(d, 9, 4)
  assert.deepEqual(f.to.map((x) => x.name), ['a3', 'a4', 'a5', '17 other apps', 'No app'])
  const cents = (list: { value: number }[]) => list.reduce((n, x) => n + Math.round(x.value * 100), 0)
  assert.deepEqual([cents(f.from), cents(f.to), cents(f.links), f.total], [4101, 4101, 4101, 41.01])
})

test('a credit does not break the money flow', () => {
  // More was given back than app a costs, so a has no money going to it, and b has.
  const d = toData([app('a'), app('b'), service('host', { cost: usd(20), appIds: ['a', 'b'] }), service('refund', { cost: usd(-90), appIds: ['a'] }), service('free', { cost: usd(0), appIds: ['a'] })])
  const f = moneyFlow(d)
  assert.deepEqual([f.total, f.from.map((x) => x.id), f.to.map((x) => [x.id, x.value])], [20, ['host'], [['a', 10], ['b', 10]]])
  for (const l of f.links) assert.ok(f.from.some((x) => x.id === l.from) && f.to.some((x) => x.id === l.to))
  assert.deepEqual(moneyFlow(toData([app('a'), service('refund', { cost: usd(-90), appIds: ['a'] })])), { total: 0, from: [], to: [], links: [] })
})

test('the checklist says what is written down, missing or wrong', () => {
  const now = Date.parse('2027-01-01')
  const env = (id: string, type: string, o = {}) => rec({ id, kind: 'environment', appId: 'a', name: type, type, ...o })
  const key = (environmentId: string, k: string) => rec({ id: environmentId + k, kind: 'secret', appId: 'a', environmentId, key: k, order: 0, changedAt: 0 })
  const [a, b] = checklist(toData([
    app('a', { repos: [{ url: 'https://github.com/me/a' }], setup: 'x' }), app('b'), app('idea', { status: 'idea' }), app('old', { status: 'archived' }),
    env('p', 'production', { url: 'https://a.dev' }), env('l', 'local'), key('p', 'ONE'), key('l', 'ONE'), key('l', 'TWO'),
    rec({ id: 'd', kind: 'domain', name: 'a.dev', appIds: ['a'], expiresOn: '2027-01-20' }),
    service('s', { appIds: ['a'] }),
  ]), now)
  assert.deepEqual(Object.values(a!.checks).map((c) => c.state), ['done', 'done', 'problem', 'problem', 'done', 'problem'])
  assert.equal(a!.checks.keys.text, '1 key is missing in production')
  assert.deepEqual([a!.done, b!.done, b!.checks.code.state], [3, 0, 'missing'])
})

test('the log can be read page by page and counted over time, by the owner only', async () => {
  const s = await startServer()
  try {
    const { vault } = await createVault(s.url, 'test-code', 'pw')
    await vault.commit([1, 2, 3].map((n) => ({ put: { kind: 'app', name: `A${n}`, slug: `a${n}`, status: 'live' } }) as const))
    for (let i = 0; i < 210; i++) await s.db.run("INSERT INTO audit (at, actor, action, record_ids) VALUES (?, 'Old', 'login', '[]')", 1000)
    const first = await vault.api.json<AuditEntry[]>('GET', '/audit')
    const rest = await vault.api.json<AuditEntry[]>('GET', `/audit?before=${first.at(-1)!.id}`)
    assert.deepEqual([first.length, rest.length], [200, 12])
    assert.equal(rest.at(-1)!.action, 'vault.created')
    const counts = await vault.api.json<AuditCount[]>('GET', `/audit/counts?since=${Date.now() - 86400000}`)
    assert.deepEqual(counts.map((c) => [c.actor, c.action, c.n]).sort(), [['You', 'record.created', 3], ['You', 'vault.created', 1]])
    assert.ok(counts.every((c) => c.at % 900000 === 0))
    const agent = await Vault.fromToken(s.url, await createToken(vault, 'agent', { write: true, secrets: 'use' }, null))
    await assert.rejects(agent.api.json('GET', '/audit/counts'), { status: 403 })
  } finally {
    await s.stop()
  }
})
