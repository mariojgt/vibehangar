import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { FileDb } from '../server/file-db.ts'
import { createHosted, createInvite } from '../server/hosted.ts'
import { createRegistry, type Signups } from '../server/registry.ts'
import type { Status } from '../shared/api.ts'
import { Api } from '../shared/api.ts'
import { createToken, createVault, passwordProof, unlock } from '../shared/auth.ts'
import { utf8 } from '../shared/crypto.ts'
import type { App } from '../shared/model.ts'
import { Vault } from '../shared/vault.ts'
import { cli, startServer } from './helpers.ts'

async function startHosted(signups: Signups, maxMb = 50) {
  const dataDir = mkdtempSync(join(tmpdir(), 'vibehangar-hosted-'))
  const app = createHosted({ dataDir, signups, maxBytes: maxMb * 1024 * 1024 })
  const server = createServer(app.handler)
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    url, app, dataDir,
    create: (name: string, invite?: string) => new Api(url).json<{ path: string; setupCode: string }>('POST', '/vaults', { name, invite }),
    stop: async () => {
      server.closeAllConnections()
      await new Promise((r) => server.close(r))
      app.close()
      rmSync(dataDir, { recursive: true, force: true })
    },
  }
}
const open = async (h: Awaited<ReturnType<typeof startHosted>>, name: string, password: string, invite?: string) => {
  const made = await h.create(name, invite)
  return (await createVault(`${h.url}${made.path.replace(/\/$/, '')}`, made.setupCode, password)).vault
}
const app = (name: string): App => ({ kind: 'app', name, slug: name.toLowerCase(), status: 'live' })

test('a full vault has room again once its files are deleted and the trash is empty', async () => {
  const h = await startHosted('open', 2)
  try {
    const v = await open(h, 'ana', 'ana has a long password')
    const ids: string[] = []
    const add = () => v.uploadFile({ appId: 'a', name: `f${ids.length}` }, new Uint8Array(400 * 1024))
    await assert.rejects(async () => {
      for (;;) ids.push(await add())
    }, /reached its limit of 2 MB/)
    assert.ok(ids.length > 2)
    await v.commit(ids.map((remove) => ({ remove })))
    await v.api.json('DELETE', '/revisions')
    await add()
  } finally {
    await h.stop()
  }
})

test('two people on one server cannot reach each other', async () => {
  const h = await startHosted('open')
  try {
    const ana = await open(h, 'ana', 'ana has a long password')
    const ben = await open(h, 'ben-2', 'ben has a long password')
    await ana.create(app('Secret plan'))
    await ben.create(app('Shop'))
    assert.deepEqual(ben.data.apps.map((a) => a.name), ['Shop'])

    // Sessions, passwords and tokens only work in the vault they belong to.
    await assert.rejects(new Api(`${h.url}/v/ana`, ben.api.auth).json('GET', '/records?since=0'), /Locked/)
    await assert.rejects(unlock(`${h.url}/v/ana`, 'ben has a long password'), /Wrong password/)
    const token = await createToken(ben, 'CLI', { write: true, secrets: 'use' }, null)
    assert.equal((await Vault.fromToken(`${h.url}/v/ben-2`, token)).data.apps.length, 1)
    await assert.rejects(Vault.fromToken(`${h.url}/v/ana`, token), /not valid/)
    const out = await cli(['apps'], { VIBEHANGAR_URL: `${h.url}/v/ben-2`, VIBEHANGAR_TOKEN: token })
    assert.match(out.out, /Shop/)

    const s = await new Api(`${h.url}/v/ana`).json<Status>('GET', '/status')
    assert.deepEqual([s.initialized, s.hosted], [true, { vault: 'ana' }])
    assert.deepEqual(readdirSync(join(h.dataDir, 'vaults')).sort(), ['ana', 'ben-2'])
  } finally {
    await h.stop()
  }
})

test('names, invitations and limits', async () => {
  const h = await startHosted('invite')
  try {
    await assert.rejects(h.create('ana'), /invitation is not valid/)
    const code = createInvite(h.dataDir, 1)
    for (const bad of ['a', 'Ana!', '../etc', '-ana', 'admin', 'x'.repeat(31)]) await assert.rejects(h.create(bad, code), /Choose a username/)
    await h.create('ana', code)
    await assert.rejects(h.create('ben', code), /invitation is not valid/, 'an invitation is used up')
    await assert.rejects(h.create('ana', createInvite(h.dataDir, 1)), /taken/)
    await assert.rejects(new Api(`${h.url}/v/nobody`).json('GET', '/status'), /no vault with this name/)
    await assert.rejects(new Api(`${h.url}/v/..%2f..%2fana`).json('GET', '/status'), /no vault/)
    const r = await fetch(`${h.url}/v/ana`, { redirect: 'manual' })
    assert.deepEqual([r.status, r.headers.get('location')], [308, '/v/ana/'])
    const stored = new DatabaseSync(join(h.dataDir, 'hosted.db'), { readOnly: true })
    assert.ok(!JSON.stringify(stored.prepare('SELECT * FROM invites').all()).includes(code), 'only a hash of the code is kept')
    stored.close()
  } finally {
    await h.stop()
  }
  const closed = await startHosted('closed')
  await assert.rejects(closed.create('ana'), /does not take new vaults/)
  await closed.stop()
  const busy = await startHosted('open')
  for (const n of ['a11', 'a22', 'a33', 'a44', 'a55']) await busy.create(n)
  await assert.rejects(busy.create('a66'), /Too many new accounts/)
  await busy.stop()
})

test('a vault has a size limit, can be deleted by its owner, and unused names are freed', async () => {
  const h = await startHosted('open', 1)
  try {
    const ana = await open(h, 'ana', 'ana has a long password')
    const id = await ana.create(app('Shop'))
    const big = new Uint8Array(600 * 1024)
    await ana.uploadFile({ appId: id, name: 'one.bin' }, big)
    await assert.rejects(ana.uploadFile({ appId: id, name: 'two.bin' }, big), /limit of 1 MB/)
    await ana.uploadFile({ appId: id, name: 'small.txt' }, utf8('fits'))

    await assert.rejects(ana.api.json('DELETE', '/vault', { currentAuth: await passwordProof(ana, 'wrong password here') }), /not right/)
    assert.ok(existsSync(join(h.dataDir, 'vaults/ana')))
    await ana.api.json('DELETE', '/vault', { currentAuth: await passwordProof(ana, 'ana has a long password') })
    await new Promise((r) => setTimeout(r, 50))
    assert.ok(!existsSync(join(h.dataDir, 'vaults/ana')))
    await assert.rejects(new Api(`${h.url}/v/ana`).json('GET', '/status'), /no vault/)

    const ben = await open(h, 'ben', 'ben has a long password')
    await h.create('never-used')
    await new Api(`${h.url}/v/never-used`).json('GET', '/status')
    await h.app.tidy(Date.now() + 25 * 3600000)
    assert.deepEqual(readdirSync(join(h.dataDir, 'vaults')), ['ben'])
    assert.equal(h.app.openCount(), 0, 'databases nobody uses are closed')
    assert.equal((await unlock(`${h.url}/v/ben`, 'ben has a long password')).data.apps.length, 0)
    void ben
  } finally {
    await h.stop()
  }
})

test('a private Vibehangar has no way to delete the vault, and opens one made by the first version', async () => {
  const s = await startServer()
  const { vault } = await createVault(s.url, 'test-code', 'correct horse battery')
  await assert.rejects(vault.api.json('DELETE', '/vault', { currentAuth: await passwordProof(vault, 'correct horse battery') }), /Not found/)
  await s.stop()

  const dataDir = mkdtempSync(join(tmpdir(), 'vibehangar-old-'))
  const old = new DatabaseSync(join(dataDir, 'vault.db'))
  old.exec(`CREATE TABLE records (id TEXT PRIMARY KEY, rev INTEGER NOT NULL, seq INTEGER NOT NULL, deleted INTEGER NOT NULL, meta TEXT NOT NULL, secret TEXT, updated_at INTEGER NOT NULL, updated_by TEXT NOT NULL) STRICT; PRAGMA user_version = 1;`)
  old.close()
  const up = await startServer({ dataDir })
  const v = (await createVault(up.url, 'test-code', 'correct horse battery')).vault
  await v.create(app('Shop'))
  assert.equal((await up.db.all<{ live: number }>('SELECT live FROM records'))[0]!.live, 0)
  await up.stop()
  rmSync(dataDir, { recursive: true, force: true })
})

test('with open sign-ups, everybody together can only make so many accounts in a day', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'vibehangar-day-'))
  const db = new FileDb(join(dataDir, 'hosted.db'))
  const r = createRegistry(db, { signups: 'open', newPerDay: 3, drop: () => true })
  const make = async (name: string, ip: string) => (await r.handle({ method: 'POST', path: '/api/vaults', query: new URLSearchParams(), ip, header: (h) => (h === 'content-type' ? 'application/json' : undefined), body: () => Promise.resolve(utf8(JSON.stringify({ name }))) })).status
  for (const [i, name] of ['ana', 'ben', 'cleo'].entries()) assert.equal(await make(name, `10.${i}.0.1`), 200)
  assert.equal(await make('dora', '10.9.0.1'), 429)
  db.run('UPDATE vaults SET created_at = created_at - 86500000 WHERE name = ?', 'ana')
  assert.equal(await make('dora', '10.9.0.1'), 200)
  db.close()
  rmSync(dataDir, { recursive: true, force: true })
})
