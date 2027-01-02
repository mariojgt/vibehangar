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
import { Box } from '../shared/crypto.ts'
import { restoreDeleted } from '../shared/ops.ts'
import { changeLocks } from '../shared/rekey.ts'
import { olderText } from '../shared/text.ts'
import { Vault } from '../shared/vault.ts'
import { cli, startServer } from './helpers.ts'

const realNow = Date.now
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

test('the value from before is noticed however short it is, and so are the token of an account and a value that is gone', async (t) => {
  const { vault, copy, put, again } = await start(t)
  const id = await vault.create(secret('PIN'), 'old-9182')
  const account = await vault.create({ kind: 'connection', provider: 'github', name: 'GitHub', projects: {} }, 'made-up-1')
  const before = await copy()
  await vault.commit([{ id, put: secret('PIN'), secret: 'new-9182' }, { id: account, put: { ...vault.get(account)! }, secret: 'made-up-2' }])
  const now = await copy()
  const mixed = (change: (r: (typeof now)[number]) => string | null) => put(now.map((r) => ({ ...r, secret: change(r) })))

  await mixed((r) => before.find((b) => b.id === r.id)!.secret as string)
  const v = await again(vault)
  assert.equal(v.isOlder, false)
  await v.readToken(account)
  assert.deepEqual([...v.older], [account])
  await v.readSecrets([id])
  assert.deepEqual([...v.older], [account, id])

  await mixed(() => null)
  const empty = await again(vault)
  await empty.readSecrets([id])
  await empty.readToken(account)
  assert.deepEqual([...empty.older], [id, account])

  await mixed((r) => r.secret as string)
  const right = await again(vault)
  assert.equal((await right.readSecrets([id])).get(id), 'new-9182')
  assert.equal((await right.readToken(account)).token, 'made-up-2')
  assert.equal(right.isOlder, false)
})

test('a program from before 0.7.95 that saves another value causes no warning', async (t) => {
  const { vault } = await start(t)
  const id = await vault.create(secret('PIN'), 'one')
  const box = new Box(vault.keys.meta)
  const [row] = (await vault.api.json<{ records: { id: string; rev: number; meta: string }[] }>('GET', '/records?since=0')).records.filter((r) => r.id === id)
  const meta = JSON.parse(await box.open(row!.meta, `meta/${id}`)) as { sealedAt: number; sealed: [string, number] }
  assert.equal(meta.sealed[1], meta.sealedAt)
  // It keeps what it does not know, and writes down a new time.
  const op = { op: 'put', id, baseRev: row!.rev, meta: await box.seal(JSON.stringify({ ...meta, sealedAt: meta.sealedAt + 5 }), `meta/${id}`), secret: await new Box(vault.keys.secret!).seal('two', `secret/${id}`) }
  await vault.api.json('POST', '/batch', { ops: [op] })
  await vault.sync()
  assert.equal((await vault.readSecrets([id])).get(id), 'two')
  assert.equal(vault.isOlder, false)
})

test('a vault from before it got new keys is noticed, because whoever had the old ones could read it again', async (t) => {
  const { s, vault, again } = await start(t)
  const id = await vault.create(secret('PIN'), 'one')
  const all = async () => Object.fromEntries(await Promise.all(['vault', 'records'].map(async (x) => [x, await s.db.all<Record<string, string | number | null>>(`SELECT * FROM ${x}`)] as const)))
  const then = await all()
  const first = await vault.memory()
  await changeLocks(vault, 'first words', () => {})
  await vault.commit([{ id, put: secret('PIN'), secret: 'two' }])
  const second = await vault.memory()
  // Forwards, also over two changes, and when this device was last used with a version that did not write down which keys it saw.
  await changeLocks(vault, 'first words', () => {})
  for (const x of [first, second, first.split('#')[0]!]) {
    const v = await unlock(s.url, 'first words')
    await v.lookBack(x)
    assert.equal(v.isOlder, false)
    assert.equal((await v.readSecrets([id])).get(id), 'two')
    assert.equal(v.isOlder, false, 'every value still belongs to its item')
  }

  for (const [table, rows] of Object.entries(then)) {
    await s.db.run(`DELETE FROM ${table}`)
    for (const r of rows) await s.db.run(`INSERT INTO ${table} (${Object.keys(r).join(', ')}) VALUES (${Object.keys(r).map(() => '?').join(', ')})`, ...(Object.values(r) as string[]))
  }
  const back = await again(vault)
  assert.ok(back.otherKeys && back.isOlder)
  assert.match(olderText(back, 'this browser'), /other encryption keys than the one this browser saw at this address before.*do not use or save keys/)
  back.acceptOlder()
  assert.equal((await again(back)).isOlder, false)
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
  // An earlier version again, on a device that does not know yet what was just saved somewhere else, and that has a clock far behind.
  const [early] = await vault.api.json<Revision[]>('GET', `/revisions?id=${id}`)
  await vault.commit([{ id, put: { ...secret('K'), appId: app }, secret: 'the third value' }])
  const clock = Date.now
  Date.now = () => clock() - 3600000
  try {
    await elsewhere.restore([early!])
  } finally {
    Date.now = clock
  }
  await vault.sync()
  assert.deepEqual([vault.isOlder, elsewhere.isOlder], [false, false])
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

test('a second page that was open all the time notices it too, and does not hide it from the next sign-in', async (t) => {
  const { s, vault, copy, put } = await start(t)
  const id = await vault.create(secret('STRIPE_KEY'), 'the first value')
  const tab = await unlock(s.url, 'first words')
  const old = (await copy()).find((r) => r.id === id)!
  await vault.commit([{ id, put: secret('STRIPE_KEY'), secret: 'the second value' }])
  const kept = await vault.memory()
  assert.equal(await tab.memory(kept), kept, 'it is only behind')
  assert.equal(tab.isOlder, false)

  await put([{ ...old, seq: 99, rev: 99 }])
  let told = 0
  tab.onOlder = () => told++
  await tab.sync()
  await tab.memory(kept)
  assert.deepEqual([[...tab.older], told], [[id], 1])
  const next = await unlock(s.url, 'first words')
  await next.lookBack(kept)
  assert.deepEqual([...next.older], [id])
})

test('something back from the trash is no old copy, whatever the clocks of the devices say', async (t) => {
  const { s, vault } = await start(t)
  const clock = t.mock.method(Date, 'now', () => realNow() + 600000)
  const id = await vault.create(secret('STRIPE_KEY'), 'the first value')
  const other = await unlock(s.url, 'first words')
  await vault.commit([{ remove: id }])
  await other.sync()
  clock.mock.mockImplementation(() => realNow() - 600000)
  // This device never had it.
  const late = await unlock(s.url, 'first words')
  const [trash] = await late.api.json<Revision[]>('GET', '/revisions')
  await late.restore([trash!])
  for (const v of [vault, other]) {
    await v.sync()
    assert.equal(v.get(id)?.kind, 'secret')
    assert.equal(v.isOlder, false)
  }
})

test('the command line says so before it uses an older value', async (t) => {
  const { s, vault, copy, put } = await start(t)
  const home = mkdtempSync(join(tmpdir(), 'vh-home-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const app = await vault.create({ kind: 'app', name: 'Shop', slug: 'shop', status: 'live' })
  const environment = await vault.create({ kind: 'environment', appId: app, name: 'production', type: 'production' })
  const key = { ...secret('STRIPE_KEY'), appId: app, environmentId: environment }
  const id = await vault.create(key, 'the first value')
  const first = (await copy()).find((r) => r.id === id)!
  await vault.commit([{ id, put: key, secret: 'the second value' }])
  const token = await createToken(vault, 'CLI', { write: true, secrets: 'use' }, null)
  const go = (env: Record<string, string>, ...args: string[]) => cli(args, { VIBEHANGAR_HOME: home, VIBEHANGAR_TOKEN: '', VIBEHANGAR_URL: '', ...env })
  writeFileSync(join(home, 'config.json'), JSON.stringify({ url: s.url, token }))
  const run = ['run', 'shop', 'production', '--', process.execPath, '-e', 'console.error("started")']
  assert.equal((await go({}, ...run)).err, 'started\n')
  await put([{ ...(await copy()).find((r) => r.id === id)!, secret: first.secret! }])
  for (const env of [{}, { VIBEHANGAR_TOKEN: token, VIBEHANGAR_URL: s.url }] as Record<string, string>[]) assert.match((await go(env, ...run)).err, /^WARNING: The server sent an older or different copy of STRIPE_KEY[^\n]+\n\nstarted\n$/)
  assert.match((await go({}, 'env', 'pull', 'shop', 'production', '-o', join(home, '.env'))).err, /^WARNING: .*STRIPE_KEY/)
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
  assert.match(readFileSync(join(home, 'seen.json'), 'utf8'), /^\{"http:[^"]+":"v1\.[\w+/=-]+#[\w-]{16}"\}$/, 'encrypted')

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
