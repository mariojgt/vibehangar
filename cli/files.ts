import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'

export const expand = (p: string): string => {
  const full = p === '~' || p.startsWith('~/') ? join(homedir(), p.slice(1)) : p
  return isAbsolute(full) ? full : resolve(full)
}

/** True when git would pick this file up, so a secret written here could end up in a commit. */
function wouldBeCommitted(path: string): boolean {
  let dir = dirname(path)
  while (!existsSync(dir)) dir = dirname(dir)
  const git = (...args: string[]) => {
    try {
      execFileSync('git', ['-C', dir, ...args], { stdio: 'ignore' })
      return true
    } catch {
      return false
    }
  }
  if (!git('rev-parse', '--is-inside-work-tree')) return false
  return git('ls-files', '--error-unmatch', '--', path) || !git('check-ignore', '-q', '--', path)
}

/** Writes a secret to disk, readable only by this user. Refuses to overwrite, or to write where git would commit it. */
export function writeSecretFile(path: string, content: string | Uint8Array, overwrite = false): void {
  if (existsSync(path) && !overwrite) throw new Error(`${path} already exists. Pass overwrite to replace it.`)
  if (wouldBeCommitted(path)) throw new Error(`Git would commit ${path}. Add it to .gitignore first, then try again.`)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content, { mode: 0o600 })
}

export function readSmallFile(path: string, maxMb = 25): Uint8Array<ArrayBuffer> {
  const s = statSync(path)
  if (!s.isFile()) throw new Error(`${path} is not a file.`)
  if (s.size > maxMb * 1024 * 1024) throw new Error(`${path} is larger than ${maxMb} MB.`)
  return new Uint8Array(readFileSync(path))
}
