import assert from 'node:assert/strict'
import { test } from 'node:test'
import { toData, type Rec } from '../shared/model.ts'
import { AREAS, firstSteps, overview, type Overview } from '../shared/overview.ts'

// Noon here, wherever that is.
const NOW = new Date(2027, 2, 10, 12).getTime()
const rec = (o: object) => ({ rev: 1, updatedAt: 0, changedAt: NOW, hasSecret: false, ...o }) as unknown as Rec
const app = (id: string, o: object = {}) => rec({ id, kind: 'app', name: id, slug: id, status: 'live', repos: [{ url: 'https://example.com/x' }], ...o })
const domain = (id: string, o: object = {}) => rec({ id, kind: 'domain', name: id, appIds: [], ...o })
const lamp = (o: Overview, area: string) => o.lamps.find((l) => l.area === area)!

test('nothing known is not the same as all is well', () => {
  const o = overview(toData([app('shop')]), undefined, NOW)
  assert.deepEqual(o.lamps.map((l) => [l.area, l.light]), Object.keys(AREAS).map((a) => [a, 'off']))
  assert.deepEqual([o.urgent, o.look, o.apps[0]!.light], [0, 0, 'good'])
  assert.equal(lamp(o, 'releases').text, 'No account connected')
  assert.equal(lamp(overview(toData([app('shop')]), null, NOW), 'backup').text, 'Not made yet')
})

test('each part says what is wrong, and the apps that need somebody come first', () => {
  const d = toData([
    app('Calm'), app('Shop'), app('Blog'), app('Attic', { status: 'archived' }),
    domain('shop.dev', { appIds: ['Shop'], expiresOn: '2027-03-12' }),
    domain('blog.dev', { appIds: ['Blog'], expiresOn: '2027-04-10' }),
    domain('calm.dev', { appIds: ['Calm'], expiresOn: '2027-08-10', autoRenew: true }),
    rec({ id: 's', kind: 'service', name: 'Host', provider: 'x', category: 'hosting', appIds: ['Shop'], cost: { amount: 20, currency: 'USD', interval: 'month' } }),
  ])
  const o = overview(d, NOW - 86400000, NOW)
  assert.deepEqual(lamp(o, 'domains'), { area: 'domains', light: 'urgent', n: 2, text: '1 urgent, 1 more' })
  assert.deepEqual(lamp(o, 'costs'), { area: 'costs', light: 'good', n: 0, text: '$20 a month' })
  assert.deepEqual([lamp(o, 'backup').light, o.urgent, o.look], ['good', 1, 1])
  assert.deepEqual(o.apps.map((a) => [a.app.name, a.light]), [['Shop', 'urgent'], ['Blog', 'look'], ['Calm', 'good']])
  assert.equal(o.apps[0]!.text, 'shop.dev expires in 2 days')
})

test('a missing backup comes right after what cannot wait', () => {
  const keys = Array.from({ length: 3 }, (_, i) => rec({ id: `k${i}`, kind: 'secret', key: `K${i}`, appId: 'Shop', environmentId: 'e' }))
  const o = overview(toData([app('Shop'), domain('shop.dev', { expiresOn: '2027-03-12' }), domain('b.dev', { expiresOn: '2027-04-10' }), ...keys]), null, NOW)
  assert.deepEqual(o.issues.slice(0, 3).map((i) => i.area), ['domains', 'backup', 'domains'])
  assert.equal(lamp(o, 'backup').light, 'look')
})

test('the first steps are ticked off by what is in the vault', () => {
  const done = (d: Rec[], o = { ai: false, backup: false }) => firstSteps(toData(d), o).filter((s) => s.done).map((s) => s.id)
  assert.deepEqual(done([]), [])
  assert.deepEqual(done([app('Shop'), rec({ id: 's', kind: 'service', name: 'Host', provider: 'x', category: 'hosting', appIds: ['Shop'], cost: { amount: 20, currency: 'USD', interval: 'month' } })], { ai: true, backup: false }), ['apps', 'costs', 'ai'])
})
