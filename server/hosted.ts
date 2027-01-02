import { existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { createApp } from './app.ts'
import { FileDb } from './file-db.ts'
import { HttpError, type Reply, type Req } from './http.ts'
import { loadStatic, staticFile, toHandler, type Front } from './node.ts'
import { createRegistry, inVault, isName, noVault, type Signups } from './registry.ts'

/**
 * One server for many people. Each vault keeps its own database file, password, tokens and log under /v/<name>/,
 * and is served by the same code as a private Vibehangar. Nobody here, the operator included, can read a vault.
 */

export interface HostedOptions extends Front {
  dataDir: string
  webDir?: string
  cliFile?: string
  signups: Signups
  newPerDay?: number
  maxBytes: number
}

const HOUR = 3600000
const openRegistry = (dataDir: string) => new FileDb(join(dataDir, 'hosted.db'))

/** Returns the code for an invitation link. Only its hash is stored. */
export function createInvite(dataDir: string, uses = 1, days = 14): string {
  const db = openRegistry(dataDir)
  const code = createRegistry(db, { signups: 'invite', drop: () => false }).invite(uses, days)
  db.close()
  return code
}

export function createHosted(o: HostedOptions) {
  const db = openRegistry(o.dataDir)
  const folder = (name: string) => join(o.dataDir, 'vaults', name)
  const registry = createRegistry(db, {
    signups: o.signups, newPerDay: o.newPerDay,
    make: (name) => {
      if (existsSync(folder(name))) throw new HttpError(409, 'That username is taken. Choose another one.')
    },
    drop: (name) => {
      if (vault(name)?.initialized()) return false
      shut(name)
      rmSync(folder(name), { recursive: true, force: true })
      return true
    },
  })
  const statics = loadStatic(o.webDir)
  const open = new Map<string, { app: ReturnType<typeof createApp>; used: number }>()

  const shut = (name: string) => {
    open.get(name)?.app.close()
    open.delete(name)
  }
  const remove = (name: string) => {
    if (!isName(name)) return
    shut(name)
    registry.forget(name)
    rmSync(folder(name), { recursive: true, force: true })
  }
  function vault(name: string) {
    let v = open.get(name)
    if (!v) {
      const r = db.get<{ setup_code: string | null }>('SELECT setup_code FROM vaults WHERE name = ?', name)
      if (!r) return undefined
      v = { used: 0, app: createApp({ dataDir: folder(name), statics, cliFile: o.cliFile, setupCode: r.setup_code ?? undefined, vaultName: name, maxBytes: o.maxBytes, onDelete: () => setImmediate(() => remove(name)) }) }
      open.set(name, v)
    }
    v.used = Date.now()
    return v.app
  }

  /** Closes databases nobody uses, and frees names that were taken but never set up. */
  async function tidy(now = Date.now()): Promise<void> {
    await registry.tidy(now)
    for (const [name, v] of open) if (v.used < now - 1.1 * HOUR) shut(name)
  }
  const tidyUp = () => void tidy().catch((e: unknown) => console.error('Tidying up failed:', e))
  const timer = setInterval(tidyUp, HOUR / 4)
  timer.unref()
  tidyUp()

  function handle(req: Req): Promise<Reply> | Reply {
    const at = inVault(req.path)
    if (!at) return req.path.startsWith('/api/') ? registry.handle(req) : staticFile(req, req.path === '/login' ? '/' : req.path, statics, o.cliFile)
    if (!at.rest) return { status: 308, headers: { Location: `/v/${at.name}/` } }
    const app = isName(at.name) ? vault(at.name) : undefined
    if (app) return app.handle({ ...req, path: at.rest })
    if (at.rest.startsWith('/api/')) throw noVault()
    return staticFile(req, at.rest, statics)
  }

  return {
    handler: toHandler(handle, o), tidy,
    count: () => db.get<{ n: number }>('SELECT COUNT(*) AS n FROM vaults')!.n,
    openCount: () => open.size,
    close: () => {
      clearInterval(timer)
      for (const name of [...open.keys()]) shut(name)
      db.close()
    },
  }
}
