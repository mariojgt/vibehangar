import type * as Computer from '../../../cli/git.ts'
import { bytesOf, dirname, exists, isFolder, join, textOf } from './disk.ts'

/**
 * What the scanner asks git, answered by reading git's own files, since a page cannot start a program. It takes the
 * place of cli/git.ts when the page is built. The history is packed in a way that is not read here.
 */

// ---- which files are in the repository

/** No system has longer paths. With a limit, no made-up index can fill the memory. */
const LONGEST = 4096

/** The names in git's index, of those that `wanted` lets through. `long` is for a repository with sha256. Nothing when it is written in a way this does not know. */
export function indexPaths(b: Uint8Array<ArrayBuffer>, { wanted = () => true, long = false }: { wanted?: (name: string) => boolean; long?: boolean } = {}): Set<string> | undefined {
  // Before the name are ten numbers, the name of the content, and the flags.
  const id = long ? 32 : 20
  const head = 40 + id + 2
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength)
  if (b.length < 12 || view.getUint32(0) !== 0x44495243) return undefined
  const version = view.getUint32(4)
  if (version < 2 || version > 4) return undefined
  const out = new Set<string>()
  const read = new TextDecoder()
  let before: Uint8Array = new Uint8Array(0)
  let at = 12
  for (let left = view.getUint32(8); left > 0; left--) {
    const start = at
    if (at + head > b.length) return undefined
    // The flags say when two more bytes of them follow.
    at += view.getUint16(at + head - 2) & 0x4000 ? head + 2 : head
    let keep = 0
    if (version === 4) {
      // Names are saved as what is different from the one before.
      let c = b[at++]!
      let drop = c & 127
      while (c & 128) {
        c = b[at++]!
        drop = (drop + 1) * 128 + (c & 127)
      }
      keep = before.length - drop
    }
    const end = b.indexOf(0, at)
    if (end < 0 || keep < 0 || keep + end - at > LONGEST) return undefined
    const name = new Uint8Array(keep + end - at)
    name.set(before.subarray(0, keep))
    name.set(b.subarray(at, end), keep)
    const text = read.decode(name)
    if (wanted(text)) out.add(text)
    before = name
    at = version === 4 ? end + 1 : start + ((end - start + 8) & ~7)
  }
  // After them come other parts. One with a small letter is needed to understand the rest: a second file with more names, or folders in place of names.
  while (at + 8 + id <= b.length) {
    if (b[at]! < 65 || b[at]! > 90) return undefined
    at += 8 + view.getUint32(at + 4)
  }
  return out
}

// ---- which files git leaves out

interface Rule {
  parts: string[]
  /** It brings back what an earlier line left out. */
  not: boolean
  /** Only for folders. */
  folder: boolean
}
export function ignoreRules(text: string): Rule[] {
  const out: Rule[] = []
  for (let line of text.split(/\r?\n/)) {
    if (line.length > LONGEST) continue
    // Spaces at the end do not count, unless there is a \ before the last one.
    let end = line.length
    while (line[end - 1] === ' ' && line[end - 2] !== '\\') end--
    line = line.slice(0, end)
    if (!line || line.startsWith('#')) continue
    const not = line.startsWith('!')
    if (not) line = line.slice(1)
    const folder = line.endsWith('/')
    if (folder) line = line.slice(0, -1)
    if (!line) continue
    // Without a slash in it, a line counts in every folder below.
    out.push({ parts: line.includes('/') ? line.replace(/^\//, '').split('/') : ['**', line], not, folder })
  }
  return out
}

/** One name against one part of a line, with * and ? and [a-z]. It never goes back further than to the last star, so no line can make it slow. */
function fits(p: string, name: string): boolean {
  let i = 0
  let star = -1
  let from = 0
  for (let n = 0; n < name.length; ) {
    const set = p[i] === '[' ? /^\[([!^]?)(\]?[^\]]*)\]/.exec(p.slice(i, i + 200)) : null
    if (p[i] === '*') {
      star = ++i
      from = n
      continue
    }
    let size = 1
    let ok = i < p.length
    if (ok && set) {
      size = set[0].length
      ok = inSet(set[2]!, name[n]!) !== !!set[1]
    } else if (ok && p[i] === '\\' && i + 1 < p.length) {
      size = 2
      ok = p[i + 1] === name[n]
    } else if (ok) ok = p[i] === '?' || p[i] === name[n]
    if (ok) {
      i += size
      n++
    } else if (star >= 0) {
      i = star
      n = ++from
    } else return false
  }
  while (p[i] === '*') i++
  return i === p.length
}
function inSet(set: string, c: string): boolean {
  for (let i = 0; i < set.length; i++) {
    if (set[i + 1] === '-' && i + 2 < set.length) {
      if (c >= set[i]! && c <= set[i + 2]!) return true
      i += 2
    } else if (set[i] === c) return true
  }
  return false
}
/** A path against a line, where ** stands for any number of folders. */
function covers(rule: string[], path: string[]): boolean {
  // Which parts of the path are used up after the parts of the line so far.
  let reach = new Set([0])
  rule.forEach((part, k) => {
    const next = new Set<number>()
    if (part === '**') {
      // At the end it stands for what is in the folder, and not for the folder itself.
      const first = Math.min(...reach) + (k === rule.length - 1 ? 1 : 0)
      if (reach.size) for (let i = first; i <= path.length; i++) next.add(i)
    } else for (const i of reach) if (i < path.length && fits(part, path[i]!)) next.add(i + 1)
    reach = next
  })
  return reach.has(path.length)
}

/** Whether git leaves a file out. `rules` gives the lines that count from a folder on, '' being the one of the repository. */
export function isIgnored(path: string, rules: (folder: string) => Rule[][]): boolean {
  const parts = path.split('/')
  // Once a folder is left out, nothing in it can be brought back.
  for (let n = 1; n <= parts.length; n++) {
    const folder = n < parts.length
    let found: Rule | undefined
    // The line closest to the file decides, and the last one in it.
    for (let up = n - 1; up >= 0 && !found; up--)
      for (const list of rules(parts.slice(0, up).join('/'))) found ??= list.findLast((r) => (folder || !r.folder) && covers(r.parts, parts.slice(up, n)))
    if (found && !found.not) return true
  }
  return false
}

// ---- what the scanner asks

const INDEX = 100_000_000
/** The folder of the repository, and where a project is in it. */
function repoOf(dir: string): { top: string; git: string; inside: string } | undefined {
  for (let top = dir; ; top = dirname(top)) {
    if (exists(join(top, '.git'))) return { top, git: join(top, '.git'), inside: top === dir ? '' : `${dir.slice(top.length).replace(/^\//, '')}/` }
    if (top === '/') return undefined
  }
}

/** Whether the folder is in a repository that the page may read. Somebody may have chosen only a part of one, and then its .git is out of reach. */
export const inSight = (dir: string): boolean => !!repoOf(dir)
export function trackedIn(dir: string, paths: string[]): ReturnType<typeof Computer.trackedIn> {
  const repo = repoOf(dir)
  if (!repo) return undefined
  // In a worktree or a submodule .git is a file, and the repository is somewhere else.
  if (!isFolder(repo.git)) return 'unknown'
  // Before the first file is added there is no index.
  if (!exists(join(repo.git, 'index'))) return exists(join(repo.git, 'HEAD')) ? new Set() : undefined
  const long = /^[ \t]*objectformat[ \t]*=[ \t]*sha256/im.test(textOf(join(repo.git, 'config'), 1_000_000) ?? '')
  const asked = new Map(paths.flatMap((p) => [[repo.inside + p, p], [(repo.inside + p).normalize(), p]]))
  const bytes = bytesOf(join(repo.git, 'index'), INDEX)
  // While it is loading nothing is known, and the scan starts again.
  const all = bytes && indexPaths(bytes, { wanted: (name) => asked.has(name), long })
  return all ? new Set([...all].map((x) => asked.get(x)!)) : 'unknown'
}
export function ignoredIn(dir: string, paths: string[]): Set<string> {
  const repo = repoOf(dir)
  if (!repo) return new Set()
  const read = new Map<string, Rule[][]>()
  const rules = (folder: string): Rule[][] => {
    let here = read.get(folder)
    if (!here) {
      const files = [join(repo.top, folder, '.gitignore'), ...(folder ? [] : [join(repo.git, 'info/exclude')])]
      read.set(folder, (here = files.map((f) => ignoreRules(textOf(f, 1_000_000) ?? ''))))
    }
    return here
  }
  return new Set(paths.filter((p) => isIgnored(repo.inside + p, rules)))
}
/** A page cannot look into the past. */
export const versionsOf = (): ReturnType<typeof Computer.versionsOf> => undefined
export const versions = (): ReturnType<typeof Computer.versions> => new Map()
export const blobId = (): undefined => undefined

type Same = Omit<typeof Computer, 'git'>
void ({ inSight, trackedIn, ignoredIn, versionsOf, versions, blobId } satisfies { [K in keyof Same]: Same[K] })
