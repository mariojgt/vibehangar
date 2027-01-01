import { join } from 'node:path'
import { prepareVault } from './db.ts'
import { FileDb } from './file-db.ts'
import type { Req } from './http.ts'
import { loadStatic, staticFile, toHandler, type Statics } from './node.ts'
import { createVaultApp, type VaultOptions } from './vault.ts'

export interface Options extends VaultOptions {
  /** A folder, or ":memory:" for tests. */
  dataDir: string
  webDir?: string
  cliFile?: string
  trustProxy?: boolean
}

/** One vault in a folder, with the web app next to it. */
export function createApp(o: Options & { statics?: Statics }) {
  const db = new FileDb(o.dataDir === ':memory:' ? o.dataDir : join(o.dataDir, 'vault.db'))
  prepareVault(db)
  const app = createVaultApp(db, o)
  const statics = o.statics ?? loadStatic(o.webDir)
  const handle = (req: Req) => (req.path.startsWith('/api/') ? app.handle(req) : staticFile(req, req.path, statics, o.cliFile))
  app.tidy()
  return { ...app, db, handle, handler: toHandler(handle, o.trustProxy), close: () => db.close() }
}
