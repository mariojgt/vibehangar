import { createHash, randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Status } from '../shared/api.ts'
import { createApp, VERSION } from './app.ts'
import { answer, bad, brake, clientIp, HttpError, loadStatic, readJson, sendJson, sendStatic } from './http.ts'

/**
 * One server for many people. Each vault keeps its own database file, password, tokens and log under /v/<name>/,
 * and is served by the same code as a private App Tracker. Nobody here, the operator included, can read a vault.
 */

export type Signups = 'open' | 'invite' | 'closed'
export interface HostedOptions {
  dataDir: string
  webDir?: string
  cliFile?: string
  trustProxy?: boolean
  signups: Signups
  maxBytes: number
}

const HOUR = 3600000
const NAME = /^[a-z0-9](?:[a-z0-9-]{1,28})[a-z0-9]$/
const RESERVED = new Set(['admin', 'api', 'app', 'assets', 'login', 'new', 'root', 'settings', 'setup', 'signup', 'support', 'www'])
const sha = (s: string) => createHash('sha256').update(s).digest('hex')

function openRegistry(dataDir: string) {
  mkdirSync(join(dataDir, 'vaults'), { recursive: true, mode: 0o700 })
  const file = join(dataDir, 'hosted.db')
  const db = new DatabaseSync(file)
  chmodSync(file, 0o600)
  db.exec(`PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS vaults (name TEXT PRIMARY KEY, created_at INTEGER NOT NULL, setup_code TEXT) STRICT;
    CREATE TABLE IF NOT EXISTS invites (hash TEXT PRIMARY KEY, uses INTEGER NOT NULL, expires_at INTEGER NOT NULL) STRICT;`)
  return db
}

/** Returns the code for an invitation link. Only its hash is stored. */
export function createInvite(dataDir: string, uses = 1, days = 14): string {
  const db = openRegistry(dataDir)
  const code = randomBytes(12).toString('base64url')
  db.prepare('INSERT INTO invites (hash, uses, expires_at) VALUES (?, ?, ?)').run(sha(code), uses, Date.now() + days * 24 * HOUR)
  db.close()
  return code
}

export function createHosted(o: HostedOptions) {
  const db = openRegistry(o.dataDir)
  const statics = loadStatic(o.webDir)
  const open = new Map<string, { app: ReturnType<typeof createApp>; used: number }>()
  const invites = brake()
  const made = new Map<string, number[]>()
  const folder = (name: string) => join(o.dataDir, 'vaults', name)
  const row = (name: string) => db.prepare('SELECT name, created_at, setup_code FROM vaults WHERE name = ?').get(name) as { name: string; created_at: number; setup_code: string | null } | undefined

  const shut = (name: string) => {
    open.get(name)?.app.close()
    open.delete(name)
  }
  const remove = (name: string) => {
    if (!NAME.test(name)) return
    shut(name)
    db.prepare('DELETE FROM vaults WHERE name = ?').run(name)
    rmSync(folder(name), { recursive: true, force: true })
  }
  function vault(name: string) {
    let v = open.get(name)
    if (!v) {
      const r = row(name)
      if (!r) return undefined
      v = { used: 0, app: createApp({ dataDir: folder(name), statics, cliFile: o.cliFile, trustProxy: o.trustProxy, setupCode: r.setup_code ?? undefined, vaultName: name, maxBytes: o.maxBytes, onDelete: () => setImmediate(() => remove(name)) }) }
      open.set(name, v)
    }
    v.used = Date.now()
    return v.app
  }

  /** Closes databases nobody uses, and frees names that were taken but never set up. */
  function tidy(now = Date.now()): void {
    for (const r of db.prepare('SELECT name, created_at FROM vaults WHERE setup_code IS NOT NULL').all() as { name: string; created_at: number }[]) {
      if (vault(r.name)?.initialized()) db.prepare('UPDATE vaults SET setup_code = NULL WHERE name = ?').run(r.name)
      else if (r.created_at < now - 24 * HOUR) remove(r.name)
    }
    for (const [name, v] of open) if (v.used < now - 1.1 * HOUR) shut(name)
    for (const [ip, times] of made) if (times.every((t) => t < now - HOUR)) made.delete(ip)
    db.prepare('DELETE FROM invites WHERE expires_at < ? OR uses < 1').run(now)
  }
  const timer = setInterval(tidy, HOUR / 4)
  timer.unref()
  tidy()

  async function create(body: Record<string, unknown>, ip: string) {
    if (o.signups === 'closed') throw new HttpError(403, 'This server does not take new vaults.')
    const name = typeof body.name === 'string' ? body.name.trim().toLowerCase() : ''
    if (!NAME.test(name) || RESERVED.has(name)) throw bad('Choose a name of 3 to 30 letters, numbers or dashes.')
    const recent = (made.get(ip) ?? []).filter((t) => t > Date.now() - HOUR)
    if (recent.length >= 5) throw new HttpError(429, 'Too many new vaults from this address. Try again in an hour.')
    const hash = sha(typeof body.invite === 'string' ? body.invite.trim() : '')
    if (o.signups === 'invite') {
      invites.guard(ip)
      if (!db.prepare('SELECT 1 FROM invites WHERE hash = ? AND uses > 0 AND expires_at > ?').get(hash, Date.now())) {
        invites.failed(ip)
        throw new HttpError(403, 'That invitation is not valid. It may have been used or expired.')
      }
    }
    if (row(name) || existsSync(folder(name))) throw new HttpError(409, 'That name is taken. Choose another one.')
    const code = randomBytes(12).toString('base64url')
    db.prepare('INSERT INTO vaults (name, created_at, setup_code) VALUES (?, ?, ?)').run(name, Date.now(), code)
    if (o.signups === 'invite') db.prepare('UPDATE invites SET uses = uses - 1 WHERE hash = ?').run(hash)
    made.set(ip, [...recent, Date.now()])
    return { path: `/v/${name}/`, setupCode: code }
  }

  const handler = answer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const m = /^\/v\/([^/]+)(\/.*)?$/.exec(url.pathname)
    if (m) {
      const name = m[1]!
      if (!m[2]) {
        res.writeHead(308, { Location: `/v/${encodeURIComponent(name)}/` })
        res.end()
        return
      }
      const app = NAME.test(name) ? vault(name) : undefined
      if (app) {
        req.url = m[2] + url.search
        return app.handler(req, res)
      }
      if (m[2].startsWith('/api/')) throw new HttpError(404, 'There is no vault with this name.')
      return sendStatic(req, res, m[2], statics)
    }
    if (!url.pathname.startsWith('/api/')) return sendStatic(req, res, url.pathname, statics, o.cliFile)
    const route = `${req.method} ${url.pathname.slice(4)}`
    if (route === 'GET /health') return sendJson(res, 200, { ok: true })
    if (route === 'GET /status') return sendJson(res, 200, { app: 'app-tracker', version: VERSION, initialized: false, hosted: { signups: o.signups } } satisfies Status)
    if (route === 'POST /vaults') return sendJson(res, 200, await create(await readJson(req, 10000), clientIp(req, o.trustProxy)))
    throw new HttpError(404, 'Not found.')
  })

  return {
    handler, tidy,
    count: () => (db.prepare('SELECT COUNT(*) AS n FROM vaults').get() as { n: number }).n,
    openCount: () => open.size,
    close: () => {
      clearInterval(timer)
      for (const name of [...open.keys()]) shut(name)
      db.close()
    },
  }
}
