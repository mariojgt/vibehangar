import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { basename, join } from 'node:path'
import { readAtMost } from './disk.ts'

/**
 * Asks git about a folder that may come from somebody else, with settings of its own. Those could start a program to
 * watch files, or to fetch what is missing. Only for commands that read, and that start no other program.
 */
export function git(dir: string, args: string[], input?: string | Buffer): { ok: boolean; status: number | null; out: Buffer } {
  const r = spawnSync('git', ['-C', dir, '-c', 'core.fsmonitor=false', ...args], {
    input, stdio: ['pipe', 'pipe', 'ignore'], timeout: 10_000, maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: 'none', GIT_OPTIONAL_LOCKS: '0' },
  })
  return { ok: !r.error && r.status === 0, status: r.error ? null : r.status, out: r.stdout ?? Buffer.alloc(0) }
}

/** Whether older versions can be looked at. */
export const SEES_HISTORY: boolean = true

/** The ones of these files that are in the repository. Nothing when the folder is in none. */
export function trackedIn(dir: string, paths: string[]): Set<string> | undefined {
  const r = git(dir, ['--literal-pathspecs', 'ls-files', '-z', '--', ...paths])
  return r.ok ? new Set(r.out.toString('utf8').split('\0')) : undefined
}

/** The ones git leaves out. A file git cannot say anything about counts as left out, such as one in a submodule. */
export function ignoredIn(dir: string, paths: string[]): Set<string> {
  if (!paths.length) return new Set()
  const all = git(dir, ['check-ignore', '-z', '--stdin'], paths.join('\0') + '\0')
  if (all.status === 0 || all.status === 1) return new Set(all.out.toString('utf8').split('\0'))
  return new Set(paths.filter((p) => git(join(dir, p, '..'), ['check-ignore', '-q', '--', basename(p)]).status !== 1))
}

/** Every version of files like these that git has, on any branch, newest first. */
export function versionsOf(dir: string, like: string[]): { id: string; path: string }[] {
  const at = like.map((x) => `:(glob)${x}`)
  // Every commit that changed such a file, and what the file became.
  const commits = git(dir, ['rev-list', '--all', '--full-history', '--', ...at])
  if (!commits.ok || !commits.out.length) return []
  const changes = git(dir, ['diff-tree', '--stdin', '--no-commit-id', '--root', '-r', '-m', '--raw', '--no-abbrev', '-z', '--', ...at], commits.out).out.toString('utf8').split('\0')
  const out: { id: string; path: string }[] = []
  for (let i = 0; i + 1 < changes.length; i += 2) {
    const id = changes[i]!.split(' ')[3]
    if (id && !/^0+$/.test(id)) out.push({ id, path: changes[i + 1]! })
  }
  return out
}
/** The text of versions, by what git calls them. */
export function versions(dir: string, ids: string[]): Map<string, string> {
  const out = new Map<string, string>()
  if (!ids.length) return out
  const { out: all } = git(dir, ['cat-file', '--batch'], ids.join('\n') + '\n')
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
/** What git calls a file with this content. */
export function blobId(path: string): string {
  const bytes = readAtMost(path, 5_000_000) ?? Buffer.alloc(0)
  return createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex')
}
