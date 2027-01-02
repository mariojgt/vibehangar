import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { Api, type AuditEntry, type PasskeyInfo } from '../shared/api.ts'
import { addPasskey, changePassword, createToken, createVault, getStatus, passwordProof, unlock, unlockWithPasskey, unlockWithRecovery } from '../shared/auth.ts'
import { randomBytes } from '../shared/crypto.ts'
import { changeLocks } from '../shared/rekey.ts'
import type { Vault } from '../shared/vault.ts'
import { startServer } from './helpers.ts'

let s: Awaited<ReturnType<typeof startServer>>
let v: Vault
let recoveryKey: string
const [id, secret] = ['a-passkey-of-a-laptop', randomBytes(32)]
const fresh = () => s.db.run('DELETE FROM attempts')
before(async () => {
  s = await startServer()
  ;({ vault: v, recoveryKey } = await createVault(s.url, 'test-code', 'first words'))
  await v.create({ kind: 'secret', appId: 'a', environmentId: 'e', key: 'K', order: 0, changedAt: 1 }, 'the value')
})
after(() => s.stop())

test('a passkey opens the vault, and only its own secret does', async () => {
  assert.equal((await getStatus(s.url)).passkeys, undefined)
  await assert.rejects(addPasskey(v, undefined, 'Laptop', id, secret), /password is not right|Invalid/)
  await fresh()
  await addPasskey(v, await passwordProof(v, 'first words'), ' Laptop ', id, secret)
  assert.equal((await getStatus(s.url)).passkeys, true)
  const there = await unlockWithPasskey(s.url, id, secret)
  const key = there.data.secrets[0]!
  assert.equal((await there.readSecrets([key.id])).get(key.id), 'the value')
  for (const [a, b] of [[id, randomBytes(32)], ['another-passkey-0000', secret]] as const) await assert.rejects(unlockWithPasskey(s.url, a, b), /does not open this vault/)
  await fresh()
  const [info] = await v.api.json<PasskeyInfo[]>('GET', '/passkeys')
  assert.deepEqual([info!.name, Object.keys(info!).sort()], ['Laptop', ['createdAt', 'id', 'lastUsedAt', 'name']])
  assert.ok(info!.lastUsedAt)
  // What is stored opens nothing: neither the secret nor what it sends is in the database.
  const row = JSON.stringify(await s.db.all('SELECT * FROM passkeys'))
  for (const part of [Buffer.from(secret).toString('base64'), Buffer.from(secret).toString('hex')]) assert.ok(!row.includes(part))
  assert.deepEqual((await v.api.json<AuditEntry[]>('GET', '/audit')).map((x) => x.action).filter((x) => /passkey/.test(x)), ['login.passkey', 'passkey.added'])
})

test('a passkey session still needs the password for what could lock the owner out', async () => {
  const there = await unlockWithPasskey(s.url, id, secret)
  await assert.rejects(addPasskey(there, undefined, 'Another', 'another-passkey-0001', randomBytes(32)), /password|Invalid/)
  await fresh()
  await assert.rejects(there.api.json('POST', '/recovery', {}), /password|Invalid/)
  await fresh()
  await assert.rejects(addPasskey(there, await passwordProof(there, 'first words'), 'Again', id, secret), /already added/)
  const token = await createToken(v, 'AI', { write: true, secrets: 'use' }, null)
  await assert.rejects(new Api(s.url, token).json('GET', '/passkeys'), /./)
})

test('a stolen recovery key cannot quietly become another way in', async () => {
  const thief = await unlockWithRecovery(s.url, recoveryKey)
  // It opens the vault, which is what it is for. Nothing can be changed before there is a new password, which the owner would notice.
  await thief.sync()
  const key = { id: 'passkey-of-a-thief-01', secret: randomBytes(32) }
  await assert.rejects(addPasskey(thief, undefined, 'Laptop 2', key.id, key.secret), /Choose a new password first/)
  await assert.rejects(createToken(thief, 'AI', { write: false, secrets: 'use' }, null), /Choose a new password first/)
  await assert.rejects(thief.create({ kind: 'app', name: 'X', slug: 'x', status: 'idea' }), /Choose a new password first/)
  for (const [method, path] of [['POST', '/recovery'], ['DELETE', '/sessions'], ['DELETE', '/vault'], ['POST', '/rekey/start'], ['POST', '/ai']] as const) await assert.rejects(thief.api.json(method, path, {}), /Choose a new password first/, path)

  // The thief goes on with a password of their own, and adds a passkey.
  await changePassword(thief, null, 'words of the thief')
  await addPasskey(thief, await passwordProof(thief, 'words of the thief'), 'Laptop 2', key.id, key.secret)
  await assert.rejects(unlock(s.url, 'first words'), /Wrong password/)
  // The owner takes the vault back, and that passkey is gone.
  const owner = await unlockWithRecovery(s.url, recoveryKey)
  await changePassword(owner, null, 'first words')
  await assert.rejects(unlockWithPasskey(s.url, key.id, key.secret), /does not open this vault/)
  await fresh()
  v = owner
  assert.deepEqual(await v.api.json<PasskeyInfo[]>('GET', '/passkeys'), [])
  await addPasskey(v, await passwordProof(v, 'first words'), 'Laptop', id, secret)
})

test('a removed passkey is out at once, and new encryption keys end all of them', async () => {
  const there = await unlockWithPasskey(s.url, id, secret)
  await v.api.json('POST', '/passkeys/remove', { id })
  await assert.rejects(there.sync(), /./)
  await assert.rejects(unlockWithPasskey(s.url, id, secret), /does not open this vault/)
  await fresh()
  assert.equal((await getStatus(s.url)).passkeys, undefined)
  await addPasskey(v, await passwordProof(v, 'first words'), 'Laptop', id, secret)
  await changeLocks(v, 'first words', () => {})
  await assert.rejects(unlockWithPasskey(s.url, id, secret), /does not open this vault/)
  await fresh()
  assert.equal((await unlock(s.url, 'first words')).data.secrets.length, 1)
})
