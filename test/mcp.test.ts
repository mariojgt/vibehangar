import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createMcpServer } from '../cli/mcp.ts'
import { scanProject } from '../cli/scan.ts'
import { createToken, createVault } from '../shared/auth.ts'
import type { Scopes } from '../shared/api.ts'
import { Vault } from '../shared/vault.ts'
import { startServer } from './helpers.ts'

const STRIPE = 'sk_live_do_not_leak_me_1234'
let s: Awaited<ReturnType<typeof startServer>>
let owner: Vault
let dir: string

before(async () => {
  s = await startServer()
  owner = (await createVault(s.url, 'test-code', 'pw')).vault
  dir = join(mkdtempSync(join(tmpdir(), 'vibehangar-')), 'shop')
  mkdirSync(join(dir, 'android'), { recursive: true })
  execFileSync('git', ['init', '-q', dir])
  execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', 'https://me:ghp_leak@github.com/me/shop.git'])
  writeFileSync(join(dir, '.gitignore'), '.env*\n!.env.example\n*.jks\n')
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'shop', scripts: { dev: 'next dev' }, dependencies: { next: '1', stripe: '1' } }))
  writeFileSync(join(dir, '.env'), `APP_URL=http://localhost:3000\nSTRIPE_SECRET_KEY=${STRIPE}\n`)
  writeFileSync(join(dir, '.env.production'), `NEXT_PUBLIC_SITE_URL=https://www.shop.dev\nSTRIPE_SECRET_KEY=${STRIPE}2\n`)
  writeFileSync(join(dir, '.env.example'), 'STRIPE_SECRET_KEY=\nRESEND_API_KEY=\n')
  writeFileSync(join(dir, 'android/upload.jks'), 'KEYSTORE-BYTES-77')
})
after(async () => {
  rmSync(join(dir, '..'), { recursive: true, force: true })
  await s.stop()
})

async function client(scopes: Scopes) {
  const token = await createToken(owner, `mcp ${scopes.write} ${scopes.secrets}`, scopes, null)
  const server = createMcpServer(() => Vault.fromToken(s.url, token), 'test')
  const c = new Client({ name: 'test', version: '1' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await Promise.all([server.connect(a), c.connect(b)])
  const seen: string[] = []
  const call = async (name: string, args: object = {}) => {
    const r = (await c.callTool({ name, arguments: args as Record<string, unknown> })) as { isError?: boolean; content: { text: string }[] }
    seen.push(r.content[0]!.text)
    return { error: !!r.isError, text: r.content[0]!.text }
  }
  return { c, call, seen }
}

test('scanning finds env files, services, domains and key files', () => {
  const r = scanProject(dir)
  assert.equal(r.repo, 'https://github.com/me/shop')
  assert.deepEqual(r.stack, ['Next.js'])
  assert.deepEqual(r.envs.map((e) => [e.file, e.name, e.type]), [['.env', 'local', 'local'], ['.env.production', 'production', 'production']])
  assert.deepEqual(r.domains, [{ name: 'shop.dev', env: 'production' }])
  assert.deepEqual(r.providers.sort(), ['resend', 'stripe'])
  assert.deepEqual(r.files, [{ path: 'android/upload.jks', purpose: 'Android signing key' }])
  assert.deepEqual(r.missing, ['RESEND_API_KEY'])
})

test('an agent can do the whole job without ever seeing a secret', async () => {
  const { call, seen, c } = await client({ write: true, secrets: 'use' })
  assert.equal((await c.listTools()).tools.length, 24)
  assert.equal((await call('scan_project', { path: dir })).error, false)
  assert.match((await call('overview')).text, /"apps": \[\]/)
  assert.equal((await call('scan_project', { path: dir, save: true, includeFiles: true })).error, false)

  const app = JSON.parse((await call('get_app', { app: dir })).text)
  assert.equal(app.name, 'shop')
  assert.deepEqual(app.environments.map((e: { name: string }) => e.name), ['production', 'local'])
  assert.equal(app.environments[0].variables[1].service, 'Stripe')
  assert.equal(app.files[0].name, 'upload.jks')
  assert.match(app.setup, /npm run dev/)

  // Same scan twice changes nothing.
  const again = JSON.parse((await call('scan_project', { path: dir, save: true })).text)
  assert.ok(again.saved.includes('.env: 0 added, 0 changed, 2 the same'))

  assert.equal((await call('save_service', { service: 'Stripe', cost: { amount: 10, currency: 'usd', interval: 'month' }, account: 'me@example.com' })).error, false)
  assert.equal((await call('save_service', { provider: 'Vercel', addApps: ['shop'] })).error, false)
  assert.equal((await call('save_environment', { app: 'shop', name: 'production', runsOn: 'Vercel' })).error, false)
  assert.equal((await call('save_task', { app: 'shop', title: 'Rotate keys' })).error, false)
  assert.match((await call('get_diagram', { app: 'shop' })).text, /runs on/)
  assert.match((await call('cost_report')).text, /"perMonth": "\$10"/)
  assert.match((await call('search', { query: 'stripe' })).text, /STRIPE_SECRET_KEY/)

  assert.equal((await call('generate_secret', { app: 'shop', environment: 'production', key: 'APP_KEY' })).error, false)
  assert.equal((await call('generate_secret', { app: 'shop', environment: 'production', key: 'APP_KEY' })).error, true)

  assert.match((await call('write_env_file', { app: 'shop', environment: 'production' })).text, /already exists/)
  const out = join(dir, '.env.copy')
  assert.equal((await call('write_env_file', { app: 'shop', environment: 'production', path: out })).error, false)
  const written = readFileSync(out, 'utf8')
  assert.match(written, new RegExp(`STRIPE_SECRET_KEY=${STRIPE}2`))
  const generated = /APP_KEY=(.{40})/.exec(written)![1]!
  assert.equal(statSync(out).mode & 0o777, 0o600)

  // Git would pick these up, so they are refused.
  const unsafe = join(dir, 'config.txt')
  assert.match((await call('write_env_file', { app: 'shop', environment: 'production', path: unsafe })).text, /Git would commit/)
  assert.equal(existsSync(unsafe), false)

  // The file name of an environment is a saved value. It must not lead out of the project.
  const prod = owner.data.environments.find((e) => e.name === 'production') ?? (await owner.sync(), owner.data.environments.find((e) => e.name === 'production')!)
  const envFile = prod.envFile
  await owner.patch(prod.id, { envFile: '../escaped.env' })
  assert.match((await call('write_env_file', { app: 'shop', environment: 'production' })).text, /is not inside/)
  assert.equal(existsSync(join(dir, '../escaped.env')), false)
  await owner.patch(prod.id, { envFile })

  assert.match((await call('reveal_secret', { app: 'shop', environment: 'local', key: 'STRIPE_SECRET_KEY' })).text, /not show them/)
  for (const text of seen) for (const [what, secret] of Object.entries({ STRIPE, generated, repoToken: 'ghp_leak', keystore: 'KEYSTORE-BYTES-77' })) assert.ok(!text.includes(secret), `${what} reached the agent in: ${text.slice(Math.max(0, text.indexOf(secret) - 60), text.indexOf(secret) + 20)}`)
})

test('access levels hold: read-only cannot write, reveal shows values', async () => {
  const reader = await client({ write: false, secrets: 'none' })
  assert.equal((await reader.call('get_app', { app: 'shop' })).error, false)
  assert.match((await reader.call('save_app', { app: 'shop', notes: 'x' })).text, /read-only/)
  assert.match((await reader.call('write_env_file', { app: 'shop', environment: 'local', path: join(dir, '.env.x') })).text, /cannot use secret values/)
  const full = await client({ write: false, secrets: 'reveal' })
  assert.equal((await full.call('reveal_secret', { app: 'shop', environment: 'local', key: 'STRIPE_SECRET_KEY' })).text, STRIPE)
})

test('deleting an app removes what is inside and keeps shared services', async () => {
  const { call } = await client({ write: true, secrets: 'none' })
  const id = JSON.parse((await call('get_app', { app: 'shop' })).text).id as string
  assert.equal((await call('delete_item', { id })).error, false)
  await owner.sync()
  const d = owner.data
  assert.deepEqual([d.apps.length, d.environments.length, d.secrets.length, d.files.length, d.tasks.length], [0, 0, 0, 0, 0])
  assert.ok(d.services.length >= 2 && d.services.every((x) => !x.appIds.length))
})
