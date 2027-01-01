import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { extname, join, relative, sep } from 'node:path'
import type {
  AuditEntry, Revision, Scopes, SessionInfo, SetupBody, Status, TokenInfo, WireOp, WireRecord,
} from '../shared/api.ts'
import type { WrappedKeys } from '../shared/crypto.ts'
import { Db } from './db.ts'

export const VERSION = '0.1.0'
const MB = 1024 * 1024
const MAX_JSON = 20 * MB
const MAX_FILE = 30 * MB
const MAX_BACKUP = 1024 * MB
const KEEP_REVISIONS = 20
const SESSION_IDLE = 60 * 60 * 1000
const ID = /^[a-z0-9]{1,40}$/

export interface Options {
  dataDir: string
  webDir?: string
  cliFile?: string
  setupCode?: string
  trustProxy?: boolean
}

interface Actor {
  kind: 'owner' | 'token'
  /** Shown in the activity log. */
  name: string
  scopes: Scopes
  sessionId?: string
  tokenId?: string
}
interface VaultRow {
  created_at: number
  kdf: string
  salt: string
  password_hash: string
  recovery_hash: string
  password_keys: string
  recovery_keys: string
}
interface RecordRow {
  id: string
  rev: number
  seq: number
  deleted: number
  meta: string
  secret: string | null
  updated_at: number
  updated_by: string
}
interface TokenRow {
  id: string
  name: string
  scopes: string
  auth_hash: string
  keys: string
  created_at: number
  last_used_at: number | null
  expires_at: number | null
}

class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}
const bad = (msg: string) => new HttpError(400, msg)

const sha = (s: string) => createHash('sha256').update(s).digest('hex')
function same(a: string, b: string): boolean {
  const x = Buffer.from(sha(a))
  return timingSafeEqual(x, Buffer.from(sha(b)))
}

// ---- input checks: the server cannot read the data, but it can insist on ciphertext-shaped strings
const isBox = (v: unknown): v is string => typeof v === 'string' && /^v1\.[A-Za-z0-9_-]{38,}$/.test(v)
const isAuth = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{43}$/.test(v)
const isId = (v: unknown): v is string => typeof v === 'string' && ID.test(v)
const obj = (v: unknown): Record<string, unknown> => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw bad('Expected a JSON object.')
  return v as Record<string, unknown>
}
function wrapped(v: unknown, needSecret: boolean): WrappedKeys {
  const k = obj(v)
  if (!isBox(k.meta) || (needSecret ? !isBox(k.secret) : k.secret !== null)) throw bad('Invalid wrapped keys.')
  return { meta: k.meta, secret: k.secret as string | null }
}
function kdfOf(v: unknown): string {
  const k = obj(v)
  if (k.name !== 'argon2id' || ![k.memoryKiB, k.iterations, k.parallelism].every(Number.isInteger)) throw bad('Invalid password settings.')
  return JSON.stringify({ name: 'argon2id', memoryKiB: k.memoryKiB, iterations: k.iterations, parallelism: k.parallelism })
}
const auth = (v: unknown): string => {
  if (!isAuth(v)) throw bad('Invalid sign-in value.')
  return v
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.ico': 'image/x-icon',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json',
}
const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
}

async function readBody(req: IncomingMessage, max: number): Promise<Buffer> {
  const tooBig = () => new HttpError(413, `That is larger than the ${Math.round(max / MB)} MB limit.`)
  if (Number(req.headers['content-length'] ?? 0) > max) throw tooBig()
  const chunks: Buffer[] = []
  let size = 0
  for await (const c of req as AsyncIterable<Buffer>) {
    size += c.length
    if (size > max) throw tooBig()
    chunks.push(c)
  }
  return Buffer.concat(chunks)
}
async function readJson(req: IncomingMessage, max = MAX_JSON): Promise<Record<string, unknown>> {
  if (!req.headers['content-type']?.startsWith('application/json')) throw new HttpError(415, 'Send JSON.')
  const body = await readBody(req, max)
  try {
    return obj(JSON.parse(body.toString('utf8')))
  } catch (e) {
    throw e instanceof HttpError ? e : bad('That is not valid JSON.')
  }
}

export function createApp(opts: Options) {
  const db = new Db(opts.dataDir)
  const sessions = new Map<string, { expires: number; via: 'password' | 'recovery' }>()
  const failures = new Map<string, { count: number; until: number }>()
  const setupCode = opts.setupCode || randomBytes(9).toString('base64url')
  const statics = loadStatic(opts.webDir)

  const vault = () => db.get<VaultRow>('SELECT * FROM vault WHERE id = 1')
  const seq = () => db.get<{ n: number }>('SELECT COALESCE(MAX(seq), 0) AS n FROM records')!.n

  const audit = (actor: string, action: string, ids: string[] = []) => {
    db.run('INSERT INTO audit (at, actor, action, record_ids) VALUES (?, ?, ?, ?)', Date.now(), actor, action, JSON.stringify(ids))
    db.run('DELETE FROM audit WHERE id <= (SELECT MAX(id) FROM audit) - 20000')
  }

  // ---- brute-force brake for the password, recovery key and setup code
  const clientIp = (req: IncomingMessage) => {
    const fwd = opts.trustProxy ? String(req.headers['x-forwarded-for'] ?? '').split(',').pop()?.trim() : ''
    return fwd || req.socket.remoteAddress || '?'
  }
  const guard = (ip: string) => {
    const f = failures.get(ip)
    if (f && f.until > Date.now()) throw new HttpError(429, `Too many attempts. Try again in ${Math.ceil((f.until - Date.now()) / 1000)} seconds.`)
  }
  const failed = (ip: string) => {
    if (failures.size > 10000) failures.clear()
    const count = (failures.get(ip)?.count ?? 0) + 1
    failures.set(ip, { count, until: count < 5 ? 0 : Date.now() + Math.min(60, 2 ** (count - 5)) * 1000 })
  }

  function actorOf(req: IncomingMessage): Actor {
    const m = /^Bearer (s|t)\.(.+)$/.exec(req.headers.authorization ?? '')
    if (m?.[1] === 's') {
      const id = sha(m[2]!)
      const s = sessions.get(id)
      if (s && s.expires > Date.now()) {
        s.expires = Date.now() + SESSION_IDLE
        return { kind: 'owner', name: 'You', scopes: { write: true, secrets: 'reveal' }, sessionId: id }
      }
      sessions.delete(id)
    } else if (m) {
      const [id, secret] = m[2]!.split('.')
      const t = isId(id) ? db.get<TokenRow>('SELECT * FROM tokens WHERE id = ?', id) : undefined
      if (t && secret && same(sha(secret), t.auth_hash)) {
        if (t.expires_at && t.expires_at < Date.now()) throw new HttpError(401, 'This token has expired. Create a new one in App Tracker under Connect AI.')
        if (!t.last_used_at || Date.now() - t.last_used_at > 60000) db.run('UPDATE tokens SET last_used_at = ? WHERE id = ?', Date.now(), t.id)
        return { kind: 'token', name: t.name, scopes: JSON.parse(t.scopes) as Scopes, tokenId: t.id }
      }
      throw new HttpError(401, 'This token is not valid. It may have been revoked.')
    }
    throw new HttpError(401, 'Locked. Sign in first.')
  }
  const ownerOnly = (a: Actor) => {
    if (a.kind !== 'owner') throw new HttpError(403, 'Only you can do this, from the web app.')
  }
  const canWrite = (a: Actor) => {
    if (!a.scopes.write) throw new HttpError(403, 'This token is read-only.')
  }
  const canSecrets = (a: Actor) => {
    if (a.scopes.secrets === 'none') throw new HttpError(403, 'This token has no access to secret values.')
  }

  const startSession = (via: 'password' | 'recovery') => {
    for (const [id, s] of sessions) if (s.expires < Date.now()) sessions.delete(id)
    const token = randomBytes(32).toString('base64url')
    sessions.set(sha(token), { expires: Date.now() + SESSION_IDLE, via })
    return `s.${token}`
  }

  const checkSetup = (req: IncomingMessage, code: unknown) => {
    if (vault()) throw new HttpError(409, 'This App Tracker is already set up.')
    const ip = clientIp(req)
    guard(ip)
    if (typeof code !== 'string' || !same(code.trim(), setupCode)) {
      failed(ip)
      throw new HttpError(403, 'That setup code is not right. It is printed in the server log.')
    }
  }

  const putRecord = (r: { id: string; rev: number; deleted: boolean; meta: string; secret: string | null }, by: string) =>
    db.run(
      `INSERT INTO records (id, rev, seq, deleted, meta, secret, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET rev = excluded.rev, seq = excluded.seq, deleted = excluded.deleted, meta = excluded.meta,
         secret = excluded.secret, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
      r.id, r.rev, seq() + 1, r.deleted ? 1 : 0, r.meta, r.secret, Date.now(), by,
    )
  const keepRevision = (r: RecordRow) => {
    if (r.deleted) return
    db.run('INSERT OR REPLACE INTO revisions (record_id, rev, meta, secret, at, by) VALUES (?, ?, ?, ?, ?, ?)', r.id, r.rev, r.meta, r.secret, r.updated_at, r.updated_by)
    db.run('DELETE FROM revisions WHERE record_id = ? AND rev <= ?', r.id, r.rev - KEEP_REVISIONS)
  }

  function applyBatch(a: Actor, input: unknown) {
    canWrite(a)
    if (!Array.isArray(input) || !input.length || input.length > 5000) throw bad('Send between 1 and 5000 changes.')
    const ops = input.map((raw): WireOp => {
      const o = obj(raw)
      if (!isId(o.id) || !Number.isInteger(o.baseRev)) throw bad('Invalid change.')
      if (o.op === 'delete') return { op: 'delete', id: o.id, baseRev: o.baseRev as number }
      if (o.op !== 'put' || !isBox(o.meta) || !(o.secret === undefined || o.secret === null || isBox(o.secret))) throw bad('Invalid change.')
      if (o.secret !== undefined) canSecrets(a)
      return { op: 'put', id: o.id, baseRev: o.baseRev as number, meta: o.meta, ...(o.secret !== undefined ? { secret: o.secret } : {}) }
    })
    const did = { created: [] as string[], updated: [] as string[], deleted: [] as string[] }
    db.tx(() => {
      for (const o of ops) {
        const cur = db.get<RecordRow>('SELECT * FROM records WHERE id = ?', o.id)
        if ((cur && !cur.deleted ? cur.rev : 0) !== o.baseRev)
          throw new HttpError(409, 'Someone or something else changed this at the same time. Reload and try again.')
        if (cur) keepRevision(cur)
        const rev = (cur?.rev ?? 0) + 1
        if (o.op === 'delete') {
          if (!cur || cur.deleted) continue
          putRecord({ id: o.id, rev, deleted: true, meta: '', secret: null }, a.name)
          did.deleted.push(o.id)
        } else {
          const secret = o.secret === undefined ? (cur && !cur.deleted ? cur.secret : null) : o.secret
          putRecord({ id: o.id, rev, deleted: false, meta: o.meta, secret }, a.name)
          did[cur && !cur.deleted ? 'updated' : 'created'].push(o.id)
        }
      }
      for (const [k, ids] of Object.entries(did)) if (ids.length) audit(a.name, `record.${k}`, ids)
    })
    return { ok: true }
  }

  // ------------------------------------------------------------------ routes

  async function api(req: IncomingMessage, res: ServerResponse, url: URL): Promise<unknown> {
    const route = `${req.method} ${url.pathname.slice(4)}`
    const ip = clientIp(req)

    if (route === 'GET /health') return { ok: true }
    if (route === 'GET /status') {
      const v = vault()
      const s: Status = { app: 'app-tracker', version: VERSION, initialized: !!v }
      if (v) Object.assign(s, { kdf: JSON.parse(v.kdf), salt: v.salt })
      return s
    }

    if (route === 'POST /setup') {
      const b = (await readJson(req)) as unknown as SetupBody
      checkSetup(req, b.setupCode)
      if (typeof b.salt !== 'string' || b.salt.length < 20) throw bad('Invalid salt.')
      db.run(
        'INSERT INTO vault (id, created_at, kdf, salt, password_hash, recovery_hash, password_keys, recovery_keys) VALUES (1, ?, ?, ?, ?, ?, ?, ?)',
        Date.now(), kdfOf(b.kdf), b.salt, sha(auth(b.passwordAuth)), sha(auth(b.recoveryAuth)),
        JSON.stringify(wrapped(b.passwordKeys, true)), JSON.stringify(wrapped(b.recoveryKeys, true)),
      )
      audit('You', 'vault.created')
      return { session: startSession('password') }
    }

    if (route === 'POST /login') {
      const b = await readJson(req)
      const v = vault()
      if (!v) throw new HttpError(409, 'This App Tracker is not set up yet.')
      guard(ip)
      const recovery = b.method === 'recovery'
      if (!same(sha(auth(b.auth)), recovery ? v.recovery_hash : v.password_hash)) {
        failed(ip)
        audit('Unknown', 'login.failed')
        throw new HttpError(401, recovery ? 'That recovery key is not right.' : 'Wrong password.')
      }
      failures.delete(ip)
      audit('You', recovery ? 'login.recovery' : 'login')
      return { session: startSession(recovery ? 'recovery' : 'password'), keys: JSON.parse(recovery ? v.recovery_keys : v.password_keys) }
    }

    if (route === 'POST /restore-backup') {
      // The code travels in a header so a wrong one is refused before reading a large body.
      checkSetup(req, req.headers['x-setup-code'])
      return restoreBackup(await readJson(req, MAX_BACKUP))
    }

    const a = actorOf(req)

    if (route === 'GET /session') {
      const t = a.tokenId ? db.get<TokenRow>('SELECT * FROM tokens WHERE id = ?', a.tokenId) : undefined
      const info: SessionInfo = { kind: a.kind, name: a.name, scopes: a.scopes, keys: JSON.parse(t ? t.keys : vault()!.password_keys) }
      return info
    }
    if (route === 'POST /logout') {
      if (a.sessionId) sessions.delete(a.sessionId)
      return { ok: true }
    }

    if (route === 'GET /records') {
      const since = Number(url.searchParams.get('since') ?? 0)
      if (!Number.isInteger(since) || since < 0) throw bad('Invalid position.')
      const rows = db.all<RecordRow>('SELECT * FROM records WHERE seq > ? AND (? > 0 OR deleted = 0) ORDER BY seq', since, since)
      const records: WireRecord[] = rows.map((r) => ({
        id: r.id, rev: r.rev, seq: r.seq, deleted: !!r.deleted, meta: r.meta, hasSecret: r.secret !== null, updatedAt: r.updated_at,
      }))
      return { seq: seq(), records }
    }
    if (route === 'POST /batch') return applyBatch(a, (await readJson(req)).ops)

    if (route === 'POST /secrets/read') {
      canSecrets(a)
      const { ids } = await readJson(req)
      if (!Array.isArray(ids) || ids.length > 500 || !ids.every(isId)) throw bad('Send up to 500 ids.')
      const out: Record<string, string> = {}
      for (const id of ids) {
        const r = db.get<{ secret: string | null }>('SELECT secret FROM records WHERE id = ? AND deleted = 0', id)
        if (r?.secret) out[id] = r.secret
      }
      if (Object.keys(out).length) audit(a.name, 'secret.read', Object.keys(out))
      return out
    }

    const file = /^(GET|PUT) \/files\/([a-z0-9]{1,40})$/.exec(route)
    if (file) {
      canSecrets(a)
      const id = file[2]!
      if (file[1] === 'PUT') {
        canWrite(a)
        const body = await readBody(req, MAX_FILE)
        if (body.length < 28) throw bad('Empty file.')
        if (db.get('SELECT 1 FROM blobs WHERE id = ?', id)) throw new HttpError(409, 'That file already exists.')
        db.run('INSERT INTO blobs (id, data, created_at) VALUES (?, ?, ?)', id, body, Date.now())
        return { ok: true }
      }
      const row = db.get<{ data: Uint8Array }>('SELECT data FROM blobs WHERE id = ?', id)
      if (!row) throw new HttpError(404, 'That file does not exist.')
      audit(a.name, 'file.read', [id])
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': row.data.length, 'Cache-Control': 'no-store' })
      res.end(row.data)
      return undefined
    }

    // ---- owner only from here
    ownerOnly(a)

    if (route === 'GET /tokens')
      return db.all<TokenRow>('SELECT * FROM tokens ORDER BY created_at DESC').map((t): TokenInfo => ({
        id: t.id, name: t.name, scopes: JSON.parse(t.scopes), createdAt: t.created_at, lastUsedAt: t.last_used_at, expiresAt: t.expires_at,
      }))
    if (route === 'POST /tokens') {
      const b = await readJson(req)
      const s = obj(b.scopes)
      if (!isId(b.id) || typeof b.name !== 'string' || !b.name.trim() || b.name.length > 80) throw bad('Give the token a name.')
      if (typeof s.write !== 'boolean' || !['none', 'use', 'reveal'].includes(s.secrets as string)) throw bad('Invalid access level.')
      if (b.expiresAt !== null && !Number.isInteger(b.expiresAt)) throw bad('Invalid expiry date.')
      db.run(
        'INSERT INTO tokens (id, name, scopes, auth_hash, keys, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        b.id, b.name.trim(), JSON.stringify({ write: s.write, secrets: s.secrets }), sha(auth(b.auth)),
        JSON.stringify(wrapped(b.keys, s.secrets !== 'none')), Date.now(), b.expiresAt as number | null,
      )
      audit('You', 'token.created', [b.id])
      return { ok: true }
    }
    const token = /^DELETE \/tokens\/([a-z0-9]{1,40})$/.exec(route)
    if (token) {
      if (!db.run('DELETE FROM tokens WHERE id = ?', token[1]!)) throw new HttpError(404, 'That token does not exist.')
      audit('You', 'token.revoked', [token[1]!])
      return { ok: true }
    }

    if (route === 'GET /audit')
      return db.all<{ id: number; at: number; actor: string; action: string; record_ids: string }>('SELECT * FROM audit ORDER BY id DESC LIMIT 300')
        .map((r): AuditEntry => ({ id: r.id, at: r.at, actor: r.actor, action: r.action, recordIds: JSON.parse(r.record_ids) }))

    if (route === 'GET /revisions') {
      const id = url.searchParams.get('id')
      const base = `SELECT v.record_id, v.rev, v.meta, v.secret IS NOT NULL AS has_secret, v.at, v.by, r.deleted
        FROM revisions v JOIN records r ON r.id = v.record_id`
      type Row = { record_id: string; rev: number; meta: string; has_secret: number; at: number; by: string; deleted: number }
      const rows = id
        ? db.all<Row>(`${base} WHERE v.record_id = ? ORDER BY v.rev DESC`, id)
        : db.all<Row>(`${base} WHERE r.deleted = 1 AND v.rev = r.rev - 1 ORDER BY r.seq DESC LIMIT 300`)
      return rows.map((r): Revision => ({
        recordId: r.record_id, rev: r.rev, meta: r.meta, hasSecret: !!r.has_secret, at: r.at, by: r.by, deleted: !!r.deleted,
      }))
    }
    if (route === 'POST /revisions/restore') {
      const { items } = await readJson(req)
      if (!Array.isArray(items) || !items.length || items.length > 5000) throw bad('Nothing to restore.')
      db.tx(() => {
        for (const raw of items) {
          const { id, rev } = obj(raw)
          if (!isId(id) || !Number.isInteger(rev)) throw bad('Invalid version.')
          const old = db.get<{ meta: string; secret: string | null }>('SELECT meta, secret FROM revisions WHERE record_id = ? AND rev = ?', id, rev as number)
          const cur = db.get<RecordRow>('SELECT * FROM records WHERE id = ?', id)
          if (!old || !cur) throw new HttpError(404, 'That version is no longer kept.')
          keepRevision(cur)
          putRecord({ id, rev: cur.rev + 1, deleted: false, meta: old.meta, secret: old.secret }, a.name)
        }
        audit('You', 'record.restored', items.map((i) => i.id))
      })
      return { ok: true }
    }
    if (route === 'DELETE /revisions') {
      db.tx(() => {
        db.run('DELETE FROM revisions')
        db.run('DELETE FROM blobs WHERE id NOT IN (SELECT id FROM records WHERE deleted = 0)')
        audit('You', 'history.cleared')
      })
      db.raw.exec('PRAGMA wal_checkpoint(TRUNCATE)')
      return { ok: true }
    }

    if (route === 'POST /password') {
      const b = await readJson(req)
      const v = vault()!
      // After signing in with the recovery key the old password is unknown, so it is not asked for.
      if (sessions.get(a.sessionId!)?.via !== 'recovery') {
        guard(ip)
        if (!same(sha(auth(b.currentAuth)), v.password_hash)) {
          failed(ip)
          throw new HttpError(403, 'The current password is not right.')
        }
      }
      if (typeof b.salt !== 'string' || b.salt.length < 20) throw bad('Invalid salt.')
      db.run('UPDATE vault SET kdf = ?, salt = ?, password_hash = ?, password_keys = ?', kdfOf(b.kdf), b.salt, sha(auth(b.auth)), JSON.stringify(wrapped(b.keys, true)))
      for (const id of sessions.keys()) if (id !== a.sessionId) sessions.delete(id)
      sessions.get(a.sessionId!)!.via = 'password'
      audit('You', 'password.changed')
      return { ok: true }
    }
    if (route === 'POST /recovery') {
      const b = await readJson(req)
      db.run('UPDATE vault SET recovery_hash = ?, recovery_keys = ?', sha(auth(b.auth)), JSON.stringify(wrapped(b.keys, true)))
      audit('You', 'recovery.changed')
      return { ok: true }
    }

    if (route === 'GET /backup') {
      audit('You', 'backup.downloaded')
      return {
        format: 'app-tracker-backup',
        version: 1,
        exportedAt: new Date().toISOString(),
        vault: vault(),
        tokens: db.all('SELECT * FROM tokens'),
        records: db.all('SELECT id, rev, meta, secret, updated_at, updated_by FROM records WHERE deleted = 0 ORDER BY seq'),
        files: db.all<{ id: string; data: Uint8Array }>('SELECT b.id, b.data FROM blobs b JOIN records r ON r.id = b.id AND r.deleted = 0')
          .map((f) => ({ id: f.id, data: Buffer.from(f.data).toString('base64') })),
      }
    }

    throw new HttpError(404, 'Not found.')
  }

  function restoreBackup(b: Record<string, unknown>) {
    if (b.format !== 'app-tracker-backup' || b.version !== 1 || ![b.tokens, b.records, b.files].every(Array.isArray))
      throw bad('That is not an App Tracker backup.')
    const v = obj(b.vault) as unknown as VaultRow
    const text = (x: unknown): string => {
      if (typeof x !== 'string') throw bad('The backup is damaged.')
      return x
    }
    const num = (x: unknown): number => {
      if (!Number.isInteger(x)) throw bad('The backup is damaged.')
      return x as number
    }
    const parsed = (x: unknown): unknown => {
      try {
        return JSON.parse(text(x))
      } catch {
        throw bad('The backup is damaged.')
      }
    }
    db.tx(() => {
      db.run(
        'INSERT INTO vault (id, created_at, kdf, salt, password_hash, recovery_hash, password_keys, recovery_keys) VALUES (1, ?, ?, ?, ?, ?, ?, ?)',
        num(v.created_at), kdfOf(parsed(v.kdf)), text(v.salt), text(v.password_hash), text(v.recovery_hash),
        JSON.stringify(wrapped(parsed(v.password_keys), true)), JSON.stringify(wrapped(parsed(v.recovery_keys), true)),
      )
      for (const t of b.tokens as TokenRow[])
        db.run(
          'INSERT INTO tokens (id, name, scopes, auth_hash, keys, created_at, last_used_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          text(t.id), text(t.name), text(t.scopes), text(t.auth_hash), text(t.keys), num(t.created_at), t.last_used_at === null ? null : num(t.last_used_at),
          t.expires_at === null ? null : num(t.expires_at),
        )
      for (const [i, r] of (b.records as RecordRow[]).entries()) {
        if (!isId(r.id) || !isBox(r.meta) || !(r.secret === null || isBox(r.secret))) throw bad('The backup is damaged.')
        db.run(
          'INSERT INTO records (id, rev, seq, deleted, meta, secret, updated_at, updated_by) VALUES (?, ?, ?, 0, ?, ?, ?, ?)',
          r.id, num(r.rev), i + 1, r.meta, r.secret, num(r.updated_at), text(r.updated_by),
        )
      }
      for (const f of b.files as { id: string; data: string }[]) {
        if (!isId(f.id)) throw bad('The backup is damaged.')
        db.run('INSERT INTO blobs (id, data, created_at) VALUES (?, ?, ?)', f.id, Buffer.from(text(f.data), 'base64'), Date.now())
      }
      audit('You', 'backup.restored')
    })
    return { ok: true }
  }

  async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v)
    try {
      const url = new URL(req.url ?? '/', 'http://localhost')
      if (url.pathname.startsWith('/api/')) {
        const out = await api(req, res, url)
        if (out !== undefined) {
          res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
          res.end(JSON.stringify(out))
        }
        return
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Not allowed.')
      if (url.pathname === '/cli.mjs' && opts.cliFile && existsSync(opts.cliFile)) {
        res.writeHead(200, { 'Content-Type': MIME['.mjs'], 'Cache-Control': 'no-cache' })
        res.end(readFileSync(opts.cliFile))
        return
      }
      const f = statics.get(url.pathname === '/' ? '/index.html' : url.pathname)
      if (!f) throw new HttpError(404, statics.size ? 'Not found.' : 'The web app is not built yet. Run: npm run build')
      res.writeHead(200, {
        'Content-Type': f.type,
        'Cache-Control': url.pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      })
      res.end(f.body)
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500
      if (status === 500) console.error('Request failed:', e)
      if (res.headersSent) return void res.destroy()
      // Close after refusing an upload, so the rest of it is not read.
      if (!req.complete) res.setHeader('Connection', 'close')
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify({ error: e instanceof HttpError ? e.message : 'Something went wrong on the server. Check its log.' }))
    }
  }

  // Uploads whose record never arrived, e.g. after a crash halfway.
  db.run('DELETE FROM blobs WHERE created_at < ? AND id NOT IN (SELECT id FROM records)', Date.now() - 86400000)

  return { handler, db, setupCode, initialized: () => !!vault(), close: () => db.close() }
}

function loadStatic(dir?: string): Map<string, { body: Buffer; type: string }> {
  const out = new Map<string, { body: Buffer; type: string }>()
  if (!dir || !existsSync(dir)) return out
  for (const name of readdirSync(dir, { recursive: true }) as string[]) {
    const path = join(dir, name)
    if (!statSync(path).isFile()) continue
    out.set('/' + relative(dir, path).split(sep).join('/'), { body: readFileSync(path), type: MIME[extname(path)] ?? 'application/octet-stream' })
  }
  return out
}
