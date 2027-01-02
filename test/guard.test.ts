import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { addedLines, keysInCommit } from '../cli/guard.ts'
import { scanProject } from '../cli/scan.ts'

// Made up here, in pieces, so that no program takes them for keys that leaked.
const letters = 'aZ3kQ9xW7mB2vT5nR8cL4jH6gF1dS0pYeUiOo'
const made = (start: string, n: number, from = 0) => start + (letters + letters + letters).slice(from, from + n)
const stripe = made(['sk', 'live', ''].join('_'), 24)
const session = made('', 36, 5)
const CLI = join(import.meta.dirname, '../cli/main.ts')

function repo(t: TestContext, parent?: string) {
  const dir = parent ?? realpathSync(mkdtempSync(join(tmpdir(), 'vh guard-')))
  if (!parent) t.after(() => rmSync(dir, { recursive: true, force: true }))
  const run = (cmd: string, args: string[]) => {
    const r = spawnSync(cmd, args, { cwd: dir, encoding: 'utf8', env: { ...process.env, VIBEHANGAR_HOME: dir } })
    return { ok: r.status === 0, out: r.stdout + r.stderr }
  }
  const git = (...args: string[]) => run('git', ['-c', 'user.name=A', '-c', 'user.email=a@b.invalid', '-c', 'commit.gpgsign=false', ...args])
  const write = (name: string, text: string | Buffer) => (mkdirSync(dirname(join(dir, name)), { recursive: true }), writeFileSync(join(dir, name), text))
  const caught = () => keysInCommit(dir).map((x) => `${x.file}${x.line ? `:${x.line}` : ''} ${x.what.join(', ')}`).sort()
  git('init', '-q')
  return { dir, git, write, caught, vibehangar: (...args: string[]) => run(process.execPath, [CLI, ...args]) }
}

test('only what the commit adds is looked at, with the line it is on', (t) => {
  const r = repo(t)
  r.write('.gitignore', '.env\n')
  r.write('.env', `SESSION_SECRET=${session}\nPORT=3000\n`)
  r.write('src/a b.ts', 'one\ntwo\nthree\n')
  r.git('add', '-A')
  assert.deepEqual(r.caught(), [])
  r.git('commit', '-q', '-m', 'x')

  r.write('src/a b.ts', `one\n++ b/not-a-file\n@@ -1 +1 @@\ntwo\nthree\nconst key = '${stripe}'\n`)
  assert.deepEqual(r.caught(), [], 'nothing is in the next commit yet')
  r.git('add', '-A')
  assert.deepEqual(r.caught(), ['src/a b.ts:6 Stripe secret key'])
  r.git('commit', '-q', '-m', 'x')
  r.write('src/a b.ts', `zero\none\ntwo\nconst key = '${stripe}'\n`)
  r.git('add', '-A')
  assert.deepEqual(r.caught(), [], 'a key that is already there does not stop other work on the file')

  // A key of an unknown kind is known from the .env file, also in a test. Made-up ones in tests are fine.
  r.write('test/pay.test.ts', `a('${stripe}')\n\nb('${session}')\n`)
  r.write('src/c.ts', `x('${stripe}') // vibehangar:allow\ny('${stripe}') // gitleaks:allow\n`)
  r.git('add', '-A')
  assert.deepEqual(r.caught(), ['test/pay.test.ts:1 SESSION_SECRET'])
})

test('a file that git takes for something else than text is looked at too', (t) => {
  const r = repo(t)
  r.write('.gitattributes', '*.json -diff\ndist/** binary\n.env.* -diff\n')
  r.write('config/app.json', `{"a": "${stripe}"}\n`)
  r.write('dist/app.js', `x('${stripe}')\n`)
  r.write('.env.production', `STRIPE_SECRET_KEY=${stripe}\n`)
  r.write('notes.txt', Buffer.from(`one\0\n${stripe}\n`))
  r.write('windows.env', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`FIRST=1\r\nSTRIPE_SECRET_KEY=${stripe}\r\n`, 'utf16le')]))
  r.write('really-text.PNG', `${stripe}\n`)
  r.write('a.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 10, 0, 3]))
  r.git('add', '-A')
  assert.deepEqual(r.caught().sort(), ['.env.production STRIPE_SECRET_KEY', 'config/app.json:1 STRIPE_SECRET_KEY', 'dist/app.js:1 STRIPE_SECRET_KEY', 'notes.txt:2 STRIPE_SECRET_KEY', 'really-text.PNG:1 STRIPE_SECRET_KEY', 'windows.env:2 STRIPE_SECRET_KEY'])
})

test('env files, example files and signing keys', (t) => {
  const r = repo(t)
  r.write('.env', `STRIPE_SECRET_KEY=${stripe}\nSESSION_SECRET=${session}\nAPP_NAME=Shop\n`)
  r.write('apps/web/.env.local', 'PORT=1\n')
  r.write('.env.example', `STRIPE_SECRET_KEY=${stripe}\nSESSION_SECRET=your-secret-here\nOTHER_TOKEN=\nADMIN_TOKEN=change-me-to-something-long-1\n`)
  r.write('.env.test', `SESSION_SECRET=${made('', 30, 9)}\n`)
  r.write('android/upload.jks', Buffer.from([0, 1, 2, 3]))
  r.write('android/app/google-services.json', '{}')
  r.git('add', '-A')
  assert.deepEqual(r.caught(), ['.env SESSION_SECRET', '.env.example STRIPE_SECRET_KEY', 'android/upload.jks Android signing key'])
  // The same file is found by a scan, also when nobody uses that key.
  r.write('.env', '')
  assert.ok(scanProject(r.dir).needs.leaks!.some((x) => x.file === '.env.example' && x.where === 'code' && x.what[0] === 'STRIPE_SECRET_KEY'))
})

test('the hook stops the commit, goes on without the program, and is taken out again', (t) => {
  const r = repo(t)
  assert.match(r.vibehangar('guard', 'on').out, /vh guard-\w+ {2}on\n/)
  assert.match(r.vibehangar('guard', 'on').out, /already on/)
  r.write('a.ts', `const key = '${stripe}'\n`)
  r.git('add', '-A')
  const stopped = r.git('commit', '-m', 'x')
  assert.ok(!stopped.ok)
  assert.match(stopped.out, /Stopped, because this commit has a key in it:\n\n {2}a\.ts:1 \(Stripe secret key\)/)
  assert.ok(!stopped.out.includes(stripe))
  assert.ok(!r.git('rev-parse', 'HEAD').ok, 'nothing was committed')
  assert.ok(!r.vibehangar('guard').ok)

  // Only a part of the changes, straight from the file: git then uses a list of its own.
  r.git('reset', '-q')
  r.write('b.ts', 'fine\n')
  r.git('add', 'b.ts')
  assert.ok(r.git('commit', '-q', '-m', 'x', 'b.ts').ok)
  r.write('b.ts', `'${stripe}'\n`)
  assert.ok(!r.git('commit', '-q', '-a', '-m', 'x').ok)
  assert.ok(!r.git('commit', '-q', '-m', 'x', 'b.ts').ok)

  const hook = join(r.dir, '.git/hooks/pre-commit')
  const script = readFileSync(hook, 'utf8')
  writeFileSync(hook, script.replace(/^program=.*$/m, "program='/nowhere/cli.mjs'"))
  assert.ok(r.git('commit', '-q', '-a', '-m', 'x').ok)
  assert.match(r.vibehangar('guard', 'on').out, /already on/)
  assert.equal(readFileSync(hook, 'utf8'), script, 'the place of the program is put right')
  assert.match(r.vibehangar('guard', 'off').out, / {2}off\n/)
  assert.ok(!existsSync(hook))
  assert.match(r.vibehangar('guard', 'off').out, /was not on/)
})

test('hooks of a project are left alone, and a project cannot choose where one is written', (t) => {
  const r = repo(t)
  const hook = join(r.dir, '.git/hooks/pre-commit')
  r.write('.git/hooks/pre-commit', '#!/bin/sh\necho mine\n')
  chmodSync(hook, 0o755)
  const said = r.vibehangar('guard', 'on').out
  assert.match(said, /has hooks of its own\. Add this line to \.git\/hooks\/pre-commit:\n {4}\[ ! -f /)
  assert.equal(readFileSync(hook, 'utf8'), '#!/bin/sh\necho mine\n')
  // That line works.
  writeFileSync(hook, `#!/bin/sh\n${/^ {4}(\[.*)$/m.exec(said)![1]}\necho mine\n`)
  r.write('a.ts', `'${stripe}'\n`)
  r.git('add', '-A')
  assert.ok(!r.git('commit', '-m', 'x').ok)
  r.write('a.ts', 'fine\n')
  r.git('add', '-A')
  assert.match(r.git('commit', '-m', 'x').out, /mine/)
  assert.match(r.vibehangar('guard', 'off').out, /Take it out there/)
  rmSync(hook)

  const elsewhere = join(r.dir, 'elsewhere')
  mkdirSync(elsewhere)
  r.git('config', 'core.hooksPath', elsewhere)
  assert.match(r.vibehangar('guard', 'on').out, /Add this line to elsewhere\/pre-commit/)
  r.git('config', 'core.hooksPath', '.husky/_')
  assert.match(r.vibehangar('guard', 'on').out, /Add this line to \.husky\/pre-commit/)
  r.git('config', '--unset', 'core.hooksPath')
  rmSync(join(r.dir, '.git/hooks'), { recursive: true })
  symlinkSync(elsewhere, join(r.dir, '.git/hooks'))
  assert.match(r.vibehangar('guard', 'on').out, /has hooks of its own/)
  assert.ok(!existsSync(join(elsewhere, 'pre-commit')))
})

test('a folder with several repositories, and settings that change how git answers', (t) => {
  const top = repo(t)
  rmSync(join(top.dir, '.git'), { recursive: true })
  for (const name of ['one', 'two']) {
    mkdirSync(join(top.dir, name))
    repo(t, join(top.dir, name)).write('package.json', '{}')
  }
  assert.equal(top.vibehangar('guard', 'on', top.dir).out.match(/ {2}on\n/g)?.length, 2)
  assert.match(top.vibehangar('guard').out, /not in a Git repository/)
  const two = repo(t, join(top.dir, 'two'))
  for (const [k, v] of [['diff.noprefix', 'true'], ['color.ui', 'always'], ['diff.context', '9'], ['diff.external', '/nowhere/run'], ['diff.mnemonicPrefix', 'true'], ['diff.submodule', 'log']] as const) execFileSync('git', ['-C', two.dir, 'config', k, v])
  two.write('wörter "x".ts', `a\n'${stripe}'\n`)
  two.git('add', '-A')
  assert.deepEqual(two.caught(), ['wörter "x".ts:2 Stripe secret key'])
})

test('a diff is read by its numbers, not by what its lines look like', () => {
  const diff = ['diff --git a/x b/x', '--- a/x', '+++ b/x', '@@ -3,2 +3,3 @@ function', '--- a/gone', '-more', '+++ b/evil', '+@@ -1 +1 @@', '+', '@@ -9 +11 @@', '-a', '+last', '\\ No newline at end of file'].join('\n')
  assert.deepEqual([...addedLines(diff)], [['x', { text: ['++ b/evil', '@@ -1 +1 @@', '', 'last'], at: [3, 4, 5, 11] }]])
})
