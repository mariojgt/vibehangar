import type { Child, Folder } from './disk.ts'

/** The three ways in which a browser hands out a folder. */
export interface Chosen {
  name: string
  folder: Folder
}

// Not in every browser, so not in the types either.
interface Handle {
  kind: 'file' | 'directory'
  name: string
  getFile(): Promise<File>
  values(): AsyncIterable<Handle>
}
type Picker = (o: { id: string; mode: 'read' }) => Promise<Handle>
const picker = (): Picker | undefined => (window as { showDirectoryPicker?: Picker }).showDirectoryPicker?.bind(window)

/** Chrome and Edge ask for a folder and then read only what is needed of it. Others read a list of all files in it first. */
export const canPick = (): boolean => !!picker()
export async function pick(): Promise<Chosen | undefined> {
  try {
    const handle = await picker()!({ id: 'projects', mode: 'read' })
    return { name: handle.name, folder: fromHandle(handle) }
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return undefined
    throw e
  }
}
const fromHandle = (dir: Handle): Folder => ({
  async list() {
    const out: Child[] = []
    for await (const x of dir.values()) out.push(x.kind === 'directory' ? { name: x.name, folder: fromHandle(x) } : { name: x.name, file: () => x.getFile() })
    return out
  },
})

/** A folder that was dropped on the page. Has to be called while the drop is being handled. */
export function dropped(items: DataTransferItemList): Chosen | undefined {
  for (const x of items) {
    const entry = x.webkitGetAsEntry()
    if (entry?.isDirectory) return { name: entry.name, folder: fromEntry(entry as FileSystemDirectoryEntry) }
  }
  return undefined
}
const fromEntry = (dir: FileSystemDirectoryEntry): Folder => ({
  async list() {
    const reader = dir.createReader()
    const out: Child[] = []
    // It comes in parts, and an empty one is the end.
    for (;;) {
      const part = await new Promise<FileSystemEntry[]>((done, fail) => reader.readEntries(done, fail))
      if (!part.length) return out
      for (const x of part)
        out.push(x.isDirectory ? { name: x.name, folder: fromEntry(x as FileSystemDirectoryEntry) } : { name: x.name, file: () => new Promise<File>((done, fail) => (x as FileSystemFileEntry).file(done, fail)) })
    }
  },
})

/** The files of a folder from a normal file field, each with its path. */
export function fromFiles(files: Iterable<File>): Chosen | undefined {
  interface Dir { dirs: Map<string, Dir>; files: File[] }
  const empty = (): Dir => ({ dirs: new Map(), files: [] })
  const top = empty()
  for (const f of files) {
    let at = top
    for (const part of f.webkitRelativePath.split('/').slice(0, -1)) {
      if (!at.dirs.has(part)) at.dirs.set(part, empty())
      at = at.dirs.get(part)!
    }
    at.files.push(f)
  }
  const folder = (d: Dir): Folder => ({ list: async () => [...[...d.dirs].map(([name, x]) => ({ name, folder: folder(x) })), ...d.files.map((f) => ({ name: f.name, file: async () => f }))] })
  const [first] = top.dirs
  return first && { name: first[0], folder: folder(first[1]) }
}
