import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { looseJson } from '../cli/ai.ts'
import { importScan, scanProject } from '../cli/scan.ts'
import { createToken, createVault } from '../shared/auth.ts'
import { find, findable } from '../shared/find.ts'
import { providerOfServer } from '../shared/providers.ts'
import { findIssues } from '../shared/report.ts'
import { toolList } from '../shared/tools.ts'
import { cli, startServer } from './helpers.ts'

function project(t: TestContext, files: Record<string, string>): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'ai-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true })
    writeFileSync(join(root, name), text)
  }
  return root
}
/** Looks like a key to the scanner, and is made here so that no test file holds one. */
const made = (start: string, n = 40) => start + 'a1B2c3D4e5'.repeat(9).slice(0, n)

test('the scan names the MCP servers, instructions and skills of a project', (t) => {
  const dir = project(t, {
    'package.json': '{}',
    '.mcp.json': JSON.stringify({ mcpServers: {
      supabase: { command: 'npx', args: ['-y', '@supabase/mcp-server-supabase@latest', '--project-ref', 'abc'] },
      linear: { type: 'http', url: 'https://mcp.linear.app/mcp?team=x' },
      github: { command: 'docker', args: ['run', '-i', '--rm', '-e', 'GITHUB_TOKEN', 'ghcr.io/github/github-mcp-server:1.2'] },
      own: { command: '/Users/ana/bin/thing', args: ['serve'] },
    } }),
    '.cursor/mcp.json': '{ // for Cursor\n "mcpServers": { "supabase": { "command": "npx", "args": ["@supabase/mcp-server-supabase"], }, /* old */ }, }',
    '.codex/config.toml': 'model = "x"\n[mcp_servers.figma]\nurl = "https://mcp.figma.com/mcp"\n[mcp_servers."my docs"]\ncommand = "uvx"\nargs = ["docs-mcp"]\n[other]\ncommand = "no"\n',
    'CLAUDE.md': '# Rules\nUse pnpm.', 'AGENTS.md': '', '.cursor/rules/design.mdc': 'Use the tokens.',
    '.claude/skills/release/SKILL.md': '# Release', '.claude/skills/empty/notes.txt': '', '.claude/commands/check.md': 'Check it', '.claude/agents/reviewer.md': 'Review',
  })
  const ai = scanProject(dir).needs.ai!
  assert.deepEqual(ai.servers, [
    { name: 'supabase', in: ['.mcp.json', '.cursor/mcp.json'], runs: '@supabase/mcp-server-supabase' }, { name: 'linear', in: ['.mcp.json'], runs: 'mcp.linear.app' },
    { name: 'github', in: ['.mcp.json'], runs: 'ghcr.io/github/github-mcp-server' }, { name: 'own', in: ['.mcp.json'], runs: 'thing' },
    { name: 'figma', in: ['.codex/config.toml'], runs: 'mcp.figma.com' }, { name: 'my docs', in: ['.codex/config.toml'], runs: 'docs-mcp' },
  ])
  assert.deepEqual(ai.guides, ['CLAUDE.md', 'AGENTS.md', '.cursor/rules/design.mdc'])
  assert.deepEqual(ai.skills.map((s) => `${s.type} ${s.name}`), ['skill release', 'agent reviewer', 'command check'])
  assert.deepEqual(ai.exposed, [])
  assert.deepEqual(ai.servers.map((s) => providerOfServer(s)?.id), ['supabase', 'linear', 'github', undefined, 'figma', undefined])
  assert.equal(scanProject(project(t, { 'package.json': '{}' })).needs.ai, undefined)
})

test('keys that are written out are named, and their values go nowhere', async (t) => {
  const secret = made('', 40)
  const dir = project(t, {
    'package.json': '{}',
    '.mcp.json': JSON.stringify({ mcpServers: {
      a: { command: 'npx', args: ['-y', 'a-mcp', '--access-token', secret], env: { A_API_KEY: secret, A_REGION: 'eu-central-1-long', B_TOKEN: '${B_TOKEN}', C_TOKEN: 'your-token-here', D_SECRET: '${input:d}' } },
      b: { url: `https://b.example.com/mcp?apiKey=${secret}`, headers: { Authorization: `Bearer ${secret}`, Accept: 'application/json-and-more' } },
      c: { url: 'https://c.example.com/mcp/v1/some-long-name-of-a-page-here', headers: { Authorization: 'Bearer ${C_TOKEN}' } },
      d: { command: 'npx', args: [secret, '--token=' + secret] },
      g: { url: `https://g.example.com/s/${secret}/sse` },
    } }),
    '.codex/config.toml': `[mcp_servers.e]\ncommand = "npx"\nargs = ["e-mcp"]\n[mcp_servers.e.env]\nE_KEY = "${secret}"\n[mcp_servers.f]\ncommand = "npx"\nenv = { F_TOKEN = "${secret}", F_MODE = "something-long" }\n`,
    '.claude/settings.local.json': JSON.stringify({ permissions: { allow: [`Bash(curl -H "Authorization: Bearer ${made('gh' + 'p_')}" https://api.github.com)`] } }),
    'CLAUDE.md': `To deploy, use ${made('sk' + '_live_', 30)}.\n`, 'AGENTS.md': `The key looks like ${'sk' + '_live_' + 'x'.repeat(24)}.`,
  })
  const s = scanProject(dir)
  assert.deepEqual(s.needs.ai!.exposed.map((x) => `${x.file} ${x.what}`).sort(), [
    '.claude/settings.local.json GitHub token', '.codex/config.toml E_KEY', '.codex/config.toml F_TOKEN',
    '.mcp.json --access-token', '.mcp.json --token', '.mcp.json A_API_KEY', '.mcp.json Authorization', '.mcp.json a private address', '.mcp.json apiKey', 'CLAUDE.md Stripe live key',
  ])
  assert.ok(!JSON.stringify(s.needs).includes(secret.slice(0, 20)), 'no part of a key is in the result')

  const server = await startServer()
  t.after(() => server.stop())
  const { vault } = await createVault(server.url, 'test-code', 'pw')
  await importScan(vault, s)
  const mine = findIssues(vault.data).find((i) => i.title.includes('written out'))!
  assert.equal(mine.level, 'critical')
  assert.match(mine.title, /10 keys are written out in AI settings/)
  assert.equal(find(findable(vault.data), 'a mcp server')[0]!.where, `In ${vault.data.apps[0]!.name}: .mcp.json`)
})

test('settings that are broken or odd do not stop a scan', (t) => {
  for (const text of ['', '{', '[]', 'null', '{"mcpServers": 3}', '{"mcpServers": {"a": null, "b": [], "c": {"command": 5, "args": "x", "env": 7, "url": 3}, "d": {"url": "::"}}}', '/* never closed', '"'.repeat(9999), '/*'.repeat(200_000)])
    assert.doesNotThrow(() => scanProject(project(t, { 'package.json': '{}', '.mcp.json': text, '.codex/config.toml': text + '\n[mcp_servers.__proto__]\ncommand = "x"' })))
  assert.deepEqual(looseJson('{"a": "// not, a comment ,}", "b": [1, 2, ], }'), { a: '// not, a comment ,}', b: [1, 2] })
  assert.equal(({} as Record<string, unknown>).command, undefined)
})

test('a computer lists the tools, servers and skills of every AI tool on it', { skip: process.platform === 'win32' }, async (t) => {
  const secret = made('', 40)
  const home = project(t, {
    '.claude.json': JSON.stringify({ oauthAccount: { token: secret }, mcpServers: { github: { type: 'http', url: 'https://api.githubcopilot.com/mcp', headers: { Authorization: `Bearer ${secret}` } } }, projects: { '/x/shop': { mcpServers: { shop: { command: 'npx', args: ['shop-mcp'] } }, history: [secret] } } }),
    '.claude/skills/notes/SKILL.md': 'x', '.claude/CLAUDE.md': 'Be short.', '.codex/prompts/fix.md': 'Fix', '.claude/skills/.hidden/SKILL.md': 'x',
    '.cursor/mcp.json': JSON.stringify({ mcpServers: { github: { url: 'https://api.githubcopilot.com/mcp' } } }),
    '.codex/config.toml': '[mcp_servers.docs]\ncommand = "uvx"\nargs = ["docs-mcp"]\n',
  })
  const server = await startServer()
  t.after(() => server.stop())
  const { vault } = await createVault(server.url, 'test-code', 'pw')
  const token = await createToken(vault, 'Terminal', { write: true, secrets: 'none' }, null)
  const env = { HOME: home, VIBEHANGAR_COMPUTER: 'laptop', VIBEHANGAR_URL: server.url, VIBEHANGAR_TOKEN: token, CODEX_HOME: '', COPILOT_HOME: '' }
  const look = await cli(['computer'], env)
  assert.match(look.out, /AI tools     Claude Code, Codex.*, Cursor\n/, look.err)
  assert.match(look.out, /Nothing was saved/)
  assert.ok(!look.out.includes(secret.slice(0, 20)))
  await vault.sync()
  assert.equal(vault.data.computers.length, 0)

  for (const word of ['added', 'updated']) assert.match((await cli(['computer', '--save'], env)).out, new RegExp(`laptop was ${word}`))
  await vault.sync()
  const [c, ...more] = vault.data.computers
  assert.equal(more.length, 0)
  assert.deepEqual(c!.ai.servers, [
    { name: 'github', in: ['~/.claude.json', '~/.cursor/mcp.json'], runs: 'api.githubcopilot.com' }, { name: 'shop', in: ['~/.claude.json'], runs: 'shop-mcp' }, { name: 'docs', in: ['~/.codex/config.toml'], runs: 'docs-mcp' },
  ])
  assert.deepEqual(c!.ai.skills.map((s) => s.file), ['~/.claude/skills/notes/SKILL.md', '~/.codex/prompts/fix.md'])
  assert.deepEqual(c!.ai.exposed, [{ file: '~/.claude.json', what: 'Authorization' }])
  assert.ok(!JSON.stringify(c).includes(secret.slice(0, 20)))

  // The same server in a project is the same tool, in one more place.
  await importScan(vault, scanProject(project(t, { 'package.json': '{}', '.mcp.json': JSON.stringify({ mcpServers: { github: { url: 'https://api.githubcopilot.com/mcp' } } }) })))
  const github = toolList(vault.data).find((x) => x.name === 'github')!
  assert.deepEqual([github.provider, github.places.map((p) => p.files)], ['github', [['~/.claude.json', '~/.cursor/mcp.json'], ['.mcp.json']]])
  assert.match(find(findable(vault.data), 'github mcp')[0]!.where, /^On laptop, .*: ~\/\.claude\.json$/)
  assert.ok(findIssues(vault.data).some((i) => i.title === 'laptop: a key is written out in the settings of your AI tools'))
})
