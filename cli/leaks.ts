import { createHash } from 'node:crypto'
import { basename, join } from 'node:path'
import { parseDotenv, type EnvPair } from '../shared/dotenv.ts'
import { holdsKey, inBrowser, keysIn, LEAK_ORDER, looksReal, madeForAll, sentToBrowser } from '../shared/leaks.ts'
import type { Leak, Needs } from '../shared/model.ts'
import { readAtMost } from './files.ts'
import { git } from './git.ts'

/** Files with settings of an app that are meant to be in the repository. */
const SHIPS_WITH_APP = /^(google-services\.json|GoogleService-Info\.plist)$|\.(mobileprovision)$/
/** Old versions of settings files that are looked at, newest first. */
const MAX_OLD = 500

/** The keys of a project by their value. Stays in this process. */
function realKeys(files: { file: string; pairs: EnvPair[] }[], example: Map<string, string>): Map<string, string> {
  const out = new Map<string, string>()
  for (const f of files)
    for (const p of f.pairs) if (holdsKey(p.key, p.value) && example.get(p.key) !== p.value && !out.has(p.value)) out.set(p.value, p.key)
  return out
}

/** Looks for keys in the text of a project: the ones from its .env files, and everything that looks like a well-known kind of key. */
export function keyFinder(files: { file: string; pairs: EnvPair[] }[], example: Map<string, string>) {
  const mine = realKeys(files, example)
  // Every value is found by its longest word, so a text is gone through once, however many keys there are.
  const byWord = new Map<string, string[]>()
  for (const value of mine.keys()) {
    const word = (value.match(/[\w-]{8,}/g) ?? []).sort((a, b) => b.length - a.length)[0]
    if (word) byWord.set(word, [...(byWord.get(word) ?? []), value])
  }
  const found: Leak[] = []
  return {
    mine,
    found,
    see(file: string, text: string): void {
      // In Rust the tests are at the end of the same file.
      if (file.endsWith('.rs')) text = text.split(/^[ \t]*#\[cfg\(test\)\]/m, 1)[0]!
      const hits = new Map<string, number>()
      const add = (what: string, at: number) => void (hits.has(what) || hits.set(what, at))
      const known: number[] = []
      if (byWord.size)
        for (const m of text.matchAll(/\b[\w-]{8,}/g))
          for (const value of byWord.get(m[0]) ?? []) {
            const at = text.indexOf(value, Math.max(0, m.index - value.length))
            if (at < 0 || at > m.index) continue
            add(mine.get(value)!, at)
            known.push(at, at + value.length)
          }
      for (const k of keysIn(text)) if (!known.some((from, i) => i % 2 === 0 && k.at >= from && k.at < known[i + 1]!)) add(k.what, k.at)
      if (!hits.size) return
      const first = Math.min(...hits.values())
      found.push({ where: 'code', file, line: text.slice(0, first).split('\n').length, what: [...hits.keys()] })
    },
  }
}

interface Project {
  envs: { file: string; pairs: EnvPair[] }[]
  /** Signing keys and the like. */
  files: Needs['files']
  keys: ReturnType<typeof keyFinder>
  /** Files that the check of the AI tools already named. */
  named: Set<string>
  isEnvFile: (name: string) => boolean
}

/** Places where somebody else may see a key of the project. Names and places, never a value. */
export function findLeaks(dir: string, o: Project): Leak[] {
  const out: Leak[] = []
  const { mine } = o.keys
  const say = (where: Leak['where'], file: string, what: string[]) => void (what.length && out.push({ where, file, what: [...new Set(what)] }))
  const real = (pairs: EnvPair[]) => pairs.filter((p) => mine.get(p.value)).map((p) => p.key)

  for (const e of o.envs)
    say('browser', e.file, e.pairs.filter((p) => looksReal(p.value) && !madeForAll(p.key, p.value) && (sentToBrowser(p.key) || (inBrowser(p.key) && keysIn(p.value).length > 0))).map((p) => p.key))

  const secret = [
    // A file for tests often has made-up keys. It counts when a key in it is also used elsewhere.
    ...o.envs.map((e) => ({ path: e.file, what: real(/^\.env\.(test|testing|ci)/.test(basename(e.file)) ? e.pairs.filter((p) => o.envs.some((x) => x !== e && x.pairs.some((y) => y.value === p.value))) : e.pairs) })),
    ...o.files.filter((f) => !SHIPS_WITH_APP.test(basename(f.path))).map((f) => ({ path: f.path, what: [f.purpose] })),
  ].filter((x) => x.what.length)
  const code = o.keys.found.filter((x) => !o.named.has(x.file))
  const all = [...secret.map((x) => x.path), ...code.map((x) => x.file)]
  if (!all.length) return sorted(out)
  const list = git(dir, ['--literal-pathspecs', 'ls-files', '-z', '--', ...all])
  if (!list.ok) return sorted([...out, ...code])

  const tracked = new Set(list.out.toString('utf8').split('\0'))
  const ignored = ignoredBy(dir, all.filter((x) => !tracked.has(x)))
  for (const x of secret) {
    if (tracked.has(x.path)) say('repo', x.path, x.what)
    else if (!ignored.has(x.path)) say('next', x.path, x.what)
  }
  out.push(...code.filter((x) => !ignored.has(x.file)))
  if (secret.length) for (const [file, what] of inHistory(dir, o, secret.map((x) => x.path))) say('history', file, what.filter((w) => !out.some((x) => x.where === 'repo' && x.what.includes(w))))
  return sorted(out)
}
const sorted = (list: Leak[]): Leak[] => list.sort((a, b) => LEAK_ORDER.indexOf(a.where) - LEAK_ORDER.indexOf(b.where)).slice(0, 100)

/** The ones git leaves out. A file git cannot say anything about counts as left out, such as one in a submodule. */
function ignoredBy(dir: string, paths: string[]): Set<string> {
  if (!paths.length) return new Set()
  const all = git(dir, ['check-ignore', '-z', '--stdin'], paths.join('\0') + '\0')
  if (all.status === 0 || all.status === 1) return new Set(all.out.toString('utf8').split('\0'))
  return new Set(paths.filter((p) => git(join(dir, p, '..'), ['check-ignore', '-q', '--', basename(p)]).status !== 1))
}

/** Keys that are in an older version of a settings file, or a key file that was there once, when they are the ones in use now. */
function inHistory(dir: string, o: Project, now: string[]): Map<string, string[]> {
  const out = new Map<string, string[]>()
  const { mine } = o.keys
  const files = new Map(o.files.filter((f) => now.includes(f.path)).map((f) => [blobId(join(dir, f.path)), f.purpose]))
  const like = [':(glob)**/.env*', ...new Set([...files.keys()].length ? o.files.map((f) => `:(glob)**/*${/\.\w+$/.exec(f.path)?.[0] ?? basename(f.path)}`) : [])]
  // Every commit that changed such a file, and what the file became.
  const commits = git(dir, ['rev-list', '--all', '--full-history', '--', ...like])
  if (!commits.ok || !commits.out.length) return out
  const changes = git(dir, ['diff-tree', '--stdin', '--no-commit-id', '--root', '-r', '-m', '--raw', '--no-abbrev', '-z', '--', ...like], commits.out).out.toString('utf8').split('\0')
  const blobs = new Map<string, string>()
  for (let i = 0; i + 1 < changes.length; i += 2) {
    const id = changes[i]!.split(' ')[3]
    const path = changes[i + 1]!
    if (!id || /^0+$/.test(id)) continue
    const purpose = files.get(id)
    if (purpose) out.set(path, [purpose])
    else if (mine.size && o.isEnvFile(basename(path)) && blobs.size < MAX_OLD) blobs.set(id, path)
  }
  if (!blobs.size) return out
  const { out: all } = git(dir, ['cat-file', '--batch'], [...blobs.keys()].join('\n') + '\n')
  let at = 0
  for (const path of blobs.values()) {
    const eol = all.indexOf(10, at)
    if (eol < 0) break
    const size = Number(/ blob (\d+)$/.exec(all.toString('utf8', at, eol))?.[1])
    if (!Number.isFinite(size)) { at = eol + 1; continue }
    const names = parseDotenv(all.toString('utf8', eol + 1, eol + 1 + size)).flatMap((p) => mine.get(p.value) ?? [])
    if (names.length) out.set(path, [...new Set([...(out.get(path) ?? []), ...names])])
    at = eol + 1 + size + 1
  }
  return out
}
/** What git calls a file with this content. */
function blobId(path: string): string {
  const bytes = readAtMost(path, 5_000_000) ?? Buffer.alloc(0)
  return createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex')
}
