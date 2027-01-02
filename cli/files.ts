import { execFileSync } from 'node:child_process'
import { closeSync, constants, existsSync, fchmodSync, fstatSync, ftruncateSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

export const expand = (p: string): string => {
  const full = p === '~' || p.startsWith('~/') ? join(homedir(), p.slice(1)) : p
  return isAbsolute(full) ? full : resolve(full)
}

const isLink = (path: string) => lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ?? false
const within = (folder: string, path: string) => {
  const r = relative(folder, path)
  return !!r && r !== '..' && !r.startsWith('..' + sep) && !isAbsolute(r)
}

/** Where a path really leads once every link in it is followed, also when the file is not there yet. */
export function real(path: string): string {
  if (existsSync(path)) return realpathSync(path)
  if (isLink(path)) throw new Error(`${path} is a link to something that does not exist.`)
  const up = dirname(path)
  return up === path ? path : join(real(up), basename(path))
}

/** True when git would pick this file up, so a secret written here could end up in a commit. */
function wouldBeCommitted(path: string): boolean {
  let dir = dirname(path)
  while (!existsSync(dir)) dir = dirname(dir)
  const git = (...args: string[]) => {
    try {
      // A folder from somebody else may bring its own git settings, and this one can start a program.
      execFileSync('git', ['-C', dir, '-c', 'core.fsmonitor=false', ...args], { stdio: 'ignore' })
      return true
    } catch {
      return false
    }
  }
  if (!git('rev-parse', '--is-inside-work-tree')) return false
  return git('ls-files', '--error-unmatch', '--', path) || !git('check-ignore', '-q', '--', path)
}

/** The place inside an app's folder that is saved in the vault. Any tool that can write could have saved it, so it must not lead out. */
export function inFolder(folder: string, saved: string): string {
  const path = join(folder, saved)
  if (!within(folder, path)) throw new Error(`"${saved}" is not inside ${folder}. Correct it in Vibehangar, or say where to write.`)
  return path
}

export const ENV_FILE = /^\.env(\..+)?$|^\.dev\.vars(\..+)?$|\.env$/
/**
 * An AI tool may be talked into things by text it reads. Files that programs start from, like .zshrc, .ssh or
 * LaunchAgents, are out of its reach, and outside the app's folder it can add files but not replace them.
 */
function checkForTools(path: string, folder?: string): void {
  if (ENV_FILE.test(basename(path))) return
  const home = real(homedir())
  if (within(home, path)) {
    const [first = ''] = relative(home, path).split(sep)
    if (first.startsWith('.') || first === 'Library' || first === 'AppData') throw new Error(`AI tools cannot write to ${join(homedir(), first)}. Do it yourself in the web app or with the vibehangar command.`)
  }
  const own = folder && existsSync(folder) ? real(folder) : undefined
  // The folder is itself a saved value, so one that holds the whole home folder does not count.
  const inApp = own && own !== home && !within(own, home) && within(own, path)
  if (existsSync(path) && !inApp) throw new Error(`AI tools can only replace files inside the app's folder. Choose a new name for ${path}.`)
}

const KEY_FILE = /\.(jks|keystore|p8|p12|pfx|cer|pem|mobileprovision|provisionprofile)$/i
/** A tool could be talked into saving your private files, to read them later. Signing keys in hidden folders are still fine. */
export function checkReadForTools(path: string): void {
  const home = real(homedir())
  const target = real(path)
  if (!within(home, target) || KEY_FILE.test(target)) return
  const [first = ''] = relative(home, target).split(sep)
  if (first.startsWith('.') || /^(library|appdata)$/i.test(first)) throw new Error(`AI tools cannot read from ${join(homedir(), first)}. Save that file yourself in the web app.`)
}

export interface WriteOptions {
  overwrite?: boolean
  /** Set when an AI tool asks for it, with the app's folder. */
  tool?: { folder?: string }
}

/** Writes a secret to disk, readable only by this user. Refuses to overwrite, or to write where git would commit it. */
export function writeSecretFile(path: string, content: string | Uint8Array, { overwrite, tool }: WriteOptions = {}): void {
  const target = real(path)
  if (existsSync(target) && !overwrite) throw new Error(`${path} already exists. Pass overwrite to replace it.`)
  if (existsSync(target) && !statSync(target).isFile()) throw new Error(`${path} is not a file.`)
  if (tool) checkForTools(target, tool.folder)
  if (wouldBeCommitted(target)) throw new Error(`Git would commit ${path}. Add it to .gitignore first, then try again.`)
  mkdirSync(dirname(target), { recursive: true })
  if (!overwrite && !writeNew(target, content)) throw new Error(`${path} already exists. Pass overwrite to replace it.`)
  if (overwrite) writePrivate(target, content)
}

/** Writes a file only this user can read, also when it is there already with other permissions. */
export function writePrivate(path: string, content: string | Uint8Array): void {
  if (writeNew(path, content)) return
  // Opened once, so nothing can swap the file for a link between a check and the writing.
  const file = openSync(path, constants.O_WRONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  try {
    if (!fstatSync(file).isFile()) throw new Error(`${path} is not a file.`)
    // The value must not be readable by others for even a moment.
    fchmodSync(file, 0o600)
    ftruncateSync(file)
    writeFileSync(file, content)
  } finally {
    closeSync(file)
  }
}

/** Makes a file only this user can read. False when there already is one, which stays as it was. */
export function writeNew(path: string, content: string | Uint8Array): boolean {
  try {
    writeFileSync(path, content, { mode: 0o600, flag: 'wx' })
    return true
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false
    throw e
  }
}

export function readText(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw e
  }
}

/** The content of a normal file, or nothing when it is larger than `max` bytes. */
export function readAtMost(path: string, max: number): Buffer<ArrayBuffer> | undefined {
  const file = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0))
  try {
    const s = fstatSync(file)
    if (!s.isFile()) throw new Error(`${path} is not a file.`)
    return s.size > max ? undefined : (readFileSync(file) as Buffer<ArrayBuffer>)
  } finally {
    closeSync(file)
  }
}

export function readSmallFile(path: string, maxMb = 25): Uint8Array<ArrayBuffer> {
  const content = readAtMost(path, maxMb * 1024 * 1024)
  if (!content) throw new Error(`${path} is larger than ${maxMb} MB.`)
  return new Uint8Array(content)
}

/** Variables that make other programs load code when they start. A .env file has no reason to set them, apart from harmless Node options. */
export function startsCode(key: string, value: string): boolean {
  if (/^(LD_PRELOAD|LD_AUDIT|DYLD_\w+|BASH_ENV|ENV|PROMPT_COMMAND|PERL5OPT|PYTHONSTARTUP|PYTHONINSPECT|RUBYOPT|GIT_SSH|GIT_SSH_COMMAND|GIT_EXTERNAL_DIFF|JAVA_TOOL_OPTIONS|_JAVA_OPTIONS)$/i.test(key)) return true
  return /^(NODE_OPTIONS|BUN_OPTIONS)$/i.test(key) && /(^|[\s"'])(-r|--require|--import|--loader|--experimental-loader|--preload|--env-file)/.test(value)
}
