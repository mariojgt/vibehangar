import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { ApiError } from '../shared/api.ts'
import type { BackupHead } from '../shared/api.ts'
import { makeBackup, restoreBackup } from '../shared/backup.ts'
import { changePassword, createToken, createVault, replaceRecoveryKey, unlock, unlockWithRecovery } from '../shared/auth.ts'
import { utf8 } from '../shared/crypto.ts'
import type { App, Environment } from '../shared/model.ts'
import { Vault } from '../shared/vault.ts'
import { caller } from '../server/http.ts'
import { startServer } from './helpers.ts'

let s: Awaited<ReturnType<typeof startServer>>
let owner: Vault
let recoveryKey: string
let appId: string
let secretId: string
const PASSWORD = 'correct horse battery staple'
const SECRET = 'sk_live_very_secret_value_123'
const status = (n: number) => (e: unknown) => e instanceof ApiError && e.status === n

before(async () => {
  s = await startServer()
  await assert.rejects(createVault(s.url, 'wrong', PASSWORD), status(403))
  ;({ vault: owner, recoveryKey } = await createVault(s.url, 'test-code', PASSWORD))
  appId = await owner.create({ kind: 'app', name: 'Secret Project', slug: 'secret-project', status: 'live' })
  secretId = await owner.create({ kind: 'secret', appId, environmentId: 'e', key: 'STRIPE_SECRET', order: 1, changedAt: 1 }, SECRET)
})
after(() => s.stop())

test('setup works once', () => assert.rejects(createVault(s.url, 'test-code', 'another'), status(409)))

test('the password and the recovery key open the same vault', async () => {
  await assert.rejects(unlock(s.url, 'wrong password'), status(401))
  const v = await unlock(s.url, PASSWORD)
  assert.equal(v.data.apps[0]!.name, 'Secret Project')
  const r = await unlockWithRecovery(s.url, recoveryKey)
  assert.equal((await r.readSecrets([secretId])).get(secretId), SECRET)
})

test('nothing readable reaches the database', async () => {
  await owner.uploadFile({ appId, name: 'upload.jks', purpose: 'signing' }, utf8('KEYSTORE-CONTENT'))
  const rows = await Promise.all(['vault', 'records', 'revisions', 'blobs', 'blob_parts', 'tokens', 'sessions', 'attempts', 'audit'].map((t) => s.db.all<Record<string, unknown>>(`SELECT * FROM ${t}`)))
  const dump = JSON.stringify(rows.flat().map((r) => Object.values(r).map((x) => (x instanceof Uint8Array ? Buffer.from(x).toString('latin1') : x))))
  assert.ok(dump.includes('"login"'), 'the dump has the log in it')
  for (const word of ['Secret Project', 'secret-project', 'STRIPE_SECRET', SECRET, 'upload.jks', 'KEYSTORE-CONTENT', PASSWORD, recoveryKey]) assert.ok(!dump.includes(word), `${word} leaked`)
})

test('requests without a valid sign-in are refused', async () => {
  for (const auth of ['', 'Bearer s.nope', 'Bearer t.abc.def', 'Bearer x']) {
    for (const [method, path] of [['GET', '/records'], ['POST', '/batch'], ['POST', '/secrets/read'], ['GET', '/backup'], ['GET', '/tokens'], ['GET', '/audit'], ['DELETE', '/revisions']] as const) {
      const r = await fetch(`${s.url}/api${path}`, { method, headers: { Authorization: auth, 'Content-Type': 'application/json' }, ...(method === 'POST' ? { body: '{}' } : {}) })
      assert.equal(r.status, 401, `${method} ${path} with "${auth}"`)
    }
  }
})

test('a read-only token without secrets cannot write, read values, or even hold the key', async () => {
  const t = await Vault.fromToken(s.url, await createToken(owner, 'reader', { write: false, secrets: 'none' }, null))
  assert.equal(t.data.secrets[0]!.key, 'STRIPE_SECRET')
  assert.equal(t.keys.secret, null)
  await assert.rejects(t.create({ kind: 'app', name: 'x', slug: 'x', status: 'idea' }), status(403))
  await assert.rejects(t.api.json('POST', '/secrets/read', { ids: [secretId] }), status(403))
  await assert.rejects(t.readSecrets([secretId]), /cannot use secret values/)
  await assert.rejects(t.api.getBytes(`/files/${t.data.files[0]!.id}`), status(403))
})

test('a token that can edit but not use secrets cannot replace a value', async () => {
  const t = await Vault.fromToken(s.url, await createToken(owner, 'editor', { write: true, secrets: 'none' }, null))
  await t.patch<App>(appId, { description: 'edited by token' })
  const row = (await s.db.all<{ secret: string; meta: string }>('SELECT secret, meta FROM records WHERE id = ?', secretId))[0]!
  await assert.rejects(t.api.json('POST', '/batch', { ops: [{ op: 'put', id: secretId, baseRev: 1, meta: row.meta, secret: row.secret }] }), status(403))
})

test('tokens cannot do owner things, and stop working when revoked or expired', async () => {
  const token = await createToken(owner, 'agent', { write: true, secrets: 'use' }, null)
  const t = await Vault.fromToken(s.url, token)
  assert.equal((await t.readSecrets([secretId])).get(secretId), SECRET)
  for (const [m, p] of [['GET', '/tokens'], ['POST', '/tokens'], ['GET', '/backup'], ['GET', '/audit'], ['POST', '/password'], ['POST', '/recovery'], ['DELETE', '/revisions']] as const)
    await assert.rejects(t.api.json(m, p, m === 'POST' ? {} : undefined), status(403), `${m} ${p}`)
  const list = await owner.api.json<{ id: string; name: string }[]>('GET', '/tokens')
  await owner.api.json('DELETE', `/tokens/${list.find((x) => x.name === 'agent')!.id}`)
  await assert.rejects(t.sync(), status(401))
  await assert.rejects(Vault.fromToken(s.url, await createToken(owner, 'old', { write: false, secrets: 'none' }, Date.now() - 1)), status(401))
})

test('reading a secret is logged with who did it', async () => {
  const t = await Vault.fromToken(s.url, await createToken(owner, 'laptop agent', { write: false, secrets: 'use' }, null))
  await t.readSecrets([secretId])
  const log = await owner.api.json<{ actor: string; action: string; recordIds: string[] }[]>('GET', '/audit')
  assert.ok(log.some((l) => l.actor === 'laptop agent' && l.action === 'secret.read' && l.recordIds.includes(secretId)))
})

test('two writers cannot silently overwrite each other', async () => {
  const other = await unlock(s.url, PASSWORD)
  await owner.sync()
  await other.patch<App>(appId, { notes: 'first' })
  await assert.rejects(owner.patch<App>(appId, { notes: 'second' }), status(409))
  await owner.sync()
  await owner.patch<App>(appId, { notes: 'second' })
  assert.equal(owner.get<App>(appId)!.notes, 'second')
})

test('a batch is all or nothing', async () => {
  const before = owner.data.apps.length
  await assert.rejects(owner.commit([{ put: { kind: 'app', name: 'New', slug: 'new', status: 'idea' } }, { remove: 'doesnotexist' }, { id: appId, put: owner.get(appId)!, secret: undefined }, { id: appId, put: owner.get(appId)! }]), status(409))
  await owner.sync()
  assert.equal(owner.data.apps.length, before)
})

test('a deleted value can be restored, and clearing history removes it for good', async () => {
  const id = await owner.create({ kind: 'secret', appId, environmentId: 'e', key: 'OLD', order: 2, changedAt: 1 }, 'value-one')
  await owner.commit([{ remove: id }])
  assert.equal(owner.get(id), undefined)
  const trash = await owner.api.json<{ recordId: string; rev: number; meta: string }[]>('GET', '/revisions')
  const item = trash.find((x) => x.recordId === id)!
  assert.equal(((await owner.openRevision(item)) as { key: string }).key, 'OLD')
  await owner.api.json('POST', '/revisions/restore', { items: [{ id, rev: item.rev }] })
  await owner.sync()
  assert.equal((await owner.readSecrets([id])).get(id), 'value-one')
  await owner.commit([{ remove: id }])
  await owner.api.json('DELETE', '/revisions')
  assert.deepEqual(await owner.api.json('GET', '/revisions'), [])
})

test('a backup restores on a new server with the same password and tokens', async () => {
  const envId = await owner.create({ kind: 'environment', appId, name: 'production', type: 'production' } as Environment)
  const token = await createToken(owner, 'moves along', { write: false, secrets: 'use' }, null)
  const backup = JSON.parse((await makeBackup(owner.api)).join('')) as BackupHead & { records: { id: string }[] }
  const s2 = await startServer()
  try {
    const put = (file: object, code = 'test-code') => restoreBackup(s2.url, code, JSON.stringify(file))
    await assert.rejects(put(backup, 'wrong'), status(403))
    await assert.rejects(put({ format: 'nope' }), /not a Vibehangar backup/)
    await assert.rejects(put({ ...backup, format: 'other' }), status(400))
    await assert.rejects(put({ ...backup, records: [...backup.records, { ...backup.records[0], id: '../x' }] }), /damaged/)
    await assert.rejects(unlock(s2.url, PASSWORD), /not set up yet/, 'a restore that broke off opens nothing')
    // A piece that got lost on the way is noticed.
    const head = { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Setup-Code': 'test-code' } }
    const lost = await fetch(`${s2.url}/api/restore/finish`, { ...head, body: JSON.stringify({ ...backup, recordCount: backup.records.length + 1, fileCount: 1 }) })
    assert.match(await lost.text(), /did not arrive/)
    assert.equal(backup.format, 'vibehangar-backup')
    await put({ ...backup, format: 'app-tracker-backup' })
    await assert.rejects(put(backup), status(409))
    const v = await unlock(s2.url, PASSWORD)
    assert.ok(v.get(envId))
    assert.equal(new TextDecoder().decode(await v.downloadFile(v.data.files[0]!.id)), 'KEYSTORE-CONTENT')
    assert.equal((await (await Vault.fromToken(s2.url, token)).readSecrets([secretId])).get(secretId), SECRET)
  } finally {
    await s2.stop()
  }
})

test('changing the password needs the old one, except after recovery', async () => {
  await assert.rejects(changePassword(owner, 'not it', 'next password'), status(403))
  await changePassword(owner, PASSWORD, 'next password')
  await assert.rejects(unlock(s.url, PASSWORD), status(401))
  const r = await unlockWithRecovery(s.url, recoveryKey)
  await changePassword(r, null, PASSWORD)
  await assert.rejects(changePassword(r, null, 'again'), /./)
  await unlock(s.url, PASSWORD)
  const fresh = await replaceRecoveryKey(r)
  await assert.rejects(unlockWithRecovery(s.url, recoveryKey), status(401))
  await unlockWithRecovery(s.url, fresh)
})

test('guessing the password is slowed down', async () => {
  const s2 = await startServer()
  try {
    await createVault(s2.url, 'test-code', 'pw')
    const guess = () => fetch(`${s2.url}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ method: 'password', auth: 'A'.repeat(43) }) })
    const codes = (await Promise.all(Array.from({ length: 12 }, guess))).map((r) => r.status)
    assert.equal(codes.filter((c) => c === 401).length, 5)
    assert.equal(codes.filter((c) => c === 429).length, 7)
  } finally {
    await s2.stop()
  }
})

test('pages are served with a strict content policy, and paths cannot escape', async () => {
  const r = await fetch(`${s.url}/api/status`)
  assert.match(r.headers.get('content-security-policy')!, /default-src 'none'/)
  assert.equal(r.headers.get('x-frame-options'), 'DENY')
  assert.equal((await fetch(`${s.url}/..%2f..%2fpackage.json`)).status, 404)
})

test('guesses are counted per connection, also with IPv6', () => {
  assert.equal(caller('2001:db8:1:2:aaaa::1'), caller('2001:db8:1:2:ffff:1:2:3'))
  assert.equal(caller('2001:db8::1'), caller('2001:0db8:0:0:9::'))
  assert.notEqual(caller('2001:db8:1:2::1'), caller('2001:db8:1:3::1'))
  assert.notEqual(caller('::ffff:10.0.0.1'), caller('::ffff:10.0.0.2'))
  assert.notEqual(caller('10.0.0.1'), caller('10.0.0.2'))
})
