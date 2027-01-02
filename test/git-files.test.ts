import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { ignoredIn as gitIgnores } from '../cli/git.ts'
import { ignoreRules, indexPaths, isIgnored } from '../web/src/scan/git.ts'

function repo(t: TestContext, files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'vh-gitfiles-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const git = (...args: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=a', '-c', 'user.email=a@example.com', ...args], { stdio: ['ignore', 'pipe', 'ignore'] }).toString()
  git('init', '-q')
  git('config', 'core.ignorecase', 'false')
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), text)
  }
  return { dir, git }
}

test('git\'s index is read the way git reads it, in every version', (t) => {
  const names = ['a', 'src/deep/er/file.ts', 'src/deep/er/file.tsx', 'src/deeper.ts', 'ünï/cödé.md', 'x'.repeat(200) + '/' + 'y'.repeat(150), ...Array.from({ length: 40 }, (_, i) => `n/${'z'.repeat(i)}1`)]
  const r = repo(t, Object.fromEntries(names.map((n) => [n, n])))
  r.git('add', '-A')
  const expected = r.git('ls-files', '-z').split('\0').filter(Boolean).sort()
  assert.equal(expected.length, names.length)
  for (const version of ['2', '3', '4']) {
    // Only an entry with an extra flag makes git write version 3.
    if (version === '3') writeFileSync(join(r.dir, 'later'), ''), r.git('add', '-N', 'later')
    r.git('update-index', '--index-version', version === '4' ? '4' : '2')
    const bytes = new Uint8Array(readFileSync(join(r.dir, '.git/index')))
    assert.equal(bytes[7], Number(version))
    assert.deepEqual([...indexPaths(bytes)!].sort(), version === '2' ? expected : [...expected, 'later'].sort())
    for (const cut of [0, 11, 40, 100, 200]) assert.doesNotThrow(() => indexPaths(bytes.slice(0, cut)))
  }
  assert.equal(indexPaths(new TextEncoder().encode('not an index at all')), undefined)
  assert.deepEqual([...indexPaths(new Uint8Array(readFileSync(join(r.dir, '.git/index'))), { wanted: (x) => x === 'src/deeper.ts' || x === 'nowhere' })!], ['src/deeper.ts'])
  // Most names are then in a second file, which the page does not look for.
  r.git('update-index', '--split-index')
  assert.equal(indexPaths(new Uint8Array(readFileSync(join(r.dir, '.git/index')))), undefined)
})

test('a repository with long names is read too', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'vh-long-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  execFileSync('git', ['init', '-q', '--object-format=sha256', dir], { stdio: 'pipe' })
  for (const x of ['.env', 'b.ts', 'some/longer/name.ts']) mkdirSync(dirname(join(dir, x)), { recursive: true }), writeFileSync(join(dir, x), x)
  execFileSync('git', ['-C', dir, 'add', '-A'], { stdio: 'pipe' })
  const bytes = new Uint8Array(readFileSync(join(dir, '.git/index')))
  assert.deepEqual([...indexPaths(bytes, { long: true })!], ['.env', 'b.ts', 'some/longer/name.ts'])
})

test('git leaves out the same files', (t) => {
  const ignore: Record<string, string> = {
    '.gitignore': ['# a comment', '', '.env', '.env.*', '!.env.example', '/only-here.txt', 'build/', 'logs/*.log', '**/deep/**/x.key', 'docs/**', '!docs/keep.md', '*.p?m', 'file[0-9].txt', 'not[!a-c].txt', '\\#hash', '\\!bang', 'space\\ ', 'trailing   ', 'a/**/b', 'star*mid*end', '*.[oa]', 'sub/only.txt', 'kept/*', '!kept/this.env'].join('\n'),
    'pkg/.gitignore': '!.env.local\n/secret.json\n*.tmp\n!important.tmp\r\nwin.txt\r\n',
    'pkg/inner/.gitignore': '*\n!me.txt\n',
  }
  const paths = ['.env', '.env.local', '.env.example', 'pkg/.env', 'pkg/.env.local', 'pkg/.env.example', 'only-here.txt', 'pkg/only-here.txt', 'build/a.js', 'pkg/build/a/b.js', 'build.js', 'logs/a.log', 'logs/sub/a.log', 'pkg/logs/a.log',
    'deep/x.key', 'a1/deep/b/c/x.key', 'x.key', 'docs/a.md', 'docs/keep.md', 'docs/sub/a.md', 'a.pem', 'b.pm', 'file1.txt', 'filea.txt', 'nota.txt', 'notd.txt', '#hash', '!bang', 'space ', 'trailing', 'a/b', 'a/c/b', 'a/c/d/b', 'starXmidYend', 'starend',
    'x.o', 'x.so', 'sub/only.txt', 'pkg/sub/only.txt', 'kept/a.env', 'kept/this.env', 'pkg/secret.json', 'pkg/inner/secret.json', 'pkg/a.tmp', 'pkg/important.tmp', 'pkg/win.txt', 'pkg/inner/other.txt', 'pkg/inner/me.txt', 'src/index.ts']
  const r = repo(t, ignore)
  const rules = (folder: string) => [ignoreRules(ignore[folder ? `${folder}/.gitignore` : '.gitignore'] ?? '')]
  assert.deepEqual(paths.filter((p) => isIgnored(p, rules)), paths.filter((p) => gitIgnores(r.dir, paths).has(p)))
})

test('a line that was made to be slow is not', () => {
  const t = performance.now()
  isIgnored('a'.repeat(4000), () => [ignoreRules('*a'.repeat(300) + 'b')])
  isIgnored('a/'.repeat(300) + 'a', (f) => (f ? [] : [ignoreRules('**/a/'.repeat(300) + 'b')]))
  ignoreRules(' '.repeat(1_000_000) + 'x\n' + ' '.repeat(4000) + 'x')
  // Version 4 of the index, where every name is the one before it and one more letter.
  const entry = new Uint8Array(65)
  entry[63] = 97
  const index = new Uint8Array(12 + 65 * 100_000)
  index.set([0x44, 0x49, 0x52, 0x43, 0, 0, 0, 4, 0, 1, 0x86, 0xa0])
  for (let i = 0; i < 100_000; i++) index.set(entry, 12 + 65 * i)
  assert.equal(indexPaths(index), undefined)
  assert.ok(performance.now() - t < 10000)
})
