import assert from 'node:assert/strict'
import { request } from 'node:http'
import { test } from 'node:test'
import type { AuditEntry } from '../shared/api.ts'
import { changePassword, createToken, createVault, replaceRecoveryKey, unlock, unlockWithRecovery } from '../shared/auth.ts'
import { newToken, splitSecret, wrapKeys, type Bytes } from '../shared/crypto.ts'
import { Vault } from '../shared/vault.ts'
import { startServer } from './helpers.ts'

/** Ways around the rules that a review of our own code found. */

const why = (p: Promise<unknown>) => p.then(() => 'worked', (e: Error) => e.message)
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
/** Sends everything but the last byte, until told to finish. */
function slow(url: string, method: string, path: string, auth: string, body: object) {
  const text = JSON.stringify(body)
  let finish!: () => void
  const done = new Promise<number>((ok) => {
    const r = request(`${url}/api${path}`, { method, headers: { authorization: `Bearer ${auth}`, 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) } }, (res) => (res.resume(), ok(res.statusCode!)))
    r.on('error', () => ok(0))
    r.write(text.slice(0, -1))
    finish = () => void r.end(text.slice(-1))
  })
  return { done, finish }
}

test('a request that was opened before access was taken away does not go through afterwards', async () => {
  const s = await startServer()
  try {
    const { vault } = await createVault(s.url, 'test-code', 'pw')
    const token = await createToken(vault, 'Agent', { write: true, secrets: 'none' }, null)
    const ai = await Vault.fromToken(s.url, token)
    const late = slow(s.url, 'POST', '/batch', ai.api.auth!, { ops: [{ op: 'put', id: 'late', baseRev: 0, meta: `v1.${'B'.repeat(60)}` }] })
    await wait(150)
    await vault.api.json('DELETE', `/tokens/${token.split('_')[1]}`)
    late.finish()
    assert.equal(await late.done, 401)

    const thief = await unlock(s.url, 'pw')
    const n = newToken()
    const { auth, wrapKey } = await splitSecret(n.secret, 'token')
    const mine = slow(s.url, 'POST', '/tokens', thief.api.auth!, { id: n.id, name: 'CLI', scopes: { write: true, secrets: 'reveal' }, expiresAt: null, auth, keys: await wrapKeys(thief.keys, wrapKey, `token:${n.id}`) })
    await wait(150)
    await changePassword(vault, 'pw', 'another one')
    mine.finish()
    assert.equal(await mine.done, 401)
    assert.match(await why(Vault.fromToken(s.url, n.token)), /not valid/)
    await vault.sync()
    assert.equal(vault.unreadable.size + vault.records.size, 0)
  } finally {
    await s.stop()
  }
})

test('a new recovery key ends the session of whoever signed in with the old one', async () => {
  const s = await startServer()
  try {
    const { vault, recoveryKey } = await createVault(s.url, 'test-code', 'pw')
    const thief = await unlockWithRecovery(s.url, recoveryKey)
    const next = await replaceRecoveryKey(vault, 'pw')
    assert.match(await why(changePassword(thief, null, 'now it is mine')), /Locked/)
    await vault.sync()
    await unlock(s.url, 'pw')
    await unlockWithRecovery(s.url, next)
  } finally {
    await s.stop()
  }
})

test('many guesses at once are slowed down like one after the other', async () => {
  const s = await startServer()
  try {
    const { vault } = await createVault(s.url, 'test-code', 'pw')
    const all = Array.from({ length: 30 }, (_, i) => slow(s.url, 'POST', '/rekey/start', vault.api.auth!, { currentAuth: String(i).padStart(43, 'A') }))
    await wait(300)
    for (const x of all) x.finish()
    const codes = await Promise.all(all.map((x) => x.done))
    assert.ok(codes.filter((c) => c === 403).length <= 6, codes.join())
    assert.ok(codes.filter((c) => c === 429).length >= 24, codes.join())
  } finally {
    await s.stop()
  }
})

test('wrong passwords cannot push everything else out of the log', async () => {
  const s = await startServer()
  try {
    const { vault } = await createVault(s.url, 'test-code', 'pw')
    await vault.create({ kind: 'app', name: 'Shop', slug: 'shop', status: 'live' })
    const add = (n: number, action: string) => s.db.run(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${n}) INSERT INTO audit (at, actor, action, record_ids) SELECT 1, 'x', '${action}', '[]' FROM n`)
    const log = async () => (await s.db.all<AuditEntry>("SELECT action FROM audit WHERE action IN ('vault.created', 'record.created')")).length
    await add(25000, 'login.failed')
    for (let i = 0; i < 200; i++) await vault.setAi(true)
    assert.equal(await log(), 2)
    // The log itself still has an end.
    await add(20100, 'secret.read')
    for (let i = 0; i < 200; i++) await vault.setAi(true)
    const count = async (where: string) => (await s.db.all<{ n: number }>(`SELECT COUNT(*) AS n FROM audit WHERE ${where}`))[0]!.n
    assert.equal(await count("action IN ('secret.read', 'record.created')"), 20000)
    // However much an AI tool reads, who signed in and what changed about the locks stays.
    assert.equal(await count("action = 'vault.created'"), 1)
    assert.equal(await count("action = 'login.failed'"), 500)
  } finally {
    await s.stop()
  }
})

test('files: none under the id of something else, none out of the trash for a token, and none lost when the trash is emptied', async () => {
  const s = await startServer()
  try {
    const { vault } = await createVault(s.url, 'test-code', 'pw')
    const content = new TextEncoder().encode('KEYSTORE') as Bytes
    const task = await vault.create({ kind: 'task', appId: 'a', title: 't', done: false, createdAt: 1 })
    const ai = await Vault.fromToken(s.url, await createToken(vault, 'Agent', { write: true, secrets: 'use' }, null))
    assert.match(await why(ai.api.putBytes(`/files/${task}`, new Uint8Array(100) as Bytes)), /already exists/)

    const id = await vault.uploadFile({ appId: 'a', name: 'upload.jks' }, content)
    assert.deepEqual(await ai.downloadFile(id), content)
    await vault.commit([{ remove: id }])
    assert.match(await why(ai.downloadFile(id)), /does not exist/)
    await vault.api.json('POST', '/revisions/restore', { items: [{ id, rev: 1 }] })
    assert.deepEqual(await vault.downloadFile(id), content)

    // The trash is emptied in another window, between the file and the record that names it.
    const put = ai.api.putBytes.bind(ai.api)
    ai.api.putBytes = async (path, bytes) => {
      await put(path, bytes)
      await vault.api.json('DELETE', '/revisions')
    }
    assert.deepEqual(await vault.downloadFile(await ai.uploadFile({ appId: 'a', name: 'second.jks' }, content)), content)
    await vault.sync()
    await vault.commit([{ remove: id }])
    await vault.api.json('DELETE', '/revisions')
    assert.deepEqual(await s.db.all('SELECT id FROM blobs WHERE id = ?', id), [])
  } finally {
    await s.stop()
  }
})
