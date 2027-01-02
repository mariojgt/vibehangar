import { findProjects, scanProject } from '../../../cli/scan.ts'
import type { Scan } from '../../../shared/import.ts'
import { contentOf, forget, join, settle, use } from './disk.ts'
import type { Chosen } from './folder.ts'

/** The scanner of the command line, for a folder that was chosen in the page. This is a file of its own, which is only fetched when somebody scans. */

export interface Progress {
  /** Files and folders read so far. */
  read: number
  done: number
  of?: number
  name?: string
}
export interface Found {
  scans: Scan[]
  failed: string[]
}

/** Reads every project in the folder. Nothing is saved, and nothing leaves the page. */
export async function scan({ name, folder }: Chosen, tell: (p: Progress) => void, stop: AbortSignal): Promise<Found> {
  const root = use(name, folder)
  let read = 0
  const counted = (p: Omit<Progress, 'read'>) => {
    const before = read
    return (n: number) => {
      stop.throwIfAborted()
      tell({ ...p, read: (read = before + n) })
    }
  }
  const dirs = await settle(() => findProjects(root), counted({ done: 0 }))
  const out: Found = { scans: [], failed: [] }
  for (const [done, dir] of dirs.entries()) {
    const at = { done, of: dirs.length, name: dir.split('/').pop() }
    tell({ ...at, read })
    try {
      out.scans.push(await settle(() => scanProject(dir), counted(at)))
    } catch (e) {
      stop.throwIfAborted()
      out.failed.push(`${dir.slice(1)}: ${e instanceof Error ? e.message : String(e)}`)
    }
    forget()
  }
  return out
}

/** Signing keys and the like are read when they are saved, and not before. */
export const contentIn = (s: Scan) => (path: string): Promise<Uint8Array<ArrayBuffer>> => contentOf(join(s.dir, path))
export { exists, hidden, use } from './disk.ts'
