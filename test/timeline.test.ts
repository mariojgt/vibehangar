import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AuditEntry } from '../shared/api.ts'
import { toData } from '../shared/model.ts'
import { byDay, momentsOf, toolWork } from '../shared/timeline.ts'

const at = { rev: 1, updatedAt: 1, hasSecret: false }
const noon = new Date('2026-05-20T12:00').getTime()
const MIN = 60000
const d = toData([
  { ...at, id: 'a', kind: 'app', name: 'Shop', slug: 'shop', status: 'live' }, { ...at, id: 'b', kind: 'app', name: 'Blog', slug: 'blog', status: 'live' },
  { ...at, id: 'k1', kind: 'secret', appId: 'a', environmentId: 'e', key: 'ONE', order: 1, changedAt: 1 }, { ...at, id: 'k2', kind: 'secret', appId: 'a', environmentId: 'e', key: 'TWO', order: 2, changedAt: 1 }, { ...at, id: 'k3', kind: 'secret', appId: 'b', environmentId: 'f', key: 'THREE', order: 1, changedAt: 1 },
  { ...at, id: 's', kind: 'service', name: 'Stripe', provider: 'stripe', category: 'payments', appIds: ['a', 'b'], cost: null },
  { ...at, id: 'c', kind: 'connection', provider: 'vercel', label: 'Vercel', projects: { p: 'a' }, ignored: [] },
  { ...at, id: 'live:c', kind: 'live', connectionId: 'c', at: noon, projects: [{ id: 'p', name: 'shop' }], events: [{ type: 'deploy', state: 'ok', at: noon - 90 * MIN, projectId: 'p', title: 'Sell more' }], alerts: [], costs: [], domains: [], notes: [] },
] as never)
const find = (id: string) => [...d.apps, ...d.secrets, ...d.services].find((x) => x.id === id)
let id = 1000
/** Minutes before noon, the newest first, as the server gives them. */
const entry = (ago: number, actor: string, action: string, ids: string[] = [], more: Partial<AuditEntry> = {}): AuditEntry => ({ id: id--, at: noon - ago * MIN, actor, action, recordIds: ids, ...more })
const short = (log: AuditEntry[], o?: Parameters<typeof momentsOf>[3]) => momentsOf(d, log, find, o).map((m) => [m.event ? m.event.title : `${m.actor} ${m.action}`, m.app?.name, m.recordIds.join(), m.items, m.total])

test('the same done again and again is one moment', () => {
  const log = [entry(0, 'You', 'record.updated', ['k1']), entry(10, 'You', 'record.updated', ['k2']), entry(35, 'You', 'record.updated', ['k1']), entry(80, 'You', 'record.updated', ['k1'])]
  assert.deepEqual(short(log), [['You record.updated', 'Shop', 'k1,k2', 2, 3], ['You record.updated', 'Shop', 'k1', 1, 1]])
  const [first] = momentsOf(d, log, find)
  assert.deepEqual([first!.at, first!.from], [noon, noon - 35 * MIN])
})

test('another actor, another app, another day and a sign-in each stay apart', () => {
  assert.equal(momentsOf(d, [entry(0, 'You', 'secret.read', ['k1']), entry(1, 'Cursor', 'secret.read', ['k1']), entry(2, 'Cursor', 'secret.read', ['k3']), entry(3, 'Cursor', 'record.updated', ['k3'])], find).length, 4)
  assert.equal(momentsOf(d, [entry(0, 'You', 'login'), entry(1, 'You', 'login')], find).length, 2)
  const midnight = [entry(12 * 60 - 5, 'You', 'record.updated', ['k1']), entry(12 * 60 + 5, 'You', 'record.updated', ['k1'])]
  assert.deepEqual(byDay(momentsOf(d, midnight, find)).map((x) => [x.day, x.moments.length]), [['2026-05-20', 1], ['2026-05-19', 1]])
})

test('what belongs to no app or to several says so, and a long list keeps its number', () => {
  assert.deepEqual(short([entry(0, 'You', 'record.updated', ['s'])]), [['You record.updated', undefined, 's', 1, 1]])
  assert.deepEqual(short([entry(0, 'You', 'record.created', ['k1', 'k3'])]), [['You record.created', undefined, 'k1,k3', 2, 2]])
  assert.deepEqual(short([entry(0, 'You', 'record.created', ['k1', 'k2'], { total: 40 }), entry(5, 'You', 'record.created', ['k2'])]), [['You record.created', 'Shop', 'k1,k2', 40, 41]])
  assert.deepEqual(short([entry(0, 'You', 'record.deleted', ['gone'])]), [['You record.deleted', undefined, 'gone', 1, 1]])
})

test('releases take their place between the rest, and one app shows only its own', () => {
  const log = [entry(0, 'You', 'login'), entry(5, 'Cursor', 'secret.read', ['k1', 'k3']), entry(200, 'You', 'record.updated', ['s'])]
  assert.deepEqual(short(log, { releases: true }).map((x) => x[0]), ['You login', 'Cursor secret.read', 'Sell more', 'You record.updated'])
  assert.deepEqual(short(log, { releases: true, since: noon - 60 * MIN }).map((x) => x[0]), ['You login', 'Cursor secret.read', 'You record.updated'])
  assert.deepEqual(short(log, { releases: true, only: 'b' }), [['Cursor secret.read', 'Blog', 'k3', 1, 1], ['You record.updated', undefined, 's', 1, 1]])
  assert.deepEqual(short(log, { releases: true, only: 'a' }).map((x) => x[0]), ['Cursor secret.read', 'Sell more', 'You record.updated'])
})

test('what AI tools did is counted for each of them, without the owner', () => {
  const count = (actor: string, action: string, n: number, back = 0) => ({ at: noon - back * 86400000, actor, action, n })
  const counts = [count('You', 'record.updated', 90), count('Unknown', 'login.failed', 3), count('Cursor', 'secret.read', 2, 1), count('Cursor', 'login', 1), count('Claude Code', 'record.created', 5, 3), count('Claude Code', 'file.read', 1, 2), count('Claude Code', 'record.updated', 50, 40)]
  assert.deepEqual(toolWork(counts, noon - 30 * 86400000), [{ name: 'Claude Code', changes: 5, reads: 1, last: noon - 2 * 86400000 }, { name: 'Cursor', changes: 0, reads: 2, last: noon - 86400000 }])
})
