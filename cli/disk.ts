import { closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, relative, sep } from 'node:path'

/**
 * Everything the scanner asks of the disk, so that it does not matter to it where the files are. It only reads, and it
 * may ask the same thing many times.
 */
export { basename, dirname, extname, join, relative, resolve, sep } from 'node:path'

export interface Entry {
  name: string
  isFile(): boolean
  isDirectory(): boolean
  isSymbolicLink(): boolean
}

export const exists = (path: string): boolean => existsSync(path)
/** What is in a folder. Throws when it cannot be read. */
export const list = (dir: string): Entry[] => readdirSync(dir, { withFileTypes: true })
/** What a path leads to, through any links. */
export function stat(path: string): { file: boolean; size: number; changed: number } | undefined {
  const s = statSync(path, { throwIfNoEntry: false })
  return s && { file: s.isFile(), size: s.size, changed: s.mtimeMs }
}
/** A folder itself, and not a link to one. */
export const isFolder = (path: string): boolean => !!lstatSync(path, { throwIfNoEntry: false })?.isDirectory()
/** Where a path really is, once every link in it is followed. */
export const realPath = (path: string): string => realpathSync(path)
/** The home folder of whoever started this. Empty when there is none. */
export const home = (): string => (existsSync(homedir()) ? realpathSync(homedir()) : '')

export const within = (folder: string, path: string): boolean => {
  const r = relative(folder, path)
  return !!r && r !== '..' && !r.startsWith('..' + sep) && !isAbsolute(r)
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
export const textOf = (path: string, max: number): string | undefined => readAtMost(path, max)?.toString('utf8')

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
