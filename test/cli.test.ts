import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import type { Scopes } from '../shared/api.ts'
import { createToken, createVault } from '../shared/auth.ts'
import type { Vault } from '../shared/vault.ts'
import { lastAddress } from '../cli/config.ts'
import { cli, fakeProject, startServer, STRIPE } from './helpers.ts'

let s: Awaited<ReturnType<typeof startServer>>
let owner: Vault
let project: ReturnType<typeof fakeProject>
let run: (...args: string[]) => ReturnType<typeof cli>

/** Signs in with a new token and returns a function that runs commands as that token. */
async function signIn(name: string, scopes: Scopes) {
  const env = { VIBEHANGAR_HOME: join(project.root, `home-${name}`) }
  const token = await createToken(owner, name, scopes, null)
  const r = await cli(['login', s.url], env, `${token}\n`)
  assert.equal(r.code, 0, r.err)
  return { env, token, login: r, run: (...args: string[]) => cli(args, env) }
}

before(async () => {
  s = await startServer()
  owner = (await createVault(s.url, 'test-code', 'pw')).vault
  project = fakeProject()
  run = (await signIn('full', { write: true, secrets: 'use' })).run
  assert.equal((await run('scan', project.dir, '--save', '--files')).code, 0)
  await owner.sync()
})
after(async () => {
  rmSync(project.root, { recursive: true, force: true })
  await s.stop()
})

test('help and version work without signing in, unknown commands fail', async () => {
  const env = { VIBEHANGAR_HOME: join(project.root, 'nobody') }
  const [help, version, bad, apps] = await Promise.all([cli(['--help'], env), cli(['--version'], env), cli(['nope'], env), cli(['apps'], env)])
  assert.match(help.out, /scan \[folder\] --save/)
  assert.match(version.out, /^\d+\.\d+\.\d+\n$/)
  assert.deepEqual([bad.code, bad.err.trim()], [1, 'Unknown command "nope". Run with --help to see them all.'])
  assert.equal(apps.code, 1)
  assert.match(apps.err, /Not connected yet/)
})

test('login keeps the token private and never prints it', async () => {
  const { env, token, login } = await signIn('private', { write: false, secrets: 'none' })
  const file = join(env.VIBEHANGAR_HOME, 'config.json')
  assert.match(login.out, /1 apps, read-only, secrets: none/)
  assert.ok(!(login.out + login.err).includes(token))
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.equal(statSync(env.VIBEHANGAR_HOME).mode & 0o777, 0o700)
})

test('login refuses a wrong token and a server that is not there', async () => {
  const env = { VIBEHANGAR_HOME: join(project.root, 'wrong') }
  const [shape, unknown, gone] = await Promise.all([
    cli(['login', s.url], env, 'hello\n'),
    cli(['login', s.url], env, `apptrk_${'0'.repeat(20)}_${'A'.repeat(43)}\n`),
    cli(['login', 'http://127.0.0.1:9'], env, `apptrk_${'0'.repeat(20)}_${'A'.repeat(43)}\n`),
  ])
  assert.match(shape.err, /does not look like a Vibehangar token/)
  assert.match(unknown.err, /not valid/)
  assert.match(gone.err, /Is the server running\?/)
  assert.ok(!existsSync(join(env.VIBEHANGAR_HOME, 'config.json')))
})

test('scan only looks unless told to save, and prints names but no values', async () => {
  const other = fakeProject('lab')
  try {
    const look = await cli(['scan', other.root], { VIBEHANGAR_HOME: join(project.root, 'nobody') })
    assert.equal(look.code, 0, look.err)
    for (const word of ['lab  Next.js', 'https://github.com/me/lab', 'Stripe', 'lab.dev', 'STRIPE_SECRET_KEY', 'android/upload.jks', 'Not set      RESEND_API_KEY', 'Nothing was saved']) assert.ok(look.out.includes(word), word)
    for (const secret of [STRIPE, 'ghp_leak', 'KEYSTORE']) assert.ok(!look.out.includes(secret), secret)
    assert.ok(!owner.data.apps.some((a) => a.name === 'lab'))
  } finally {
    rmSync(other.root, { recursive: true, force: true })
  }
})

test('status and apps report what is saved', async () => {
  const [status, apps] = await Promise.all([run('status'), run('apps')])
  assert.match(status.out, /1 apps, can edit, secrets: use/)
  assert.match(apps.out, /^shop\s+live\s+\$0\/mo  Website$/m)
  assert.match(apps.out, /^Total\s+\$0\/mo$/m)
})

test('check lists what is missing, for every app and for one', async () => {
  const [all, one, none] = await Promise.all([run('check'), run('check', 'shop'), run('check', 'nope')])
  assert.match(all.out, /^shop\s+\d+ of \d+\s+.*RESEND_API_KEY/m)
  assert.equal(one.code, 1, 'a script can see that something is missing')
  assert.match(one.out, /MISSING\s+RESEND_API_KEY\n\s+Not saved anywhere\..*\n\s+https:\/\/resend\.com\/api-keys/)
  assert.match(one.out, /ok\s+Node\.js/)
  assert.match(one.out, /Start\s+npm run dev/)
  assert.ok(!one.out.includes(STRIPE))
  assert.match(none.err, /No app called "nope"/)
})

test('env pull writes a private file, will not overwrite it, and push sends changes back', async () => {
  const file = join(project.dir, '.env.copy')
  assert.equal((await run('env', 'pull', 'shop', 'production', '-o', file)).code, 0)
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.ok(readFileSync(file, 'utf8').includes(`STRIPE_SECRET_KEY=${STRIPE}2`))
  assert.match((await run('env', 'pull', 'shop', 'production', '-o', file)).err, /already exists/)
  assert.equal((await run('env', 'pull', 'shop', 'production', '-o', file, '--overwrite')).code, 0)

  // Nothing that only the file has is lost, and an update leaves it where it is.
  const mine = `# Mine\nONLY_HERE=3\nexport STRIPE_SECRET_KEY="older"  # from the dashboard\n`
  writeFileSync(file, mine)
  const refused = await run('env', 'pull', 'shop', 'production', '-o', file, '--overwrite')
  assert.match(refused.err, /has ONLY_HERE, and Shop production does not/i)
  assert.equal(readFileSync(file, 'utf8'), mine)
  const updated = await run('env', 'update', 'shop', 'production', '-o', file)
  assert.equal(updated.code, 0, updated.err)
  assert.match(updated.out, /changed +STRIPE_SECRET_KEY\n/)
  assert.match(updated.out, /only here +ONLY_HERE/)
  assert.match(updated.out, /a value for STRIPE_SECRET_KEY that was not saved anywhere, so it is now among the files of Shop/i)
  assert.ok(!updated.out.includes(STRIPE))
  assert.ok(readFileSync(file, 'utf8').startsWith(`# Mine\nONLY_HERE=3\nexport STRIPE_SECRET_KEY=${STRIPE}2  # from the dashboard\n`))
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.match((await run('env', 'update', 'shop', 'production', '-o', file)).out, /is up to date/)
  // Also when a later line has the right one, or when it is commented out and the whole file is written again.
  const now = readFileSync(file, 'utf8')
  const pull = ['env', 'pull', 'shop', 'production', '-o', file, '--overwrite']
  for (const [text, command, saved] of [
    [`STRIPE_SECRET_KEY=only-in-here-1\n${now}`, ['env', 'update', 'shop', 'production', '-o', file], true],
    [`${now.replace(/ONLY_HERE=3\n/, '')}# STRIPE_SECRET_KEY=only-in-here-2\n`, pull, true],
    [`${now.replace(/ONLY_HERE=3\n/, '')}# The next one is for payments\n`, pull, false],
  ] as const) {
    writeFileSync(file, text)
    const r = await run(...command)
    assert.equal(r.code, 0, r.err)
    assert.equal(/STRIPE_SECRET_KEY that was not saved anywhere/.test(r.out), saved, text.slice(-60))
  }
  rmSync(file)
  assert.match((await run('env', 'update', 'shop', 'production', '-o', file)).out, /^Wrote/)

  writeFileSync(file, `STRIPE_SECRET_KEY=changed-value\nNEW_ONE="two words"\n`)
  assert.equal((await run('env', 'push', 'shop', 'production', '-f', file)).out.trim(), '1 added, 1 changed, 0 the same, 0 removed')
  assert.equal((await run('env', 'push', 'shop', 'production', '-f', file, '--replace')).out.trim(), '0 added, 0 changed, 2 the same, 1 removed')
  // What the tool of a host prints comes in without a file.
  const piped = (text: string) => cli(['env', 'push', 'shop', 'production', '-f', '-'], { VIBEHANGAR_HOME: join(project.root, 'home-full') }, text)
  assert.deepEqual((await piped('=== shop Config Vars\n\nFROM_HOST:   one\nOTHER_ONE:   two\n')).out.trim().split('\n'), ['Read as YAML: FROM_HOST, OTHER_ONE', '2 added, 0 changed, 0 the same, 0 removed'])
  // Another part than production's own is taken only when somebody says so, and none when it is not clear.
  const parts = (...more: string[]) => cli(['env', 'push', 'shop', 'production', '-f', '-', ...more], { VIBEHANGAR_HOME: join(project.root, 'home-full') }, JSON.stringify({ [more.length ? 'red' : 'prod']: { FROM_HOST: 'one' }, blue: { FROM_HOST: 'other' } }))
  assert.deepEqual((await parts()).out.trim().split('\n'), ['Took the values of "prod".', 'Read as JSON: FROM_HOST', '0 added, 0 changed, 1 the same, 0 removed'])
  assert.match((await parts('--part', 'green')).err, /different values for "red", "blue"\. Say which ones with --part/)
  assert.match((await parts('--part', 'Blue')).out, /0 added, 1 changed/)
  assert.match((await piped(`sk_${'test'}_${'aZ3kQ9xV7mB2'.repeat(2)}`)).err, /a key without a name/)
  assert.match((await piped('')).err, /The text has no variables/)
  // A value that is not understood is never guessed, and with --replace its name is not deleted either.
  const tagged = 'env:\n  FROM_HOST: !vault secret/shop\n  OTHER_ONE: two\n'
  assert.match((await piped(tagged)).out, /^Not read: FROM_HOST\.[^\n]*\nRead as YAML: OTHER_ONE\n0 added, 0 changed, 1 the same/)
  const replaced = await cli(['env', 'push', 'shop', 'production', '-f', '-', '--replace'], { VIBEHANGAR_HOME: join(project.root, 'home-full') }, tagged)
  assert.match(replaced.err, /value of FROM_HOST is written in a way that is not understood\. Nothing was changed/)
  assert.equal((await run('env', 'push', 'shop', 'production', '-f', file, '--replace')).code, 0)
})

test('env pull refuses a file that git would commit', async () => {
  const file = join(project.dir, 'settings.txt')
  const r = await run('env', 'pull', 'shop', 'local', '-o', file)
  assert.equal(r.code, 1)
  assert.match(r.err, /Git would commit/)
  assert.ok(!existsSync(file))
  // Ignored now, but already tracked: git would still commit it.
  const tracked = join(project.dir, '.env.tracked')
  writeFileSync(tracked, '')
  execFileSync('git', ['-C', project.dir, 'add', '-f', '.env.tracked'])
  assert.match((await run('env', 'pull', 'shop', 'local', '-o', tracked, '--overwrite')).err, /Git would commit/)
})

test('login refuses an address that is not protected, unless it is asked to', async () => {
  const env = { VIBEHANGAR_HOME: join(project.root, 'home-http') }
  assert.match((await cli(['login', 'http://vault.example'], env, 'x\n')).err, /not HTTPS/)
  // Nothing is guessed: in a script without an address there is nobody to ask.
  const fresh = { VIBEHANGAR_HOME: join(project.root, 'fresh') }
  assert.match((await cli(['login'], fresh, 'x\n')).err, /Say the address of your vault/)
  assert.match((await cli(['login', `vhgr_${'0'.repeat(20)}_x`], fresh, 'x\n')).err, /That is a token/)
  assert.match((await cli(['login', s.url], fresh, '')).err, /login --browser/)
  assert.doesNotMatch((await cli(['login', 'http://vault.invalid', '--allow-http'], env, 'x\n')).err, /not HTTPS/)
  assert.ok(!existsSync(join(project.root, 'home-http/config.json')))
})

test('run leaves out variables that would load other code', async () => {
  await owner.sync()
  const e = owner.data.environments.find((x) => x.name === 'local')!
  const id = await owner.create({ kind: 'secret', appId: e.appId, environmentId: e.id, key: 'NODE_OPTIONS', order: 99, changedAt: 1 }, '--import=data:text/javascript,console.log("loaded")')
  const r = await run('run', 'shop', 'local', '--', process.execPath, '-p', '1')
  assert.equal(r.out.trim(), '1')
  assert.match(r.err, /Left out NODE_OPTIONS/)
  await owner.commit([{ remove: id }])
})

test('run passes the variables to the command and returns its exit code', async () => {
  const show = await run('run', 'shop', 'local', '--', process.execPath, '-p', 'process.env.STRIPE_SECRET_KEY')
  assert.equal(show.out.trim(), STRIPE)
  assert.equal((await run('run', 'shop', 'local', '--', process.execPath, '-e', 'process.exit(7)')).code, 7)
  assert.match((await run('run', 'shop', 'local')).err, /Say what to run/)
})

test('wrong names give a useful message', async () => {
  const [app, env, none] = await Promise.all([run('env', 'pull', 'nope', 'local'), run('env', 'pull', 'shop', 'nope'), run('env', 'pull')])
  assert.match(app.err, /No app called "nope"/)
  assert.match(env.err, /shop has no environment called "nope"/)
  assert.match(none.err, /Say which app and environment/)
})

test('a token without secrets can scan names but not values, and a revoked one stops working', async () => {
  const limited = await signIn('limited', { write: true, secrets: 'none' })
  assert.match((await limited.run('scan', project.dir, '--save')).out, /Skipped \.env values/)
  const pull = await limited.run('env', 'pull', 'shop', 'local', '-o', join(project.dir, '.env.x'))
  assert.match(pull.err, /cannot use secret values/)
  const id = /_([0-9a-f]{20})_/.exec(limited.token)![1]!
  await owner.api.json('DELETE', `/tokens/${id}`)
  assert.match((await limited.run('status')).err, /may have been revoked/)
})

test('scanning a folder of several projects finds each one', async () => {
  const root = join(project.root, 'many')
  for (const n of ['one', 'two', 'group/three']) {
    mkdirSync(join(root, n), { recursive: true })
    writeFileSync(join(root, n, 'package.json'), '{}')
  }
  mkdirSync(join(root, 'node_modules/skip'), { recursive: true })
  writeFileSync(join(root, 'node_modules/skip/package.json'), '{}')
  assert.match((await run('scan', root)).out, /3 projects\. Nothing was saved/)
  assert.match((await run('scan', join(root, 'node_modules'))).out, /1 project\./)
})

test('settings from before the app was renamed still work, and a new login moves them', async () => {
  const home = join(project.root, 'renamed')
  mkdirSync(join(home, '.app-tracker'), { recursive: true })
  const env = { HOME: home, USERPROFILE: home }
  const old = await createToken(owner, 'Old', { write: false, secrets: 'none' }, null)
  writeFileSync(join(home, '.app-tracker/config.json'), JSON.stringify({ url: s.url, token: old.replace('vhgr_', 'apptrk_') }))
  assert.equal((await cli(['status'], env)).code, 0)
  assert.equal((await cli(['status'], { ...env, HOME: project.root, USERPROFILE: project.root, APP_TRACKER_URL: s.url, APP_TRACKER_TOKEN: old })).code, 0, 'the old variables')
  assert.equal((await cli(['login', s.url], env, old + '\n')).code, 0)
  assert.ok(existsSync(join(home, '.vibehangar/config.json')))
})

test('the server and the command line report the version of the package', async () => {
  const { version } = JSON.parse(readFileSync(join(import.meta.dirname, '../package.json'), 'utf8')) as { version: string }
  assert.equal((await cli(['--version'], {})).out.trim(), version)
  assert.equal(((await (await fetch(`${s.url}/api/status`)).json()) as { version: string }).version, version)
})

test('a value that only a .env file had is kept when the file is written over, also by a server that may only read', async () => {
  const reader = await signIn('reads', { write: false, secrets: 'use' })
  const file = join(project.dir, '.env.kept')
  assert.equal((await run('env', 'pull', 'shop', 'production', '-o', file)).code, 0)
  const good = readFileSync(file, 'utf8')
  const key = /^(\w+)=\S/m.exec(good)![1]!
  const old = good.replace(new RegExp(`^${key}=.*$`, 'm'), `${key}=put-here-by-hand`)
  writeFileSync(file, old)
  const r = await reader.run('env', 'pull', 'shop', 'production', '-o', file, '--overwrite')
  assert.equal(r.code, 0, r.err)
  assert.match(r.out, new RegExp(`old value of ${key} is not saved anywhere, because this token may not change things`))
  writeFileSync(file, old)
  assert.match((await run('env', 'pull', 'shop', 'production', '-o', file, '--overwrite')).out, /now among the files of Shop/i)
  assert.equal(readFileSync(file, 'utf8'), good)
  await owner.sync()
  const saved = owner.data.files.find((f) => f.name === '.env.kept')!
  assert.match(saved.purpose!, /^Old values of production, replaced on \d/)
  assert.equal(Buffer.from(await owner.downloadFile(saved.id)).toString(), old)
})

test('the address of the site is enough, once somebody signed in there', () => {
  const before = { ...process.env }
  const home = join(project.root, 'home-site')
  mkdirSync(home)
  writeFileSync(join(home, 'config.json'), JSON.stringify({ url: 'https://site.example/v/u-1', token: 'made-up' }))
  const at = (url: string, token = '') => {
    Object.assign(process.env, { VIBEHANGAR_HOME: home, VIBEHANGAR_URL: url, VIBEHANGAR_TOKEN: token })
    return lastAddress()
  }
  try {
    for (const site of ['', 'https://site.example', 'https://site.example/']) assert.equal(at(site), 'https://site.example/v/u-1', site)
    // Another vault, another site, or a token that belongs to neither.
    for (const other of ['https://site.example/v/u-2', 'https://site.example.evil.example', 'https://other.example']) assert.equal(at(other), other)
    assert.equal(at('https://site.example', 'a token'), 'https://site.example')
  } finally {
    for (const k of ['VIBEHANGAR_HOME', 'VIBEHANGAR_URL', 'VIBEHANGAR_TOKEN']) if (before[k] === undefined) delete process.env[k]; else process.env[k] = before[k]
  }
})
