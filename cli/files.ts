import { execFileSync } from 'node:child_process'
import { closeSync, constants, existsSync, fchmodSync, fstatSync, ftruncateSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { homedir, hostname } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

export const expand = (p: string): string => {
  const full = p === '~' || p.startsWith('~/') ? join(homedir(), p.slice(1)) : p
  return resolve(full)
}

/** The name you know this computer by, without what the network adds to it. */
export const computerName = (): string => process.env.VIBEHANGAR_COMPUTER || hostname().replace(/\.(local|lan|home|localdomain|internal)$/i, '') || 'This computer'

/** An app's folder on this computer, or the one that was typed in. */
export const folderOf = (a: { localPath?: string; copies?: { computer: string; path: string }[] }): string | undefined => {
  const here = a.copies?.find((c) => c.computer === computerName())
  return here && existsSync(here.path) ? here.path : a.localPath
}

const isLink = (path: string) => lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ?? false
export const within = (folder: string, path: string) => {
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
      // A folder from somebody else may bring its own git settings. They could start a program to watch files, or to fetch what is missing.
      execFileSync('git', ['-C', dir, '-c', 'core.fsmonitor=false', ...args], { stdio: 'ignore', env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: 'none', GIT_OPTIONAL_LOCKS: '0' } })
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
  const path = join(expand(folder), saved)
  if (!within(expand(folder), path)) throw new Error(`"${saved}" is not inside ${folder}. Correct it in Vibehangar, or say where to write.`)
  return path
}

export const ENV_FILE = /^\.env(\..+)?$|^\.dev\.vars(\..+)?$|\.env$/
/** What is below `folder` on the way to `path`, or nothing when it is somewhere else. Asks the disk which folder is which: on a Mac, /USERS/me and /System/Volumes/Data/Users/me are the same as /Users/me. */
function below(folder: string, path: string): string[] | undefined {
  const a = statSync(folder, { throwIfNoEntry: false })
  if (!a) return undefined
  const names: string[] = []
  for (let at = path; ; at = dirname(at)) {
    const b = statSync(at, { throwIfNoEntry: false })
    if (b && b.ino === a.ino && b.dev === a.dev) return names
    if (dirname(at) === at) return undefined
    names.unshift(basename(at))
  }
}
/** What is below the repository that a path is in. */
function belowRepo(path: string): string[] | undefined {
  const names = [basename(path)]
  for (let at = dirname(path); dirname(at) !== at; at = dirname(at)) {
    if (existsSync(join(at, '.git'))) return names
    names.unshift(basename(at))
  }
  return undefined
}
/** Files that hold a key for an app, and that no program runs. */
const KEY_NAME = /\.(jks|keystore|p8|p12|pfx|cer|crt|pem|key|mobileprovision|provisionprofile)$|^(google-services|.*(service[-_]?account|credentials?|client[-_]?secrets?).*)\.json$|^GoogleService-Info\.plist$|^key(store)?\.properties$/i
/**
 * Folders in a home folder that programs keep their own things in, and start from. Coding tools also keep whole projects
 * there. The .env and key files of those do not count, but the settings of an editor that somebody keeps in git do.
 */
function privateFolder(path: string): string | undefined {
  const names = below(homedir(), path) ?? []
  const first = names[0] ?? ''
  if (!first.startsWith('.') && !/^(library|appdata)$/i.test(first)) return undefined
  const project = ENV_FILE.test(basename(path)) || KEY_NAME.test(basename(path)) ? belowRepo(path) : undefined
  return project && project.length < names.length - 1 ? undefined : join(homedir(), first)
}

/**
 * An AI tool may be talked into things by text it reads. So it can only write .env files and key files, which no program
 * runs, and only outside of the folders that programs start from. It can replace a .env file inside the app's folder,
 * and never a key file: the one on the disk may be the only copy there is.
 */
function checkForTools(path: string, folder?: string): void {
  const name = basename(path)
  const closed = privateFolder(path)
  if (closed) throw new Error(`AI tools cannot write to ${closed}. Do it yourself in the web app or with the vibehangar command.`)
  if (!ENV_FILE.test(name)) {
    if (!KEY_NAME.test(name)) throw new Error(`AI tools can only write .env files and key files, such as .jks, .p8 or a service account. Download ${name} yourself in the web app.`)
    // The app's folder is a saved value that a tool can change, so it does not decide which part of a path counts.
    const runs = (belowRepo(path) ?? below(homedir(), path) ?? path.split(sep)).find((x) => x.startsWith('.') || /^(node_modules|vendor)$/i.test(x))
    if (runs) throw new Error(`AI tools cannot write to ${runs}, because programs start from there. Do it yourself in the web app.`)
    if (existsSync(path)) throw new Error(`${path} is already there, and AI tools do not replace key files. Download it yourself in the web app.`)
    return
  }
  // One that holds the whole home folder does not count either.
  const inApp = folder && !below(folder, real(homedir())) ? below(folder, path) : undefined
  if (existsSync(path) && !inApp?.length) throw new Error(`AI tools can only replace files inside the app's folder. Choose a new name for ${path}.`)
}

const KEY_FILE = /\.(jks|keystore|p8|p12|pfx|cer|pem|mobileprovision|provisionprofile)$/i
/** A tool could be talked into saving your private files, to read them later. Signing keys in hidden folders are still fine. The name that counts is the one behind a link. */
export function checkReadForTools(path: string): void {
  const target = real(path)
  const closed = !KEY_FILE.test(target) && privateFolder(target)
  if (closed) throw new Error(`AI tools cannot read from ${closed}. Save that file yourself in the web app, or with the vibehangar command.`)
}
/** The same for a whole project. */
export function checkFolderForTools(dir: string): void {
  const closed = privateFolder(join(real(dir), '.env'))
  if (closed) throw new Error(`AI tools cannot read from ${closed}. Scan that folder yourself with the vibehangar command.`)
}

/** Where a variable file of an app goes. The folder and the name are saved values that a tool may have changed, so nothing but a .env file in a normal folder is written from them. */
export function envFileOf(app: Parameters<typeof folderOf>[0], env: { envFile?: string }): string | undefined {
  const folder = folderOf(app)
  if (!folder) return undefined
  const path = inFolder(folder, env.envFile ?? '.env')
  const closed = privateFolder(real(path))
  if (!ENV_FILE.test(basename(path)) || closed) throw new Error(`${path} is saved as the place for this .env file, but ${closed ? `${closed} is not for that` : 'that is not the name of a .env file'}. Correct it in Vibehangar, or say where to write.`)
  return path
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

/** The last part of a file that may be long, or nothing when there is no such file. */
export function readEnd(path: string, max: number): string | undefined {
  let file: number
  try {
    file = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0))
  } catch {
    return undefined
  }
  try {
    const s = fstatSync(file)
    if (!s.isFile()) return undefined
    const part = Buffer.alloc(Math.min(max, s.size))
    return part.toString('utf8', 0, readSync(file, part, 0, part.length, s.size - part.length))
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
  // Plain words such as ENV=production and BROWSER=none are fine. A path is not.
  if (/^(ENV|BROWSER|EDITOR|VISUAL|PAGER)$/i.test(key)) return /[/$`~\\]/.test(value)
  if (/^(PATH|LD_PRELOAD|LD_AUDIT|LD_LIBRARY_PATH|DYLD_\w+|BASH_ENV|ZDOTDIR|PROMPT_COMMAND|SHELLOPTS|BASHOPTS|PERL5(OPT|LIB|DB)|PYTHON(STARTUP|INSPECT|PATH|HOME|BREAKPOINT|WARNINGS)|RUBY(OPT|LIB)|NODE_PATH|NODE_REPL_EXTERNAL_MODULE|GIT_(SSH|SSH_COMMAND|EXTERNAL_DIFF|CONFIG\w*|EXEC_PATH|TEMPLATE_DIR|EDITOR|SEQUENCE_EDITOR|PAGER|ASKPASS|PROXY_COMMAND)|(NPM|YARN|PNPM|BUN)_CONFIG_\w+|JAVA_TOOL_OPTIONS|_JAVA_OPTIONS|JDK_JAVA_OPTIONS|CLASSPATH|PHPRC|PHP_INI_SCAN_DIR|DOTNET_STARTUP_HOOKS)$/i.test(key)) return true
  // Node takes _ for - in the names of its options.
  return /^(NODE_OPTIONS|BUN_OPTIONS)$/i.test(key) && /(^|[\s"'])(-r|--require|--import|--loader|--experimental-loader|--preload|--env-file|--inspect)/.test(value.replace(/_/g, '-'))
}
