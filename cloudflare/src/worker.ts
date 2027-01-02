import { DurableObject } from 'cloudflare:workers'
import { prepareVault, SCHEMA, type Db, type SqlValue } from '../../server/db.ts'
import { answer, HSTS, HttpError, json, SECURITY_HEADERS, SMALL, tooBig, type Reply, type Req } from '../../server/http.ts'
import { mailer } from '../../server/mail.ts'
import { createRegistry, frontStatus, inVault, isName, isNewAddress, isOldAddress, noVault, SIGNUPS, type Signups } from '../../server/registry.ts'
import { createVaultApp } from '../../server/vault.ts'

/**
 * Vibehangar on Cloudflare. Everything a vault can do is in server/, and is the same code that runs in Docker.
 * This file only connects it: each vault is a Durable Object with its own database, one more object keeps the list
 * of names and invitations, and Cloudflare serves the web app's files.
 */

interface Env {
  ASSETS: Fetcher
  VAULTS: DurableObjectNamespace<VaultObject>
  REGISTRY: DurableObjectNamespace<RegistryObject>
  SIGNUPS: string
  NEW_PER_DAY?: string
  MAX_VAULT_MB: string
  /** A secret, for making invitations. Without it nobody can. */
  ADMIN_KEY?: string
  /** Both together turn on accounts with an email address. */
  RESEND_API_KEY?: string
  MAIL_FROM?: string
  MAILS_PER_DAY?: string
  RESEND_URL?: string
}

const DAY = 86400000
const signups = (env: Env): Signups => (SIGNUPS.includes(env.SIGNUPS as Signups) ? (env.SIGNUPS as Signups) : 'closed')
const MB = 1024 * 1024

// ---------------------------------------------------------------- between Cloudflare and server/

/** The same questions to the same kind of database. Cloudflare allows 8 MB in a row, so files are cut up well below that. */
class CloudDb implements Db {
  maxValue = 4 * MB
  private storage: DurableObjectStorage
  constructor(storage: DurableObjectStorage) {
    this.storage = storage
  }
  private exec(sql: string, args: SqlValue[]) {
    return this.storage.sql.exec(sql, ...args.map((a) => (a instanceof Uint8Array ? a.slice().buffer : a)))
  }
  all<T>(sql: string, ...args: SqlValue[]): T[] {
    const rows = this.exec(sql, args).toArray()
    for (const r of rows) for (const k in r) if (r[k] instanceof ArrayBuffer) (r as Record<string, unknown>)[k] = new Uint8Array(r[k])
    return rows as T[]
  }
  get<T>(sql: string, ...args: SqlValue[]): T | undefined {
    return this.all<T>(sql, ...args)[0]
  }
  run(sql: string, ...args: SqlValue[]): number {
    const cursor = this.exec(sql, args)
    cursor.toArray()
    return cursor.rowsWritten
  }
  tx<T>(fn: () => T): T {
    return this.storage.transactionSync(fn)
  }
  size(): number {
    return this.storage.sql.databaseSize
  }
  // Cloudflare looks after the disks.
  scrub(): void {}
  close(): void {}
}

async function readBody(request: Request, max: number): Promise<Uint8Array> {
  const length = Number(request.headers.get('content-length') ?? NaN)
  if (length > max) throw tooBig(max)
  if (!request.body) return new Uint8Array()
  // One buffer of the right size when it is known: a file must not take its size in memory twice.
  let out = new Uint8Array(length >= 0 ? length : 64 * 1024)
  let size = 0
  for await (const chunk of request.body as ReadableStream<Uint8Array>) {
    if (size + chunk.length > max) throw tooBig(max)
    if (size + chunk.length > out.length) {
      const bigger = new Uint8Array(Math.min(max, Math.max(out.length * 2, size + chunk.length)))
      bigger.set(out.subarray(0, size))
      out = bigger
    }
    out.set(chunk, size)
    size += chunk.length
  }
  return out.subarray(0, size)
}

const toReq = (request: Request, url: URL, path: string): Req => ({
  method: request.method, path, query: url.searchParams,
  // Set by Cloudflare itself. A visitor cannot choose it.
  ip: request.headers.get('cf-connecting-ip') ?? '?',
  header: (name) => request.headers.get(name) ?? undefined,
  body: (max) => readBody(request, max),
})

function toResponse(r: Reply): Response {
  if (r.body === undefined || typeof r.body === 'string' || r.body instanceof Uint8Array) return new Response(r.body as BodyInit | undefined, r)
  const parts = r.body[Symbol.iterator]()
  const stream = new ReadableStream<Uint8Array>({
    pull(c) {
      const next = parts.next()
      if (next.done) c.close()
      else c.enqueue(next.value)
    },
  }, { highWaterMark: 0 })
  return new Response(stream, r)
}

// ---------------------------------------------------------------- one vault

export class VaultObject extends DurableObject<Env> {
  private db = new CloudDb(this.ctx.storage)
  private app?: ReturnType<typeof createVaultApp>

  /** Empty when nobody made a vault with this name. Asking must not leave anything behind. */
  private about() {
    if (!this.db.get("SELECT 1 FROM sqlite_master WHERE name = 'about'")) return undefined
    return this.db.get<{ name: string; setup_code: string; schema: number; tidied_at: number }>('SELECT * FROM about')
  }
  private open(): ReturnType<typeof createVaultApp> | undefined {
    if (this.app) return this.app
    const about = this.about()
    if (!about) return undefined
    // An object wakes up many times a day, so anything that reads the whole vault has to wait its turn.
    if (about.schema !== SCHEMA) {
      this.db.tx(() => prepareVault(this.db))
      this.db.run('UPDATE about SET schema = ?', SCHEMA)
    }
    const app = createVaultApp(this.db, {
      setupCode: about.setup_code, shared: true, maxBytes: Number(this.env.MAX_VAULT_MB || 50) * MB,
      onDelete: () => this.ctx.waitUntil(this.remove(about.name)),
    })
    if (about.tidied_at < Date.now() - DAY) {
      app.tidy()
      this.db.run('UPDATE about SET tidied_at = ?', Date.now())
    }
    return (this.app = app)
  }

  /** Called by the registry. Returns false when there is already a vault here. */
  make(name: string, setupCode: string): boolean {
    if (this.about()) return false
    // Its name is free, so the one before is out of the list. What it left for `retry` must not touch this one.
    void this.ctx.storage.delete('deleted')
    void this.ctx.storage.deleteAlarm()
    this.db.run('CREATE TABLE about (name TEXT NOT NULL, setup_code TEXT NOT NULL, schema INTEGER NOT NULL, tidied_at INTEGER NOT NULL) STRICT')
    this.db.run('INSERT INTO about (name, setup_code, schema, tidied_at) VALUES (?, ?, 0, ?)', name, setupCode, Date.now())
    return true
  }
  /** Called by the registry. Deletes the vault unless someone set it up. */
  async drop(): Promise<boolean> {
    if (this.open()?.initialized()) return false
    await this.wipe()
    return true
  }
  private async wipe(): Promise<void> {
    this.app = undefined
    await this.ctx.storage.deleteAll()
  }
  private async remove(name: string): Promise<void> {
    // The data first: a name that stays taken is a smaller problem than a vault that stays.
    await this.wipe()
    // This object remembers its name until the list has answered. Otherwise an email address could stay taken for good.
    await this.ctx.storage.put('deleted', name)
    await this.retry()
  }
  /** Takes a deleted vault out of the list. Looks again in an hour for as long as the list does not answer. */
  async retry(): Promise<void> {
    const name = await this.ctx.storage.get<string>('deleted')
    if (!name || this.about()) return
    await this.ctx.storage.setAlarm(Date.now() + 60 * 60000)
    await this.env.REGISTRY.getByName('registry').forget(name)
    // By now somebody else can have the name.
    if (!this.about()) await this.ctx.storage.deleteAll()
  }
  async alarm(): Promise<void> {
    await this.retry()
  }

  /** Called by the registry, for somebody who signs in with a username. */
  async ask(method: string, path: string, body: string, ip: string, headers: Record<string, string>): Promise<{ status: number; body: string }> {
    const req: Req = { method, path, query: new URLSearchParams(), ip, header: (name) => headers[name], body: () => Promise.resolve(new TextEncoder().encode(body)) }
    const r = await (this.open()?.handle(req) ?? answer(() => { throw noVault() }))
    return { status: r.status, body: String(r.body) }
  }
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const at = inVault(url.pathname)!
    const app = this.open()
    const req = toReq(request, url, at.rest)
    return toResponse(await (app && (!isOldAddress(at.name) || app.knows(req)) ? app.handle(req) : answer(() => { throw noVault() })))
  }
}

// ---------------------------------------------------------------- the list of vaults

export class RegistryObject extends DurableObject<Env> {
  private registry = createRegistry(new CloudDb(this.ctx.storage), {
    signups: signups(this.env), newPerDay: Number(this.env.NEW_PER_DAY) || undefined,
    adminKey: this.env.ADMIN_KEY, mail: mailer(this.env), mailsPerDay: Number(this.env.MAILS_PER_DAY) || 95, later: (work) => this.ctx.waitUntil(work),
    make: async (name, setupCode) => {
      if (!(await this.env.VAULTS.getByName(name).make(name, setupCode))) throw new HttpError(409, 'Something is in the way on the server. Try again.')
      if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + DAY)
    },
    drop: (name) => this.env.VAULTS.getByName(name).drop(),
    ask: async (name, req) => {
      const headers = Object.fromEntries(['content-type', 'user-agent'].flatMap((h) => (req.header(h) ? [[h, req.header(h)!]] : [])))
      const r = await this.env.VAULTS.getByName(name).ask(req.method, req.path, new TextDecoder().decode(await req.body(SMALL)), req.ip, headers)
      return { status: r.status, headers: {}, body: r.body }
    },
  })

  forget(name: string): void {
    this.registry.forget(name)
  }
  find(address: string): string | undefined {
    return this.registry.find(address)
  }
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)
    return toResponse(await this.registry.handle(toReq(request, url, url.pathname)))
  }
  tidy(): Promise<number | undefined> {
    return this.registry.tidy()
  }
  async alarm(): Promise<void> {
    const next = await this.tidy()
    if (next) await this.ctx.storage.setAlarm(Math.max(next, Date.now() + 60000))
  }
}

// ---------------------------------------------------------------- every request starts here

/** `wrangler dev` and the tests. */
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/

async function file(request: Request, env: Env, wanted: Request): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') throw new HttpError(405, 'Not allowed.')
  const res = await env.ASSETS.fetch(wanted)
  if (res.status === 404) throw new HttpError(404, 'Not found.')
  return res
}

/** The web app for a vault. Its scripts come from the top of the site, where Cloudflare serves them for free and without this code. */
async function page(request: Request, env: Env, url: URL, path: string): Promise<Response> {
  const res = await file(request, env, new Request(new URL(path === '/' ? '/login' : path, url.origin), { method: request.method, headers: path === '/' ? {} : request.headers }))
  if (path !== '/' || request.method === 'HEAD') return res
  const html = (await res.text()).replaceAll('"./assets/', '"/assets/')
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' } })
}

/** Anyone on the same network could read and change what is sent without encryption, so nothing is answered that way. */
function insecure(request: Request, url: URL): Response {
  if ((request.method !== 'GET' && request.method !== 'HEAD') || /^(\/v\/[^/]+)?\/api\//.test(url.pathname))
    throw new HttpError(403, 'Use the https:// address. What you just sent was not encrypted, so replace the token or password you used.')
  return new Response(null, { status: 301, headers: { Location: `https://${url.host}${url.pathname}${url.search}` } })
}

/** Where the vaults from before are kept. It never changes for an address, so it is asked for once. */
const places = new Map<string, string>()
async function placeOf(address: string, env: Env): Promise<string> {
  if (!isNewAddress(address)) return address
  const name = places.get(address) ?? (await env.REGISTRY.getByName('registry').find(address))
  if (!name) throw noVault()
  places.set(address, name)
  return name
}

async function route(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url)
  if (url.protocol === 'http:' && !LOCAL.test(url.hostname)) return insecure(request, url)
  // Every visitor asks this, and the answer is known here, so the list of vaults can sleep on.
  if (url.pathname === '/api/status' && request.method === 'GET') return toResponse(json(frontStatus(signups(env), !!mailer(env))))
  const at = inVault(url.pathname)
  if (!at) return url.pathname.startsWith('/api/') ? env.REGISTRY.getByName('registry').fetch(request) : file(request, env, request)
  if (!at.rest) return new Response(null, { status: 308, headers: { Location: `/v/${at.name}/` } })
  if (!at.rest.startsWith('/api/')) return page(request, env, url, at.rest)
  if (!isName(at.name)) throw noVault()
  return env.VAULTS.getByName(await placeOf(at.name, env)).fetch(request)
}

export default {
  async fetch(request, env): Promise<Response> {
    let res: Response | undefined
    const error = await answer(async () => {
      res = await route(request, env)
      return { status: 200, headers: {} }
    })
    const out = res ? new Response(res.body, res) : toResponse(error)
    for (const [name, value] of Object.entries({ ...SECURITY_HEADERS, ...HSTS }))
      // Other sites show the pictures for shared links, so those keep their own rule.
      if (name !== 'Cross-Origin-Resource-Policy' || !out.headers.has(name)) out.headers.set(name, value)
    return out
  },
} satisfies ExportedHandler<Env>
