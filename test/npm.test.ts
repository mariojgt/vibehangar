import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import pkg from '../package.json' with { type: 'json' }
import { cli } from './helpers.ts'

// Windows starts npm through a shell.
const shell = process.platform === 'win32'
const home = realpathSync(mkdtempSync(join(tmpdir(), 'vibehangar-npm-')))
const env = { HOME: home, USERPROFILE: home, VIBEHANGAR_HOME: '', VIBEHANGAR_URL: '', VIBEHANGAR_TOKEN: '' }
const npm = (...args: string[]) => execFileSync('npm', args, { cwd: home, shell, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env, npm_config_cache: join(home, 'cache'), npm_config_update_notifier: 'false' } })
const own = join(home, '.vibehangar/cli.mjs')
/** Where npx keeps what it starts. */
let program: string

before(() => {
  execFileSync(process.execPath, ['scripts/build-npm.ts', join(home, 'package')], { cwd: join(import.meta.dirname, '..') })
  npm('pack', './package')
  const there = join(home, 'cache/_npx/1a2b')
  npm('install', '--prefix', there, '--offline', '--no-audit', '--no-fund', `./vibehangar-${pkg.version}.tgz`)
  program = join(there, 'node_modules/vibehangar/cli.mjs')
  mkdirSync(join(home, '.cursor'))
})
after(() => rmSync(home, { recursive: true, force: true }))

test('the npm package has the program and nothing else of the project', () => {
  const folder = join(home, 'cache/_npx/1a2b/node_modules/vibehangar')
  assert.deepEqual(readdirSync(folder).sort(), ['LICENSE', 'README.md', 'THIRD-PARTY.txt', 'cli.mjs', 'package.json'])
  const it = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as Record<string, unknown>
  assert.deepEqual([it.name, it.version, it.private, it.scripts, it.dependencies, it.devDependencies], ['vibehangar', pkg.version, undefined, undefined, undefined, undefined])
  assert.deepEqual(it.repository, { type: 'git', url: 'git+https://github.com/mariojgt/vibehangar.git' }, 'npm compares this with the place that publishes')
  assert.equal(pkg.private, true, 'npm must refuse to publish the project itself')
  const parts = readFileSync(join(folder, 'THIRD-PARTY.txt'), 'utf8')
  for (const name of ['@modelcontextprotocol/sdk', 'zod']) assert.match(parts, new RegExp(`^${name} [\\d.]+\\n\\nMIT License`, 'm'))
  // npm makes the command from it.
  assert.ok(existsSync(join(home, 'cache/_npx/1a2b/node_modules/.bin', shell ? 'vibehangar.cmd' : 'vibehangar')))
})

test('started by npx, the AI tools get a copy that stays', async () => {
  const run = (...args: string[]) => cli(args, env, '', program)
  const args = () => (JSON.parse(readFileSync(join(home, '.cursor/mcp.json'), 'utf8')) as { mcpServers: { vibehangar: { args: string[] } } }).mcpServers.vibehangar.args
  assert.equal((await run('--version')).out.trim(), pkg.version)
  await run('connect')
  assert.ok(!existsSync(own), 'looking leaves nothing behind')

  const r = await run('connect', 'cursor')
  assert.equal(r.code, 0, r.err)
  assert.deepEqual(args(), [own, 'mcp'])
  assert.equal(readFileSync(own, 'utf8'), readFileSync(program, 'utf8'))
  assert.equal((await cli(['--version'], env, '', own)).out.trim(), pkg.version, 'it starts by itself')

  // An older one and a broken one are replaced, and a newer one stays.
  const text = readFileSync(program, 'utf8')
  for (const [there, stays] of [[text.replaceAll(pkg.version, '0.7.100'), false], ['not a program', false], [text.replaceAll(pkg.version, '99.0.0'), true]] as const) {
    writeFileSync(own, there)
    assert.equal((await run('connect', 'cursor')).code, 0)
    assert.equal(readFileSync(own, 'utf8') === there, stays)
  }
  assert.deepEqual(readdirSync(join(home, '.vibehangar')), ['cli.mjs'])

  // npm looks after its own folder.
  writeFileSync(join(home, '.vibehangar/config.json'), JSON.stringify({ url: 'http://localhost:9/v/u-1', token: 'made-up' }))
  const update = await run('update')
  assert.deepEqual([update.code, /npm install -g vibehangar@latest/.test(update.err)], [1, true])
  assert.equal(readFileSync(program, 'utf8'), text)
})
