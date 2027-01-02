import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createToken, createVault, unlock } from '../shared/auth.ts'
import { looksRight } from '../shared/connectors.ts'
import { Box, newId } from '../shared/crypto.ts'
import { addConnection, refresh } from '../shared/live.ts'
import type { Connection } from '../shared/model.ts'
import { changeLocks } from '../shared/rekey.ts'
import { Vault } from '../shared/vault.ts'
import { startServer } from './helpers.ts'

const GH = `ghp_${'a1B2'.repeat(9)}`
/** Stands for a value a person made up. */
const SPOKEN = ['four', 'plain', 'words', 'here'].join(' ')
const key = (name: string) => ({ kind: 'secret', appId: 'a', environmentId: 'e', key: name, order: 1, changedAt: 1 }) as const

test('a token without access to values cannot dress up a variable as an account to get at its value', async () => {
  const s = await startServer()
  try {
    const { vault } = await createVault(s.url, 'test-code', 'pw')
    const values: Record<string, string> = { DB_PASSWORD: SPOKEN, KEY: 'sk_live_do_not_leak_me_1234', LETTERS: 'abcdefghijklmnopqrstuvwx', GITHUB_TOKEN: GH }
    const ids = await vault.commit(Object.entries(values).map(([k, secret]) => ({ put: key(k), secret })))
    const ai = await Vault.fromToken(s.url, await createToken(vault, 'Planner', { write: true, secrets: 'none' }, null))
    const sent: string[] = []
    const spy = ((url: string, init: RequestInit) => (sent.push(`${url} ${JSON.stringify(init.headers)}`), Promise.reject(new Error('no network')))) as typeof fetch
    // What is due gets refreshed by the owner's open page, without a click.
    const soon = Date.UTC(2027, 1, 2)
    for (const provider of ['aws', 'github', 'netlify', 'sentry'] as const) {
      await ai.commit(ids.map((id) => ({ id, put: { kind: 'connection' as const, provider, name: 'X', projects: {} } })))
      await vault.sync()
      for (const id of ids) {
        // As if it happened after the old tokens stopped being accepted.
        vault.get(id)!.updatedAt = soon
        await refresh(vault, id, { fetch: spy })
      }
    }
    assert.deepEqual(sent, [])
    await ai.sync()
    assert.ok(ai.data.live.length === 4 && ai.data.live.every((l) => /does not open/.test(l.error!)))
    const seen = JSON.stringify([...ai.records.values()])
    for (const v of Object.values(values)) assert.ok(!seen.includes(v.slice(0, 8)), 'nothing of a value is in what it can read')
  } finally {
    await s.stop()
  }
})

test('tokens saved before accounts had their own lock keep working, get the new lock, and only if they look like a token', async () => {
  const s = await startServer()
  try {
    const { vault } = await createVault(s.url, 'test-code', 'pw')
    const gh = await addConnection(vault, newId, { provider: 'github', secret: GH })
    const other = await addConnection(vault, newId, { provider: 'github', secret: 'x' })
    const old = async (id: string, value: string) => {
      const box = new Box(vault.keys.secret!)
      const meta = await new Box(vault.keys.meta).seal(JSON.stringify({ kind: 'connection', provider: 'github', name: 'G', projects: {} }), `meta/${id}`)
      await vault.api.json('POST', '/batch', { ops: [{ op: 'put', id, baseRev: vault.get(id)!.rev, meta, secret: await box.seal(value, `secret/${id}`) }] })
      await vault.sync()
      vault.get(id)!.updatedAt = Date.UTC(2027, 0, 1)
    }
    await old(gh, GH)
    await old(other, SPOKEN)
    const sent: string[] = []
    const spy = ((_: string, init: RequestInit) => (sent.push(JSON.stringify(init.headers)), Promise.resolve(new Response('{}', { status: 401 })))) as typeof fetch
    assert.match((await refresh(vault, gh, { fetch: spy })).error!, /GitHub did not accept this token/)
    assert.match((await refresh(vault, other, { fetch: spy })).error!, /does not open/)
    assert.ok(sent.length === 1 && sent[0]!.includes(GH))
    assert.deepEqual(await vault.readToken(gh), { token: GH, old: false })

    // New encryption keys keep the lock each value has.
    await changeLocks(vault, 'pw')
    const again = await unlock(s.url, 'pw')
    assert.deepEqual(await again.readToken(gh), { token: GH, old: false })
    assert.equal((await again.readSecrets([gh])).get(gh), GH)

    // The other way round, an account's token does not come out as a variable.
    await again.commit([{ id: gh, put: key('TAKEN') }])
    await assert.rejects(again.readSecrets([gh]), /The value of TAKEN is damaged/)
  } finally {
    await s.stop()
  }
})

test('an account never shows more of its token than that it is wrong', async () => {
  const s = await startServer()
  try {
    const { vault } = await createVault(s.url, 'test-code', 'pw')
    const id = await addConnection(vault, newId, { provider: 'aws', secret: SPOKEN })
    assert.equal((await refresh(vault, id)).error, 'The saved AWS access key is damaged. Save it again.')
    const gh = await addConnection(vault, newId, { provider: 'github', secret: GH })
    const odd = (() => Promise.resolve(new Response(`${GH} is not JSON`))) as typeof fetch
    assert.equal((await refresh(vault, gh, { fetch: odd })).error, 'The answer from GitHub could not be read.')
    assert.equal(vault.get<Connection>(gh)!.provider, 'github')
  } finally {
    await s.stop()
  }
  assert.ok(looksRight('github', `github_pat_${'x'.repeat(40)}`) && looksRight('aws', JSON.stringify({ accessKeyId: `AKIA${'A1B2'.repeat(4)}`, secretAccessKey: 'x' })) && looksRight('netlify', `nfp_${'x'.repeat(36)}`) && looksRight('sentry', 'a1'.repeat(32)))
  assert.ok(!looksRight('aws', '"x"') && !looksRight('aws', 'null') && !looksRight('github', 'a sentence, not a token'))
})
