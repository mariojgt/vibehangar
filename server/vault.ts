import { randomBytes, timingSafeEqual } from 'node:crypto'
import type {
  AiAccess, AuditCount, AuditEntry, PasskeyInfo, BackupHead, Revision, Scopes, SessionInfo, SignedIn, SetupBody, Status, TokenInfo, WireOp, WireRecord,
} from '../shared/api.ts'
import { deviceName } from '../shared/text.ts'
import type { WrappedKeys } from '../shared/crypto.ts'
import pkg from '../package.json' with { type: 'json' }
import type { Db } from './db.ts'
import { answer, bad, brake, HttpError, json, obj, readJson, sha, SMALL, type Reply, type Req } from './http.ts'
import { createRekey } from './rekey.ts'
import { createSecond } from './second.ts'

export const VERSION = pkg.version
const MB = 1024 * 1024
const MAX_FILE = 30 * MB
const KEEP_REVISIONS = 20
/** A version that was in use for this long is a good one, and stays longer. */
const GOOD_AFTER = 24 * 60 * 60 * 1000
const KEEP_GOOD = 90 * GOOD_AFTER
const SESSION_IDLE = 60 * 60 * 1000
/** An open page keeps its session awake, so there is an end that nothing moves. */
const SESSION_MAX = 12 * 60 * 60 * 1000
const KEEP_LOG = 20000
/** Strangers can cause these, so they must not push everything else out of the log. */
const KEEP_FAILED = 500
/** Who signed in, and every change to the locks. AI tools cause none of these, and cannot push them out by reading a lot. */
const KEEP_LOCKS = 5000
const DAILY_WORK = "(action LIKE 'record.%' OR action IN ('secret.read', 'file.read', 'live.refreshed', 'backup.downloaded'))"
const LOG_PARTS: Record<string, number> = {
  "action = 'login.failed'": KEEP_FAILED, "action = 'login.stopped'": KEEP_FAILED, [DAILY_WORK]: KEEP_LOG, [`NOT ${DAILY_WORK} AND action NOT IN ('login.failed', 'login.stopped')`]: KEEP_LOCKS,
}
/** Characters that the names of items in the log may take before old entries are made shorter. */
const LOG_SIZE = 4e6
/** Uploaded files whose record has not arrived yet. */
const MAX_WAITING = 20
const TRASH_PAGE = 1000
/** A session is written again only this often, because every write counts on Cloudflare. */
const SESSION_STEP = 5 * 60 * 1000
const ID = /^[a-z0-9]{1,40}$/
/** One answer for both, so that nobody learns which of the two was right. */
const WRONG_CODE = 'The password or the code is not right. After a few wrong ones, wait some minutes before you try again.'
/** Stands for the page that gave a code, to know its tries from the ones of somebody else. */
const tryOf = (device: unknown): string[] => (typeof device === 'string' ? [sha(device).slice(0, 16)] : [])

export interface VaultOptions {
  /** Made up when missing. */
  setupCode?: string
  /** One of many on this server. */
  shared?: boolean
  maxBytes?: number
  onDelete?: () => void
}

interface Actor {
  kind: 'owner' | 'token'
  /** Shown in the activity log. */
  name: string
  scopes: Scopes
  sessionId?: string
  /** Signed in with the recovery key, and no new password chosen yet. */
  recovering?: boolean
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
  terms: string | null
  terms_at: number | null
  /** The key that browsers mix into the password, sealed with the vault's own. */
  browser_key: string | null
  browser_off: string | null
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
  live: number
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
  paused: number
}

interface PasskeyRow {
  id: string
  name: string
  auth_hash: string
  keys: string
  created_at: number
  last_used_at: number | null
}

export function same(a: string, b: string): boolean {
  const x = Buffer.from(sha(a))
  return timingSafeEqual(x, Buffer.from(sha(b)))
}

// ---- input checks: the server cannot read the data, but it can insist on ciphertext-shaped strings
const isBox = (v: unknown): v is string => typeof v === 'string' && /^v1\.[A-Za-z0-9_-]{38,}$/.test(v)
const isAuth = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{43}$/.test(v)
const isId = (v: unknown): v is string => typeof v === 'string' && ID.test(v)
function wrapped(v: unknown, needSecret: boolean): WrappedKeys {
  const k = obj(v)
  if (!isBox(k.meta) || (needSecret ? !isBox(k.secret) : k.secret !== null)) throw bad('Invalid wrapped keys.')
  return { meta: k.meta, secret: k.secret as string | null }
}
function scopesOf(v: unknown): Scopes {
  const s = obj(v)
  if (typeof s.write !== 'boolean' || !['none', 'use', 'reveal'].includes(s.secrets as string)) throw bad('Invalid access level.')
  if (s.backup === undefined) return { write: s.write, secrets: s.secrets as Scopes['secrets'] }
  if (s.backup !== true || s.write || s.secrets !== 'none') throw bad('A token for backups can do nothing else.')
  return { write: false, secrets: 'none', backup: true }
}
/** What a token gets of the keys. One for backups gets none, and none are kept if a program sends them. */
const keysFor = (s: Scopes, v: unknown): string => JSON.stringify(s.backup ? { meta: null, secret: null } : wrapped(v, s.secrets !== 'none'))
/** The version someone accepted is a date. */
function termsOf(v: unknown): string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw bad('Invalid version of the terms.')
  return v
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

/** One vault: everything between a request and a prepared database. Runs on Node and on Cloudflare, so it uses neither's own functions. */
export function createVaultApp(db: Db, opts: VaultOptions = {}) {
  const setupCode = opts.setupCode || randomBytes(9).toString('base64url')

  const vault = () => db.get<VaultRow>('SELECT * FROM vault WHERE id = 1')
  const seq = () => db.get<{ n: number }>('SELECT COALESCE(MAX(seq), 0) AS n FROM records')!.n

  /** Old entries with very many items keep the first ones and the number of them, so that reading in a loop does not fill the vault. */
  const shorten = () => {
    const from = db.get<{ id: number }>('SELECT id FROM (SELECT id, SUM(LENGTH(record_ids)) OVER (ORDER BY id DESC) AS size FROM audit) WHERE size > ? ORDER BY id DESC LIMIT 1', LOG_SIZE)
    if (from) db.run('UPDATE audit SET n = json_array_length(record_ids), record_ids = (SELECT json_group_array(value) FROM (SELECT value FROM json_each(audit.record_ids) LIMIT 10)) WHERE id <= ? AND json_array_length(record_ids) > 10', from.id)
  }
  const audit = (actor: string, action: string, ids: string[] = [], device: string | null = null) => {
    db.run('INSERT INTO audit (at, actor, action, record_ids, device) VALUES (?, ?, ?, ?, ?)', Date.now(), actor, action, JSON.stringify(ids), device)
    // Each part has its own end. Only now and then, because counting reads the whole log, and at once for what strangers cause.
    const all = db.get<{ n: number }>('SELECT MAX(id) AS n FROM audit')!.n % 200 === 0
    if (all) shorten()
    for (const [part, keep] of Object.entries(LOG_PARTS))
      if (all || part === `action = '${action}'`) db.run(`DELETE FROM audit WHERE ${part} AND id <= (SELECT id FROM audit WHERE ${part} ORDER BY id DESC LIMIT 1 OFFSET ?)`, keep)
  }

  const { guard, failed, passed } = brake(db)

  /** One token can serve several AI tools. The tool only says who it is, so the token's own name always stays visible. */
  const nameInLog = (token: string, says: unknown) =>
    typeof says === 'string' && /^[\w .-]{1,40}$/.test(says) && !token.toLowerCase().includes(says.toLowerCase()) ? `${says} (${token})` : token

  const ai = (): AiAccess => {
    const row = db.get<{ allowed: number; until: number | null }>('SELECT allowed, until FROM ai WHERE id = 1')
    const on = !row || (!!row.allowed && (row.until === null || row.until > Date.now()))
    return { on, until: on ? (row?.until ?? null) : null }
  }
  const setAi = (on: boolean, until: number | null) => db.run('INSERT OR REPLACE INTO ai (id, allowed, until) VALUES (1, ?, ?)', on ? 1 : 0, on ? until : null)

  function actorOf(req: Req): Actor {
    const m = /^Bearer (s|t)\.(.+)$/.exec(req.header('authorization') ?? '')
    if (m?.[1] === 's') {
      const id = sha(m[2]!)
      const s = db.get<{ expires: number; started: number; via: string }>('SELECT expires, started, via FROM sessions WHERE id = ?', id)
      const until = Math.min(Date.now() + SESSION_IDLE, (s?.started ?? 0) + SESSION_MAX)
      if (s && s.expires > Date.now()) {
        if (s.expires < until - SESSION_STEP) db.run('UPDATE sessions SET expires = ? WHERE id = ?', until, id)
        return { kind: 'owner', name: 'You', scopes: { write: true, secrets: 'reveal' }, sessionId: id, recovering: s.via === 'recovery' }
      }
    } else if (m) {
      const [id, secret] = m[2]!.split('.')
      const t = isId(id) ? db.get<TokenRow>('SELECT * FROM tokens WHERE id = ?', id) : undefined
      if (t && secret && same(sha(secret), t.auth_hash)) {
        if (t.expires_at && t.expires_at < Date.now()) throw new HttpError(401, 'This token has expired. Create a new one in Vibehangar under Connect AI.')
        const scopes = JSON.parse(t.scopes) as Scopes
        // Checked here, on the server, so no program can work around it. Backups are not made by an AI, so they go on.
        if (!scopes.backup && !ai().on) throw new HttpError(403, 'AI access is turned off. Only the owner can turn it on, in Vibehangar. Ask them instead of trying again.')
        if (t.paused) throw new HttpError(403, `The token "${t.name}" is turned off. Only the owner can turn it on, in Vibehangar under Connect AI. Ask them instead of trying again.`)
        if (!t.last_used_at || Date.now() - t.last_used_at > 60000) db.run('UPDATE tokens SET last_used_at = ? WHERE id = ?', Date.now(), t.id)
        return { kind: 'token', name: nameInLog(t.name, req.header('x-client')), scopes, tokenId: t.id }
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

  const startSession = (via: SignedIn['via'], device: string) => {
    db.run('DELETE FROM sessions WHERE expires < ?', Date.now())
    const token = randomBytes(32).toString('base64url')
    db.run('INSERT INTO sessions (id, expires, via, started, device) VALUES (?, ?, ?, ?, ?)', sha(token), Date.now() + SESSION_IDLE, via, Date.now(), device)
    return `s.${token}`
  }

  /** An open page is not enough for what could lock the owner out, or let somebody else in. */
  const prove = (ip: string, proof: unknown, hash: 'password_hash' | 'recovery_hash', message: string) => {
    guard(ip)
    if (!same(sha(auth(proof)), vault()![hash])) {
      failed(ip)
      throw new HttpError(403, message)
    }
  }
  const provePassword = (ip: string, proof: unknown, message: string) => prove(ip, proof, 'password_hash', message)

  const checkSetup = (req: Req, code: unknown) => {
    if (vault()) throw new HttpError(409, 'This Vibehangar is already set up.')
    const ip = req.ip
    guard(ip)
    if (typeof code !== 'string' || !same(code.trim(), setupCode)) {
      failed(ip)
      throw new HttpError(403, 'That setup code is not right. It is printed in the server log.')
    }
  }

  const putRecord = (r: { id: string; rev: number; deleted: boolean; meta: string; secret: string | null; live?: boolean }, by: string, now = Date.now()) =>
    db.run(
      `INSERT INTO records (id, rev, seq, deleted, meta, secret, updated_at, updated_by, live) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET rev = excluded.rev, seq = excluded.seq, deleted = excluded.deleted, meta = excluded.meta,
         secret = excluded.secret, updated_at = excluded.updated_at, updated_by = excluded.updated_by, live = excluded.live`,
      r.id, r.rev, seq() + 1, r.deleted ? 1 : 0, r.meta, r.secret, now, by, r.live ? 1 : 0,
    )
  const keepRevision = (r: RecordRow, now = Date.now(), live = true) => {
    if (r.deleted || (r.live && live)) return
    db.run('INSERT OR REPLACE INTO revisions (record_id, rev, meta, secret, at, by, until) VALUES (?, ?, ?, ?, ?, ?, ?)', r.id, r.rev, r.meta, r.secret, r.updated_at, r.updated_by, now)
    // A program that writes the same record over and over must not push out the version worth going back to:
    // the ones that were in use for a day, and the last one the owner saved.
    db.run(
      `DELETE FROM revisions WHERE record_id = ? AND rev <= ? AND (until - at < ? OR until < ?)
        AND rev <> COALESCE((SELECT MAX(rev) FROM revisions WHERE record_id = ? AND by = 'You'), 0)`,
      r.id, r.rev - KEEP_REVISIONS, GOOD_AFTER, now - KEEP_GOOD, r.id,
    )
  }

  /** On a shared server one vault must not fill the disk. */
  const checkRoom = (extra = 0) => {
    if (!opts.maxBytes) return
    const size = db.size()
    if (size + extra > opts.maxBytes) throw new HttpError(507, `This vault has reached its limit of ${Math.round(opts.maxBytes / MB)} MB. Delete files you no longer need, then empty the trash in Settings.`)
  }

  /** What a restore that broke off halfway may have left behind. */
  const empty = () =>
    db.tx(() => {
      for (const t of ['records', 'blobs', 'tokens', 'passkeys', 'ai', 'second', 'trusted']) db.run(`DELETE FROM ${t}`)
    })

  /** Removes uploads whose record never arrived, e.g. after a crash halfway. */
  const tidy = (age = 86400000) => {
    db.run('DELETE FROM blobs WHERE created_at < ? AND id NOT IN (SELECT id FROM records)', Date.now() - age)
    db.run('DELETE FROM attempts WHERE at < ?', Date.now() - 3600000)
  }

  /** Long files take several rows where one row cannot hold them. */
  const putFile = (id: string, body: Uint8Array) =>
    db.tx(() => {
      const first = Math.min(body.length, db.maxValue)
      db.run('DELETE FROM blobs WHERE id = ?', id)
      db.run('INSERT INTO blobs (id, data, created_at) VALUES (?, ?, ?)', id, body.subarray(0, first), Date.now())
      for (let at = first, n = 1; at < body.length; at += db.maxValue, n++) db.run('INSERT INTO blob_parts (id, n, data) VALUES (?, ?, ?)', id, n, body.subarray(at, at + db.maxValue))
    })
  const sendFile = (id: string): Reply => {
    const row = db.get<{ data: Uint8Array }>('SELECT data FROM blobs WHERE id = ?', id)
    if (!row) throw new HttpError(404, 'That file does not exist.')
    const more = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM blob_parts WHERE id = ?', id)!.n
    function* parts() {
      yield row!.data
      for (let n = 1; n <= more; n++) {
        const part = db.get<{ data: Uint8Array }>('SELECT data FROM blob_parts WHERE id = ? AND n = ?', id, n)
        // A file without its end must not look complete.
        if (!part) throw new Error('The file was deleted while it was being sent.')
        yield part.data
      }
    }
    return { status: 200, headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' }, body: more ? parts() : row.data }
  }

  const second = createSecond(db, { audit, prove: provePassword })
  const rekey = createRekey(db, { isBox, auth, wrapped, putFile, sendFile, audit, maxFile: MAX_FILE })

  function applyBatch(a: Actor, input: unknown) {
    canWrite(a)
    if (!Array.isArray(input) || !input.length || input.length > 5000) throw bad('Send between 1 and 5000 changes.')
    const ops = input.map((raw): WireOp => {
      const o = obj(raw)
      if (!isId(o.id) || !Number.isInteger(o.baseRev)) throw bad('Invalid change.')
      if (o.op === 'delete') return { op: 'delete', id: o.id, baseRev: o.baseRev as number, ...(o.live === true && { live: true as const }) }
      if (o.op !== 'put' || !isBox(o.meta) || !(o.secret === undefined || o.secret === null || isBox(o.secret))) throw bad('Invalid change.')
      if (o.meta.length + (o.secret?.length ?? 0) > db.maxValue) throw new HttpError(413, 'One of these is too long to save. Store long text as a file.')
      if (o.secret !== undefined) canSecrets(a)
      return { op: 'put', id: o.id, baseRev: o.baseRev as number, meta: o.meta, ...(o.secret !== undefined ? { secret: o.secret } : {}), ...(o.live === true && { live: true as const }) }
    })
    if (ops.some((o) => o.op === 'put')) checkRoom(ops.reduce((n, o) => n + (o.op === 'put' ? o.meta.length + (o.secret?.length ?? 0) : 0), 0))
    // One moment for all of it, so that what was deleted or unlinked together can come back together.
    const now = Date.now()
    const did = { created: [] as string[], updated: [] as string[], deleted: [] as string[], refreshed: [] as string[] }
    const revs: Record<string, number> = {}
    db.tx(() => {
      for (const o of ops) {
        const cur = db.get<RecordRow>('SELECT * FROM records WHERE id = ?', o.id)
        if ((cur && !cur.deleted ? cur.rev : 0) !== o.baseRev)
          throw new HttpError(409, 'Someone or something else changed this at the same time. Reload and try again.')
        // Only who changes it can tell that it is a copy of outside data. Whoever does not say so gets a history, also when a token made the item.
        const live = (cur && !cur.deleted ? !!cur.live : true) && !!o.live
        if (cur) keepRevision(cur, now, live)
        const rev = (cur?.rev ?? 0) + 1
        if (o.op === 'delete') {
          if (!cur || cur.deleted) continue
          putRecord({ id: o.id, rev, deleted: true, meta: '', secret: null }, a.name, now)
          did[live ? 'refreshed' : 'deleted'].push(o.id)
        } else {
          const secret = o.secret === undefined ? (cur && !cur.deleted ? cur.secret : null) : o.secret
          putRecord({ id: o.id, rev, deleted: false, meta: o.meta, secret, live }, a.name, now)
          revs[o.id] = rev
          did[live ? 'refreshed' : cur && !cur.deleted ? 'updated' : 'created'].push(o.id)
        }
      }
      for (const [k, ids] of Object.entries(did)) if (ids.length) audit(a.name, k === 'refreshed' ? 'live.refreshed' : `record.${k}`, ids)
    })
    return { ok: true, revs }
  }

  // ------------------------------------------------------------------ routes

  /** Returns a Reply, or anything else to send as JSON. */
  async function api(req: Req): Promise<unknown> {
    const route = `${req.method} ${req.path.slice(4)}`
    const ip = req.ip

    if (route === 'GET /health') return { ok: true }
    if (route === 'GET /status') {
      const v = vault()
      const s: Status = { app: 'vibehangar', version: VERSION, initialized: !!v, ...(opts.shared && { hosted: { vault: true } }) }
      if (v) Object.assign(s, { kdf: JSON.parse(v.kdf), salt: v.salt, passkeys: db.get('SELECT 1 FROM passkeys') ? true : undefined, second: second.on() || undefined, browserKey: v.browser_key ? true : undefined, browserOff: v.browser_off ?? undefined })
      return s
    }

    if (route === 'POST /setup') {
      const b = (await readJson(req, SMALL)) as unknown as SetupBody
      checkSetup(req, b.setupCode)
      if (typeof b.salt !== 'string' || b.salt.length < 20) throw bad('Invalid salt.')
      empty()
      db.run(
        'INSERT INTO vault (id, created_at, kdf, salt, password_hash, recovery_hash, password_keys, recovery_keys, terms, terms_at) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        Date.now(), kdfOf(b.kdf), b.salt, sha(auth(b.passwordAuth)), sha(auth(b.recoveryAuth)),
        JSON.stringify(wrapped(b.passwordKeys, true)), JSON.stringify(wrapped(b.recoveryKeys, true)),
        b.terms === undefined ? null : termsOf(b.terms), b.terms === undefined ? null : Date.now(),
      )
      audit('You', 'vault.created')
      return { session: startSession('password', deviceName(req.header('user-agent') ?? '')) }
    }

    if (route === 'POST /login') {
      const b = await readJson(req, SMALL)
      const v = vault()
      if (!v) throw new HttpError(409, 'This Vibehangar is not set up yet.')
      guard(ip)
      const via = b.method === 'recovery' || b.method === 'passkey' ? b.method : 'password'
      const from = deviceName(req.header('user-agent') ?? '')
      const withCode = via === 'password' && second.needsCode(b)
      const passkey = via === 'passkey' ? db.get<PasskeyRow>('SELECT * FROM passkeys WHERE id = ?', String(b.id)) : undefined
      if (!same(sha(auth(b.auth)), via === 'passkey' ? (passkey?.auth_hash ?? '') : via === 'recovery' ? v.recovery_hash : v.password_hash)) {
        failed(ip)
        audit('Unknown', 'login.failed', [], from)
        throw new HttpError(401, { password: withCode ? WRONG_CODE : 'Wrong password.', recovery: 'That recovery key is not right.', passkey: 'That passkey does not open this vault. It may have been removed. Use your password.' }[via])
      }
      if (withCode && !second.codeIsRight(b.code, b.device)) {
        failed(ip)
        audit('Unknown', 'login.stopped', tryOf(b.device), from)
        throw new HttpError(401, WRONG_CODE)
      }
      passed(ip)
      if (passkey) db.run('UPDATE passkeys SET last_used_at = ? WHERE id = ?', Date.now(), passkey.id)
      // From the last time somebody got in until now.
      const since = (what: string) => db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM audit WHERE ${what} AND id > COALESCE((SELECT MAX(id) FROM audit WHERE action IN ('login', 'login.recovery', 'login.passkey')), 0)`)!.n
      const wrong = since("action = 'login.failed'")
      // Somebody who knows the password. Typing mistakes on the page that got in now do not count.
      const stopped = since(`action = 'login.stopped' AND record_ids <> '${JSON.stringify(tryOf(b.device))}'`)
      audit('You', via === 'password' ? 'login' : `login.${via}`, [], from)
      return { session: startSession(via, from), wrong, stopped, terms: v.terms, browserKey: v.browser_key ?? undefined, keys: JSON.parse(passkey ? passkey.keys : via === 'recovery' ? v.recovery_keys : v.password_keys) }
    }

    // A backup comes back in pieces, so it never has to fit in memory: start, records and files, then the vault itself.
    // Until that last step there is no password, so nobody can sign in to half a vault.
    if (route.startsWith('POST /restore/') || route.startsWith('PUT /restore/')) {
      checkSetup(req, req.header('x-setup-code'))
      return restore(req, route)
    }

    const a = actorOf(req)
    if (a.scopes.backup && !/^GET \/(session|backup(\/.*)?)$/.test(route)) throw new HttpError(403, 'This token can only download backups.')
    const reads = req.method === 'GET' || ['POST /logout', 'POST /secrets/read'].includes(route)
    const keys = rekey.done()
    /** Nothing else may change the vault while it gets new keys. What was sealed with the old ones would never open again. */
    const closed = () => {
      if (reads || req.path.startsWith('/api/rekey/')) return
      if (rekey.active()) throw new HttpError(423, 'This vault is getting new keys right now. Try again in a few minutes.')
      if (rekey.done() !== keys) throw new HttpError(409, 'This vault got new keys in the meantime. Sign in again, then try once more.')
    }
    // A request can take its time to arrive. Whoever was let in at the start may have been shut out by the end.
    const body = req.body.bind(req)
    req.body = async (max) => {
      const all = await body(max)
      actorOf(req)
      closed()
      return all
    }
    // A recovery key that somebody found must not quietly become a passkey or a token of theirs. With a new password, the owner notices.
    if (a.recovering && !reads && route !== 'POST /password') throw new HttpError(403, 'Choose a new password first.')
    closed()

    if (route === 'GET /session') {
      const t = a.tokenId ? db.get<TokenRow>('SELECT * FROM tokens WHERE id = ?', a.tokenId) : undefined
      const info: SessionInfo = { kind: a.kind, name: a.name, scopes: a.scopes, keys: JSON.parse(t ? t.keys : vault()!.password_keys), version: VERSION }
      return info
    }
    if (route === 'POST /logout') {
      if (a.sessionId) db.run('DELETE FROM sessions WHERE id = ?', a.sessionId)
      return { ok: true }
    }

    if (route === 'GET /records') {
      const since = Number(req.query.get('since') ?? 0)
      if (!Number.isInteger(since) || since < 0) throw bad('Invalid position.')
      // Clients from before version 0.6 do not send a limit and expect everything at once.
      const limit = Number(req.query.get('limit')) || Number.MAX_SAFE_INTEGER
      const rows = db.all<RecordRow>('SELECT * FROM records WHERE seq > ? AND (? > 0 OR deleted = 0) ORDER BY seq LIMIT CAST(? AS INTEGER)', since, since, limit)
      const records: WireRecord[] = rows.map((r) => ({
        id: r.id, rev: r.rev, seq: r.seq, deleted: !!r.deleted, meta: r.meta, hasSecret: r.secret !== null, updatedAt: r.updated_at,
      }))
      const more = rows.length === limit
      return { seq: more ? rows.at(-1)!.seq : seq(), records, ...(more && { more }), ...(a.kind === 'owner' && { ai: ai() }) }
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
        const content = await req.body(MAX_FILE)
        if (content.length < 28) throw bad('Empty file.')
        checkRoom(content.length)
        // Under the id of something else it would be stored where nobody sees it.
        if (db.get('SELECT 1 FROM blobs WHERE id = ? UNION ALL SELECT 1 FROM records WHERE id = ?', id, id)) throw new HttpError(409, 'That file already exists.')
        // A file is sent before the record that names it. Without an end to that, a token could fill the disk unseen.
        const waiting = () => db.get<{ n: number }>('SELECT COUNT(*) AS n FROM blobs WHERE id NOT IN (SELECT id FROM records)')!.n
        if (waiting() >= MAX_WAITING) {
          tidy(3600000)
          if (waiting() >= MAX_WAITING) throw new HttpError(429, 'Too many unfinished uploads. Try again in an hour.')
        }
        putFile(id, content)
        return { ok: true }
      }
      // What is in the trash is for the owner to bring back, not for a token to read.
      if (!db.get('SELECT 1 FROM records WHERE id = ? AND deleted = 0', id)) throw new HttpError(404, 'That file does not exist.')
      const out = sendFile(id)
      audit(a.name, 'file.read', [id])
      return out
    }

    // ---- backups: for the owner, and for a token that can do nothing else
    if (a.kind === 'owner' || a.scopes.backup) {
      // The program or the browser puts the file together, and asks for each stored file on its own.
      if (route === 'GET /backup') {
        // A token is stored on a disk, so it could be stolen, and then used to fill the log.
        if (!a.scopes.backup || !db.get("SELECT 1 FROM audit WHERE action = 'backup.downloaded' AND actor = ? AND at > ?", a.name, Date.now() - 10 * 60000)) audit(a.name, 'backup.downloaded')
        const head: BackupHead = {
          format: 'vibehangar-backup', version: 1, exportedAt: new Date().toISOString(), vault: vault()!, tokens: db.all('SELECT * FROM tokens'), ai: ai(),
          fileIds: db.all<{ id: string }>('SELECT b.id FROM blobs b JOIN records r ON r.id = b.id AND r.deleted = 0').map((f) => f.id),
        }
        return head
      }
      if (route === 'GET /backup/records')
        return db.all('SELECT seq, id, rev, meta, secret, updated_at, updated_by, live FROM records WHERE deleted = 0 AND seq > ? ORDER BY seq LIMIT 500', Number(req.query.get('after')) || 0)
      const saved = /^GET \/backup\/files\/([a-z0-9]{1,40})$/.exec(route)
      if (saved) return sendFile(saved[1]!)
      if (route === 'GET /backup/last') return { at: db.get<{ at: number | null }>("SELECT MAX(at) AS at FROM audit WHERE action = 'backup.downloaded'")!.at }
    }

    // ---- owner only from here
    ownerOnly(a)

    if (route === 'GET /tokens')
      return db.all<TokenRow>('SELECT * FROM tokens ORDER BY created_at DESC').map((t): TokenInfo => ({
        id: t.id, name: t.name, scopes: JSON.parse(t.scopes), createdAt: t.created_at, lastUsedAt: t.last_used_at, expiresAt: t.expires_at, paused: !!t.paused,
      }))
    if (route === 'POST /tokens') {
      const b = await readJson(req)
      const s = scopesOf(b.scopes)
      if (!isId(b.id) || typeof b.name !== 'string' || !b.name.trim() || b.name.length > 80) throw bad('Give the token a name.')
      // The log and the history use this name for the owner.
      if (b.name.trim().toLowerCase() === 'you') throw bad('Choose another name. In the log, "You" means yourself.')
      if (b.expiresAt !== null && !Number.isInteger(b.expiresAt)) throw bad('Invalid expiry date.')
      db.run(
        'INSERT INTO tokens (id, name, scopes, auth_hash, keys, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        b.id, b.name.trim(), JSON.stringify(s), sha(auth(b.auth)),
        keysFor(s, b.keys), Date.now(), b.expiresAt as number | null,
      )
      audit('You', 'token.created', [b.id])
      return { ok: true }
    }
    if (route === 'POST /ai') {
      const { on, until } = await readJson(req)
      if (typeof on !== 'boolean' || !(until === null || (Number.isInteger(until) && (until as number) > Date.now()))) throw bad('Say on or off, and until when.')
      setAi(on, until as number | null)
      audit('You', on ? 'ai.on' : 'ai.off')
      return ai()
    }
    const change = /^POST \/tokens\/([a-z0-9]{1,40})$/.exec(route)
    if (change) {
      const { paused } = await readJson(req)
      if (typeof paused !== 'boolean') throw bad('Say on or off.')
      if (!db.run('UPDATE tokens SET paused = ? WHERE id = ?', paused ? 1 : 0, change[1]!)) throw new HttpError(404, 'That token does not exist.')
      audit('You', paused ? 'token.paused' : 'token.resumed', [change[1]!])
      return { ok: true }
    }
    const token = /^DELETE \/tokens\/([a-z0-9]{1,40})$/.exec(route)
    if (token) {
      if (!db.run('DELETE FROM tokens WHERE id = ?', token[1]!)) throw new HttpError(404, 'That token does not exist.')
      audit('You', 'token.revoked', [token[1]!])
      return { ok: true }
    }

    if (route === 'GET /audit')
      return db.all<{ id: number; at: number; actor: string; action: string; record_ids: string; device: string | null; n: number | null }>('SELECT * FROM audit WHERE id < ? ORDER BY id DESC LIMIT 200', Number(req.query.get('before')) || Number.MAX_SAFE_INTEGER)
        .map((r): AuditEntry => ({ id: r.id, at: r.at, actor: r.actor, action: r.action, recordIds: JSON.parse(r.record_ids), total: r.n ?? undefined, device: r.device ?? undefined }))

    // Quarter-hour buckets, so the browser can group them by day in any time zone.
    if (route === 'GET /audit/counts')
      return db.all<{ at: number; actor: string; action: string; n: number }>(
        'SELECT at / 900000 * 900000 AS at, actor, action, SUM(COALESCE(n, MAX(1, json_array_length(record_ids)))) AS n FROM audit WHERE at >= ? GROUP BY 1, actor, action ORDER BY 1', Number(req.query.get('since')) || 0,
      ).map((r): AuditCount => ({ ...r }))

    if (route === 'GET /revisions') {
      const id = req.query.get('id')
      const together = req.query.get('with')
      const base = `SELECT r.seq, v.record_id, v.rev, v.meta, v.secret IS NOT NULL AS has_secret, v.at, v.by, r.deleted
        FROM revisions v JOIN records r ON r.id = v.record_id`
      type Row = { seq: number; record_id: string; rev: number; meta: string; has_secret: number; at: number; by: string; deleted: number }
      const rows = together
        ? db.all<Row>(`${base} JOIN records x ON x.id = ? AND x.deleted = 1 AND v.until BETWEEN x.updated_at - 250 AND x.updated_at + 250 WHERE r.deleted = 0 OR v.rev = r.rev - 1`, together)
        : id
        ? db.all<Row>(`${base} WHERE v.record_id = ? ORDER BY v.rev DESC`, id)
        : db.all<Row>(`${base} WHERE r.deleted = 1 AND v.rev = r.rev - 1 AND r.seq < ? ORDER BY r.seq DESC LIMIT ${TRASH_PAGE}`, Number(req.query.get('before')) || Number.MAX_SAFE_INTEGER)
      return rows.map((r): Revision => ({
        seq: r.seq, recordId: r.record_id, rev: r.rev, meta: r.meta, hasSecret: !!r.has_secret, at: r.at, by: r.by, deleted: !!r.deleted,
      }))
    }
    if (route === 'POST /revisions/restore') {
      const { items } = await readJson(req)
      if (!Array.isArray(items) || !items.length || items.length > 5000) throw bad('Nothing to restore.')
      db.tx(() => {
        for (const raw of items) {
          const { id, rev, meta } = obj(raw)
          if (!isId(id) || !Number.isInteger(rev) || !(meta === undefined || isBox(meta))) throw bad('Invalid version.')
          const old = db.get<{ meta: string; secret: string | null }>('SELECT meta, secret FROM revisions WHERE record_id = ? AND rev = ?', id, rev as number)
          const cur = db.get<RecordRow>('SELECT * FROM records WHERE id = ?', id)
          if (!old || !cur) throw new HttpError(404, 'That version is no longer kept.')
          keepRevision(cur)
          putRecord({ id, rev: cur.rev + 1, deleted: false, meta: meta ?? old.meta, secret: old.secret }, a.name)
        }
        audit('You', 'record.restored', items.map((i) => i.id))
      })
      return { ok: true }
    }
    if (route === 'DELETE /revisions') {
      db.tx(() => {
        db.run('DELETE FROM revisions')
        // A file without any record may be one that is being added right now.
        db.run('DELETE FROM blobs WHERE id IN (SELECT id FROM records WHERE deleted = 1) OR (id NOT IN (SELECT id FROM records) AND created_at < ?)', Date.now() - 3600000)
        audit('You', 'history.cleared')
      })
      db.scrub()
      return { ok: true }
    }

    if (route === 'POST /password') {
      const b = await readJson(req)
      // After signing in with the recovery key nobody knows the old one.
      if (!a.recovering) provePassword(ip, b.currentAuth, 'The current password is not right.')
      if (typeof b.salt !== 'string' || b.salt.length < 20) throw bad('Invalid salt.')
      // The key that browsers keep belongs to the password it was mixed into, so both are always saved together.
      const had = vault()!.browser_key
      const browser = b.browserKey === undefined ? null : b.browserKey
      if (browser !== null && !isBox(browser)) throw bad('Invalid browser key.')
      // From then on a new browser needs the recovery key, so nobody turns this on without having it at hand.
      if (browser && !had && !a.recovering) prove(ip, b.recoveryAuth, 'recovery_hash', 'That recovery key is not right.')
      const off = browser ? null : isAuth(b.browserOff) ? b.browserOff : vault()!.browser_off
      db.run('UPDATE vault SET kdf = ?, salt = ?, password_hash = ?, password_keys = ?, browser_key = ?, browser_off = ?', kdfOf(b.kdf), b.salt, sha(auth(b.auth)), JSON.stringify(wrapped(b.keys, true)), browser, off)
      db.run('DELETE FROM sessions WHERE id <> ?', a.sessionId!)
      db.run("UPDATE sessions SET via = 'password' WHERE id = ?", a.sessionId!)
      audit('You', browser && !had ? 'browsers.known' : !browser && had ? 'browsers.all' : browser && b.newKey === true ? 'browsers.new' : 'password.changed')
      // Whoever had to use the recovery key starts over. One of the passkeys may belong to the person who changed the password.
      if (a.recovering && db.run('DELETE FROM passkeys')) audit('You', 'passkey.removed')
      // The phone with the codes may be what was lost.
      if (a.recovering && second.off()) audit('You', 'second.off')
      second.forget(b.device)
      return { ok: true }
    }
    if (route === 'POST /terms') {
      const { version } = await readJson(req, SMALL)
      db.run('UPDATE vault SET terms = ?, terms_at = ?', termsOf(version), Date.now())
      audit('You', 'terms.accepted')
      return { ok: true }
    }
    if (route === 'GET /sessions')
      return db.all<{ id: string; expires: number; via: SignedIn['via']; started: number; device: string | null }>('SELECT * FROM sessions WHERE expires > ? ORDER BY expires DESC', Date.now()).map((s): SignedIn => ({
        id: s.id, device: s.device, via: s.via, since: s.started, here: s.id === a.sessionId,
        // Good to five minutes, because it is not written more often.
        lastUsedAt: s.id === a.sessionId ? Date.now() : Math.max(s.started, s.expires - SESSION_IDLE),
      }))
    if (route === 'POST /sessions/end') {
      const { id } = await readJson(req, SMALL)
      if (typeof id === 'string' && db.run('DELETE FROM sessions WHERE id = ?', id)) audit('You', 'session.ended')
      return { ok: true }
    }
    if (route === 'DELETE /sessions') {
      const { device } = req.header('content-type') ? await readJson(req, SMALL) : {}
      const n = db.run('DELETE FROM sessions WHERE id <> ?', a.sessionId!)
      second.forget(device)
      audit('You', 'sessions.ended')
      return { ended: n > 0 }
    }
    if (req.path.startsWith('/api/second')) {
      const answer = await second.handle(route, req)
      // Somebody who signed in with the password before could go on, and make a passkey that needs no code.
      if (route === 'POST /second' && db.run('DELETE FROM sessions WHERE id <> ?', a.sessionId!)) audit('You', 'sessions.ended')
      if (answer) return answer
    }
    if (route === 'GET /passkeys')
      return db.all<PasskeyRow>('SELECT * FROM passkeys ORDER BY created_at DESC').map((p): PasskeyInfo => ({ id: p.id, name: p.name, createdAt: p.created_at, lastUsedAt: p.last_used_at }))
    if (route === 'POST /passkeys/check') {
      // So that a wrong password shows before the device makes a passkey.
      provePassword(ip, (await readJson(req, SMALL)).currentAuth, 'The password is not right.')
      return { ok: true }
    }
    if (route === 'POST /passkeys') {
      const b = await readJson(req, SMALL)
      provePassword(ip, b.currentAuth, 'The password is not right.')
      if (typeof b.id !== 'string' || !/^[\w-]{16,1400}$/.test(b.id) || typeof b.name !== 'string' || !b.name.trim() || b.name.length > 80) throw bad('Give the passkey a name.')
      if (db.get<{ n: number }>('SELECT COUNT(*) AS n FROM passkeys')!.n >= 20) throw bad('There are 20 passkeys already. Remove one you no longer use.')
      if (db.get('SELECT 1 FROM passkeys WHERE id = ?', b.id)) throw new HttpError(409, 'This passkey was already added.')
      db.run('INSERT INTO passkeys (id, name, auth_hash, keys, created_at) VALUES (?, ?, ?, ?, ?)', b.id, b.name.trim(), sha(auth(b.auth)), JSON.stringify(wrapped(b.keys, true)), Date.now())
      audit('You', 'passkey.added')
      return { ok: true }
    }
    if (route === 'POST /passkeys/remove') {
      const { id } = await readJson(req, SMALL)
      if (typeof id === 'string' && db.run('DELETE FROM passkeys WHERE id = ?', id)) {
        // Whoever holds it may be signed in with it.
        db.run("DELETE FROM sessions WHERE via = 'passkey' AND id <> ?", a.sessionId!)
        audit('You', 'passkey.removed')
      }
      return { ok: true }
    }
    if (route === 'POST /recovery') {
      const b = await readJson(req)
      provePassword(ip, b.currentAuth, 'The password is not right.')
      db.run('UPDATE vault SET recovery_hash = ?, recovery_keys = ?', sha(auth(b.auth)), JSON.stringify(wrapped(b.keys, true)))
      // Whoever signed in with the old one may have been the reason to replace it.
      db.run('DELETE FROM sessions WHERE id <> ?', a.sessionId!)
      audit('You', 'recovery.changed')
      return { ok: true }
    }

    if (req.path.startsWith('/api/rekey/')) {
      if (route === 'POST /rekey/start') {
        // Always, also after signing in with the recovery key: the new keys are locked with this password, so it must be the right one.
        const proof = sha(auth((await readJson(req, SMALL)).currentAuth))
        // After reading, or many requests at once could each have a guess.
        guard(ip)
        if (!same(proof, vault()!.password_hash)) {
          failed(ip)
          throw new HttpError(403, 'The password is not right.')
        }
      }
      return rekey.handle(route, req, a.sessionId!)
    }

    if (route === 'DELETE /vault') {
      if (!opts.onDelete) throw new HttpError(404, 'Not found.')
      const proof = sha(auth((await readJson(req, SMALL)).currentAuth))
      guard(ip)
      if (!same(proof, vault()!.password_hash)) {
        failed(ip)
        throw new HttpError(403, 'The password is not right.')
      }
      opts.onDelete()
      return { ok: true }
    }

    throw new HttpError(404, 'Not found.')
  }

  async function restore(req: Req, route: string): Promise<unknown> {
    const broken = () => bad('The backup is damaged.')
    const text = (x: unknown): string => {
      if (typeof x !== 'string') throw broken()
      return x
    }
    const num = (x: unknown): number => {
      if (!Number.isInteger(x)) throw broken()
      return x as number
    }
    const parsed = (x: unknown): unknown => {
      try {
        return JSON.parse(text(x))
      } catch {
        throw broken()
      }
    }
    const file = /^PUT \/restore\/files\/([a-z0-9]{1,40})$/.exec(route)
    if (file) {
      const body = await req.body(MAX_FILE)
      if (vault()) throw new HttpError(409, 'This Vibehangar is already set up.')
      checkRoom(body.length)
      putFile(file[1]!, body)
      return { ok: true }
    }
    const b = await readJson(req)
    // Someone may have finished setting up while this was being read.
    if (vault()) throw new HttpError(409, 'This Vibehangar is already set up.')
    if (route === 'POST /restore/start') {
      empty()
      return { ok: true }
    }
    if (route === 'POST /restore/records') {
      if (!Array.isArray(b.records)) throw broken()
      checkRoom()
      let at = seq()
      db.tx(() => {
        for (const raw of b.records as unknown[]) {
          const r = obj(raw) as unknown as RecordRow
          if (!isId(r.id) || !isBox(r.meta) || !(r.secret === null || isBox(r.secret)) || db.get('SELECT 1 FROM records WHERE id = ?', r.id)) throw broken()
          db.run(
            'INSERT INTO records (id, rev, seq, deleted, meta, secret, updated_at, updated_by, live) VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?)',
            r.id, num(r.rev), ++at, r.meta, r.secret, num(r.updated_at), text(r.updated_by), r.live ? 1 : 0,
          )
        }
      })
      return { ok: true }
    }
    if (route !== 'POST /restore/finish') throw new HttpError(404, 'Not found.')
    // The second name is from before the app was renamed.
    if (!['vibehangar-backup', 'app-tracker-backup'].includes(b.format as string) || b.version !== 1 || !Array.isArray(b.tokens)) throw bad('That is not a Vibehangar backup.')
    const count = (t: string) => db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${t}`)!.n
    if (count('records') !== b.recordCount || count('blobs') !== b.fileCount) throw bad('Part of the backup did not arrive. Try again.')
    const v = obj(b.vault) as unknown as VaultRow
    db.tx(() => {
      db.run(
        'INSERT INTO vault (id, created_at, kdf, salt, password_hash, recovery_hash, password_keys, recovery_keys, terms, terms_at, browser_key, browser_off) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        num(v.created_at), kdfOf(parsed(v.kdf)), text(v.salt), text(v.password_hash), text(v.recovery_hash),
        JSON.stringify(wrapped(parsed(v.password_keys), true)), JSON.stringify(wrapped(parsed(v.recovery_keys), true)),
        v.terms ? termsOf(v.terms) : null, v.terms ? num(v.terms_at) : null, isBox(v.browser_key) ? v.browser_key : null, isAuth(v.browser_off) ? v.browser_off : null,
      )
      for (const raw of b.tokens as unknown[]) {
        const t = obj(raw) as unknown as TokenRow
        const scopes = scopesOf(parsed(t.scopes))
        if (!isId(t.id) || !/^[0-9a-f]{64}$/.test(text(t.auth_hash))) throw broken()
        // Off until the owner says otherwise: some of them may have been revoked after the backup was made.
        db.run(
          'INSERT INTO tokens (id, name, scopes, auth_hash, keys, created_at, last_used_at, expires_at, paused) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          t.id, text(t.name).slice(0, 80), JSON.stringify(scopes), t.auth_hash, keysFor(scopes, parsed(t.keys)), num(t.created_at), t.last_used_at === null ? null : num(t.last_used_at),
          t.expires_at === null ? null : num(t.expires_at), 1,
        )
      }
      // What was off stays off.
      const was = b.ai === undefined ? undefined : obj(b.ai)
      if (was) setAi(was.on === true, was.until === null ? null : num(was.until))
      audit('You', 'backup.restored')
    })
    return { ok: true }
  }

  const isReply = (x: unknown): x is Reply => typeof x === 'object' && x !== null && 'status' in x && 'headers' in x
  const handle = (req: Req): Promise<Reply> =>
    answer(async () => {
      const out = await api(req)
      return isReply(out) ? out : json(out)
    })

  /** Whether this comes from somebody who is signed in, or from a program with a token of this vault. */
  const knows = (req: Req): boolean => {
    try {
      return !!actorOf(req)
    } catch (e) {
      // A token that is turned off is a token all the same, and its program should say so.
      return e instanceof HttpError && e.status === 403
    }
  }

  return {
    handle, knows, setupCode, tidy,
    initialized: () => !!vault(),
  }
}
