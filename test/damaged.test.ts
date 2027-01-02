import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Revision } from '../shared/api.ts'
import { createToken, createVault, unlock, unlockWithRecovery } from '../shared/auth.ts'
import { Box } from '../shared/crypto.ts'
import { mend } from '../shared/mend.ts'
import type { Entity } from '../shared/model.ts'
import { changeLocks } from '../shared/rekey.ts'
import { Vault } from '../shared/vault.ts'
import { startServer } from './helpers.ts'

const key = (name: string) => ({ kind: 'secret', appId: 'a', environmentId: 'e', key: name, order: 1, changedAt: 1 }) as const
const NOISE = `v1.${'A'.repeat(60)}`

test('a program that saves nonsense cannot keep the owner out, and one click repairs it', async () => {
  const s = await startServer()
  try {
    const { vault, recoveryKey } = await createVault(s.url, 'test-code', 'pw')
    await vault.create({ kind: 'app', name: 'Shop', slug: 'shop', status: 'live' })
    const id = await vault.create(key('STRIPE'), 'the good value')
    const ai = await Vault.fromToken(s.url, await createToken(vault, 'Planner', { write: true, secrets: 'use' }, null))
    const send = (ops: object[]) => ai.api.json('POST', '/batch', { ops })
    const box = new Box(ai.keys.meta)
    const sealed = async (to: string, x: unknown) => ({ op: 'put', id: to, baseRev: 0, meta: await box.seal(typeof x === 'string' ? x : JSON.stringify(x), `meta/${to}`) })
    await send([
      { op: 'put', id: 'noise', baseRev: 0, meta: NOISE }, { op: 'put', id, baseRev: 1, meta: NOISE, secret: NOISE },
      await sealed('nojson', 'not json'), await sealed('null', 'null'), await sealed('bare', { kind: 'app' }), await sealed('odd', { kind: 'service', name: 7, appIds: 'all', cost: { amount: 'free' }, notes: { a: 1 } }),
      await sealed('later', { kind: 'hologram', x: 1 }), await sealed('newer', { kind: 'connection', provider: 'somewhere-new', name: 'N', projects: {} }),
    ])

    for (const v of [await unlock(s.url, 'pw'), await unlockWithRecovery(s.url, recoveryKey), (await vault.sync(), vault), (await ai.sync(), ai)]) {
      assert.deepEqual(v.data.apps.map((a) => a.name), ['Shop', 'Without a name'])
      assert.deepEqual(v.data.services.map((x) => [x.name, x.appIds, x.cost, x.notes]), [['Without a name', [], undefined, undefined]])
      assert.deepEqual([...v.unreadable.keys()].sort(), [id, 'nojson', 'noise', 'null'].sort())
      assert.deepEqual(v.data.connections, [])
    }

    // New encryption keys take the damaged ones along instead of giving up.
    await changeLocks(vault, 'pw')
    assert.equal(vault.unreadable.size, 4)
    assert.deepEqual(await vault.repair(), { restored: 1, removed: 3 })
    assert.equal(vault.unreadable.size, 0)
    assert.equal((await vault.readSecrets([id])).get(id), 'the good value')
    assert.deepEqual(await vault.repair(), { restored: 0, removed: 0 })
    assert.equal((await vault.api.json<Revision[]>('GET', '/revisions')).length, 3)
    await changeLocks(vault, 'pw')
    assert.equal((await unlock(s.url, 'pw')).unreadable.size, 0)

    // A damaged value says which one it is.
    await vault.api.json('POST', '/batch', { ops: [{ op: 'put', id, baseRev: vault.get(id)!.rev, meta: await new Box(vault.keys.meta).seal(JSON.stringify(key('STRIPE')), `meta/${id}`), secret: NOISE }] })
    await assert.rejects(vault.readSecrets([id]), /The value of STRIPE is damaged/)
  } finally {
    await s.stop()
  }
})

test('checking an item changes nothing that fits, and keeps what only a newer version knows', () => {
  const at = Date.now()
  const good: Entity[] = [
    { kind: 'app', name: 'A', slug: 'a', status: 'live', color: '#123', stack: ['Next.js'], repos: [{ url: 'x', label: 'y' }], links: [{ label: 'l', url: 'u' }], layout: { a: { x: 1, y: 2 } }, connections: [{ from: 'a', to: 'b' }], phones: { ios: { id: 'x', build: '1' } }, notNeeded: ['n'],
      needs: { at, tools: [{ id: 'node', name: 'Node', version: '22', from: 'f' }], local: [{ name: 'pg', from: 'f' }], keys: [{ key: 'K', from: 'f', or: ['L'] }], optional: ['O'], commands: [{ name: 'dev', run: 'r' }], files: [{ path: 'p', purpose: 'q' }], phones: {}, tags: [{ provider: 'google-analytics', id: 'G-1A2B3C4D5E', from: 'f' }, { provider: 'meta', from: 'f' }] } },
    { kind: 'environment', appId: 'a', name: 'Production', type: 'production', url: 'u', envFile: '.env' },
    { kind: 'service', name: 'S', provider: 'stripe', category: 'payments', appIds: ['a'], cost: { amount: 1, currency: 'EUR', interval: 'month' }, renewsOn: '2027-01-01' },
    { kind: 'service', name: 'S', provider: '', category: 'other', appIds: [], cost: null },
    { kind: 'domain', name: 'a.com', appIds: [], autoRenew: false, cost: null },
    { ...key('K'), fp: 'x', note: '' },
    { kind: 'file', appId: 'a', name: 'f', size: 3, path: 'p' },
    { kind: 'task', appId: 'a', title: 't', done: false, priority: 'high', createdAt: at },
    { kind: 'settings', currency: 'EUR', rates: { USD: 1.1 }, lastBackupAt: at, dashboard: [{ id: 'w', type: 'costs', size: 'wide', app: 'a', by: 'type' }, { id: 'n', type: 'note', size: 'small', text: 't' }], budgets: [{ id: 'b', of: 'app', key: 'a', limit: 20, currency: 'EUR' }] },
    { kind: 'connection', provider: 'github', name: 'G', projects: { a: null, b: 'x' } },
    { kind: 'live', connectionId: 'c', at, account: 'me', notes: ['n'], domains: [{ name: 'd', autoRenew: true }],
      projects: [{ id: '1', name: 'p', private: true, domains: ['d'], deploy: { state: 'ok', at }, alerts: { critical: 0, high: 1, medium: 0, low: 0 }, errors: { open: 1, events: 2, users: 3 } }],
      events: [{ type: 'push', at, projectId: '1', title: 't' }], costs: [{ month: '2026-12', currency: 'USD', total: 1, items: [{ name: 'x', amount: 1 }], projects: [{ id: '1', amount: 1 }] }],
      alerts: [{ projectId: '1', level: 'high', package: 'p', ecosystem: 'npm', title: 't', url: 'u', at }] },
  ]
  for (const x of good) assert.deepEqual(mend(structuredClone(x)), x)
  assert.deepEqual(mend({ kind: 'task', appId: 'a', title: 't', done: false, createdAt: 1, colour: 'new' }), { kind: 'task', appId: 'a', title: 't', done: false, createdAt: 1, colour: 'new' })
  // One odd entry in a list goes, the others stay.
  assert.deepEqual((mend({ kind: 'app', name: 'A', slug: 'a', status: 'live', links: [{ url: 'u', label: 'l' }, { label: 'x' }, 5] }) as { links: object[] }).links, [{ url: 'u', label: 'l' }])
  for (const x of [null, 1, 'x', [], {}, { kind: 5 }, { kind: {} }]) assert.throws(() => mend(x), /not an item/)
  assert.equal(mend({ kind: 'constructor' }).kind as string, 'constructor')
})
