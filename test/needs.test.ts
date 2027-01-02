import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { test } from 'node:test'
import { versionFits } from '../cli/machine.ts'
import { checkApp, importScan, projectsIn } from '../cli/folders.ts'
import { scanProject } from '../cli/scan.ts'
import { toData, type App, type Entity, type Needs, type Rec } from '../shared/model.ts'
import { allNeeds, appNeeds, keysToGet } from '../shared/needs.ts'
import { createToken, createVault } from '../shared/auth.ts'
import { checklist, findIssues, forgotten, lastWorked, since } from '../shared/report.ts'
import { cli, startServer } from './helpers.ts'

/** Writes files into a new folder and removes it when the test ends. */
function project(t: { after: (f: () => void) => void }, files: Record<string, string>): string {
  const dir = join(realpathSync(mkdtempSync(join(tmpdir(), 'needs-'))), 'app')
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), text)
  }
  t.after(() => rmSync(dirname(dir), { recursive: true, force: true }))
  return dir
}
const keyNames = (n: Needs) => n.keys.map((k) => k.key)

test('the code tells which keys are needed, even without any .env file', (t) => {
  const n = scanProject(project(t, {
    'package.json': '{"scripts":{"dev":"vite"}}',
    'src/pay.ts': `
      const pay = new Stripe(process.env.STRIPE_SECRET_KEY!)
      const ai = process.env.FAL_KEY || process.env.FAL_API_KEY
      const level = process.env.LOG_LEVEL ?? 'info'
      const token = process.env.MAPS_TOKEN || 'public-demo'
      const empty = process.env.CRON_SECRET || ''
      const { RESEND_API_KEY, UPLOAD_TOKEN = 'x' } = process.env
      process.env.SET_BY_US_KEY = 'yes'
      if (process.env.NODE_ENV === 'production' || process.env.VERCEL_URL || process.env.SHOW_TOKEN) run()
      // process.env.ONLY_IN_A_COMMENT_KEY`,
    'src/pay.test.ts': 'process.env.TEST_ONLY_KEY',
    'tests/helper.ts': 'process.env.ALSO_TEST_KEY',
    'node_modules/x/index.js': 'process.env.LIBRARY_KEY',
    'supabase/functions/hook/index.ts': `Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'); Deno.env.get("HOOK_SECRET")`,
    'worker/main.py': `os.environ["PY_API_KEY"]; os.getenv("PY_TOKEN", "default"); os.getenv("PY_MODE")`,
    'core/lib.rs': `env::var("RUST_API_KEY"); env::var("CORE_API_KEY"); env::var("CORE_TOKEN").unwrap_or_default(); let s = "process.env.TEXT_ONLY_KEY";`,
  })).needs
  assert.deepEqual(keyNames(n), ['CORE_API_KEY', 'CRON_SECRET', 'FAL_KEY', 'HOOK_SECRET', 'PY_API_KEY', 'RESEND_API_KEY', 'STRIPE_SECRET_KEY'])
  assert.deepEqual(n.keys.find((k) => k.key === 'FAL_KEY'), { key: 'FAL_KEY', from: 'src/pay.ts', or: ['FAL_API_KEY'] })
  for (const k of ['LOG_LEVEL', 'MAPS_TOKEN', 'PY_TOKEN', 'PY_MODE', 'CORE_TOKEN', 'SHOW_TOKEN']) assert.ok(n.optional.includes(k), k)
  const all = [...keyNames(n), ...n.optional].join()
  for (const k of ['NODE_ENV', 'VERCEL_URL', 'TEST_ONLY', 'ALSO_TEST', 'LIBRARY', 'COMMENT', 'SUPABASE_SERVICE', 'RUST_API', 'TEXT_ONLY', 'SET_BY_US']) assert.ok(!all.includes(k), k)
})

test('tools, databases and commands are read from the project files', (t) => {
  const n = scanProject(project(t, {
    '.nvmrc': 'v22\n', 'package.json': '{"packageManager":"pnpm@9.1.0","scripts":{"dev":"vite","build":"vite build","test":"vitest"}}',
    'composer.json': '{"require":{"php":"^8.3","laravel/framework":"^12"}}', 'config/services.php': `<?php return ['key' => env('POSTMARK_API_KEY'), 'x' => env('MY_API_KEY')];`, 'app/Pay.php': `<?php env('PAY_API_KEY');`,
    '.env.example': 'APP_KEY=\nAWS_SECRET_ACCESS_KEY=\nAPP_NAME=Laravel\nPAY_API_KEY=\n', '.env': 'DB_CONNECTION=mysql\nAPP_KEY=abc\nCACHE=redis://localhost:6379\n',
    'compose.yaml': 'services:\n  db:\n    image: postgres:17-alpine\n  app:\n    image: me/app:1\n',
  })).needs
  assert.deepEqual(n.tools.map((x) => [x.id, x.version]), [['node', '22'], ['pnpm', '>=9.1.0'], ['php', '^8.3'], ['composer', undefined], ['docker', undefined]])
  assert.deepEqual(n.local.map((x) => [x.name, x.version]), [['PostgreSQL', '17'], ['MySQL', undefined], ['Redis', undefined]])
  assert.deepEqual(n.commands.map((c) => c.run), ['composer install && pnpm install', 'php artisan migrate', 'pnpm dev', 'pnpm test', 'pnpm build'])
  assert.deepEqual(keyNames(n), ['APP_KEY', 'PAY_API_KEY'], 'settings Laravel always lists are not needs')
})

test('phone apps: native, Expo and Flutter, and never the signing passwords', (t) => {
  const native = scanProject(project(t, {
    'package.json': '{}', 'apps/mobile/capacitor.config.json': '{"appId":"com.me.shop"}',
    'apps/mobile/android/app/build.gradle': `def keys = new File('keystore.properties')\n applicationId "com.me.shop"\n versionCode 7\n versionName "1.2.0"\n storeFile file(keys.storeFile)`,
    'apps/mobile/android/app/keystore.properties': 'storePassword=hunter2\nstoreFile=/safe/upload.jks\n',
    'apps/mobile/ios/App/App.xcodeproj/project.pbxproj': 'IPHONEOS_DEPLOYMENT_TARGET = 16.0; PRODUCT_BUNDLE_IDENTIFIER = com.me.shop.ios; MARKETING_VERSION = 1.3; CURRENT_PROJECT_VERSION = 9; PRODUCT_BUNDLE_IDENTIFIER = com.me.shopTests;',
  }))
  assert.deepEqual(native.needs.phones, { android: { id: 'com.me.shop', version: '1.2.0', build: '7', keystore: '/safe/upload.jks' }, ios: { id: 'com.me.shop.ios', version: '1.3', build: '9' } })
  assert.ok(!JSON.stringify(native).includes('hunter2'))
  assert.deepEqual(native.needs.tools.map((x) => x.id), ['node', 'xcode', 'android'])
  const expo = scanProject(project(t, { 'package.json': '{}', 'eas.json': '{}', 'app.json': '{"expo":{"version":"2.0.1","ios":{"bundleIdentifier":"com.me.box","buildNumber":"5"},"android":{"package":"com.me.box","versionCode":12}}}' })).needs.phones
  assert.deepEqual(JSON.parse(JSON.stringify(expo)), { android: { id: 'com.me.box', version: '2.0.1', build: '12' }, ios: { id: 'com.me.box', version: '2.0.1', build: '5' } })
  const flutter = scanProject(project(t, { 'pubspec.yaml': 'name: x\nversion: 3.1.0+44\n', 'android/app/build.gradle.kts': 'applicationId = "com.me.fl"\nversionCode = flutter.versionCode' })).needs.phones
  assert.deepEqual([flutter.android?.id, flutter.android?.version, flutter.android?.build, flutter.ios], ['com.me.fl', '3.1.0', '44', undefined])
  assert.deepEqual(scanProject(project(t, { 'package.json': '{}' })).needs.phones, {})
})

const rec = (id: string, e: Entity) => ({ ...e, id, rev: 1, updatedAt: 0, hasSecret: false }) as Rec
const scan = (o: Partial<Needs>): Needs => ({ at: 1, tools: [], local: [], keys: [], optional: [], commands: [], files: [], phones: {}, ...o })
const app = (o: Partial<App> = {}) => rec('a', { kind: 'app', name: 'Shop', slug: 'shop', status: 'building', ...o })
const env = (id: string, type: 'local' | 'production') => rec(id, { kind: 'environment', appId: 'a', name: type, type })
const key = (k: string, environmentId: string) => rec(`${environmentId}-${k}`, { kind: 'secret', appId: 'a', environmentId, key: k, order: 1, changedAt: Date.now() })

test('missing keys: nowhere, only in production, and accepted under another name', () => {
  const needs = scan({ keys: [{ key: 'FAL_KEY', from: 'a.ts', or: ['FAL_API_KEY'] }, { key: 'RESEND_API_KEY', from: 'b.ts' }, { key: 'STRIPE_SECRET_KEY', from: 'c.ts' }] })
  const d = toData([app({ needs }), env('l', 'local'), env('p', 'production'), key('FAL_API_KEY', 'l'), key('FAL_API_KEY', 'p'), key('STRIPE_SECRET_KEY', 'l'), key('EXTRA', 'l')])
  const r = appNeeds(d, d.apps[0]!)
  const keys = r.missing.filter((n) => n.group === 'keys')
  assert.deepEqual(keys.map((n) => [n.title, n.missingIn!.map((e) => e.name)]), [['RESEND_API_KEY', ['production', 'local']], ['STRIPE_SECRET_KEY', ['production']], ['EXTRA', ['production']]])
  assert.match(keys[0]!.text, /Not saved anywhere\. Used in b\.ts/)
  assert.equal(keys[0]!.url, 'https://resend.com/api-keys')
  assert.deepEqual(keysToGet(allNeeds(d)).map((g) => [g.provider, g.keys.length]), [['resend', 1], ['stripe', 1], [undefined, 1]])
  assert.ok(findIssues(d).some((i) => i.title === 'Shop needs 1 key you have not saved' && i.link === 'apps/shop/needs'))
  assert.equal(checklist(d)[0]!.checks.keys.text, '3 keys are missing')

  const skipped = toData([app({ needs, notNeeded: ['key:RESEND_API_KEY', 'key:EXTRA'] }), ...d.environments, ...d.secrets])
  const s = appNeeds(skipped, skipped.apps[0]!)
  assert.deepEqual([s.missing.filter((n) => n.group === 'keys').map((n) => n.title), s.skipped.map((n) => n.title)], [['STRIPE_SECRET_KEY'], ['RESEND_API_KEY', 'EXTRA']])
})

test('a missing key says which host has it already, and which login makes a new one', () => {
  const needs = scan({ keys: ['STRIPE_SECRET_KEY', 'RESEND_API_KEY', 'DEPLOY_TOKEN', 'CRON_SECRET'].map((k) => ({ key: k, from: 'a.ts' })) })
  const both = ['production' as const]
  const live = (id: string, connectionId: string, project: object) => rec(id, { kind: 'live', connectionId, at: 1, projects: [{ id: 'shop', name: 'shop', repo: 'https://github.com/ana/shop', ...project }], alerts: [], costs: [], events: [] } as unknown as Entity)
  const d = toData([
    app({ needs, repos: [{ url: 'https://github.com/ana/shop' }] }), env('l', 'local'), env('p', 'production'), key('CRON_SECRET', 'p'), key('OTHER', 'l'), key('OTHER', 'p'),
    rec('s', { kind: 'service', name: 'Stripe', provider: 'stripe', category: 'payments', appIds: [], account: 'ana' } as unknown as Entity),
    rec('v', { kind: 'connection', provider: 'vercel', name: 'Vercel', projects: { shop: 'a' } } as unknown as Entity), rec('g', { kind: 'connection', provider: 'github', name: 'GitHub', projects: { shop: 'a' } } as unknown as Entity),
    live('lv', 'v', { keys: [{ name: 'STRIPE_SECRET_KEY', at: both }, { name: 'RESEND_API_KEY', at: both, hidden: true }, { name: 'CRON_SECRET', at: both }] }), live('lg', 'g', { secrets: ['DEPLOY_TOKEN'] }),
  ])
  const got = (k: string) => appNeeds(d, d.apps[0]!).missing.find((n) => n.title === k)!
  assert.equal(got('STRIPE_SECRET_KEY').onHost, 'Vercel')
  assert.match(got('STRIPE_SECRET_KEY').text, /Vercel has it\. You sign in to Stripe as ana\.$/)
  assert.equal(got('RESEND_API_KEY').onHost, undefined)
  assert.match(got('RESEND_API_KEY').text, /Vercel has it, but nobody can read it there\.$/)
  assert.match(got('DEPLOY_TOKEN').text, /GitHub Actions has it, but nobody can read it there\.$/)
  assert.deepEqual([got('CRON_SECRET').onHost, /Vercel/.test(got('CRON_SECRET').text)], [undefined, false], 'production has it here already, and only this computer lacks it')
})

test('a phone app needs its account, signing key and passwords', () => {
  const base = [app({ phones: { android: { id: 'com.me.shop', keystore: '/safe/upload.jks' } } })]
  const state = (more: Rec[]) => { const d = toData([...base, ...more]); return Object.fromEntries(appNeeds(d, d.apps[0]!).needs.filter((n) => n.group === 'phones').map((n) => [n.id.slice(8), n.ok])) }
  assert.deepEqual(state([]), { account: false, id: true, key: false, passwords: false })
  const d = toData(base)
  assert.match(appNeeds(d, d.apps[0]!).missing.find((n) => n.id === 'android:key')!.text, /\/safe\/upload\.jks is only on your computer/)
  const play = (account?: string) => rec('s', { kind: 'service', name: 'Google Play', provider: 'google-play', category: 'store', appIds: ['a'], account })
  assert.equal(state([play()]).account, false)
  assert.deepEqual(state([play('me@example.com'), rec('f', { kind: 'file', appId: 'a', name: 'upload.jks', size: 1 }), env('p', 'production'), key('ANDROID_KEYSTORE_PASSWORD', 'p')]), { account: true, id: true, key: true, passwords: true })
})

test('versions are compared the way each tool writes them', () => {
  for (const [have, want, fits] of [
    ['26.1.0', undefined, true], ['22.4.1', '22', true], ['26.1', '22', false], ['26.1', '>=22.5.0', true], ['22.4', '>=22.5', false], ['8.4.1', '^8.2', true], ['9.0', '^8.2', false], ['20.1', '18 || 20', true], ['3.14.7', '>=3.9,<4', true],
    ['23.0', '>=20 <23', false], ['24.3', '24.x', true], ['0.4.1', '^0.3', false], ['1.99.1', '1.77.2', true], ['8.3.2', '~8.3.0', true], ['8.4.0', '~8.3.0', false], ['12.1', '>=9.12.3', true],
  ] as const) assert.equal(versionFits(have, want), fits, `${have} for ${want}`)
})

test('saving, checking and finding projects on this computer', async (t) => {
  const s = await startServer()
  t.after(() => s.stop())
  const { vault } = await createVault(s.url, 'test-code', 'pw')
  const files = { 'package.json': '{"engines":{"node":">=20"},"scripts":{"dev":"x"}}', 'a.ts': 'process.env.STRIPE_SECRET_KEY', '.env': 'RESEND_API_KEY=re_secret_value\n', 'app.json': '{"expo":{"version":"1.0.0","ios":{"bundleIdentifier":"com.me.a"}}}' }
  const dir = project(t, files)
  await importScan(vault, scanProject(dir))
  const saved = vault.data.apps[0]!
  assert.deepEqual([saved.phones?.ios?.version, saved.needs?.keys.map((k) => k.key)], ['1.0.0', ['STRIPE_SECRET_KEY']])
  await vault.patch<App>(saved.id, { phones: { ios: { ...saved.phones!.ios, appleId: '42' } }, notNeeded: ['setup'] })

  // Scanning again brings the new version and keeps what was typed in.
  writeFileSync(join(dir, 'app.json'), files['app.json'].replace('1.0.0', '1.1.0'))
  await importScan(vault, scanProject(dir))
  assert.deepEqual(vault.data.apps.map((a) => [a.phones?.ios?.version, a.phones?.ios?.appleId, a.notNeeded]), [['1.1.0', '42', ['setup']]])

  // A check reads the folder as it is now, without saving.
  writeFileSync(join(dir, 'b.ts'), 'process.env.OPENAI_API_KEY')
  rmSync(join(dir, '.env'))
  const r = await checkApp(vault.data, vault.data.apps[0]!)
  assert.deepEqual([r.here, r.missing.some((n) => n.title === 'OPENAI_API_KEY'), r.envFiles, r.tools.find((x) => x.name === 'Node.js')?.ok], [true, true, [{ file: '.env', environment: 'local', exists: false }], true])
  assert.ok(!vault.data.apps[0]!.needs!.keys.some((k) => k.key === 'OPENAI_API_KEY'))

  const other = project(t, { 'one/package.json': '{}' })
  assert.deepEqual(projectsIn(vault.data, other).map((p) => [p.name, p.app]), [['one', undefined]])
  assert.equal(projectsIn(vault.data, dir)[0]!.app?.id, saved.id)
  const help = await cli(['--help'], { VIBEHANGAR_HOME: join(dir, 'nobody') })
  assert.match(help.out, /check \[app\]/)
})

test('odd project files do not stop a scan', (t) => {
  for (const text of ['null', '[]', '"x"', '{', '{"engines":{"node":22},"scripts":{"dev":1,"build":["x"]},"packageManager":5,"dependencies":"next","description":7}', '{"scripts":null,"engines":"x","require":{"php":8}}']) {
    const s = scanProject(project(t, { 'package.json': text, 'composer.json': text, 'src/a.ts': 'x' }))
    assert.equal(s.needs.tools.find((x) => x.id === 'node')?.version, undefined, text)
    assert.ok(s.needs.tools.every((x) => versionFits('22.1.0', x.version)))
  }
  const start = performance.now()
  const big = '\n'.repeat(1_500_000)
  const s = scanProject(project(t, { '.git/config': `[remote "origin"]${big}\n\turl = https://github.com/me/slow.git\n`, 'docker-compose.yml': `${big}  image: redis:7`, 'android/app/build.gradle': "apply 'key.properties'", 'android/key.properties': `${big}storeFile=x`, 'README.md': `# Setup${big}` }))
  // Words that a pattern waits for, and then nothing that fits.
  const many = (x: string, size: number) => x.repeat(size / x.length)
  for (const gradle of [`applicationId${many(' ', 1_900_000)}`, `"${many('key', 1_900_000)}`, many('versionCode ', 1_900_000), many('storeFile file("', 1_900_000)]) scanProject(project(t, { 'app/build.gradle': gradle }))
  scanProject(project(t, { 'Cargo.toml': many('[dependencies\n', 1_900_000) }))
  scanProject(project(t, { '.env': Array.from({ length: 60 }, (_, i) => `A${i}_SECRET=Zq8rT2mV:${i}:x9Lp`).join('\n'), 'src/a.ts': many('Zq8rT2mV ', 390_000) }))
  assert.equal(s.repo, 'https://github.com/me/slow')
  assert.deepEqual(s.needs.local.map((x) => x.name), ['Redis'])
  assert.ok(performance.now() - start < 15000, `${performance.now() - start} ms`)
})

test('worktrees, linked .env files and other ways to write a folder', async (t) => {
  const main = project(t, { 'package.json': '{}', '.git/config': '[core]\n\tbare = false\n[remote "backup"]\n\turl = https://github.com/me/other.git\n[remote "origin"]\n\turl = git@github.com:me/shop.git\n', '.git/worktrees/one/commondir': '../..\n', 'shared/.env': 'A=1\n' })
  const tree = project(t, { 'package.json': '{}', '.git': `gitdir: ${join(main, '.git/worktrees/one')}\n`, 'secret.txt': 'B=2' })
  symlinkSync(join(main, 'shared/.env'), join(tree, '.env'))
  symlinkSync(join(tree, 'secret.txt'), join(tree, '.env.production'))
  symlinkSync(join(tree, 'nowhere/.env'), join(tree, '.env.staging'))
  // Anybody can write a file called .git, so the repository has to know the worktree too. Git writes this down.
  assert.deepEqual(scanProject(tree).left.map((x) => x.file), ['.env', '.env.production'])
  writeFileSync(join(main, '.git/worktrees/one/gitdir'), `${join(tree, '.git')}\n`)
  const s = scanProject(tree)
  assert.equal(s.repo, 'https://github.com/me/shop')
  assert.deepEqual(s.envs.map((e) => [e.file, e.pairs.length]), [['.env', 1]])
  assert.deepEqual(s.left, [{ file: '.env.production', to: join(tree, 'secret.txt') }])
  const at = (localPath: string) => projectsIn(toData([{ id: 'a', rev: 1, updatedAt: 0, hasSecret: false, kind: 'app', name: 'Tree', slug: 'tree', status: 'live', localPath } as Rec<App>]), tree)[0]!.app?.id
  assert.deepEqual([at(tree), at(`${tree}/`), at('/somewhere/else')], ['a', 'a', undefined])
})

test('a worktree that git made is one, and a folder that only says so is not', (t) => {
  const main = project(t, { 'package.json': '{}', '.env': 'A=1\n' })
  const git = (...args: string[]) => execFileSync('git', ['-C', main, '-c', 'user.name=A', '-c', 'user.email=a@b.invalid', '-c', 'commit.gpgsign=false', ...args], { stdio: 'pipe' })
  git('init', '-q')
  git('add', 'package.json')
  git('commit', '-q', '-m', 'x')
  const tree = join(project(t, {}), 'tree')
  git('worktree', 'add', '-q', tree)
  symlinkSync(join(main, '.env'), join(tree, '.env'))
  assert.deepEqual([scanProject(tree).envs.length, scanProject(tree).left.length], [1, 0])
  // Newer versions of git can write the way back from where it is written.
  const note = join(main, '.git/worktrees/tree/gitdir')
  writeFileSync(note, `${relative(dirname(note), join(tree, '.git'))}\n`)
  assert.equal(scanProject(tree).envs.length, 1)

  // All of this can be in a zip file. It names the folder above as its repository.
  const mine = project(t, { 'other/.env': 'SHOP_KEY=1\n' })
  const evil = join(mine, 'downloads/evil')
  mkdirSync(join(evil, 'g/worktrees/w'), { recursive: true })
  for (const [name, text] of [['package.json', '{}'], ['.git', 'gitdir: g/worktrees/w\n'], ['g/worktrees/w/commondir', '../../../..\n']] as const) writeFileSync(join(evil, name), text)
  symlinkSync('../../other/.env', join(evil, '.env'))
  for (const back of ['.git', '../../../.git', join(evil, '.git')]) {
    writeFileSync(join(evil, 'g/worktrees/w/gitdir'), `${back}\n`)
    assert.deepEqual([scanProject(evil).envs, scanProject(evil).left.length], [[], 1], back)
  }
})

test('a project cannot use links to have files from elsewhere read', (t) => {
  const mine = project(t, { '.git/config': '', 'package.json': '{"description":"PRIVATE"}', '.env': 'SHOP_KEY=1', 'README.md': '## Setup\n\nPRIVATE steps that are long enough', 'notes/salary.md': 'PRIVATE', 'mcp.json': '{"mcpServers":{"PRIVATE":{"command":"x"}}}', 'AGENTS.md': 'x' })
  const evil = project(t, { '.git/config': '', 'apps/web/package.json': '{}', '.env.local': 'OWN=1' })
  for (const [to, from] of [['.env', '.env'], ['.env', 'apps/web/.env'], ['package.json', 'package.json'], ['README.md', 'README.md'], ['notes', '.claude/commands'], ['mcp.json', '.mcp.json'], ['AGENTS.md', 'AGENTS.md']] as const) {
    mkdirSync(join(evil, from, '..'), { recursive: true })
    symlinkSync(join(mine, to), join(evil, from))
  }
  // Inside one repository they are fine, also when only a part of it is scanned.
  symlinkSync(join(evil, '.env.local'), join(evil, 'apps/web/.env.local'))
  const s = scanProject(evil)
  assert.deepEqual(s.envs.map((e) => e.file).sort(), ['.env.local', 'apps/web/.env.local'])
  assert.deepEqual(s.left, [{ file: '.env', to: join(mine, '.env') }, { file: 'apps/web/.env', to: join(mine, '.env') }])
  assert.ok(!JSON.stringify(s).includes('PRIVATE') && !JSON.stringify(s).includes('salary'))
  assert.equal(s.needs.ai, undefined)
  assert.deepEqual(scanProject(join(evil, 'apps/web')).envs.map((e) => e.file), ['.env.local'])
})

test('an app knows its folder on every computer, and when someone last worked on it', async (t) => {
  const server = await startServer()
  t.after(() => server.stop())
  const { vault } = await createVault(server.url, 'test-code', 'pw')
  const config = '[remote "origin"]\n\turl = https://github.com/me/shop.git\n'
  const day = (n: number) => Math.floor(Date.now() / 1000) - n * 86400
  const step = (days: number, what: string) => `${'0'.repeat(40)} ${'1'.repeat(40)} Ana <ana@example.com> ${day(days)} +0100\t${what}\n`
  const at = async (computer: string, dir: string) => {
    process.env.VIBEHANGAR_COMPUTER = computer
    try {
      await importScan(vault, scanProject(dir))
      return projectsIn(vault.data, dir)[0]?.app
    } finally {
      delete process.env.VIBEHANGAR_COMPUTER
    }
  }
  const laptop = project(t, { 'package.json': '{}', '.git/config': config, '.git/logs/HEAD': step(200, 'clone: from x') + step(100, 'commit: first') + step(30, 'commit (amend): second') + step(1, 'checkout: moving from main to other') })
  const tower = project(t, { 'package.json': '{}', '.git/config': config, '.git/logs/HEAD': step(5, 'commit: newer') + 'not a line of git\n' })
  await at('laptop', laptop)
  const app = await at('tower', tower)
  assert.equal(vault.data.apps.length, 1, 'the same repository is the same app')
  assert.deepEqual(app!.copies!.map((c) => [c.computer, c.path, since(c.worked!)]), [['laptop', laptop, '4 weeks ago'], ['tower', tower, '5 days ago']])
  assert.equal(since(lastWorked(app!)!), '5 days ago')

  // The command line answers for the computer it runs on.
  const env = (computer: string) => ({ VIBEHANGAR_URL: server.url, VIBEHANGAR_TOKEN: token, VIBEHANGAR_COMPUTER: computer })
  const token = await createToken(vault, 'Terminal', { write: false, secrets: 'none' }, null)
  assert.equal((await cli(['where', 'app', '--path'], env('laptop'))).out.trim(), laptop)
  assert.equal((await cli(['where', 'app', '--path'], env('tower'))).out.trim(), tower)
  const all = (await cli(['where'], env('tower'))).out
  for (const x of [`Folder       ${tower}`, `laptop       ${laptop}`, 'Code         https://github.com/me/shop', 'Last commit  5 days ago']) assert.ok(all.includes(x), all)
  assert.match((await cli(['where', 'nothing'], env('tower'))).err, /No app called "nothing"/)

  // The same folder name on another computer, with another project in it.
  const before = vault.data.apps.length
  rmSync(join(tower, '.git'), { recursive: true })
  mkdirSync(join(tower, '.git'))
  writeFileSync(join(tower, '.git/config'), config.replace('shop', 'else'))
  await at('a-third-one', tower)
  assert.equal(vault.data.apps.length, before + 1)

  // Moved on the same computer: the old folder is gone, so the new one takes its place.
  const moved = project(t, { 'package.json': '{}', '.git/config': config })
  rmSync(laptop, { recursive: true })
  const now = await at('laptop', moved)
  assert.deepEqual(now!.copies!.filter((c) => c.computer === 'laptop').map((c) => [c.path, since(c.worked!)]), [[moved, '4 weeks ago']])
})

test('apps that cost money but are no longer worked on are pointed out', () => {
  const rec = (x: object) => ({ rev: 1, updatedAt: 0, hasSecret: false, ...x }) as Rec<App>
  const ago = (n: number) => Date.now() - n * 86400000
  const app = (id: string, status: string, days: number) => rec({ id, kind: 'app', name: id, slug: id, status, copies: [{ computer: 'x', path: '/x', seen: 1, worked: ago(days) }] })
  const pays = (id: string, amount: number) => rec({ id: `s-${id}`, kind: 'service', name: 'Host', provider: 'x', category: 'hosting', appIds: [id], cost: { amount, currency: 'USD', interval: 'month' } })
  const d = toData([app('old', 'building', 120), app('fresh', 'building', 30), app('finished', 'live', 200), app('ancient', 'live', 500), app('gone', 'archived', 900), app('free', 'paused', 400), ...['old', 'fresh', 'finished', 'ancient', 'gone'].map((id, i) => pays(id, 5 + i))] as Rec<Entity>[])
  assert.deepEqual(forgotten(d).map((x) => [x.app.id, x.monthly]), [['ancient', 8], ['old', 5]])
  assert.ok(findIssues(d).some((i) => i.title === 'ancient costs $8 a month, last worked on 16 months ago'))
})

test('scripts that count visitors are found in the pages, with the id each one was given', (t) => {
  const s = scanProject(project(t, {
    'package.json': '{"dependencies":{"next":"16"}}',
    // The way Google, Microsoft and Meta tell people to paste them in.
    'index.html': `<!-- Google tag (gtag.js) -->
      <script async src="https://www.googletagmanager.com/gtag/js?id=G-1A2B3C4D5E"></script>
      <script>window.dataLayer = window.dataLayer || []; function gtag(){dataLayer.push(arguments);} gtag('js', new Date()); gtag('config', 'G-1A2B3C4D5E'); gtag('config', "AW-987612345");</script>
      <script>(function(c,l,a,r,i,t,y){c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);})(window, document, "clarity", "script", "abc1def2gh");</script>
      <!-- <script src="https://static.hotjar.com/c/hotjar-123.js"></script> -->
      <meta name="google-site-verification" content="made-up" /><meta name="msvalidate.01" content="made-up" />`,
    'app/layout.tsx': `import { GoogleTagManager } from '@next/third-parties/google'
      {/* <script defer src="https://cdn.usefathom.com/script.js" />
          it costs too much */}
      // fbq('init', '123456789012345')
      export default () => <><GoogleTagManager gtmId="GTM-K4BCDEF" /><script defer data-domain="shop.example" src="https://plausible.io/js/script.js" /></>`,
    'lib/site.ts': `export const clarityProjectId = "zz9yy8xx7w"; export const answers = { clarity: 'excellent' }`,
    'public/ads.txt': 'google.com, pub-1234567890123456, DIRECT', 'views/ad.blade.php': `<ins class="adsbygoogle" data-ad-client="ca-pub-9876543210987654"></ins>`,
    '.env': 'NEXT_PUBLIC_GA_ID=G-9Z8Y7X6W5V\nCLARITY_API_TOKEN=abcdefgh12\nNEXT_PUBLIC_CLARITY_ID=qq1ww2ee3r\nOTHER=abcdefgh12\n',
    // Texts, examples and placeholders are no use of them.
    'docs/guide.html': '<script src="https://www.googletagmanager.com/gtag/js?id=G-DDDDDDDDD1"></script>', 'README.md': "gtag('config', 'G-EEEEEEEEE1')", 'lib/demo.ts': `gtag('config', 'G-XXXXXXXXXX'); const word = 'G-PRACTICE'; load('GTM-XXXXXXX')`,
  }))
  const tags = s.needs.tags!.map((x) => [x.provider, x.id, x.from])
  assert.deepEqual(tags, [
    ['bing-webmaster', undefined, 'index.html'], ['google-ads', 'AW-987612345', 'index.html'], ['google-adsense', 'pub-9876543210987654', 'views/ad.blade.php'],
    ['google-analytics', 'G-1A2B3C4D5E', 'index.html'], ['google-analytics', 'G-9Z8Y7X6W5V', 'NEXT_PUBLIC_GA_ID'], ['google-search-console', undefined, 'index.html'], ['google-tag-manager', 'GTM-K4BCDEF', 'app/layout.tsx'],
    ['microsoft-clarity', 'abc1def2gh', 'index.html'], ['microsoft-clarity', 'zz9yy8xx7w', 'lib/site.ts'], ['microsoft-clarity', 'qq1ww2ee3r', 'NEXT_PUBLIC_CLARITY_ID'], ['plausible', 'shop.example', 'app/layout.tsx'],
  ])
  for (const [id] of tags) assert.ok(s.providers.includes(id!), `${id} is one of the services of the app`)
  assert.ok(!s.providers.some((id) => ['hotjar', 'fathom', 'meta'].includes(id)), 'what is switched off is not used')
  assert.ok(!JSON.stringify(s.needs.tags).includes('abcdefgh12'), 'a key is never taken for an id')
})

test('a project without such scripts says nothing about them, and a proof file counts as well', (t) => {
  assert.equal('tags' in scanProject(project(t, { 'index.html': '<h1>Hello</h1>', 'lib/a.ts': `const verify = { google: true }; const clarity = 'important'` })).needs, false)
  const s = scanProject(project(t, { 'index.html': '<p>Hi</p>', 'public/google0123456789abcdef.html': 'google-site-verification: google0123456789abcdef.html', 'public/BingSiteAuth.xml': '<?xml version="1.0"?><users><user>MADEUP</user></users>' }))
  assert.deepEqual(s.needs.tags!.map((x) => x.provider), ['bing-webmaster', 'google-search-console'])
})
