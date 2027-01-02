import { lstatSync, mkdirSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { parseDotenv } from '../shared/dotenv.ts'
import { launch } from './connect.ts'
import { readText } from './files.ts'
import { git as ask } from './git.ts'
import { keyFinder, SHIPS_WITH_APP } from './leaks.ts'
import { TESTS } from './needs.ts'
import { lasting } from './place.ts'
import { envsOf, isEnvFile, isExample, keyFileFor } from './scan.ts'
import { exampleKeys, holdsKey } from '../shared/leaks.ts'

/** Looks at what is about to be committed, so that a key does not get into Git in the first place. */

export interface Caught {
  file: string
  line?: number
  what: string[]
}
/** For a line with something that only looks like a key. The second one is what Gitleaks uses. */
const ALLOWED = /\b(?:vibehangar|gitleaks):allow\b/
const MEDIA = 'png jpg jpeg gif webp avif heic ico icns bmp tiff psd mp4 mov webm mkv mp3 wav ogg flac m4a woff woff2 ttf otf eot zip gz tgz bz2 xz br zst 7z rar jar aar apk aab ipa dmg iso pdf blend glb fbx obj stl wasm so dylib dll exe a o lib'.split(' ')
const MARK = '# Vibehangar looks for keys in every commit.'

const git = (dir: string, args: string[]) => ask(dir, args, { commit: true })
const line = (out: Buffer) => out.toString('utf8').replace(/\r?\n$/, '')
/** The top folder of the repository that a folder is in. */
export function repoOf(dir: string): string | undefined {
  const r = git(dir, ['rev-parse', '--show-toplevel'])
  return r.ok ? resolve(line(r.out)) : undefined
}

/** The lines that a commit would add, by file, with the numbers they have there. */
export function addedLines(diff: string): Map<string, { text: string[]; at: number[] }> {
  const out = new Map<string, { text: string[]; at: number[] }>()
  let file: { text: string[]; at: number[] } | undefined
  let [old, added, at] = [0, 0, 0]
  for (const l of diff.split('\n')) {
    // Inside a part, whose length was given at its start. So a line of the file that looks like a heading is not taken for one.
    if (old > 0 && l.startsWith('-')) old--
    else if (added > 0 && l.startsWith('+')) {
      added--
      // Windows saves some files with a zero after every letter, and a mark at the start.
      file?.text.push(l.slice(1).replace(/\0/g, '').replace(/\r$/, '').replace(/^[\uFFFD\uFEFF]+/, ''))
      file?.at.push(at++)
    } else if (l.startsWith('@@ ')) {
      const m = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(l)
      if (m) [old, at, added] = [Number(m[1] ?? 1), Number(m[2]), Number(m[3] ?? 1)]
    } else if (l.startsWith('+++ ')) {
      // Names with a space end with a tab, and names with something odd are in quotes.
      let name = l.slice(4).replace(/\t$/, '')
      if (name.startsWith('"')) name = name.slice(1, -1).replace(/\\(["\\])/g, '$1')
      out.set(name.replace(/^b\//, ''), (file = { text: [], at: [] }))
    }
  }
  return out
}

export function keysInCommit(repo: string): Caught[] {
  const names = git(repo, ['diff', '--cached', '--name-only', '--no-renames', '--diff-filter=A', '-z'])
  const lines = (...more: string[]) => git(repo, [
    '-c', 'core.quotePath=false', 'diff', '--cached', '-U0', '-M', '--inter-hunk-context=0', '--diff-filter=ACMRT', '--no-color', '--no-ext-diff', '--no-textconv', '--submodule=short', '--src-prefix=a/', '--dst-prefix=b/', ...more,
  ])
  // A project can tell git to show nothing of a file, and git itself does so when there is a zero byte in it. Pictures and the like only count when they are text.
  let diff = lines('--text', '--', ':/', ...MEDIA.map((x) => `:(top,exclude,icase)*.${x}`))
  const media = lines('--', ...MEDIA.map((x) => `:(top,icase)*.${x}`))
  // Too much of it. Then at least what git takes for text.
  if (!diff.ok) diff = lines()
  if (!names.ok || !diff.ok || !media.ok) throw new Error('Git could not say what is in this commit, or there is too much of it.')
  const caught: Caught[] = []
  for (const file of names.out.toString('utf8').split('\0')) {
    const purpose = file && !SHIPS_WITH_APP.test(basename(file)) && keyFileFor(basename(file))
    if (purpose) caught.push({ file, what: [purpose] })
  }

  const { envs, example } = envsOf(repo)
  const keys = keyFinder(envs, example)
  const mine = new Set(keys.mine.values())
  for (const [file, { text, at }] of addedLines(`${diff.out.toString('utf8')}\n${media.out.toString('utf8')}`)) {
    const fine = text.map((l) => ALLOWED.test(l))
    const kept = text.filter((_, i) => !fine[i])
    const lines = at.filter((_, i) => !fine[i])
    const name = basename(file)
    if (isEnvFile(name) || isExample(name)) {
      const pairs = parseDotenv(kept.join('\n'))
      // What is written into a file for tests is often made up. It counts when it is used somewhere else too.
      const real = isExample(name) ? exampleKeys(pairs) : pairs.filter((p) => (/^\.env\.(test|testing|ci)/.test(name) ? envs.some((e) => e.file !== file && e.pairs.some((x) => x.value === p.value)) : true) && holdsKey(p.key, p.value) && example.get(p.key) !== p.value).map((p) => p.key)
      if (real.length) caught.push({ file, what: [...new Set(real)] })
      continue
    }
    const before = keys.found.length
    keys.see(file, kept.join('\n'))
    for (const x of keys.found.slice(before)) {
      // Tests and examples are full of things that look like keys. There only the real ones count.
      const what = file.split('/').slice(0, -1).some((d) => TESTS.test(d)) || /\.(test|spec)\.\w+$/.test(name) ? x.what.filter((w) => mine.has(w)) : x.what
      if (what.length) caught.push({ file, line: lines[x.line! - 1], what })
    }
  }
  return caught
}

// ---- turning it on for a repository

const quoted = (s: string) => `'${s.replaceAll('\\', '/').replaceAll("'", "'\\''")}'`
/** The same for every computer when the program is where the setup puts it, because some projects share their hooks. */
function shared(program: string): string {
  const at = relative(homedir(), program).replaceAll('\\', '/')
  const path = at.startsWith('..') || isAbsolute(at) || /["$`\\]/.test(at) ? quoted(program) : `"$HOME/${at}"`
  return `[ ! -f ${path} ] || node ${path} guard || exit 1`
}
function script(): string {
  const { command, args } = launch()
  return `#!/bin/sh
${MARK}
# To turn it off: vibehangar guard off
program=${quoted(args[0]!)}
node=${quoted(command)}
[ -x "$node" ] || node=node
# Without the program nothing is checked, and the commit goes on.
[ -f "$program" ] && command -v "$node" >/dev/null 2>&1 || exit 0
exec "$node" "$program" guard
`
}

/** Where the hook of a repository belongs. Nothing when its hooks are kept somewhere else, as Husky does. */
function hookOf(repo: string): { file: string; own: boolean } {
  const at = (...args: string[]) => resolve(repo, line(git(repo, ['rev-parse', ...args]).out))
  const [hooks, folder] = [at('--git-path', 'hooks'), at('--git-common-dir')]
  // The settings of a repository from somebody else could name any folder of this computer.
  const own = hooks === join(folder, 'hooks') && !lstatSync(hooks, { throwIfNoEntry: false })?.isSymbolicLink()
  return { file: join(own || basename(hooks) !== '_' ? hooks : dirname(hooks), 'pre-commit'), own }
}

export function guardOn(repo: string): { on: boolean; text: string } {
  const { file, own } = hookOf(repo)
  const there = readText(file)
  if (there?.includes(MARK) && own) {
    if (there !== script()) writeFileSync(file, script(), { mode: 0o755 })
    return { on: true, text: 'already on' }
  }
  const call = shared(lasting())
  if (there !== undefined || !own) return { on: !!there && /\bguard\b/.test(there) && /vibehangar|cli\.mjs/.test(there), text: `has hooks of its own. Add this line to ${relative(realpathSync(repo), file) || file}:\n    ${call}` }
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, script(), { mode: 0o755, flag: 'wx' })
  return { on: true, text: 'on' }
}
export function guardOff(repo: string): string {
  const { file, own } = hookOf(repo)
  const there = readText(file)
  if (there?.includes(MARK) && own) return unlinkSync(file), 'off'
  return there && /\bguard\b/.test(there) ? `is turned on by a line in ${file}. Take it out there.` : 'was not on'
}
