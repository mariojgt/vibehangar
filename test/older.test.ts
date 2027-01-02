import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createMcpServer } from '../cli/mcp.ts'
import type { Revision } from '../shared/api.ts'
import { createToken, createVault, unlock } from '../shared/auth.ts'
import { restoreDeleted } from '../shared/ops.ts'
import { changeLocks } from '../shared/rekey.ts'
import { olderText } from '../shared/text.ts'
import { Vault } from '../shared/vault.ts'
import { cli, startServer } from './helpers.ts'

const secret = (key: string) => ({ kind: 'secret', appId: 'a', environmentId: 'e', key, order: 0, changedAt: 1 }) as const

async function start(t: TestContext) {
  const s = await startServer()
  t.after(() => s.stop())
  const { vault } = await createVault(s.url, 'test-code', 'first words')
  /** The rows of the records, as somebody who runs the server can copy and put back. */
  const copy = () => s.db.all<Record<string, string | number | null>>('SELECT * FROM records')
  const put = async (rows: Record<string, string | number | null>[]) => {
    for (const r of rows) await s.db.run(`INSERT OR REPLACE INTO records (${Object.keys(r).join(', ')}) VALUES (${Object.keys(r).map(() => '?').join(', ')})`, ...(Object.values(r) as string[]))
  }
  const again = async (from: Vault) => {
    const v = await unlock(s.url, 'first words')
    await v.lookBack(await from.memory())
    return v
  }
  return { s, vault, copy, put, again }
}

test('an old copy of one item is noticed, in an open page and the next time', async (t) => {
  const { s, vault, copy, put, again } = await start(t)
  const id = await vault.create(secret('STRIPE_KEY'), 'the first value')
  await vault.create(secret('OTHER'), 'x')
  const old = (await copy()).find((r) => r.id === id)!
  await vault.commit([{ id, put: secret('STRIPE_KEY'), secret: 'the second value' }])
  const before = vault.memory()
  assert.equal(vault.isOlder, false)
  assert.equal((await again(vault)).isOlder, false)

  // Put back with the highest number, so that it looks like the newest change.
  await put([{ ...old, seq: 99, rev: 99 }])
  await vault.sync()
  assert.deepEqual([...vault.older], [id])
  assert.match(olderText(vault, 'this browser'), /older or different copy of STRIPE_KEY than this browser saw before/)
  const next = await unlock(s.url, 'first words')
  assert.equal(next.isOlder, false, 'a new device has nothing to compare with')
  await next.lookBack(await before)
  assert.deepEqual([...next.older], [id])
  next.acceptOlder()
  assert.equal((await again(next)).isOlder, false)
  // A newer change puts it right.
  await vault.commit([{ id, put: secret('STRIPE_KEY'), secret: 'the third value' }])
  assert.equal(vault.isOlder, false)
})

test('an old copy is noticed however much was saved since', async (t) => {
  const { s, vault, copy, put, again } = await start(t)
  const id = await vault.create(secret('STRIPE_KEY'), 'the first value')
  const old = (await copy()).find((r) => r.id === id)!
  await vault.commit([{ id, put: secret('STRIPE_KEY'), secret: 'the second value' }])
  await vault.commit(Array.from({ length: 400 }, (_, i) => ({ put: secret(`LATER_${i}`) })))
  const highest = Math.max(...(await copy()).map((r) => Number(r.seq)))
  await put([{ ...old, seq: highest, rev: highest }])
  assert.deepEqual([...(await again(vault)).older], [id])
  assert.ok((await vault.memory()).length < 401 * 70, 'and it stays small')
  void s
})

test('a whole vault that goes back in time is noticed', async (t) => {
  const { s, vault, copy, put, again } = await start(t)
  const id = await vault.create(secret('A'), 'one')
  const then = await copy()
  await vault.commit([{ id, put: secret('A'), secret: 'two' }])
  await vault.create(secret('B'), 'new')
  const before = await vault.memory()
  await s.db.run('DELETE FROM records')
  await put(then)
  await vault.sync()
  assert.ok(vault.wentBack)
  assert.deepEqual(vault.data.secrets.map((x) => x.key), ['A'], 'what is shown is what the server has')
  const next = await unlock(s.url, 'first words')
  await next.lookBack(before)
  assert.match(olderText(next, 'this browser'), /older copy of this vault than this browser saw before, for example of A\./)
  // Once the owner says that it is fine, it stays quiet.
  next.acceptOlder()
  assert.equal((await again(next)).isOlder, false)
})

test('an item that comes back from before it was deleted, and a value that belongs to another version, are noticed', async (t) => {
  const { vault, copy, put, again } = await start(t)
  const id = await vault.create(secret('GONE'), 'the value of it')
  const old = (await copy()).find((r) => r.id === id)!
  await vault.commit([{ remove: id }])
  await put([{ ...old, seq: 99, rev: 99 }])
  assert.deepEqual([...(await again(vault)).older], [id])

  const other = await vault.create(secret('MIXED'), 'the first value')
  const first = (await copy()).find((r) => r.id === other)!
  await vault.commit([{ id: other, put: secret('MIXED'), secret: 'the second value' }])
  const now = (await copy()).find((r) => r.id === other)!
  await put([{ ...now, secret: first.secret! }])
  vault.acceptOlder()
  assert.equal((await vault.readSecrets([other])).get(other), 'the first value', 'it may be the only copy there is')
  assert.deepEqual([...vault.older], [other])
})

test('what people do themselves is never called an old copy', async (t) => {
  const { s, vault, again } = await start(t)
  const app = await vault.create({ kind: 'app', name: 'Shop', slug: 'shop', status: 'live' })
  const id = await vault.create({ ...secret('K'), appId: app }, 'the first value')
  const elsewhere = await unlock(s.url, 'first words')
  await vault.commit([{ id, put: { ...secret('K'), appId: app }, secret: 'the second value' }])
  // An earlier version.
  await vault.restore([(await vault.api.json<Revision[]>('GET', `/revisions?id=${id}`))[0]!])
  assert.equal((await vault.readSecrets([id])).get(id), 'the first value')
  // The trash.
  await vault.commit([{ remove: id }, { remove: app }])
  await elsewhere.sync()
  await restoreDeleted(vault, app)
  await elsewhere.sync()
  // A device with a clock that is an hour behind.
  const now = Date.now
  Date.now = () => now() - 3600000
  try {
    await elsewhere.commit([{ id: app, put: { kind: 'app', name: 'Shop 2', slug: 'shop', status: 'live' } }])
  } finally {
    Date.now = now
  }
  await vault.sync()
  assert.equal(vault.data.apps[0]!.name, 'Shop 2')
  // New encryption keys.
  const before = await vault.memory()
  await changeLocks(vault, 'first words', () => {})
  const next = await unlock(s.url, 'first words')
  await next.lookBack(before)
  for (const v of [vault, elsewhere, next, await again(vault)]) assert.equal(v.isOlder, false, olderText(v, 'x'))
})

test('the command line warns once, and an AI tool is asked to tell the owner', async (t) => {
  const { s, vault, copy, put } = await start(t)
  const home = mkdtempSync(join(tmpdir(), 'vh-home-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const id = await vault.create({ kind: 'app', name: 'Shop', slug: 'shop', status: 'live' })
  const token = await createToken(vault, 'CLI', { write: false, secrets: 'none' }, null)
  writeFileSync(join(home, 'config.json'), JSON.stringify({ url: s.url, token }))
  const apps = () => cli(['apps'], { VIBEHANGAR_HOME: home, VIBEHANGAR_TOKEN: '', VIBEHANGAR_URL: '' })
  const old = (await copy()).find((r) => r.id === id)!
  await vault.commit([{ id, put: { kind: 'app', name: 'Shop', slug: 'shop', status: 'paused' } }])
  assert.deepEqual([(await apps()).err, (await apps()).err], ['', ''])
  assert.match(readFileSync(join(home, 'seen.json'), 'utf8'), /^\{"http:[^"]+":"v1\.[\w+/=-]+"\}$/, 'encrypted')

  const server = createMcpServer(() => Vault.fromToken(s.url, token), 'test')
  const client = new Client({ name: 'test', version: '1' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await Promise.all([server.connect(a), client.connect(b)])
  t.after(() => client.close())
  const ask = async () => {
    const r = (await client.callTool({ name: 'overview', arguments: {} })) as { isError?: boolean; content: { text: string }[] }
    assert.ok(!r.isError, r.content[0]!.text)
    return r.content.map((c) => c.text)
  }
  assert.equal((await ask()).length, 1)

  await put([{ ...old, seq: 99, rev: 99 }])
  const first = await apps()
  assert.match(first.err, /WARNING: The server sent an older or different copy of Shop than this computer saw before/)
  assert.match(first.out, /Shop/)
  assert.equal((await apps()).err, '')
  const [, note] = await ask()
  assert.match(note!, /^Tell the owner: The server sent an older/)
  assert.equal((await ask()).length, 1)
})
