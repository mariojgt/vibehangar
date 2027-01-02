import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { basename, dirname, join, resolve } from 'node:path'
import { exists, readAtMost } from './disk.ts'

/**
 * Asks git about a folder that may come from somebody else, with settings of its own. Those could start a program to
 * watch files, or to fetch what is missing. Only for commands that read, and that start no other program.
 * `commit` is for a hook, which git tells in variables which commit it is about. Everywhere else those could only make
 * it answer for another repository.
 */
export function git(dir: string, args: string[], { input, commit }: { input?: string | Buffer; commit?: boolean } = {}): { ok: boolean; status: number | null; out: Buffer } {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => commit || !/^GIT_/i.test(k)))
  const r = spawnSync('git', ['-C', resolve(dir), '-c', 'core.fsmonitor=false', ...args], {
    input, stdio: ['pipe', 'pipe', 'ignore'], timeout: 10_000, maxBuffer: 64 * 1024 * 1024,
    // Windows looks for a program in the current folder first, and that may be the one from somebody else.
    cwd: process.platform === 'win32' ? dirname(process.execPath) : undefined,
    env: { ...env, GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: 'none', GIT_OPTIONAL_LOCKS: '0' },
  })
  return { ok: !r.error && r.status === 0, status: r.error ? null : r.status, out: r.stdout ?? Buffer.alloc(0) }
}

const inRepo = (dir: string): boolean => exists(join(dir, '.git')) || (dirname(dir) !== dir && inRepo(dirname(dir)))
/** Git looks in the folders above by itself, and may read them. */
export const inSight = (_dir: string): boolean => true
/** The ones of these files that are in the repository. Nothing when the folder is in none, and 'unknown' when git does not say. */
export function trackedIn(dir: string, paths: string[]): Set<string> | 'unknown' | undefined {
  const r = git(dir, ['--literal-pathspecs', 'ls-files', '-z', '--', ...paths])
  if (!r.ok) return inRepo(resolve(dir)) ? 'unknown' : undefined
  const all = new Set(r.out.toString('utf8').split('\0'))
  // A Mac may have an accent as a letter of its own, which git puts together.
  return new Set(paths.filter((p) => all.has(p) || all.has(p.normalize())))
}

/** The ones git leaves out. A file git cannot say anything about counts as left out, such as one in a submodule. */
export function ignoredIn(dir: string, paths: string[]): Set<string> {
  if (!paths.length) return new Set()
  const all = git(dir, ['check-ignore', '-z', '--stdin'], { input: paths.join('\0') + '\0' })
  if (all.status === 0 || all.status === 1) return new Set(all.out.toString('utf8').split('\0'))
  return new Set(paths.filter((p) => git(join(dir, p, '..'), ['check-ignore', '-q', '--', basename(p)]).status !== 1))
}

/** Every version of files like these that git has, on any branch, newest first. What was only put aside with "git stash" never leaves this computer. Nothing at all when git does not say. */
export function versionsOf(dir: string, like: string[]): { id: string; path: string }[] | undefined {
  const at = like.map((x) => `:(glob)${x}`)
  // Every commit that changed such a file, and what the file became.
  const commits = git(dir, ['rev-list', '--exclude=refs/stash', '--all', '--full-history', '--', ...at])
  if (!commits.ok) return undefined
  if (!commits.out.length) return []
  const diff = git(dir, ['diff-tree', '--stdin', '--no-commit-id', '--root', '-r', '-m', '--raw', '--no-abbrev', '-z', '--', ...at], { input: commits.out })
  if (!diff.ok) return undefined
  const changes = diff.out.toString('utf8').split('\0')
  const out: { id: string; path: string }[] = []
  for (let i = 0; i + 1 < changes.length; i += 2) {
    const id = changes[i]!.split(' ')[3]
    if (id && !/^0+$/.test(id)) out.push({ id, path: changes[i + 1]! })
  }
  return out
}
/** The text of versions, by what git calls them. */
export function versions(dir: string, ids: string[]): Map<string, string> | undefined {
  const out = new Map<string, string>()
  if (!ids.length) return out
  const { ok, out: all } = git(dir, ['cat-file', '--batch'], { input: ids.join('\n') + '\n' })
  if (!ok) return undefined
  let at = 0
  for (const id of ids) {
    const eol = all.indexOf(10, at)
    if (eol < 0) break
    const size = Number(/ blob (\d+)$/.exec(all.toString('utf8', at, eol))?.[1])
    at = eol + 1
    if (!Number.isFinite(size)) continue
    out.set(id, all.toString('utf8', at, at + size))
    at += size + 1
  }
  return out
}
/** What git calls a file with this content, in a repository with short or long names. Nothing when it cannot be read. */
export function blobId(path: string, long: boolean): string | undefined {
  let bytes: Buffer | undefined
  try {
    bytes = readAtMost(path, 5_000_000)
  } catch {
    // It may belong to somebody else on this computer.
  }
  if (!bytes) return undefined
  return createHash(long ? 'sha256' : 'sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex')
}
