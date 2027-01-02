import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AuditCount, AuditEntry, Revision } from '../shared/api.ts'
import { createToken, createVault } from '../shared/auth.ts'
import type { App, Secret } from '../shared/model.ts'
import { Vault } from '../shared/vault.ts'
import { skipOnCloud, startServer } from './helpers.ts'

const secret = (key: string) => ({ kind: 'secret', appId: 'a', environmentId: 'e', key, order: 0, changedAt: 1 }) as Secret
const MB = 1024 * 1024

test('a token that reads in a loop cannot fill the vault, and the log still says how much it read', { skip: skipOnCloud }, async () => {
  const s = await startServer({ maxBytes: 12 * MB })
  try {
    const { vault } = await createVault(s.url, 'test-code', 'correct horse battery')
    const ids = await vault.commit(Array.from({ length: 500 }, (_, i) => ({ put: secret(`K_${i}`), secret: 'made-up' })))
    const reader = await Vault.fromToken(s.url, await createToken(vault, 'reader', { write: false, secrets: 'use' }, null))
    for (let i = 0; i < 60; i++) await Promise.all(Array.from({ length: 20 }, () => reader.api.json('POST', '/secrets/read', { ids })))
    await vault.create({ kind: 'app', name: 'Still room', slug: 'room', status: 'live' } as App)
    const [size] = await s.db.all<{ n: number }>('SELECT (page_count - freelist_count) * page_size AS n FROM pragma_page_count, pragma_freelist_count, pragma_page_size')
    assert.ok(size!.n < 11 * MB, `${size!.n}`)

    const counts = await vault.api.json<AuditCount[]>('GET', '/audit/counts')
    assert.equal(counts.filter((c) => c.action === 'secret.read').reduce((n, c) => n + c.n, 0), 1200 * 500, 'nothing is missing from the numbers')
    const first = (await s.db.all<{ id: number }>("SELECT MIN(id) AS id FROM audit WHERE action = 'secret.read'"))[0]!.id
    const [old] = await vault.api.json<AuditEntry[]>('GET', `/audit?before=${first + 1}`)
    assert.deepEqual([old!.actor, old!.recordIds.length, old!.total], ['reader', 10, 500])
    const [fresh] = (await vault.api.json<AuditEntry[]>('GET', '/audit')).filter((l) => l.action === 'secret.read')
    assert.deepEqual([fresh!.recordIds.length, fresh!.total], [500, undefined], 'the latest ones name everything')
  } finally {
    await s.stop()
  }
})

test('one save cannot go over the limit either', { skip: skipOnCloud }, async () => {
  const s = await startServer({ maxBytes: 2 * MB })
  try {
    const { vault } = await createVault(s.url, 'test-code', 'correct horse battery')
    await assert.rejects(vault.commit(Array.from({ length: 6 }, (_, i) => ({ put: secret(`K_${i}`), secret: 'x'.repeat(600000) }))), /limit of 2 MB/)
    await vault.create(secret('SMALL'), 'fits')
  } finally {
    await s.stop()
  }
})

test('what the owner changes can be undone, also when a token made the item as one without a history', async () => {
  const s = await startServer()
  try {
    const { vault } = await createVault(s.url, 'test-code', 'correct horse battery')
    const tool = await Vault.fromToken(s.url, await createToken(vault, 'tool', { write: true, secrets: 'use' }, null))
    const [id] = await tool.commit([{ put: secret('KEY'), secret: 'one', live: true }])
    const again = (value: string, live?: true) => tool.sync().then(() => tool.commit([{ id, put: secret('KEY'), secret: value, live }]))
    const versions = async () => (await vault.api.json<Revision[]>('GET', `/revisions?id=${id}`)).length
    await again('two', true)
    assert.equal(await versions(), 0, 'copies of outside data keep none')
    await vault.sync()
    await vault.commit([{ id, put: secret('KEY'), secret: 'by the owner' }])
    assert.equal(await versions(), 1)
    // From here on it has one, whatever a tool says.
    await again('three', true)
    assert.equal(await versions(), 2)
    await tool.commit([{ remove: id!, live: true }])
    assert.equal(await versions(), 3)

    const [other] = await tool.commit([{ put: secret('OTHER'), secret: 'one', live: true }])
    await vault.sync()
    await vault.commit([{ remove: other! }])
    assert.equal((await vault.api.json<Revision[]>('GET', `/revisions?id=${other}`)).length, 1)
  } finally {
    await s.stop()
  }
})
