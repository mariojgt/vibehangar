import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, test, type TestContext } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { serveHttp } from '../cli/http.ts'
import type { AuditEntry } from '../shared/api.ts'
import { createToken, createVault } from '../shared/auth.ts'
import { addTo, clientLabel, CLIENTS, findClient, isIn, snippet } from '../shared/clients.ts'
import { Vault } from '../shared/vault.ts'
import { CLI, cli, startServer } from './helpers.ts'

/** Every AI tool, not only one: their settings files, MCP over HTTP, and plain commands. */

let s: Awaited<ReturnType<typeof startServer>>
let owner: Vault
let token: string
const home = realpathSync(mkdtempSync(join(tmpdir(), 'vibehangar-home-')))
const bin = join(home, 'bin')
before(async () => {
  s = await startServer()
  owner = (await createVault(s.url, 'test-code', 'pw')).vault
  token = await createToken(owner, 'Laptop', { write: true, secrets: 'use' }, null)
  await owner.commit([{ put: { kind: 'app', name: 'Shop', slug: 'shop', status: 'live', stack: [], repos: [], links: [] } as never }])
  mkdirSync(bin)
  symlinkSync(process.execPath, join(bin, 'node'))
})
after(async () => {
  rmSync(home, { recursive: true, force: true })
  await s.stop()
})
const env = () => ({ HOME: home, USERPROFILE: home, PATH: bin, VIBEHANGAR_HOME: join(home, '.vibehangar'), VIBEHANGAR_URL: s.url, VIBEHANGAR_TOKEN: token, CODEX_HOME: '', COPILOT_HOME: '' })
/** Closed even when a check fails, so a mistake cannot leave the run hanging. */
async function http(t: TestContext): Promise<string> {
  const { server, url } = await serveHttp(() => Vault.fromToken(s.url, token), '1', 0, 'key')
  t.after(() => (server.closeAllConnections(), server.close()))
  assert.equal((server.address() as { address: string }).address, '127.0.0.1')
  return url
}
const l = { command: '/bin/node', args: ['/x y/cli.mjs', 'mcp'] }

test('settings files keep what was in them, and adding twice changes nothing', () => {
  for (const c of CLIENTS.filter((x) => x.format === 'json')) {
    const before = JSON.stringify({ theme: 'dark', [c.at![0]!]: c.at!.length > 1 ? { [c.at![1]!]: { other: { url: 'https://a.dev' } } } : { other: { url: 'https://a.dev' } } }, null, '\t')
    const once = addTo(c, before, l)!
    assert.equal(addTo(c, once, l), once, c.name)
    assert.ok(once.includes('\n\t"theme": "dark"') && once.includes('https://a.dev'), `${c.name} keeps the rest and its indentation`)
    assert.deepEqual(JSON.parse(addTo(c, '', l)!), JSON.parse(snippet(c, l)), `${c.name} starts an empty file`)
    assert.equal(addTo(c, '{ // mine\n}', l), null, `${c.name} leaves a file with comments alone`)
    assert.equal(addTo(c, '[]', l), null)
  }
  const codex = findClient('chatgpt')!
  const old = '# mine\nmodel = "x"\n\n[mcp_servers.vibehangar]\ncommand = "old"\nargs = [\n  "a",\n]\n\n[mcp_servers.other]\nurl = "https://a.dev"\n'
  const next = addTo(codex, old, l)!
  assert.equal(next, '# mine\nmodel = "x"\n\n[mcp_servers.vibehangar]\ncommand = "/bin/node"\nargs = ["/x y/cli.mjs", "mcp"]\n\n[mcp_servers.other]\nurl = "https://a.dev"\n')
  assert.equal(addTo(codex, next, l), next)
  assert.equal(addTo(codex, 'mcp_servers = { a = { command = "b" } }\n', l), null, 'a second table would break this file')
  assert.match(snippet(findClient('claude')!, l), /-- \/bin\/node '\/x y\/cli\.mjs' mcp$/)
  assert.match(snippet(findClient('goose')!, l), /cmd: "\/bin\/node"/)
})

test('a tool connected before the app was renamed gets the new name, not a second copy', () => {
  for (const c of CLIENTS.filter((x) => x.format === 'json')) {
    const now = addTo(c, '', l)!
    const old = now.replace('"vibehangar"', '"app-tracker"')
    assert.ok(!isIn(old) && isIn(now), c.name)
    assert.equal(addTo(c, old, l), now, c.name)
  }
  const codex = findClient('codex')!
  const old = '[projects."/code/vibehangar"]\ntrust = true\n\n[mcp_servers.app-tracker]\ncommand = "old"\n\n[mcp_servers.app-tracker.tools.get_app]\napproval_mode = "approve"\n'
  assert.ok(!isIn(old), 'a folder with the same name is not a connection')
  const now = addTo(codex, old, l)!
  assert.equal(now, '[projects."/code/vibehangar"]\ntrust = true\n\n[mcp_servers.vibehangar]\ncommand = "/bin/node"\nargs = ["/x y/cli.mjs", "mcp"]\n\n[mcp_servers.vibehangar.tools.get_app]\napproval_mode = "approve"\n')
  assert.equal(addTo(codex, now, l), now)
})

test('connect finds the AI tools on a computer and sets them up', async () => {
  const at = (f: string) => join(home, f)
  const put = (f: string, text: string) => (mkdirSync(dirname(at(f)), { recursive: true }), writeFileSync(at(f), text, { mode: 0o600 }))
  put('.cursor/mcp.json', '{"mcpServers":{"other":{"command":"x"}}}')
  put('.codex/config.toml', 'model = "x"\n')
  put('.config/zed/settings.json', '// Zed settings\n{}\n')

  const before = await cli(['connect'], env())
  assert.match(before.out, /cursor +Cursor +found, not connected/)
  assert.match(before.out, /gemini +Gemini CLI +\n/)
  const all = await cli(['connect', '--all'], env())
  assert.equal(all.code, 0, all.err)
  const cursor = JSON.parse(readFileSync(at('.cursor/mcp.json'), 'utf8'))
  assert.deepEqual(cursor.mcpServers, { other: { command: 'x' }, vibehangar: { command: join(bin, 'node'), args: [CLI, 'mcp'] } })
  assert.equal(readFileSync(at('.cursor/mcp.json.before-vibehangar'), 'utf8'), '{"mcpServers":{"other":{"command":"x"}}}')
  assert.match(readFileSync(at('.codex/config.toml'), 'utf8'), /^model = "x"\n\n\[mcp_servers\.vibehangar\]/)
  assert.equal(readFileSync(at('.config/zed/settings.json'), 'utf8'), '// Zed settings\n{}\n')
  assert.match(all.out, /settings\.json has comments[^]*"context_servers"/)
  assert.ok(!existsSync(at('.gemini')), 'nothing is made for tools that are not here')
  assert.ok(!all.out.includes(token) && !readFileSync(at('.cursor/mcp.json'), 'utf8').includes(token), 'the token stays in one place')

  assert.match((await cli(['connect'], env())).out, /cursor +Cursor +connected/)
  assert.match((await cli(['connect', 'cursor'], env())).out, /already connected/)
  assert.match((await cli(['connect', 'gemini'], env())).out, /^Connected Gemini CLI/)
  assert.equal(statSync(at('.gemini/settings.json')).mode & 0o777, 0o600)
  assert.match((await cli(['connect', 'lmstudio'], env())).out, /Edit mcp\.json[^]*"mcpServers"/)
  assert.match((await cli(['connect', 'kiro', '--print'], env())).out, /^\{/)
  assert.ok(!existsSync(at('.kiro')), 'print changes nothing')
  assert.match((await cli(['connect', 'nope'], env())).err, /connect other/)

  // What was written really starts the server.
  const c = new Client({ name: 'cursor-vscode', version: '1' })
  await c.connect(new StdioClientTransport({ ...cursor.mcpServers.vibehangar, env: env() }))
  assert.match(JSON.stringify(await c.callTool({ name: 'get_app', arguments: { app: 'shop' } })), /Shop/)
  await c.callTool({ name: 'save_task', arguments: { app: 'shop', title: 'From Cursor' } })
  await c.close()
  const log = await owner.api.json<AuditEntry[]>('GET', '/audit')
  assert.equal(log[0]!.actor, 'Cursor (Laptop)', 'the log says which AI it was')
})

test('the log names tools, and the name of the token cannot be hidden', async () => {
  assert.deepEqual(['claude-code', 'claude-ai', 'codex-mcp-client', 'gemini-cli-mcp-client', 'Visual Studio Code', 'opencode'].map((name) => clientLabel({ name })), ['Claude Code', 'Claude Desktop', 'Codex', 'Gemini CLI', 'GitHub Copilot', 'OpenCode'])
  assert.equal(clientLabel({ name: 'x', title: 'My <b>Agent</b>' }), 'My bAgentb')
  const v = await Vault.fromToken(s.url, token)
  const actor = async (says?: string) => {
    v.api.client = says
    await v.commit([{ put: { kind: 'task', appId: owner.data.apps[0]!.id, title: 't', done: false, priority: 'normal' } as never }])
    return (await owner.api.json<AuditEntry[]>('GET', '/audit'))[0]!.actor
  }
  assert.equal(await actor(), 'Laptop')
  assert.equal(await actor('laptop'), 'Laptop')
  assert.equal(await actor('You'), 'You (Laptop)')
  assert.equal(await actor('a'.repeat(41)), 'Laptop')
})

test('tool inputs use only what every AI can read', async (t) => {
  const url = await http(t)
  const c = new Client({ name: 'n8n', version: '1' })
  await c.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: 'Bearer key' } } }) as never)
  const { tools } = await c.listTools()
  const walk = (x: unknown, where: string): void => {
    if (!x || typeof x !== 'object') return
    for (const [k, v] of Object.entries(x)) {
      assert.ok(!['anyOf', 'oneOf', 'allOf', 'not', 'const', '$ref', '$defs', 'propertyNames', 'patternProperties'].includes(k), `${where} uses ${k}`)
      if (k === 'type') assert.equal(typeof v, 'string', `${where} has one type`)
      // Under "properties" the names are ours, not part of the schema language.
      if (k === 'properties') for (const [name, p] of Object.entries(v as object)) walk(p, `${where}.${name}`)
      else walk(v, `${where}.${k}`)
    }
  }
  for (const x of tools) {
    walk(x.inputSchema, x.name)
    assert.equal(x.inputSchema.type, 'object')
    // Some tools put the server's name in front and allow 64 characters in all.
    assert.match(x.name, /^[a-z_]{3,40}$/)
    assert.ok(x.description!.length < 1000)
  }
  assert.ok(tools.length <= 40, 'some tools stop at 40')
  const start = c.getInstructions()!.slice(0, 512)
  assert.match(start, /get_app[^]*must not appear in chat/, 'the rules are in the part every tool reads')

  // A cost can be removed without sending null.
  const call = async (name: string, args: Record<string, unknown>) => JSON.stringify(await c.callTool({ name, arguments: args }))
  await call('save_service', { provider: 'Vercel', addApps: ['shop'], cost: { amount: 20, currency: 'usd', interval: 'month' } })
  assert.match(await call('cost_report', {}), /\$20/)
  await call('save_service', { service: 'Vercel', removeCost: true })
  assert.doesNotMatch(await call('cost_report', {}), /\$20/)
  assert.match(await call('set_variables', { app: 'shop', environment: 'x', variables: { 'a b': '1' } }), /cannot be a variable name/)
  await c.close()
})

test('over HTTP only programs on this computer with the key get in', async (t) => {
  const url = await http(t)
  const port = Number(new URL(url).port)
  const ask = (headers: Record<string, string>, method = 'POST', path = '/mcp') =>
    new Promise<number>((done, fail) => {
      const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
      const r = request({ host: '127.0.0.1', port, path, method, headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers } }, (res) => (res.resume(), done(res.statusCode!)))
      r.on('error', fail).end(method === 'POST' ? body : undefined)
    })
  const key = { Authorization: 'Bearer key' }
  assert.equal(await ask(key), 200)
  assert.equal(await ask({ ...key, Host: `host.docker.internal:${port}` }), 200)
  assert.equal(await ask({ ...key, Origin: 'http://localhost:3000' }), 200)
  assert.equal(await ask({}), 401)
  assert.equal(await ask({ Authorization: 'Bearer nope' }), 401)
  assert.equal(await ask({ ...key, Host: 'evil.dev' }), 403, 'a web page that points its own name here')
  assert.equal(await ask({ ...key, Origin: 'https://evil.dev' }), 403)
  assert.equal(await ask(key, 'GET'), 405)
  assert.equal(await ask(key, 'POST', '/'), 404)
})

test('an AI that can only run commands has the same tools', async () => {
  const list = await cli(['tools'], env())
  assert.equal(list.out.match(/^[a-z_]+$/gm)!.length, 27)
  assert.match((await cli(['tools', 'get_app'], env())).out, /"required"/)
  assert.match((await cli(['call', 'get_app', '{"app":"shop"}'], env())).out, /"name": "Shop"/)
  assert.match((await cli(['call', 'save_task', '-'], env(), '{"app":"shop","title":"From stdin"}')).out, /id \w+/)
  const bad = await cli(['call', 'get_app', '{"app":"nope"}'], env())
  assert.deepEqual([bad.code, /No app called "nope"/.test(bad.err)], [1, true])
  assert.match((await cli(['call', 'get_app', 'shop'], env())).err, /not valid JSON/)
  assert.match((await cli(['mcp', '--http', '--port', 'x'], env())).err, /port is a number/)
})
