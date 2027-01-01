import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Revision } from '../shared/api.ts'
import { createVault } from '../shared/auth.ts'
import { startServer } from './helpers.ts'

test('an overwritten value can be brought back, and only the last 20 versions are kept', async () => {
  const s = await startServer()
  try {
    const { vault } = await createVault(s.url, 'test-code', 'pw')
    const entity = { kind: 'secret', appId: 'a', environmentId: 'e', key: 'K', order: 1, changedAt: 1 } as const
    const id = await vault.create(entity, 'value 0')
    for (let i = 1; i <= 25; i++) await vault.commit([{ id, put: entity, secret: `value ${i}` }])
    const list = await vault.api.json<Revision[]>('GET', `/revisions?id=${id}`)
    assert.equal(list.length, 20)
    await vault.api.json('POST', '/revisions/restore', { items: [{ id, rev: list[0]!.rev }] })
    await vault.sync()
    assert.equal((await vault.readSecrets([id])).get(id), 'value 24')
    // Restoring is itself a change, so the replaced value is still there to go back to.
    const after = await vault.api.json<Revision[]>('GET', `/revisions?id=${id}`)
    await vault.api.json('POST', '/revisions/restore', { items: [{ id, rev: after[0]!.rev }] })
    assert.equal((await vault.readSecrets([id])).get(id), 'value 25')
  } finally {
    await s.stop()
  }
})
