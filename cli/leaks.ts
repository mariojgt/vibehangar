import { parseDotenv, type EnvPair } from '../shared/dotenv.ts'
import { holdsKey, inBrowser, keysIn, LEAK_ORDER, looksReal, madeForAll, sentToBrowser, type Unseen } from '../shared/leaks.ts'
import type { Leak, Needs } from '../shared/model.ts'
import { basename, join } from './disk.ts'
import { blobId, ignoredIn, inSight, trackedIn, versions, versionsOf } from './git.ts'

/** Files with settings of an app that are meant to be in the repository. */
export const SHIPS_WITH_APP = /^(google-services\.json|GoogleService-Info\.plist)$|\.(mobileprovision)$/
/** Old versions of settings files that are looked at, newest first. */
const MAX_OLD = 500

const WORD = /[\w-]{8,}/g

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
  const byWord = new Map<string, { value: string; at: number }[]>()
  for (const value of mine.keys()) {
    const word = [...value.matchAll(WORD)].sort((a, b) => b[0].length - a[0].length)[0]
    if (word) byWord.set(word[0], [...(byWord.get(word[0]) ?? []), { value, at: word.index }])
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
        for (const m of text.matchAll(WORD))
          for (const { value, at: before } of byWord.get(m[0]) ?? []) {
            const at = m.index - before
            if (!text.startsWith(value, at)) continue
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

/** Places where somebody else may see a key of the project. Names and places, never a value. `unseen` are the ones that could not be looked at. */
export function findLeaks(dir: string, o: Project): { leaks: Leak[]; unseen: Unseen[] } {
  const out: Leak[] = []
  const done = (list = out, ...unseen: Unseen[]) => ({ leaks: sorted(list), unseen: inSight(dir) ? unseen : [...unseen, 'git' as const] })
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
  if (!all.length) return done()
  const tracked = trackedIn(dir, all)
  if (!tracked) return done([...out, ...code])
  if (tracked === 'unknown') return done([...out, ...code], 'repo', 'history', 'next')
  const ignored = ignoredIn(dir, all.filter((x) => !tracked.has(x)))
  for (const x of secret) {
    if (tracked.has(x.path)) say('repo', x.path, x.what)
    else if (!ignored.has(x.path)) say('next', x.path, x.what)
  }
  out.push(...code.filter((x) => !ignored.has(x.file)))
  const old = secret.length ? inHistory(dir, o, secret.map((x) => x.path)) : new Map<string, string[]>()
  if (!old) return done(out, 'history')
  for (const [file, what] of old) say('history', file, what.filter((w) => !out.some((x) => x.where === 'repo' && x.what.includes(w))))
  return done()
}
const sorted = (list: Leak[]): Leak[] => list.sort((a, b) => LEAK_ORDER.indexOf(a.where) - LEAK_ORDER.indexOf(b.where)).slice(0, 100)

/** Keys that are in an older version of a settings file, or a key file that was there once, when they are the ones in use now. Nothing when git does not say. */
function inHistory(dir: string, o: Project, now: string[]): Map<string, string[]> | undefined {
  const out = new Map<string, string[]>()
  const { mine } = o.keys
  const mineNow = o.files.filter((f) => now.includes(f.path))
  const like = ['**/.env*', ...new Set(mineNow.length ? o.files.map((f) => `**/*${/\.\w+$/.exec(f.path)?.[0] ?? basename(f.path)}`) : [])]
  const all = versionsOf(dir, like)
  if (!all) return undefined
  const files = new Map(mineNow.map((f) => [blobId(join(dir, f.path), all[0]?.id.length === 64), f.purpose]))
  const old = new Map<string, string>()
  for (const { id, path } of all) {
    const purpose = files.get(id)
    if (purpose) out.set(path, [purpose])
    else if (mine.size && o.isEnvFile(basename(path)) && old.size < MAX_OLD) old.set(id, path)
  }
  const texts = versions(dir, [...old.keys()])
  if (!texts) return undefined
  for (const [id, text] of texts) {
    const path = old.get(id)!
    const names = parseDotenv(text).flatMap((p) => mine.get(p.value) ?? [])
    if (names.length) out.set(path, [...new Set([...(out.get(path) ?? []), ...names])])
  }
  return out
}
