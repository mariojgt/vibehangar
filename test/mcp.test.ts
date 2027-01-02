import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createMcpServer } from '../cli/mcp.ts'
import { scanProject } from '../cli/scan.ts'
import { createToken, createVault } from '../shared/auth.ts'
import type { Scopes } from '../shared/api.ts'
import type { Secret } from '../shared/model.ts'
import { newId } from '../shared/crypto.ts'
import { setVariables } from '../shared/ops.ts'
import { findIssues } from '../shared/report.ts'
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
  assert.equal((await c.listTools()).tools.length, 26)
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
  const unsafe = join(dir, 'config.env')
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

test('an AI tool links apps that belong together', async () => {
  const { call } = await client({ write: true, secrets: 'none' })
  const about = async (app: string) => (JSON.parse((await call('get_app', { app })).text) as { worksWith: string[] }).worksWith
  await call('save_app', { name: 'Shop backend', worksWith: ['shop'] })
  assert.deepEqual([await about('shop'), await about('shop-backend')], [['Shop backend'], [(JSON.parse((await call('get_app', { app: 'shop' })).text) as { name: string }).name]])
  assert.equal((await call('save_app', { app: 'shop', notes: 'changed', worksWith: ['no such app'] })).error, true)
  assert.doesNotMatch((await call('get_app', { app: 'shop' })).text, /changed/)
  // The link is saved with the other app, and this removes it there.
  await call('save_app', { app: 'shop', worksWith: [] })
  assert.deepEqual([await about('shop'), await about('shop-backend')], [[], []])
  await call('delete_item', { id: (JSON.parse((await call('get_app', { app: 'shop-backend' })).text) as { id: string }).id })
})

test('an AI tool reads and corrects what an app is, and its categories', async () => {
  const { call } = await client({ write: true, secrets: 'none' })
  const about = async () => JSON.parse((await call('get_app', { app: 'shop' })).text) as { types: string[]; categories?: string[] }
  const before = await about()
  assert.equal((await call('save_app', { app: 'shop', types: ['server', 'ios'], categories: ['Work', 'work', 'A, B'] })).error, false)
  assert.deepEqual([(await about()).types, (await about()).categories], [['ios', 'server'], ['work', 'A', 'B']])
  assert.equal((await call('save_app', { app: 'shop', types: ['hologram'] })).error, true)
  await call('save_app', { app: 'shop', types: [], categories: [] })
  assert.deepEqual((await about()).types, before.types, 'back to what the code says')
  assert.match((await call('overview')).text, /"types": \[/)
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

test('values do not slip into what a token without access to them can read', async () => {
  const root = mkdtempSync(join(tmpdir(), 'vibehangar-leak-'))
  const here = join(root, 'leaky')
  const put = (file: string, text: string) => (mkdirSync(join(here, file, '..'), { recursive: true }), writeFileSync(join(here, file), text))
  const OLD = 'sk_live_OLD_BUT_REAL_KEY', TAIL = 'kQ3xabSECRETTAIL9Zq1mN'
  const SPOKEN = ['spoken', 'word', '1'].join('-')
  const line = (what: string) => `-----${what} PRIVATE KEY-----`
  put('.env', `# From the dashboard, under API keys
# STRIPE_SECRET_KEY=${OLD}
STRIPE_SECRET_KEY=sk_test_123
# DATABASE_URL: postgres://admin:${SPOKEN}@db.example.net/shop
DATABASE_URL=postgres://localhost/shop
PRIVATE_KEY=${line('BEGIN')}
MIIEvQIBADANBgkqhkiG9w0BAQEFAASC
${TAIL}==
${line('END')}
NEXT=1
`)
  try {
    const use = await client({ write: true, secrets: 'use' })
    const none = await client({ write: true, secrets: 'none' })
    const ok = async (name: string, args: object) => {
      const r = await use.call(name, args)
      assert.ok(!r.error, r.text)
      return r.text
    }
    await ok('scan_project', { path: here, save: true })
    const app = JSON.parse((await none.call('get_app', { app: 'leaky' })).text)
    assert.deepEqual(app.environments[0].variables.map((v: { key: string; note?: string }) => [v.key, v.note]), [['STRIPE_SECRET_KEY', 'From the dashboard, under API keys'], ['DATABASE_URL', undefined], ['PRIVATE_KEY', undefined], ['NEXT', undefined]])

    // Written under a name that the scanner repeats, or as instructions, a value would come back as text.
    for (const name of ['.python-version', '.nvmrc', 'README.md', 'requirements.txt']) assert.match((await use.call('write_env_file', { app: 'leaky', environment: 'local', path: join(root, 'x', name) })).text, /not the name of a .env file/)
    put('notes/private.txt', 'MADE-UP PRIVATE BYTES')
    await ok('save_file', { app: 'leaky', path: join(here, 'notes/private.txt') })
    assert.match((await use.call('write_file', { app: 'leaky', file: 'private.txt', path: join(root, 'x/.python-version') })).text, /keeps its name/)
    put('.python-version', 'MADE-UP PRIVATE BYTES\n')
    put('.nvmrc', `${SPOKEN}\n`)
    put('requirements.txt', 'flask\n')
    put('package.json', '{}')
    const tools = JSON.parse(await ok('scan_project', { path: here })).needs.tools as { id: string; version?: string }[]
    assert.deepEqual(tools.filter((t) => t.version), [])
    put('.nvmrc', 'v22.11.0\n')
    put('.python-version', '3.12\n')
    assert.deepEqual((JSON.parse(await ok('scan_project', { path: here })).needs.tools as typeof tools).map((t) => [t.id, t.version]), [['node', '22.11.0'], ['python', '3.12']])
    for (const secret of [OLD, TAIL, SPOKEN, 'PRIVATE BYTES']) assert.ok(![...use.seen, ...none.seen].join().includes(secret), secret)

    // A note from before this was fixed is not shown, is reported, and goes away with the next scan.
    await owner.sync()
    const old = owner.data.secrets.find((x) => x.key === 'STRIPE_SECRET_KEY' && x.appId === app.id)!
    await owner.patch<Secret>(old.id, { note: `STRIPE_SECRET_KEY=${OLD}` })
    assert.ok(!(await none.call('get_app', { app: 'leaky' })).text.includes(OLD))
    assert.ok(findIssues(owner.data).some((i) => i.title === 'A note holds what looks like a key'))
    put('.env', 'STRIPE_SECRET_KEY=sk_test_123\n')
    await ok('scan_project', { path: here, save: true })
    await owner.sync()
    assert.equal(owner.get<Secret>(old.id)!.note, undefined)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('writing a .env file never throws away a key that is only on disk', async () => {
  const root = mkdtempSync(join(tmpdir(), 'vibehangar-lost-'))
  const here = join(root, 'keeper')
  mkdirSync(here)
  const file = join(here, '.env')
  try {
    const use = await client({ write: true, secrets: 'use' })
    writeFileSync(join(here, 'package.json'), '{}')
    writeFileSync(file, 'A=1\nB=2\n')
    assert.ok(!(await use.call('scan_project', { path: here, save: true })).error)
    const write = () => use.call('write_env_file', { app: 'keeper', environment: 'local', overwrite: true })
    writeFileSync(file, 'A=1\nB=changed-here\nONLY_HERE=3\nEMPTY=\n')
    const refused = await write()
    assert.ok(refused.error)
    assert.match(refused.text, /has ONLY_HERE, and keeper local does not/)
    assert.match(readFileSync(file, 'utf8'), /ONLY_HERE=3/)
    const kept = JSON.parse((await use.call('write_env_file', { app: 'keeper', environment: 'local', update: true })).text)
    assert.deepEqual([kept.changed, kept.added, kept.onlyInFile], [['B'], [], ['ONLY_HERE', 'EMPTY']])
    assert.equal(readFileSync(file, 'utf8'), 'A=1\nB=2\nONLY_HERE=3\nEMPTY=\n')
    // The value that only the file had is in the app now.
    assert.match(kept.keptOldFile, /value for B that was not saved anywhere, so it is now among the files of keeper/)
    await owner.sync()
    const app = owner.data.apps.find((a) => a.slug === 'keeper')!
    const files = () => owner.data.files.filter((f) => f.appId === app.id)
    assert.deepEqual(files().map((f) => f.name), ['.env'])
    assert.equal(Buffer.from(await owner.downloadFile(files()[0]!.id)).toString(), 'A=1\nB=changed-here\nONLY_HERE=3\nEMPTY=\n')
    // One that was in the vault before needs no copy, and a file that Git would commit is refused before anything is saved.
    const envId = owner.data.environments.find((e) => e.appId === app.id)!
    for (const value of ['the-first-long-value', 'the-second-long-value']) await setVariables(owner, envId, [{ key: 'B', value }], { newId })
    writeFileSync(file, 'A=1\nB=the-first-long-value\n')
    assert.equal(JSON.parse((await use.call('write_env_file', { app: 'keeper', environment: 'local', update: true })).text).keptOldFile, undefined)
    assert.match(readFileSync(file, 'utf8'), /B=the-second-long-value/)
    writeFileSync(file, 'A=1\nB=made-by-hand-here\n')
    const reader = await client({ write: false, secrets: 'use' })
    const no = await reader.call('write_env_file', { app: 'keeper', environment: 'local', update: true })
    assert.match(no.text, /a value for B that is not saved in Vibehangar, and this token may not save it\. Nothing was changed/)
    assert.equal(readFileSync(file, 'utf8'), 'A=1\nB=made-by-hand-here\n')
    execFileSync('git', ['init', '-q', here])
    assert.match((await write()).text, /Git would commit/)
    rmSync(join(here, '.git'), { recursive: true })
    await owner.sync()
    assert.equal(files().length, 1)
    await setVariables(owner, envId, [{ key: 'B', value: '2' }], { newId })
    // Without it the file is replaced, and the tool hears which values were different.
    writeFileSync(file, 'A=1\nB=changed-here\n')
    const done = JSON.parse((await write()).text)
    assert.deepEqual([done.keys, done.replacedOtherValues], [['A', 'B'], ['B']])
    assert.ok(!use.seen.join().includes('changed-here'))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('two projects in folders of the same name stay two apps', async () => {
  const root = mkdtempSync(join(tmpdir(), 'vibehangar-twins-'))
  const make = (client: string, value: string) => {
    const here = join(root, client, 'backend')
    mkdirSync(here, { recursive: true })
    writeFileSync(join(here, 'package.json'), '{}')
    writeFileSync(join(here, '.env'), `SESSION_SECRET=${value}\n`)
    return here
  }
  try {
    const use = await client({ write: true, secrets: 'reveal' })
    const [one, two] = [make('ana', 'value-of-ana'), make('ben', 'value-of-ben')]
    for (const path of [one, two, one]) {
      const r = await use.call('scan_project', { path, save: true })
      assert.ok(!r.error, r.text)
      assert.equal(/There already was an app called backend/.test(r.text), path === two)
    }
    await owner.sync()
    const apps = owner.data.apps.filter((a) => a.name === 'backend')
    assert.deepEqual(apps.map((a) => [a.slug, a.localPath]).sort(), [['backend', one], ['backend-2', two]])
    for (const [app, value] of [[one, 'value-of-ana'], [two, 'value-of-ben']]) assert.equal((await use.call('reveal_secret', { app, environment: 'local', key: 'SESSION_SECRET' })).text, value)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('scanning again keeps a saved value that is newer than the file, or that the file has empty', async () => {
  const root = mkdtempSync(join(tmpdir(), 'vibehangar-again-'))
  const here = join(root, 'again')
  mkdirSync(join(here, 'apps/web'), { recursive: true })
  mkdirSync(join(here, 'apps/api'), { recursive: true })
  const put = (file: string, text: string, ago = 0) => (writeFileSync(join(here, file), text), utimesSync(join(here, file), new Date(Date.now() - ago), new Date(Date.now() - ago)))
  try {
    const use = await client({ write: true, secrets: 'reveal' })
    const ok = async (name: string, args: object) => {
      const r = await use.call(name, args)
      assert.ok(!r.error, r.text)
      return r.text
    }
    const scan = () => ok('scan_project', { path: here, save: true })
    const show = (key: string, environment = 'local') => ok('reveal_secret', { app: here, environment, key })
    put('package.json', '{}')
    put('.env', 'ROTATED=first\nTYPED=\nEDITED=first\n', 60000)
    put('apps/web/.env.production', 'KEY=web\n', 60000)
    put('apps/api/.env.production', 'KEY=api\n', 60000)
    await scan()
    await ok('set_variables', { app: here, environment: 'local', variables: { ROTATED: 'second', TYPED: 'by hand' } })
    assert.match(await scan(), /kept the saved value of ROTATED, TYPED/)
    assert.deepEqual([await show('ROTATED'), await show('TYPED')], ['second', 'by hand'])
    // The file was changed after that, so it counts. An empty line in it still does not.
    put('.env', 'ROTATED=third\nTYPED=\nEDITED=second\n', -5000)
    assert.match(await scan(), /2 changed[^"]*"[^"]*"[^"]*kept the saved value of TYPED,/s)
    assert.deepEqual([await show('ROTATED'), await show('EDITED'), await show('TYPED')], ['third', 'second', 'by hand'])

    // Two programs in one project both have a production. Saying only "production" must not pick one of them.
    assert.match((await use.call('set_variables', { app: here, environment: 'production', variables: { KEY: 'x' } })).text, /no environment called "production". It has: .*apps\/api production/)
    assert.deepEqual([await show('KEY', 'apps/web production'), await show('KEY', 'apps/api/.env.production')], ['web', 'api'])

    // An environment that was typed in gets its file, and one with another file is left alone.
    await ok('save_environment', { app: here, name: 'staging', type: 'staging' })
    put('.env.staging', 'S=1\n')
    await scan()
    assert.equal(await show('S', '.env.staging'), '1')
    await owner.sync()
    assert.equal(owner.data.environments.filter((e) => e.name === 'staging').length, 1)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
