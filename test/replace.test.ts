import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createVault } from '../shared/auth.ts'
import { newId } from '../shared/crypto.ts'
import type { App, Connection, Environment, Leak, Live, Rec, Secret, Service } from '../shared/model.ts'
import { readVariables, setVariables } from '../shared/ops.ts'
import { actionsPage, settingsPage, type LiveRow } from '../shared/live.ts'
import { otherHost, PROVIDERS } from '../shared/providers.ts'
import { elsewhere, issuerOf, placesOf, replaceValue, valuesOf } from '../shared/replace.ts'
import { startServer } from './helpers.ts'

test('a key is replaced everywhere it is the same, and the rest is a list of what is left to do', async (t) => {
  const server = await startServer()
  t.after(server.stop)
  const { vault } = await createVault(server.url, 'test-code', 'correct horse battery')
  const d = () => vault.data
  const old = 'old-key-value-123456'
  const fresh = 'new-key-value-654321'
  const vercel = await vault.create({ kind: 'service', name: 'Vercel', provider: 'vercel', category: 'hosting', appIds: [] } as unknown as Service)
  const hetzner = await vault.create({ kind: 'service', name: 'My server', provider: 'hetzner', category: 'hosting', appIds: [], dashboardUrl: 'https://console.hetzner.cloud' } as unknown as Service)
  const app = (name: string, more: Partial<App> = {}) => vault.create({ kind: 'app', name, slug: name.toLowerCase(), status: 'live', repos: [], stack: [], ...more } as App)
  const shop = await app('Shop', { repos: [{ url: 'https://github.com/ana/shop' }], copies: [{ computer: 'Ana-Mac', path: '/code/shop/', seen: 1 }, { computer: 'Old-Mac', path: '/old/shop', seen: 1 }] })
  const api = await app('Api')
  const env = (appId: string, name: string, more: Partial<Environment> = {}) => vault.create({ kind: 'environment', appId, name, type: name === 'local' ? 'local' : 'production', ...more } as Environment)
  const local = await env(shop, 'local', { envFile: '.env.local' })
  const prod = await env(shop, 'production', { hostId: vercel })
  const server1 = await env(api, 'production', { hostId: hetzner })
  const put = (id: string, v: Record<string, string>) => setVariables(vault, vault.get<Rec<Environment>>(id)!, Object.entries(v).map(([key, value]) => ({ key, value })), { newId })
  await put(local, { MAIL_KEY: old, SHORT: 'abc', TEST_ONLY: 'x' })
  await put(prod, { MAIL_KEY: old, MAIL_URL: `smtp://user:${old}@mail.example`, SHORT: 'abc' })
  await put(server1, { MAILER_TOKEN: old, OTHER: 'something-else-entirely' })
  const c = await vault.create({ kind: 'connection', provider: 'vercel', name: 'Vercel', serviceId: vercel, updatePrice: false, projects: {} } as Connection)
  await vault.commit([{ live: true, put: { kind: 'live', connectionId: c, at: 1, account: 'a', notes: [], events: [], costs: [], domains: [], alerts: [], projects: [{ id: 'p', name: 'shop-web', repo: 'https://github.com/ana/shop', adminUrl: 'https://vercel.com/ana/shop-web', keys: [{ name: 'MAIL_KEY', at: ['production'] }] }] } as Live }])

  const secret = (envId: string, key: string) => d().secrets.find((s) => s.environmentId === envId && s.key === key)!
  const at = (id: string) => placesOf(d(), id).map((p) => `${p.app.name} ${p.env.name} ${p.secret.key}`)
  assert.deepEqual(at(secret(prod, 'MAIL_KEY').id), ['Shop production MAIL_KEY', 'Shop local MAIL_KEY', 'Api production MAILER_TOKEN'])
  assert.deepEqual(at(secret(prod, 'SHORT').id), ['Shop production SHORT'], 'the same short value may be a coincidence')
  assert.deepEqual(placesOf(d(), 'nothing'), [])

  const places = placesOf(d(), secret(prod, 'MAIL_KEY').id)
  const left = elsewhere(d(), places)
  assert.deepEqual(left.map((x) => [x.kind, x.app.name, x.kind === 'file' ? `${x.computer} ${x.path}` : `${x.name} ${x.keys} ${x.url}`]), [
    ['host', 'Shop', 'shop-web MAIL_KEY https://vercel.com/ana/shop-web/settings/environment-variables'],
    ['file', 'Shop', 'Ana-Mac /code/shop/.env.local'], ['file', 'Shop', 'Old-Mac /old/shop/.env.local'],
    ['server', 'Api', 'My server MAILER_TOKEN https://console.hetzner.cloud'],
  ])

  assert.deepEqual(left.flatMap((x) => (x.kind === 'file' ? x.command.replace(/^.*cli\.mjs /, '') : [])), ['env update shop local -o /code/shop/.env.local', 'env update shop local -o /old/shop/.env.local'])
  const evil = elsewhere({ ...d(), apps: d().apps.map((a) => (a.id === shop ? { ...a, localPath: '/code/shop/' } : a)) }, places.map((p) => ({ ...p, app: { ...p.app, localPath: '/code/shop/' }, env: { ...p.env, name: `x'; rm -rf "$HOME" \n` } })))
  assert.ok(evil.some((x) => x.kind === 'file' && x.command.endsWith(`env update shop 'x'\\''; rm -rf "$HOME" '`)), 'nothing in a name can run')
  const ids = places.map((p) => p.secret.id)
  const now = (list = ids) => list.map((id) => d().secrets.find((s) => s.id === id) ?? ({ id } as Rec<Secret>))
  const before = secret(prod, 'MAIL_KEY').changedAt
  const inside = await replaceValue(vault, now(), fresh)
  assert.deepEqual(inside.map((p) => [p.secret.key, p.env.name]), [['MAIL_URL', 'production']], 'the old value is inside another one too')
  assert.deepEqual([...(await vault.readSecrets(ids)).values()], [fresh, fresh, fresh])
  assert.equal((await readVariables(vault, server1)).find((x) => x.key === 'OTHER')!.value, 'something-else-entirely')
  assert.equal(placesOf(d(), ids[0]!).length, 3, 'they are still known to be the same')
  assert.ok(secret(prod, 'MAIL_KEY').changedAt >= before)
  assert.equal((await vault.api.json<unknown[]>('GET', `/records/${ids[0]}/versions`).catch(() => [0, 0])).length >= 1, true)

  await assert.rejects(replaceValue(vault, now(), fresh), /saved already/)
  await assert.rejects(replaceValue(vault, now(), ''), /Paste the new value/)
  await assert.rejects(replaceValue(vault, now([...ids, 'gone']), 'x'), /removed in the meantime/)

  const stale = now()
  // A test key and a live key have the same name and are not the same key.
  await put(prod, { MAIL_KEY: 'another-live-value-1' })
  await assert.rejects(replaceValue(vault, stale, 'third-value-000000'), /got another value in the meantime/)
  assert.deepEqual(valuesOf(d(), secret(local, 'MAIL_KEY')).map((v) => v.envs.map((e) => e.name)), [['local'], ['production']])
  assert.equal(issuerOf(d(), { ...secret(local, 'MAIL_KEY'), key: 'STRIPE_SECRET_KEY' } as Rec<Secret>).url, 'https://dashboard.stripe.com/apikeys')
})

test('a key that is only in the history of a repository is no news once it is replaced everywhere', async (t) => {
  const server = await startServer()
  t.after(server.stop)
  const { vault } = await createVault(server.url, 'test-code', 'correct horse battery')
  const leak = (where: Leak['where'], ...what: string[]): Leak => ({ where, file: '.env', what })
  const needs = { at: 1, tools: [], local: [], keys: [], optional: [], commands: [], files: [], phones: {}, leaks: [leak('repo', 'MAIL_KEY'), leak('history', 'MAIL_KEY', 'PAY_KEY'), leak('history', 'MAIL_KEY')] }
  const appId = await vault.create({ kind: 'app', name: 'Shop', slug: 'shop', status: 'live', repos: [], needs } as App)
  const env = async (name: string, MAIL_KEY: string) => {
    const e = vault.get<Rec<Environment>>(await vault.create({ kind: 'environment', appId, name, type: 'production' } as Environment))!
    await setVariables(vault, e, [{ key: 'MAIL_KEY', value: MAIL_KEY }], { newId })
    return () => vault.data.secrets.filter((s) => s.environmentId === e.id)
  }
  const [live, test] = [await env('production', 'the-live-value-1'), await env('staging', 'the-test-value-1')]
  const left = () => vault.data.apps[0]!.needs!.leaks!.map((x) => `${x.where} ${x.what.join()}`)
  // Nothing says which of the two values is in the history.
  await replaceValue(vault, live(), 'the-live-value-2')
  assert.deepEqual(left(), ['repo MAIL_KEY', 'history MAIL_KEY,PAY_KEY', 'history MAIL_KEY'])
  await replaceValue(vault, [...live(), ...test()], 'one-value-for-both')
  assert.deepEqual(left(), ['repo MAIL_KEY', 'history PAY_KEY'])
})

test('a link that names a service leads there, whatever an AI tool saved, and any other one says where it goes', () => {
  const github = (repo?: string) => actionsPage({ provider: 'github', repo } as LiveRow)
  assert.equal(github('https://github.com/ana/shop/'), 'https://github.com/ana/shop/settings/secrets/actions')
  for (const x of ['https://github.com.sign-in.example/ana/shop', 'http://github.com/ana/shop', 'https://github.com@sign-in.example/ana', 'https://sign-in.example/github.com/ana', 'https://github.com:8443/ana', 'javascript:alert(1)', undefined]) assert.equal(github(x), undefined, x)
  const host = (provider: 'vercel' | 'netlify' | 'railway', adminUrl: string) => settingsPage({ provider, adminUrl } as LiveRow)
  assert.equal(host('vercel', 'https://vercel.com/ana/shop'), 'https://vercel.com/ana/shop/settings/environment-variables')
  assert.equal(host('vercel', 'https://vercel.com/dashboard'), 'https://vercel.com/dashboard')
  assert.equal(host('netlify', 'https://app.netlify.com/projects/shop'), 'https://app.netlify.com/projects/shop/configuration/env')
  assert.equal(host('railway', 'https://railway.com/project/p1'), 'https://railway.com/project/p1')
  assert.deepEqual([host('vercel', 'https://vercel.com.sign-in.example/ana'), host('netlify', 'https://shop.netlify.app/'), host('railway', 'https://shop.up.railway.app/')], [undefined, undefined, undefined])

  assert.equal(otherHost('https://eu-west-1.console.aws.amazon.com/iam', 'aws'), undefined)
  assert.equal(otherHost('dashboard.stripe.com/apikeys', 'stripe'), undefined)
  assert.equal(otherHost('https://stripe.com.sign-in.example/apikeys', 'stripe'), 'stripe.com.sign-in.example')
  assert.equal(otherHost('https://notstripe.com/', 'stripe'), 'notstripe.com')
  // Names and pages that anybody can have at the service itself.
  for (const [provider, url, host] of [['google-cloud', 'https://sites.google.com/view/sign-in', 'sites.google.com'], ['auth0', 'https://ana.us.auth0.com/login', 'ana.us.auth0.com'], ['okta', 'https://ana.okta.com', 'ana.okta.com'], ['github', 'http://github.com/login', 'github.com']]) assert.equal(otherHost(url, provider), host)
  assert.deepEqual(PROVIDERS.filter((p) => otherHost(p.dashboard, p.id)).map((p) => p.id), [], 'the usual address of each counts as its own')
  assert.equal(otherHost('https://panel.ana.example', 'something-of-mine'), 'panel.ana.example')
  assert.equal(otherHost(undefined, 'stripe'), undefined)
})
