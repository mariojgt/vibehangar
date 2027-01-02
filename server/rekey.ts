import type { WrappedKeys } from '../shared/crypto.ts'
import type { Db } from './db.ts'
import { bad, HttpError, obj, readJson, sha, type Reply, type Req } from './http.ts'

/**
 * Gives a vault new encryption keys. The browser reads everything, encrypts it again with new keys and sends it back.
 * It waits here, next to the old data, until all of it has arrived. Then one step swaps the two, so a browser that
 * closes halfway changes nothing. Old keys, AI tokens and recovery keys open nothing afterwards.
 */

/** A browser that went away must not keep the vault closed for changes. */
const GIVE_UP = 10 * 60 * 1000
const PAGE = 500
/** Files wait under this name. A real one has only letters and numbers. */
const NEW = 'new/'

interface Row {
  n: number
  id: string
  rev: number
  meta: string
  secret: string | null
}

export interface RekeyTools {
  isBox: (v: unknown) => v is string
  auth: (v: unknown) => string
  wrapped: (v: unknown, needSecret: boolean) => WrappedKeys
  putFile: (id: string, body: Uint8Array) => void
  sendFile: (id: string) => Reply
  audit: (actor: string, action: string) => void
  maxFile: number
}

export function createRekey(db: Db, t: RekeyTools) {
  /** How often this happened since the server started, for requests that began before. */
  let times = 0
  const row = () => db.get<{ session: string; at: number }>('SELECT session, at FROM rekey WHERE id = 1')
  const clear = () =>
    db.tx(() => {
      db.run('DELETE FROM rekey')
      db.run('DELETE FROM rekey_rows')
      db.run(`DELETE FROM blobs WHERE id LIKE '${NEW}%'`)
    })
  /** Whether new keys are on their way, so nothing else may change the vault now. */
  const active = (): boolean => {
    const r = row()
    if (!r) return false
    if (r.at > Date.now() - GIVE_UP) return true
    clear()
    return false
  }
  const count = (sql: string) => db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${sql}`)!.n
  /** Of each kind, what has to be encrypted again. Deleted records are empty, and their last version is in the history. */
  const TABLES = { records: { id: 'id', where: 'deleted = 0', at: 'seq' }, revisions: { id: 'record_id', where: '1', at: 'rowid' } } as const
  const FILES = 'blobs WHERE id IN (SELECT id FROM records)'

  async function handle(route: string, req: Req, session: string): Promise<unknown> {
    if (route === 'POST /rekey/start') {
      clear()
      db.run('INSERT INTO rekey (id, session, at) VALUES (1, ?, ?)', session, Date.now())
      return { rows: count('records WHERE deleted = 0') + count('revisions'), fileIds: db.all<{ id: string }>(`SELECT id FROM ${FILES} ORDER BY id`).map((f) => f.id) }
    }
    if (route === 'POST /rekey/cancel') {
      if (row()?.session === session) clear()
      return { ok: true }
    }
    if (!active() || row()!.session !== session) throw new HttpError(409, 'This took too long or was started somewhere else. Nothing was changed. Start again.')
    db.run('UPDATE rekey SET at = ?', Date.now())

    const part = /^(GET|POST) \/rekey\/(records|revisions)$/.exec(route)
    if (part) {
      const kind = part[2] as keyof typeof TABLES
      const { id, where, at } = TABLES[kind]
      if (part[1] === 'GET') {
        const rows = db.all<Row>(`SELECT ${at} AS n, ${id} AS id, rev, meta, secret FROM ${kind} WHERE ${where} AND ${at} > ? ORDER BY ${at} LIMIT ${PAGE}`, Number(req.query.get('after')) || 0)
        // One long note after the other would be too much for one answer.
        let size = 0
        const end = rows.findIndex((r) => (size += r.meta.length + (r.secret?.length ?? 0)) > 4e6)
        return end < 0 ? rows : rows.slice(0, Math.max(1, end))
      }
      const { rows } = await readJson(req)
      if (!Array.isArray(rows) || rows.length > PAGE) throw bad('Invalid part.')
      const stored: unknown[] = []
      db.tx(() => {
        for (const raw of rows as unknown[]) {
          const r = obj(raw)
          if (typeof r.id !== 'string' || !Number.isInteger(r.rev) || !t.isBox(r.meta) || !(r.secret === null || t.isBox(r.secret))) throw bad('Invalid part.')
          const old = db.get<{ meta: string; secret: string | null }>(`SELECT meta, secret FROM ${kind} WHERE ${id} = ? AND rev = ? AND ${where}`, r.id, r.rev as number)
          // The same text with another key is as long, give or take a fingerprint and the name of the old key. What was known
          // about earlier values stays behind, and that can be a lot.
          if (!old || (old.secret === null) !== (r.secret === null) || r.secret?.length !== old.secret?.length || r.meta.length - old.meta.length > 100) throw bad('This part does not belong to this vault.')
          db.run('INSERT OR REPLACE INTO rekey_rows (kind, id, rev, meta, secret) VALUES (?, ?, ?, ?, ?)', kind, r.id, r.rev as number, r.meta, r.secret)
          const now = db.get<Row>('SELECT id, rev, meta, secret FROM rekey_rows WHERE kind = ? AND id = ? AND rev = ?', kind, r.id, r.rev as number)!
          stored.push([now.id, now.rev, now.meta, now.secret])
        }
      })
      // Read back from the database, so the browser can tell that every letter arrived.
      return { sha: sha(JSON.stringify(stored)) }
    }

    const file = /^(GET|PUT) \/rekey\/files\/([a-z0-9]{1,40})$/.exec(route)
    if (file) {
      const id = file[2]!
      if (file[1] === 'GET') return t.sendFile(id)
      const size = (x: string) => db.get<{ n: number | null }>('SELECT (SELECT LENGTH(data) FROM blobs WHERE id = ?) + (SELECT COALESCE(SUM(LENGTH(data)), 0) FROM blob_parts WHERE id = ?) AS n', x, x)!.n
      const body = await req.body(t.maxFile)
      if (body.length !== size(id)) throw bad('This file does not belong to this vault.')
      t.putFile(NEW + id, body)
      if (size(NEW + id) !== body.length) throw new Error('The file was not stored completely.')
      return { ok: true }
    }

    if (route === 'POST /rekey/finish') {
      const b = await readJson(req)
      const keys = { password: JSON.stringify(t.wrapped(b.passwordKeys, true)), recovery: JSON.stringify(t.wrapped(b.recoveryKeys, true)), auth: sha(t.auth(b.recoveryAuth)) }
      // Sealed with the new keys too, or no browser could ever get it out again.
      const browser = b.browserKey === undefined ? null : b.browserKey
      if (browser !== null && !t.isBox(browser)) throw new HttpError(400, 'Invalid browser key.')
      if (!browser !== !db.get<{ k: string | null }>('SELECT browser_key AS k FROM vault')?.k) throw new HttpError(409, 'The protection of your password changed in the meantime. Nothing was changed. Start again.')
      db.tx(() => {
        // Anything that is missing now would be lost, so every single piece must be here.
        const all = (kind: keyof typeof TABLES) =>
          count(`${kind} WHERE ${TABLES[kind].where}`) === count(`${kind} o JOIN rekey_rows n ON n.kind = '${kind}' AND n.id = o.${TABLES[kind].id} AND n.rev = o.rev WHERE ${TABLES[kind].where}`)
        const files = count(FILES) === count(`blobs o JOIN blobs n ON n.id = '${NEW}' || o.id WHERE o.id IN (SELECT id FROM records)`)
        if (!active() || !all('records') || !all('revisions') || !files) throw new HttpError(409, 'Not everything arrived. Nothing was changed. Start again.')
        for (const kind of ['records', 'revisions'] as const) {
          const from = (column: string) => `(SELECT ${column} FROM rekey_rows n WHERE n.kind = '${kind}' AND n.id = ${kind}.${TABLES[kind].id} AND n.rev = ${kind}.rev)`
          db.run(`UPDATE ${kind} SET meta = ${from('meta')}, secret = ${from('secret')} WHERE ${TABLES[kind].where}`)
        }
        db.run(`DELETE FROM blobs WHERE id NOT LIKE '${NEW}%'`)
        for (const table of ['blobs', 'blob_parts']) db.run(`UPDATE ${table} SET id = SUBSTR(id, ${NEW.length + 1})`)
        db.run('UPDATE vault SET password_keys = ?, recovery_hash = ?, recovery_keys = ?, browser_key = ?', keys.password, keys.auth, keys.recovery, browser)
        // Their copies of the old keys are of no use any more.
        db.run('DELETE FROM tokens')
        db.run('DELETE FROM passkeys')
        // Browsers that were not asked for a code any more.
        db.run('DELETE FROM trusted')
        db.run('DELETE FROM sessions WHERE id <> ?', session)
        db.run('DELETE FROM rekey')
        db.run('DELETE FROM rekey_rows')
        t.audit('You', 'keys.changed')
        times++
      })
      db.scrub()
      return { ok: true }
    }
    throw new HttpError(404, 'Not found.')
  }
  return { active, handle, done: () => times }
}
