import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { Api, type AuditEntry, type PasskeyInfo } from '../shared/api.ts'
import { addPasskey, createToken, createVault, getStatus, passwordProof, unlock, unlockWithPasskey } from '../shared/auth.ts'
import { randomBytes } from '../shared/crypto.ts'
import { changeLocks } from '../shared/rekey.ts'
import type { Vault } from '../shared/vault.ts'
import { startServer } from './helpers.ts'

let s: Awaited<ReturnType<typeof startServer>>
let v: Vault
const [id, secret] = ['a-passkey-of-a-laptop', randomBytes(32)]
const fresh = () => s.db.run('DELETE FROM attempts')
before(async () => {
  s = await startServer()
  v = (await createVault(s.url, 'test-code', 'first words')).vault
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
