import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { codeAt } from '../server/second.ts'
import { Api, ApiError, type SecondStep, type Status } from '../shared/api.ts'
import { changePassword, createToken, createVault, turnOffSecond, turnOnSecond, unlock, unlockWithRecovery } from '../shared/auth.ts'
import { parseToken, splitSecret } from '../shared/crypto.ts'
import { qr } from '../shared/qr.ts'
import { codeLink, newCodeSecret, newDevice, secretBytes } from '../shared/second.ts'
import { startServer } from './helpers.ts'

const PASSWORD = 'correct horse battery staple'
const code = (secret: string, steps = 0) => codeAt(secret, Math.floor(Date.now() / 30000) + steps)
const says = (status: number, text: RegExp) => (e: unknown) => e instanceof ApiError && e.status === status && text.test(e.message)
const WRONG = says(401, /^The password or the code is not right\. After a few wrong ones, wait/)

/** Each test has a vault of its own. */
async function fresh(t: { after: (f: () => Promise<void>) => void }) {
  const own = await startServer()
  t.after(own.stop)
  const { vault, recoveryKey } = await createVault(own.url, 'test-code', PASSWORD)
  const secret = newCodeSecret()
  return { url: own.url, db: own.db, vault, recoveryKey, secret, state: () => vault.api.json<SecondStep>('GET', '/second') }
}

test('codes are the ones of the standard', () => {
  // RFC 6238, appendix B: the secret is the digits from 1 to 0, twice.
  const digits = '1234567890'.repeat(2)
  const bits = Array.from(digits, (c) => c.charCodeAt(0).toString(2).padStart(8, '0')).join('')
  const secret = bits.match(/.{5}/g)!.map((x) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[parseInt(x, 2)]).join('')
  assert.equal(new TextDecoder().decode(secretBytes(secret)), digits)
  for (const [time, expected] of [[59, '94287082'], [1111111109, '07081804'], [1111111111, '14050471'], [1234567890, '89005924'], [2000000000, '69279037'], [20000000000, '65353130']] as const)
    assert.equal(codeAt(secret, Math.floor(time / 30)), expected.slice(2))
  assert.match(newCodeSecret(), /^[A-Z2-7]{32}$/)
  for (const bad of ['', 'abc', `${secret.slice(1)}1`, 5, null]) assert.equal(secretBytes(bad), undefined)
  assert.equal(codeLink(secret, 'a b@example.com'), `otpauth://totp/Vibehangar%3Aa%20b%40example.com?secret=${secret}&issuer=Vibehangar`)
})

test('the picture stays the one that real readers could read', () => {
  const print = (text: string) => createHash('sha256').update(qr(text).map((r) => r.map(Number).join('')).join('\n')).digest('hex').slice(0, 16)
  assert.deepEqual(['a', 'otpauth://totp/x?secret=ABC', 'b'.repeat(100), 'c'.repeat(150), 'd'.repeat(213)].map((x) => [qr(x).length, print(x)]), [[21, 'e8ab680854e4019c'], [29, '073ffb1da92c13a7'], [41, '0339ecfa2cbd2d4d'], [49, 'c2a3fb5dd1e5ce67'], [57, '3a594c930770a919']])
  assert.throws(() => qr('e'.repeat(214)), /too long/)
  for (const name of ['иванов.александр.петрович@example.com', '🛩'.repeat(60), 'a'.repeat(200), 'half \ud83d']) assert.ok(qr(codeLink(newCodeSecret(), name)).length)
})

test('a new browser needs the code, and one that gave it is known for a while', async (t) => {
  const { url, db, vault, secret, state } = await fresh(t)
  assert.deepEqual(await state(), { on: false, since: null, devices: 0 })
  await assert.rejects(turnOnSecond(vault, 'not the password', secret, { code: code(secret) }), says(403, /password/))
  await assert.rejects(turnOnSecond(vault, PASSWORD, secret, { code: code(newCodeSecret()) }), says(400, /code is not right/))
  const device = newDevice()
  await turnOnSecond(vault, PASSWORD, secret, { code: code(secret), device })
  await assert.rejects(turnOnSecond(vault, PASSWORD, newCodeSecret(), { code: '123456' }), says(409, /already/))
  assert.equal((await new Api(url).json<Status>('GET', '/status')).second, true)
  assert.ok(!JSON.stringify(await new Api(url).json('GET', '/status')).includes(secret))

  await assert.rejects(unlock(url, PASSWORD), says(428, /code/))
  await assert.rejects(unlock(url, 'not the password'), says(428, /code/), 'says nothing about the password')
  await assert.rejects(unlock(url, 'not the password', { code: code(secret) }), WRONG)
  await assert.rejects(unlock(url, PASSWORD, { code: '000000' }), WRONG)
  await assert.rejects(unlock(url, PASSWORD, { code: code(secret, -1) }), WRONG, 'a code works once')
  const now = code(secret, 1)
  const other = newDevice()
  await unlock(url, PASSWORD, { code: ` ${now.slice(0, 3)} ${now.slice(3)}`, device: other })
  await assert.rejects(unlock(url, PASSWORD, { code: now }), WRONG, 'not even within its half minute')

  assert.ok(await unlock(url, PASSWORD, { device }))
  assert.ok(await unlock(url, PASSWORD, { device: other }))
  await assert.rejects(unlock(url, 'not the password', { device }), says(401, /^Wrong password\.$/))
  await assert.rejects(unlock(url, PASSWORD, { device: 'made-up' }), says(428, /code/))
  assert.equal((await state()).devices, 2)
  // After a month it is asked again.
  await db.run('UPDATE trusted SET expires = expires - 2592000001')
  await assert.rejects(unlock(url, PASSWORD, { device }), says(428, /code/))
  // Neither the code's secret nor what a browser keeps is in a backup or in the log.
  const all = JSON.stringify([await vault.api.json('GET', '/backup'), await vault.api.json('GET', '/audit')])
  assert.ok(!all.includes(secret) && !all.includes(device))
})

test('guessing the code gets nowhere, from any address, and says nothing about the password', async (t) => {
  const { url, db, vault, secret } = await fresh(t)
  await turnOnSecond(vault, PASSWORD, secret, { code: code(secret) })
  // As if each try came from another address.
  const elsewhere = () => db.run('DELETE FROM attempts')
  const wait = async () => ((await db.all('SELECT until FROM second')) as { until: number }[])[0]!.until - Date.now()
  for (let i = 0; i < 4; i++) {
    await elsewhere()
    await assert.rejects(unlock(url, PASSWORD, { code: '000000' }), WRONG)
    assert.ok((await wait()) <= 0)
  }
  for (let i = 0; i < 6; i++) {
    await elsewhere()
    await assert.rejects(unlock(url, PASSWORD, { code: '000000' }), WRONG)
    await db.run('UPDATE second SET until = 0')
  }
  await elsewhere()
  await assert.rejects(unlock(url, PASSWORD, { code: '000000' }), WRONG)
  assert.ok((await wait()) > 55_000, 'over a minute after the eleventh')
  await elsewhere()
  // Now even the right code comes too soon. It gets the same answer as a wrong password, which is not counted here.
  await assert.rejects(unlock(url, PASSWORD, { code: code(secret, 1) }), WRONG)
  await assert.rejects(unlock(url, 'not the password', { code: code(secret, 1) }), WRONG)
  const before = await wait()
  await assert.rejects(unlock(url, PASSWORD, { code: '000000' }), WRONG)
  assert.ok((await wait()) <= before, 'somebody who goes on trying does not make it longer')
  await elsewhere()
  await db.run('UPDATE second SET until = 1')
  await unlock(url, PASSWORD, { code: code(secret, 1) })
  assert.deepEqual({ ...(await db.all<object>('SELECT wrong, until FROM second'))[0] }, { wrong: 0, until: 0 })
})

test('the owner hears about somebody who has the password, and not about their own typing mistakes', async (t) => {
  const { url, db, vault, secret } = await fresh(t)
  const again = () => db.run('UPDATE second SET last = 0')
  await turnOnSecond(vault, PASSWORD, secret, { code: code(secret) })
  const mine = newDevice()
  await again()
  await assert.rejects(unlock(url, PASSWORD, { code: '000000', device: mine }), WRONG)
  assert.equal((await unlock(url, PASSWORD, { code: code(secret), device: mine })).stoppedTries, 0)
  await assert.rejects(unlock(url, PASSWORD, { code: '000000', device: newDevice() }), WRONG)
  await assert.rejects(unlock(url, 'not the password', { code: '000000', device: newDevice() }), WRONG)
  // A moment later, which is what somebody would choose who knows when the owner signs in.
  const v = await unlock(url, PASSWORD, { device: mine })
  assert.deepEqual([v.stoppedTries, v.wrongTries], [1, 1])
  assert.equal((await unlock(url, PASSWORD, { device: mine })).stoppedTries, 0)
})

test('without the phone: the recovery key opens the vault and removes the code', async (t) => {
  const { url, vault, recoveryKey, secret } = await fresh(t)
  await turnOnSecond(vault, PASSWORD, secret, { code: code(secret) })
  const v = await unlockWithRecovery(url, recoveryKey)
  await assert.rejects(turnOffSecond(v, PASSWORD), says(403, /new password first/))
  await changePassword(v, null, 'another long password here')
  assert.deepEqual(await v.api.json('GET', '/second'), { on: false, since: null, devices: 0 })
  assert.ok(await unlock(url, 'another long password here'))
})

test('a new password and "lock all others" make every other browser give a code again', async (t) => {
  const { url, vault, secret, state } = await fresh(t)
  const [first, second] = [newDevice(), newDevice()]
  await turnOnSecond(vault, PASSWORD, secret, { code: code(secret), device: first })
  await unlock(url, PASSWORD, { code: code(secret, 1), device: second })
  assert.equal((await state()).devices, 2)
  await changePassword(vault, PASSWORD, 'another long password here', second)
  await assert.rejects(unlock(url, 'another long password here', { device: first }), says(428, /code/))
  assert.ok(await unlock(url, 'another long password here', { device: second }), 'the browser that changed it is still known')
  await vault.api.json('DELETE', '/sessions', { device: 'made-up' })
  await assert.rejects(unlock(url, 'another long password here', { device: second }), says(428, /code/))
  await vault.api.json('DELETE', '/sessions', { device: newDevice() })
  assert.equal((await state()).devices, 0, 'a browser that was not known does not become it')
  await assert.rejects(turnOffSecond(vault, PASSWORD), says(403, /password/))
  await turnOffSecond(vault, 'another long password here')
  assert.equal((await state()).on, false)
  assert.ok(await unlock(url, 'another long password here'))
})

test('a token cannot see or change any of it', async (t) => {
  const { url, vault } = await fresh(t)
  const { id, secret } = parseToken(await createToken(vault, 'AI', { write: true, secrets: 'reveal' }, null))
  const api = new Api(url, `t.${id}.${(await splitSecret(secret, 'token')).auth}`)
  assert.ok(await api.json('GET', '/session'))
  for (const [method, path] of [['GET', '/second'], ['POST', '/second'], ['POST', '/second/off']] as const)
    await assert.rejects(api.json(method, path, method === 'POST' ? {} : undefined), says(403, /Only you/))
  assert.equal((await vault.api.json<SecondStep>('GET', '/second')).on, false)
})
