import type * as Computer from '../../../cli/disk.ts'

/**
 * What the scanner asks of the disk, answered for a folder that somebody chose in the page. It takes the place of
 * cli/disk.ts when the page is built.
 *
 * The scanner wants its answers right away, and a browser only gives them later. So whatever is not loaded yet counts
 * as not there, is written down, and after it has arrived the scanner starts again. What it reads here is exactly what
 * it reads on a computer, and nothing else is loaded.
 */

/** A folder as the browser hands it out. There are three ways, see folder.ts. */
export interface Folder {
  list(): Promise<Child[]>
}
export type Child = { name: string } & ({ folder: Folder } | { file: () => Promise<File> })

interface Node {
  from: { folder: Folder } | { file: () => Promise<File> }
  children?: Map<string, Node>
  file?: File
  bytes?: Uint8Array<ArrayBuffer>
}
let root: Node | undefined
let wanted = new Map<Node, () => Promise<void>>()
let loaded = new Set<Node>()
let sawHidden = false
/** Whether any name so far began with a dot. Some browsers leave such files out, and .env is one of them. */
export const hidden = (): boolean => sawHidden

// ---- paths, as on a Mac or Linux. The chosen folder is /<its name>.

export const sep = '/'
const clean = (path: string): string => {
  const out: string[] = []
  for (const part of path.split('/'))
    if (part === '..') out.pop()
    else if (part && part !== '.') out.push(part)
  return '/' + out.join('/')
}
export const join = (...parts: string[]): string => clean(parts.join('/'))
export const resolve = (...parts: string[]): string => clean(parts.reduce((at, x) => (x.startsWith('/') ? x : `${at}/${x}`), ''))
export const basename = (path: string): string => path.split('/').filter(Boolean).pop() ?? ''
export const dirname = (path: string): string => path.slice(0, path.lastIndexOf('/')) || (path.startsWith('/') ? '/' : '.')
export const extname = (path: string): string => /[^.]\.?(\.[^.]*)$/.exec(basename(path))?.[1] ?? ''
export const within = (folder: string, path: string): boolean => path.startsWith(folder === '/' ? '/' : `${folder}/`) && path !== folder
export const relative = (from: string, to: string): string => {
  const [a, b] = [clean(from), clean(to)].map((x) => x.split('/').filter(Boolean)) as [string[], string[]]
  let same = 0
  while (same < a.length && a[same] === b[same]) same++
  return [...a.slice(same).map(() => '..'), ...b.slice(same)].join('/')
}

// ---- what is there

const want = (node: Node, load: () => Promise<void>): undefined => void wanted.set(node, load)
const isFile = (node: Node): node is Node & { from: { file: () => Promise<File> } } => 'file' in node.from

function inFolder(node: Node): Map<string, Node> | undefined {
  if (isFile(node)) return undefined
  if (node.children) return node.children
  const { folder } = node.from as { folder: Folder }
  return want(node, async () => {
    // What cannot be read counts as empty, as it does for the command line.
    const all = await folder.list().catch(() => [])
    sawHidden ||= all.some((x) => x.name.startsWith('.') && x.name !== '.DS_Store')
    node.children = new Map(all.map((x) => [x.name, { from: 'folder' in x ? { folder: x.folder } : { file: x.file } }]))
  })
}
function at(path: string): Node | undefined {
  let node = root
  for (const part of path.split('/')) if (part) node = node && inFolder(node)?.get(part)
  return node
}
function fileAt(path: string): File | undefined {
  const node = at(path)
  if (!node || !isFile(node)) return undefined
  return node.file ?? want(node, async () => void (node.file = await node.from.file().catch(() => new File([], ''))))
}
/** The last `max` bytes of a file, which are all of it unless it is longer. */
export function bytesOf(path: string, max: number): Uint8Array<ArrayBuffer> | undefined {
  const file = fileAt(path)
  const node = at(path)
  if (!file || !node) return undefined
  return node.bytes ?? want(node, async () => {
    node.bytes = new Uint8Array(await file.slice(Math.max(0, file.size - max)).arrayBuffer().catch(() => new ArrayBuffer(0)))
    loaded.add(node)
  })
}

const say = (is: 'file' | 'folder'): Pick<Computer.Entry, 'isFile' | 'isDirectory' | 'isSymbolicLink'> => ({ isFile: () => is === 'file', isDirectory: () => is === 'folder', isSymbolicLink: () => false })
const [FILE, FOLDER] = [say('file'), say('folder')]

export const exists = (path: string): boolean => !!at(path)
export const list = (dir: string): Computer.Entry[] => {
  const node = at(dir)
  return [...((node && inFolder(node)) ?? [])].map(([name, x]) => ({ name, ...(isFile(x) ? FILE : FOLDER) }))
}
export function stat(path: string): ReturnType<typeof Computer.stat> {
  const node = at(path)
  if (!node) return undefined
  if (!isFile(node)) return { file: false, size: 0, changed: 0 }
  const file = fileAt(path)
  return file && { file: true, size: file.size, changed: file.lastModified }
}
export const isFolder = (path: string): boolean => {
  const node = at(path)
  return !!node && !isFile(node)
}
/** Links are not told apart here: the browser follows them, or leaves them out. */
export const realPath = (path: string): string => clean(path)
/** A page does not know where the home folder is. */
export const home = (): string => ''

// As on a computer, a mark at the start of the file that says how it is written is part of the text.
const text = (bytes?: Uint8Array): string | undefined => bytes && new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)
export const textOf = (path: string, max: number): string | undefined => {
  const file = fileAt(path)
  return file && file.size <= max ? text(bytesOf(path, max)) : undefined
}
export const readEnd = (path: string, max: number): string | undefined => text(bytesOf(path, max))

// ---- for the page

/** Many at once, but not so many that the browser runs out of open files. */
const AT_ONCE = 48

/** Starts with this folder, and forgets the one before. */
export function use(name: string, folder?: Folder): string {
  root = folder && { from: { folder: { list: async () => [{ name, folder }] } } }
  wanted = new Map()
  loaded = new Set()
  sawHidden = false
  return `/${name}`
}
/** Runs `work` until everything it asks for is there. */
export async function settle<T>(work: () => T, tell?: (read: number) => void): Promise<T> {
  for (let read = 0; ; ) {
    wanted = new Map()
    const result = work()
    if (!wanted.size) return result
    const queue = [...wanted.values()]
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, queue.length) }, async () => {
      for (let next = queue.pop(); next; next = queue.pop()) {
        await next()
        read++
      }
    }))
    tell?.(read)
  }
}
/** Lets go of what was read, after one project is done. */
export function forget(): void {
  for (const node of loaded) node.bytes = undefined
  loaded.clear()
}
/** The whole content of one file. */
export async function contentOf(path: string, maxMb = 25): Promise<Uint8Array<ArrayBuffer>> {
  const file = await settle(() => fileAt(path))
  if (!file) throw new Error(`${basename(path)} could not be read.`)
  if (file.size > maxMb * 1024 * 1024) throw new Error(`${basename(path)} is larger than ${maxMb} MB.`)
  return new Uint8Array(await file.arrayBuffer())
}

// Everything that the scanner uses has to be here.
type Same = Omit<typeof Computer, 'readAtMost'>
void ({ basename, dirname, extname, join, relative, resolve, sep, exists, list, stat, isFolder, realPath, home, within, textOf, readEnd } satisfies { [K in keyof Same]: Same[K] })
