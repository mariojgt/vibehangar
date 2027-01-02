import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Api, ApiError, type SignedIn, type Status } from '../shared/api.ts'
import { addPasskey, changePassword, createToken, createVault, fromPassword, getStatus, passwordProof, setBrowsers, unlock, unlockNewBrowser, unlockWithPasskey, unlockWithRecovery } from '../shared/auth.ts'
import { makeBackup, restoreBackup } from '../shared/backup.ts'
import { browserKeyOff, newBrowserKey, randomBytes, toB64, unwrapKeys, type WrappedKeys } from '../shared/crypto.ts'
import { changeLocks } from '../shared/rekey.ts'
import { Vault } from '../shared/vault.ts'
import { startServer } from './helpers.ts'

const PASSWORD = 'correct horse battery staple'
const says = (status: number, text: RegExp) => (e: unknown) => e instanceof ApiError && e.status === status && text.test(e.message)
const WRONG = says(401, /^Wrong password/)

async function fresh(t: { after: (f: () => Promise<void>) => void }, on = true) {
  const s = await startServer()
  t.after(s.stop)
  const { vault, recoveryKey } = await createVault(s.url, 'test-code', PASSWORD)
  const id = await vault.create({ kind: 'app', name: 'Shop', slug: 'shop', status: 'live' })
  if (on) await setBrowsers(vault, PASSWORD, 'known', { recoveryKey })
  return { url: s.url, db: s.db, vault, recoveryKey, id, key: vault.browserKey! }
}
const row = async (db: Awaited<ReturnType<typeof fresh>>['db']) => (await db.all<{ kdf: string; salt: string; password_keys: string; browser_key: string | null; browser_off: string | null }>('SELECT * FROM vault'))[0]!

test('the password alone opens nothing any more, not even a stolen database', async (t) => {
  const { url, db, vault, recoveryKey, key } = await fresh(t, false)
  assert.equal(key, null)
  await unlock(url, PASSWORD)
  await assert.rejects(setBrowsers(vault, PASSWORD, 'known'), ApiError, 'not without the recovery key')
  await assert.rejects(setBrowsers(vault, PASSWORD, 'known', { recoveryKey: recoveryKey.replace(/^..../, recoveryKey.startsWith('AAAA') ? 'BBBB' : 'AAAA') }), /recovery key/i)
  await assert.rejects(setBrowsers(vault, 'wrong', 'known', { recoveryKey }), says(403, /current password/))
  assert.deepEqual([vault.browserKey, (await getStatus(url)).browserKey], [null, undefined], 'nothing changed')

  await db.run('DELETE FROM attempts')
  await setBrowsers(vault, PASSWORD, 'known', { recoveryKey })
  assert.equal(vault.browserKey!.length, 32)
  assert.equal((await getStatus(url)).browserKey, true)
  await assert.rejects(unlock(url, PASSWORD), WRONG)
  await assert.rejects(unlock(url, PASSWORD, undefined, newBrowserKey()), WRONG)
  await assert.rejects(unlock(url, 'wrong', undefined, vault.browserKey!), WRONG)
  assert.equal((await unlock(url, PASSWORD, undefined, vault.browserKey!)).data.apps[0]!.name, 'Shop')

  // Somebody with the database and the right password still has nothing to try it on.
  const r = await row(db)
  const keys = JSON.parse(r.password_keys) as WrappedKeys
  await assert.rejects(unwrapKeys(keys, (await fromPassword(PASSWORD, r.salt, JSON.parse(r.kdf))).wrapKey, 'password'))
  await unwrapKeys(keys, (await fromPassword(PASSWORD, r.salt, JSON.parse(r.kdf), vault.browserKey)).wrapKey, 'password')
  for (const table of ['vault', 'audit', 'sessions', 'records']) assert.ok(!JSON.stringify(await db.all(`SELECT * FROM ${table}`)).includes(toB64(vault.browserKey!)), table)
})

test('a new browser gets in with the recovery key and the password, once', async (t) => {
  const { url, db, vault, recoveryKey, key } = await fresh(t)
  const sessions = async () => (await vault.api.json<SignedIn[]>('GET', '/sessions')).map((s) => s.via)
  const other = await unlockNewBrowser(url, PASSWORD, recoveryKey)
  assert.deepEqual(other.browserKey, key)
  assert.equal(other.data.apps.length, 1)
  assert.deepEqual((await sessions()).sort(), ['password', 'password'], 'the one of the recovery key is over')
  await unlock(url, PASSWORD, undefined, other.browserKey!)
  await assert.rejects(unlockNewBrowser(url, 'wrong', recoveryKey), WRONG)
  assert.ok(!(await sessions()).includes('recovery'))
  assert.equal((await db.all("SELECT 1 FROM audit WHERE action = 'browsers.known'")).length, 1)
})

test('a passkey, a token and the recovery key work as before, and the first two bring the key', async (t) => {
  const { url, vault, recoveryKey, key } = await fresh(t)
  const secret = randomBytes(32)
  await addPasskey(vault, await passwordProof(vault, PASSWORD), 'Phone', 'a-passkey-id-of-some-length', secret)
  assert.deepEqual((await unlockWithPasskey(url, 'a-passkey-id-of-some-length', secret)).browserKey, key)
  const tool = await Vault.fromToken(url, await createToken(vault, 'Tool', { write: true, secrets: 'reveal' }, null))
  assert.deepEqual([tool.data.apps.length, tool.browserKey], [1, null])
  assert.ok(!JSON.stringify(await tool.api.json('GET', '/session')).includes('browserKey'), 'an AI tool does not get it')

  // Somebody who forgot the password chooses a new one, and browsers that have the key only need that.
  const back = await unlockWithRecovery(url, recoveryKey)
  await changePassword(back, null, 'an entirely new password')
  assert.equal((await unlock(url, 'an entirely new password', undefined, key)).data.apps.length, 1)
  await assert.rejects(unlock(url, 'an entirely new password'), WRONG)
})

test('changing the password keeps it on, and a new key makes all other browsers new', async (t) => {
  const { url, vault, recoveryKey, key } = await fresh(t)
  await changePassword(vault, PASSWORD, 'the second password')
  assert.deepEqual(vault.browserKey, key)
  await unlock(url, 'the second password', undefined, key)
  await assert.rejects(unlock(url, 'the second password'), WRONG)
  // The owner did not ask for the recovery key twice: it was there when this was turned on.
  await setBrowsers(vault, 'the second password', 'known')
  assert.notDeepEqual(vault.browserKey, key)
  await assert.rejects(unlock(url, 'the second password', undefined, key), WRONG)
  assert.deepEqual((await unlockNewBrowser(url, 'the second password', recoveryKey)).browserKey, vault.browserKey)
})

test('turned off, every browser only needs the password, and a server cannot pretend that', async (t) => {
  const { url, db, vault, key } = await fresh(t)
  // What a server would do to get a password that it can try: say that the key is not needed.
  for (const lie of [toB64(randomBytes(32)), await browserKeyOff(newBrowserKey())]) {
    await db.run('UPDATE vault SET browser_off = ?', lie)
    await unlock(url, PASSWORD, undefined, key)
  }
  await setBrowsers(vault, PASSWORD, 'all')
  const s: Status = await getStatus(url)
  assert.deepEqual([vault.browserKey, s.browserKey, s.browserOff], [null, undefined, await browserKeyOff(key)])
  assert.equal((await row(db)).browser_key, null)
  for (const kept of [undefined, key]) assert.equal((await unlock(url, PASSWORD, undefined, kept)).browserKey, null)
  // Also for a browser that comes back much later.
  await changePassword(vault, PASSWORD, 'the second password')
  await unlock(url, 'the second password', undefined, key)
})

test('new encryption keys and a backup on another server keep it', async (t) => {
  const { url, db, vault, key } = await fresh(t)
  const recoveryKey = await changeLocks(vault, PASSWORD)
  assert.deepEqual((await unlock(url, PASSWORD, undefined, key)).browserKey, key)
  assert.deepEqual((await unlockNewBrowser(url, PASSWORD, recoveryKey)).browserKey, key)
  const sealed = (await row(db)).browser_key!
  // A page that knows nothing about the key must not take it away while it changes the others.
  const start = await vault.api.json<{ rows: number }>('POST', '/rekey/start', { currentAuth: await passwordProof(vault, PASSWORD) })
  assert.ok(start.rows > 0)
  const w = (x: string) => `v1.${toB64(randomBytes(60))}${x}`
  await assert.rejects(vault.api.json('POST', '/rekey/finish', { passwordKeys: { meta: w(''), secret: w('') }, recoveryKeys: { meta: w(''), secret: w('') }, recoveryAuth: toB64(randomBytes(32)) }), says(409, /Nothing was changed/))
  await vault.api.json('POST', '/rekey/cancel')
  assert.equal((await row(db)).browser_key, sealed)

  const text = (await makeBackup(vault.api)).join('')
  const other = await startServer()
  t.after(other.stop)
  await restoreBackup(other.url, 'test-code', text)
  await assert.rejects(unlock(other.url, PASSWORD), WRONG)
  assert.deepEqual((await unlock(other.url, PASSWORD, undefined, key)).browserKey, key)
  assert.deepEqual((await unlockNewBrowser(other.url, PASSWORD, recoveryKey)).browserKey, key)
})

test('an answer that gets lost changes nothing about where the password works', async (t) => {
  const { url, vault, recoveryKey } = await fresh(t, false)
  const real = Api.prototype.json
  const own = vault.api.json.bind(vault.api)
  vault.api.json = (async (method: string, path: string, body?: unknown) => {
    const answer = await real.call(vault.api, method, path, body)
    if (path === '/password') throw new ApiError(0, 'Could not reach Vibehangar.')
    return answer
  }) as typeof own
  await setBrowsers(vault, PASSWORD, 'known', { recoveryKey })
  await unlock(url, PASSWORD, undefined, vault.browserKey!)
})
