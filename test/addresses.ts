import assert from 'node:assert/strict'
import { Api, type Status } from '../shared/api.ts'
import { createToken, createVault, setBrowsers, signIn, signInNewBrowser, turnOnSecond, unlock } from '../shared/auth.ts'
import { newCodeSecret } from '../shared/second.ts'
import type { App } from '../shared/model.ts'
import { Vault } from '../shared/vault.ts'
import { codeAt } from '../server/second.ts'

/** What both servers with many vaults have to do in the same way. */

const PASSWORD = 'ana has a long password'
const app = (name: string): App => ({ kind: 'app', name, slug: name.toLowerCase(), status: 'live' })
const ask = async (url: string, path: string, body?: object, headers: Record<string, string> = {}) => {
  const r = await fetch(`${url}/api${path}`, { method: body ? 'POST' : 'GET', headers: { ...(body && { 'Content-Type': 'application/json' }), ...headers }, body: body && JSON.stringify(body) })
  return { status: r.status, text: await r.text() }
}
const shape = (text: string) => text.replace(/"salt":"[\w-]{22}"/, '"salt":"…"').replace(/"browserOff":"[\w-]{43}"/, '"browserOff":"…"')

/** Needs open sign-ups. Nobody without the password finds out who has an account, or where the vault is. */
export async function strangersLearnNothing(url: string): Promise<void> {
  const made = await new Api(url).json<{ path: string; setupCode: string }>('POST', '/vaults', { name: 'ana' })
  assert.match(made.path, /^\/v\/u-[a-z0-9]{20}\/$/, 'the address says nothing about its owner')
  // Before there is a password, and after.
  const salt = async (login: string) => ask(url, '/salt', { login })
  const early = await salt('ana')
  const { vault } = await createVault(url + made.path.slice(0, -1), made.setupCode, PASSWORD)
  const [real, none, again, other] = [await salt(' Ana '), await salt('nobody'), await salt('nobody'), await salt('somebody')]
  assert.equal(real.status, 200)
  for (const x of [early, none, other]) assert.deepEqual([x.status, shape(x.text)], [200, shape(real.text)])
  assert.equal(none.text, again.text, 'asking twice does not show that it is made up')
  assert.notEqual(none.text, other.text)

  await vault.create(app('Shop'))
  const auth = 'A'.repeat(43)
  const ways = [{ method: 'password', auth }, { method: 'recovery', auth }, { method: 'passkey', id: 'x', auth }, { method: 'password', auth: 'not even one' }, {}]
  for (const way of ways.slice(0, 4)) assert.deepEqual(await ask(url, '/login', { login: 'ana', ...way }), await ask(url, '/login', { login: 'nobody', ...way }), JSON.stringify(way))
  const first = await signIn(url, ' Ana ', { password: PASSWORD })
  assert.equal(first.path, made.path)
  assert.deepEqual(first.vault.data.apps.map((a) => a.name), ['Shop'])
  assert.equal(first.vault.api.base, url + made.path.slice(0, -1))

  // The username is no address.
  for (const at of ['ana', 'nobody']) assert.deepEqual(await ask(`${url}/v/${at}`, '/status'), { status: 404, text: '{"error":"There is no vault at this address."}' })
  await assert.rejects(new Api(url).json('POST', '/vaults', { name: 'ana' }), /taken/)

  // With a code from the phone, the right password alone gets the same answer as a wrong one.
  const secret = newCodeSecret()
  const step = Math.floor(Date.now() / 30000)
  await turnOnSecond(vault, PASSWORD, secret, { code: codeAt(secret, step) })
  const wrong = await ask(url, '/login', { login: 'nobody', method: 'password', auth })
  await assert.rejects(signIn(url, 'ana', { password: PASSWORD }), (e: Error) => JSON.stringify({ error: e.message }) === wrong.text)
  assert.ok((await signIn(url, 'ana', { password: PASSWORD, code: codeAt(secret, step + 1) })).vault)
}

/** By username, for a password that only works in browsers that were used before. */
export async function newBrowsersNeedMore(url: string): Promise<void> {
  const made = await new Api(url).json<{ path: string; setupCode: string }>('POST', '/vaults', { name: 'ana' })
  const { vault, recoveryKey } = await createVault(url + made.path.slice(0, -1), made.setupCode, PASSWORD)
  await vault.create(app('Shop'))
  await setBrowsers(vault, PASSWORD, 'known', { recoveryKey })
  const key = vault.browserKey!
  const wrong = await ask(url, '/login', { login: 'nobody', method: 'password', auth: 'A'.repeat(43) })
  await assert.rejects(signIn(url, 'ana', { password: PASSWORD }), (e: Error) => JSON.stringify({ error: e.message }) === wrong.text, 'nothing says that it is turned on')
  const first = await signInNewBrowser(url, 'ana', PASSWORD, recoveryKey)
  assert.deepEqual([first.path, first.vault.browserKey, first.vault.data.apps.length], [made.path, key, 1])
  assert.ok((await signIn(url, 'ana', { password: PASSWORD, browserKey: key })).vault)

  // Turned off somewhere else. This browser finds out by itself, and to others it looks like any other account.
  await setBrowsers(vault, PASSWORD, 'all')
  const answers = await Promise.all(['ana', 'nobody'].map((login) => ask(url, '/salt', { login })))
  assert.equal(shape(answers[0]!.text), shape(answers[1]!.text))
  assert.equal((await signIn(url, 'ana', { password: PASSWORD, browserKey: key })).vault.browserKey, null)
}

/** Guessing gets slow for one username from one place, and for a name that does not exist in the same way. */
export async function guessingGetsSlow(url: string): Promise<void> {
  const made = await new Api(url).json<{ path: string; setupCode: string }>('POST', '/vaults', { name: 'ana' })
  await createVault(url + made.path.slice(0, -1), made.setupCode, PASSWORD)
  const guess = async (login: string) => (await ask(url, '/login', { login, method: 'password', auth: 'A'.repeat(43) })).status
  for (const login of ['ana', 'nobody']) {
    for (let i = 0; i < 5; i++) assert.equal(await guess(login), 401, `${login} ${i}`)
    assert.equal(await guess(login), 429, login)
  }
  // Whoever has the address of the vault is not held up by what strangers do with the username.
  await new Promise((r) => setTimeout(r, 1100))
  assert.ok(await unlock(url + made.path.slice(0, -1), PASSWORD))
}

/** A vault from before 0.7.114, which was kept and reached under the username. `old` is made without a password yet, and `restart` starts the server with the new version. */
export async function oldVaultsMove(url: string, setupCode: string, addressOf: (login: string) => Promise<string | undefined>): Promise<void> {
  const address = (await addressOf('ana'))!
  assert.match(address, /^k-[a-z0-9]{20}$/)
  const [now, before] = [`${url}/v/${address}`, `${url}/v/ana`]
  const { vault, recoveryKey } = await createVault(now, setupCode, PASSWORD)
  const appId = await vault.create(app('Shop'))
  await vault.commit([{ put: { kind: 'secret', appId, environmentId: 'e', key: 'KEY', order: 0, changedAt: 1 } as never, secret: 'made-up-value' }])

  const s = await signIn(url, 'ana', { password: PASSWORD })
  assert.equal(s.path, `/v/${address}/`)
  assert.deepEqual([...(await s.vault.readSecrets(s.vault.data.secrets.map((x) => x.id))).values()], ['made-up-value'])
  assert.equal((await signIn(url, 'ana', { recoveryKey })).path, `/v/${address}/`)
  assert.deepEqual((await new Api(now).json<Status>('GET', '/status')).hosted, { vault: true }, 'the username is not told')

  // The old address still works for an AI tool that was connected, and is not there for anybody else.
  const token = await createToken(vault, 'Claude Code', { write: true, secrets: 'use' }, null)
  const tool = await Vault.fromToken(before, token)
  await tool.create(app('Blog'))
  await vault.sync()
  assert.equal(vault.data.apps.length, 2)
  const nobody = await ask(`${url}/v/nobody`, '/status')
  assert.equal(nobody.status, 404)
  const auth = 'A'.repeat(43)
  for (const [path, body, headers] of [['/status'], ['/health'], ['/login', { method: 'password', auth }], ['/setup', { setupCode }], ['/records?since=0'], ['/status', undefined, { Authorization: `Bearer t.${'0'.repeat(20)}.${auth}` }], ['/status', undefined, { Authorization: `Bearer s.${auth}` }]] as [string, object?, Record<string, string>?][])
    assert.deepEqual(await ask(before, path, body, headers), nobody, path)
  await vault.setAi(false)
  await assert.rejects(Vault.fromToken(before, token), /AI access is turned off/, 'its program still hears why')
}
