import { byFolder, saveScan, type Place, type Scan } from '../shared/import.ts'
import type { App, Data, Rec } from '../shared/model.ts'
import { appNeeds, type AppNeeds } from '../shared/needs.ts'
import type { Vault } from '../shared/vault.ts'
import { basename, exists, join } from './disk.ts'
import { computerName, expand, folderOf, readSmallFile } from './files.ts'
import { pictureAt } from './icon.ts'
import { checkTools, type ToolCheck } from './machine.ts'
import { findProjects, remoteOf, scanProject } from './scan.ts'

/** What the vault knows about the folders on this computer. */

const placeOf = (dir: string): Place => ({ computer: computerName(), path: dir, is: (saved) => expand(saved) === dir, exists })

/** Saves what a scan of a folder on this computer found. */
export async function importScan(vault: Vault, s: Scan, opts: { files?: boolean; /** Gets the id of the app and the scan, for finding apps that belong together once all are saved. */ saved?: Map<string, Scan> } = {}): Promise<string[]> {
  const { appId, log } = await saveScan(vault, s, { place: placeOf(s.dir), readFile: opts.files ? (path) => readSmallFile(join(s.dir, path)) : undefined, readIcon: (path) => pictureAt(join(s.dir, path)) })
  opts.saved?.set(appId, s)
  return log
}

export interface AppCheck extends AppNeeds {
  /** The app's folder is on this computer, so its code was read again just now. */
  here: boolean
  tools: ToolCheck[]
  envFiles: { file: string; environment: string; exists: boolean }[]
}
/** What an app still needs, and whether this computer can run it. Saves nothing. */
export async function checkApp(d: Data, app: Rec<App>): Promise<AppCheck> {
  const folder = folderOf(app)
  const here = !!folder && exists(folder)
  const r = appNeeds(d, app, here ? scanProject(folder).needs : app.needs)
  const files = here ? d.environments.filter((e) => e.appId === app.id && e.type === 'local' && d.secrets.some((s) => s.environmentId === e.id)) : []
  return {
    ...r, here, tools: await checkTools(r.scan?.tools ?? []),
    envFiles: files.map((e) => ({ file: e.envFile ?? '.env', environment: e.name, exists: exists(join(folder!, e.envFile ?? '.env')) })),
  }
}

/** The projects in a folder, and the app each one belongs to, if it was added. */
export function projectsIn(d: Data, root: string): { dir: string; name: string; repo?: string; app?: Rec<App> }[] {
  return findProjects(root).map((dir) => {
    const repo = remoteOf(dir)
    return { dir, name: basename(dir), repo, app: byFolder(d, placeOf(dir), repo) ?? (repo ? d.apps.find((a) => a.repos?.some((r) => r.url === repo)) : undefined) }
  })
}
