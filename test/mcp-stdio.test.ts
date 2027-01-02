import assert from 'node:assert/strict'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import type { Scopes } from '../shared/api.ts'
import { createToken, createVault } from '../shared/auth.ts'
import type { Vault } from '../shared/vault.ts'
import { CLI, fakeProject, skipOnCloud, startServer, STRIPE } from './helpers.ts'
import { png } from './pictures.ts'

/** The MCP server as AI tools start it: its own process, spoken to over stdin and stdout. */

let s: Awaited<ReturnType<typeof startServer>>
let owner: Vault
let project: ReturnType<typeof fakeProject>
const open: Client[] = []

before(async () => {
  s = await startServer()
  owner = (await createVault(s.url, 'test-code', 'pw')).vault
  project = fakeProject()
})
after(async () => {
  await Promise.all(open.map((c) => c.close()))
  rmSync(project.root, { recursive: true, force: true })
  await s.stop()
})

async function connect(scopes: Scopes, url = s.url) {
  const token = await createToken(owner, `agent ${scopes.secrets}`, scopes, null)
  const client = new Client({ name: 'test', version: '1' })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [CLI, 'mcp'], env: { PATH: process.env.PATH!, VIBEHANGAR_URL: url, VIBEHANGAR_TOKEN: token, VIBEHANGAR_HOME: project.root } }))
  open.push(client)
  const used = new Set<string>()
  const seen: string[] = []
  const raw = async (name: string, args: object = {}) => {
    used.add(name)
    const r = (await client.callTool({ name, arguments: args as Record<string, unknown> })) as { isError?: boolean; content: { text: string }[] }
    seen.push(r.content[0]!.text)
    return { error: !!r.isError, text: r.content[0]!.text }
  }
  const ok = async (name: string, args: object = {}) => {
    const r = await raw(name, args)
    assert.equal(r.error, false, `${name}: ${r.text}`)
    return r.text
  }
  const fails = async (name: string, args: object, why: RegExp) => {
    const r = await raw(name, args)
    assert.equal(r.error, true, `${name} should fail`)
    assert.match(r.text, why)
  }
  return { client, used, seen, ok, fails }
}

test('an agent uses every tool on one project, and no secret reaches it', async () => {
  const { client, used, seen, ok, fails } = await connect({ write: true, secrets: 'use' })
  const { tools } = await client.listTools()
  assert.match(client.getInstructions()!, /Secret values must not appear/)
  for (const t of tools) assert.ok(t.description && t.title, `${t.name} has a title and description`)

  // Find the project, then save it.
  const looked = JSON.parse(await ok('scan_project', { path: project.dir }))
  assert.deepEqual(looked.neededButNotSet, ['RESEND_API_KEY'])
  assert.deepEqual(JSON.parse(await ok('find_projects', { folder: project.root })).notRecorded.map((x: { name: string }) => x.name), ['shop'])
  assert.deepEqual(JSON.parse(await ok('overview')).apps, [])
  await ok('scan_project', { path: project.dir, save: true })
  assert.equal(JSON.parse(await ok('find_projects', { folder: project.root })).recorded[0].app, 'shop')

  // Fill in what a scan cannot know.
  await ok('save_app', { app: project.dir, description: 'Sells things', setup: '1. npm install', links: [{ label: 'Bad', url: 'javascript:alert(1)' }, { label: 'Docs', url: 'https://docs.dev' }] })
  // Its picture: from a file, but not from a private one, and not from an address inside this network.
  const icon = join(project.dir, 'icon.png')
  writeFileSync(icon, png(300, 300))
  assert.match(await ok('set_icon', { app: 'shop' }), /now shows the icon from icon\.png/)
  assert.match(await ok('set_icon', { app: 'shop', from: icon }), /now shows the icon/)
  await fails('set_icon', { app: 'shop', from: join(project.dir, '.env') }, /cannot be used as an icon/)
  await fails('set_icon', { app: 'shop', from: join(homedir(), '.ssh/known_hosts') }, /AI tools cannot read from/)
  await fails('set_icon', { app: 'shop', from: s.url }, /not a public website/)
  await ok('save_service', { provider: 'Vercel', addApps: ['shop'], cost: { amount: 240, currency: 'usd', interval: 'year' }, renewsOn: '2099-01-31' })
  await ok('save_environment', { app: 'shop', name: 'production', runsOn: 'Vercel', region: 'fra1' })
  await ok('save_environment', { app: 'shop', name: 'staging' })
  await ok('save_domain', { domain: 'https://Shop.dev/', apps: ['shop'], environment: 'production', registrar: 'Porkbun', cost: { amount: 12, currency: 'USD', interval: 'year' } })
  const task = /id (\w+)/.exec(await ok('save_task', { app: 'shop', title: 'Rotate keys', priority: 'high' }))![1]!
  await ok('save_task', { id: task, done: true })

  // Secrets: in from disk, made on the spot, out to disk.
  assert.deepEqual(JSON.parse(await ok('import_env_file', { app: 'shop', environment: 'staging', path: join(project.dir, '.env') })).added, ['APP_URL', 'STRIPE_SECRET_KEY'])
  assert.deepEqual(JSON.parse(await ok('set_variables', { app: 'shop', environment: 'staging', variables: { LOG_LEVEL: 'debug' } })).added, ['LOG_LEVEL'])
  await ok('generate_secret', { app: 'shop', environment: 'staging', key: 'SESSION_SECRET', length: 64 })
  const file = join(project.dir, '.env.staging')
  const wrote = JSON.parse(await ok('write_env_file', { app: 'shop', environment: 'staging', path: file }))
  assert.deepEqual(wrote, { wrote: file, keys: ['APP_URL', 'STRIPE_SECRET_KEY', 'LOG_LEVEL', 'SESSION_SECRET'] })
  const generated = /SESSION_SECRET=([\w-]{64})\n/.exec(readFileSync(file, 'utf8'))![1]!
  await fails('reveal_secret', { app: 'shop', environment: 'staging', key: 'SESSION_SECRET' }, /not show them/)

  await ok('save_file', { app: 'shop', path: join(project.dir, 'android/upload.jks'), purpose: 'Upload key' })
  await fails('write_file', { app: 'shop', file: 'upload.jks' }, /already there, and AI tools do not replace/)
  rmSync(join(project.dir, 'android/upload.jks'))
  await ok('write_file', { app: 'shop', file: 'upload.jks' })
  assert.equal(readFileSync(join(project.dir, 'android/upload.jks'), 'utf8'), 'KEYSTORE-BYTES-77')

  // What is still missing, and where to get it.
  await ok('save_app', { app: 'shop', androidPackage: 'dev.shop.app', iosBundleId: 'dev.shop.app', appStoreId: '42' })
  const check = JSON.parse(await ok('check_app', { app: 'shop' }))
  assert.deepEqual([check.folderOnThisComputer, check.phones.ios.appleId, check.tools[0].name, check.commands.at(-1).run], [true, '42', 'Node.js', 'npm run dev'])
  const gap = (what: string) => check.missing.find((m: { what: string }) => m.what === what)
  assert.equal(gap('RESEND_API_KEY').getItAt, 'https://resend.com/api-keys')
  assert.ok(gap('Google Play account') && gap('Signing passwords') && !gap('Signing key'), 'the signing key was saved above')
  assert.match(JSON.parse(await ok('check_app'))[0].inPlace, /^\d+ of \d+$/)

  // Read it all back.
  const app = JSON.parse(await ok('get_app', { app: 'shop' }))
  assert.equal(app.description, 'Sells things')
  assert.equal(app.monthlyCost, '$21')
  assert.deepEqual(app.links, [{ label: 'Docs', url: 'https://docs.dev' }])
  assert.deepEqual(app.environments.map((e: { name: string }) => e.name), ['production', 'staging', 'local'])
  assert.deepEqual([app.environments[0].runsOn, app.domains[0].name, app.domains[0].environment, app.tasks[0].done], ['Vercel', 'shop.dev', 'production', true])
  assert.match(await ok('search', { query: 'session' }), /SESSION_SECRET/)
  assert.match(await ok('get_diagram', { app: 'shop' }), /Vercel/)
  assert.match(await ok('get_diagram'), /^flowchart LR/)
  assert.match(await ok('cost_report'), /"perYear": "\$252"/)
  assert.match(await ok('income_report'), /connect Stripe in the web app/)
  assert.match(await ok('live_status'), /No accounts are connected yet/)
  assert.match(await ok('security_report'), /vulnerablePackages/)
  await fails('sync_accounts', {}, /No accounts are connected yet/)
  // None of these looks like the key of a service that can be asked, so nothing leaves this computer.
  assert.deepEqual(JSON.parse(await ok('test_keys', { app: 'shop' })), { refused: [], works: [], noClearAnswer: [], notTested: '8 other values belong to services that cannot be asked.', saved: true })
  await ok('delete_item', { id: task })

  const never = Object.entries({ STRIPE, generated, repoToken: 'ghp_leak', keystore: 'KEYSTORE-BYTES-77' })
  for (const text of seen) for (const [what, secret] of never) assert.ok(!text.includes(secret), `${what} reached the agent: ${text.slice(0, 120)}`)
  assert.deepEqual(tools.map((t) => t.name).filter((n) => !used.has(n)), [], 'every tool was used')
})

test('mistakes come back as messages the agent can act on', async () => {
  const { client, fails } = await connect({ write: true, secrets: 'use' })
  await fails('get_app', { app: 'missing' }, /No app called "missing"\. Known apps: shop/)
  await fails('write_env_file', { app: 'shop', environment: 'moon' }, /It has: production, staging, local/)
  await fails('save_service', { name: 'X' }, /needs a provider/)
  await fails('save_app', { name: 'shop' }, /already exists/)
  await fails('import_env_file', { app: 'shop', environment: 'local', path: '/nope/.env' }, /ENOENT/)
  await fails('delete_item', { id: 'nope' }, /No item has that id/)
  // Arguments that do not fit the schema are refused before anything runs.
  const wrong = await client.callTool({ name: 'save_domain', arguments: { domain: 'a.dev', expiresOn: 'soon' } }).then((r) => JSON.stringify(r), (e: Error) => e.message)
  assert.match(wrong, /expiresOn/)
})

test('apps can be attached to a chat, and ready-made requests are listed, without any value', async () => {
  const { client } = await connect({ write: false, secrets: 'use' })
  const { resources } = await client.listResources()
  assert.deepEqual(resources.map((r) => r.uri).sort(), ['vibehangar://apps', 'vibehangar://apps/shop'])
  const read = async (uri: string) => ((await client.readResource({ uri })).contents[0] as { text: string }).text
  assert.equal(JSON.parse(await read('vibehangar://apps')).apps[0].slug, 'shop')
  const shop = await read('vibehangar://apps/shop')
  assert.ok(shop.includes('STRIPE_SECRET_KEY') && !shop.includes(STRIPE), 'names, not values')
  await assert.rejects(client.readResource({ uri: 'vibehangar://apps/nope' }), /No app called/)

  const { prompts } = await client.listPrompts()
  assert.deepEqual(prompts.map((p) => p.name).sort(), ['add_projects', 'review_costs', 'review_security', 'start_work', 'whats_missing'])
  const started = await client.getPrompt({ name: 'start_work', arguments: { app: 'shop' } })
  assert.match((started.messages[0]!.content as { text: string }).text, /work on shop/)
  const hint = await client.complete({ ref: { type: 'ref/prompt', name: 'start_work' }, argument: { name: 'app', value: 'sh' } })
  assert.deepEqual(hint.completion.values, ['shop'])
  // Every tool a request mentions exists.
  const names = new Set((await client.listTools()).tools.map((t) => t.name))
  for (const p of prompts) for (const w of ((await client.getPrompt({ name: p.name, arguments: { app: 'shop', folder: '~/code' } })).messages[0]!.content as { text: string }).text.match(/[a-z]+(_[a-z]+)+/g) ?? []) assert.ok(names.has(w), w)
})

test('a connected AI tool loses access the moment the owner turns it off', async () => {
  const { client, ok, fails } = await connect({ write: true, secrets: 'use' })
  await ok('overview')
  await owner.setAi(false)
  await fails('overview', {}, /AI access is turned off/)
  await fails('write_env_file', { app: 'shop', environment: 'staging', path: join(project.root, 'late.env') }, /AI access is turned off/)
  assert.equal(existsSync(join(project.root, 'late.env')), false)
  assert.deepEqual((await client.listResources()).resources.map((r) => r.uri), ['vibehangar://apps'])
  await assert.rejects(client.readResource({ uri: 'vibehangar://apps' }), /AI access is turned off/)
  await owner.setAi(true)
  await ok('overview')
})

test('read-only and reveal tokens do what they say', async () => {
  const [reader, full] = await Promise.all([connect({ write: false, secrets: 'none' }), connect({ write: false, secrets: 'reveal' })])
  await reader.ok('get_app', { app: 'shop' })
  await reader.fails('save_task', { app: 'shop', title: 'x' }, /read-only/)
  await reader.fails('reveal_secret', { app: 'shop', environment: 'local', key: 'STRIPE_SECRET_KEY' }, /not show them/)
  assert.equal(await full.ok('reveal_secret', { app: 'shop', environment: 'local', key: 'STRIPE_SECRET_KEY' }), STRIPE)
  await full.fails('delete_item', { id: owner.data.apps[0]?.id ?? 'x' }, /read-only|No item/)
})

test('the MCP server starts without the tracker and recovers when it comes back', { skip: skipOnCloud }, async () => {
  const other = await startServer()
  const { url } = other
  const server = other.server!
  const port = Number(new URL(url).port)
  const mine = owner
  owner = (await createVault(url, 'test-code', 'pw')).vault
  const { ok, fails } = await connect({ write: true, secrets: 'use' }, url)
  owner = mine
  await new Promise<void>((done) => server.close(() => done()) && server.closeAllConnections())
  await fails('overview', {}, /Is the server running\?/)
  await new Promise<void>((done) => server.listen(port, '127.0.0.1', done))
  await ok('overview')
  await other.stop()
})
