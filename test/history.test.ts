import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Revision } from '../shared/api.ts'
import { createToken, createVault } from '../shared/auth.ts'
import { Vault } from '../shared/vault.ts'
import { startServer } from './helpers.ts'

test('an overwritten value can be brought back, and a burst of changes leaves the last 20 versions', async () => {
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

test('an AI tool that keeps overwriting a key cannot push out the versions worth keeping', async () => {
  const s = await startServer()
  try {
    const { vault } = await createVault(s.url, 'test-code', 'pw')
    const entity = { kind: 'secret', appId: 'a', environmentId: 'e', key: 'K', order: 1, changedAt: 1 } as const
    const ai = await Vault.fromToken(s.url, await createToken(vault, 'Agent', { write: true, secrets: 'use' }, null))
    const kept = async (id: string) => {
      const list = await vault.api.json<Revision[]>('GET', `/revisions?id=${id}`)
      return Promise.all(list.map(async (r) => ((await vault.openRevision(r)) as { key: string }).key))
    }
    const named = (key: string) => ({ ...entity, key })
    const overwrite = async (id: string) => {
      await ai.sync()
      for (let i = 1; i <= 30; i++) await ai.commit([{ id, put: named('JUNK'), secret: `junk ${i}` }])
    }
    // Saved by the owner a minute ago.
    const fresh = await vault.create(named('FROM_OWNER'), 'good')
    await overwrite(fresh)
    assert.ok((await kept(fresh)).includes('FROM_OWNER'))

    // Saved by another tool, and in use for two days.
    const old = await ai.create(named('IN_USE'), 'good')
    await s.db.run('UPDATE records SET updated_at = updated_at - ? WHERE id = ?', 2 * 86400000, old)
    await overwrite(old)
    const rev = (await vault.api.json<Revision[]>('GET', `/revisions?id=${old}`)).at(-1)!.rev
    assert.ok((await kept(old)).includes('IN_USE'))
    await vault.api.json('POST', '/revisions/restore', { items: [{ id: old, rev }] })
    assert.equal((await vault.readSecrets([old])).get(old), 'good')

    // Ninety days later there is no reason to keep it.
    await vault.sync()
    await s.db.run('UPDATE revisions SET until = until - ?, at = at - ? WHERE record_id = ?', 91 * 86400000, 91 * 86400000, old)
    await vault.commit([{ id: old, put: named('NEXT'), secret: 'next' }])
    assert.ok(!(await vault.api.json<Revision[]>('GET', `/revisions?id=${old}`)).some((r) => r.rev === rev))
    await assert.rejects(createToken(vault, ' you ', { write: true, secrets: 'use' }, null), /another name/)
  } finally {
    await s.stop()
  }
})
