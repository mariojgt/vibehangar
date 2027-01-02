import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import pkg from '../package.json' with { type: 'json' }
import { isNewer } from '../shared/text.ts'
import { ownFolder } from './config.ts'

export const VERSION = pkg.version
/** The file that runs right now. */
export const program = (): string => realpathSync(process.argv[1]!)
/** npm, npx and programs like them keep what they get in such a folder. */
export const fromNpm = (): boolean => /[\\/]node_modules[\\/]/.test(program())

const ask = (file: string) => execFileSync(process.execPath, [file, '--version'], { encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'ignore'] }).trim()

/** Puts a program where another one may be. It has to start before it takes the place of one that works. */
export function putProgram(file: string, text: string, version: string): void {
  const next = `${file}.${process.pid}.mjs`
  try {
    writeFileSync(next, text, { flag: 'wx', mode: 0o755 })
    if (ask(next) !== version) throw new Error('The new program says that it is another version. Nothing was changed.')
    chmodSync(next, 0o755)
    renameSync(next, file)
  } finally {
    rmSync(next, { force: true })
  }
}

/**
 * Where others can start this program from now on, such as an AI tool or a hook. npm empties the folder that npx uses, and
 * one Node update can take away what was installed for all projects, so then there is a copy in the folder of this program.
 */
export const lasting = (): string => (kept ??= fromNpm() ? keep() : resolve(process.argv[1]!))
let kept: string | undefined
function keep(): string {
  const own = join(ownFolder(), 'cli.mjs')
  let there = ''
  try {
    there = existsSync(own) ? ask(own) : ''
  } catch {
    // It does not start, so it is replaced.
  }
  if (!/^\d+\.\d+\.\d+$/.test(there) || isNewer(VERSION, there)) {
    mkdirSync(ownFolder(), { recursive: true, mode: 0o700 })
    putProgram(own, readFileSync(program(), 'utf8'), VERSION)
  }
  return own
}
