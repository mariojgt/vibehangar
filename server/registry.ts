import { randomBytes } from 'node:crypto'
import type { Status } from '../shared/api.ts'
import { prepareRegistry, type Db } from './db.ts'
import { answer, bad, brake, caller, HttpError, json, readJson, sha, type Reply, type Req } from './http.ts'
import { same, VERSION } from './vault.ts'

/** The list of vaults on a server for many people: who may create one, and which names are taken. It knows nothing about what is in them. */

export type Signups = 'open' | 'invite' | 'closed'
export const SIGNUPS: Signups[] = ['open', 'invite', 'closed']
export interface RegistryOptions {
  signups: Signups
  /** Makes the place where the vault is kept. The name is free again when this fails. */
  make?: (name: string, setupCode: string) => Promise<void> | void
  /** Deletes a vault that nobody set up. False when someone did, and then it stays. */
  drop: (name: string) => Promise<boolean> | boolean
  /** Lets whoever runs the server make invitations from elsewhere, where there is no command line. */
  adminKey?: string
}

const HOUR = 3600000
const DAY = 24 * HOUR
const NAME = /^[a-z0-9](?:[a-z0-9-]{1,28})[a-z0-9]$/
const RESERVED = new Set(['admin', 'api', 'app', 'assets', 'login', 'new', 'root', 'settings', 'setup', 'signup', 'support', 'www'])
export const isName = (name: string) => NAME.test(name)
export const noVault = () => new HttpError(404, 'There is no vault with this name.')

/** `/v/ana/api/status` is `/api/status` in the vault "ana". */
export function inVault(path: string): { name: string; rest: string } | undefined {
  const m = /^\/v\/([^/]+)(\/.*)?$/.exec(path)
  return m ? { name: m[1]!, rest: m[2] ?? '' } : undefined
}

export function createRegistry(db: Db, o: RegistryOptions) {
  prepareRegistry(db)
  const tries = brake(db)

  /** Returns the code for an invitation link. Only its hash is stored. */
  function invite(uses = 1, days = 14): string {
    const code = randomBytes(12).toString('base64url')
    db.run('DELETE FROM invites WHERE expires_at < ? OR uses < 1', Date.now())
    db.run('INSERT INTO invites (hash, uses, expires_at) VALUES (?, ?, ?)', sha(code), uses, Date.now() + days * DAY)
    return code
  }
  const forget = (name: string) => void db.run('DELETE FROM vaults WHERE name = ?', name)

  /** Frees names that were taken but never set up. Returns when to look again, if there are any left. */
  async function tidy(now = Date.now()): Promise<number | undefined> {
    for (const { name } of db.all<{ name: string }>('SELECT name FROM vaults WHERE setup_code IS NOT NULL AND created_at <= ?', now - DAY)) {
      if (await o.drop(name)) forget(name)
      else db.run('UPDATE vaults SET setup_code = NULL WHERE name = ?', name)
    }
    const next = db.get<{ at: number | null }>('SELECT MIN(created_at) AS at FROM vaults WHERE setup_code IS NOT NULL')?.at
    return next ? next + DAY : undefined
  }

  async function create(req: Req) {
    if (o.signups === 'closed') throw new HttpError(403, 'This server does not take new vaults.')
    const body = await readJson(req, 10000)
    const name = typeof body.name === 'string' ? body.name.trim().toLowerCase() : ''
    if (!NAME.test(name) || RESERVED.has(name)) throw bad('Choose a name of 3 to 30 letters, numbers or dashes.')
    const now = Date.now()
    const who = caller(req.ip)
    db.run('DELETE FROM made WHERE at < ?', now - HOUR)
    if (db.get<{ n: number }>('SELECT COUNT(*) AS n FROM made WHERE who = ?', who)!.n >= 5) throw new HttpError(429, 'Too many new vaults from this address. Try again in an hour.')
    const hash = sha(typeof body.invite === 'string' ? body.invite.trim() : '')
    if (o.signups === 'invite') {
      tries.guard(req.ip)
      if (!db.get('SELECT 1 FROM invites WHERE hash = ? AND uses > 0 AND expires_at > ?', hash, now)) {
        tries.failed(req.ip)
        throw new HttpError(403, 'That invitation is not valid. It may have been used or expired.')
      }
    }
    if (db.get('SELECT 1 FROM vaults WHERE name = ?', name)) throw new HttpError(409, 'That name is taken. Choose another one.')
    const setupCode = randomBytes(12).toString('base64url')
    const use = (n: number) => o.signups === 'invite' && db.run('UPDATE invites SET uses = uses - ? WHERE hash = ?', n, hash)
    db.tx(() => {
      db.run('INSERT INTO vaults (name, created_at, setup_code) VALUES (?, ?, ?)', name, now, setupCode)
      db.run('INSERT INTO made (who, at) VALUES (?, ?)', who, now)
      use(1)
    })
    try {
      await o.make?.(name, setupCode)
    } catch (e) {
      forget(name)
      use(-1)
      throw e
    }
    return { path: `/v/${name}/`, setupCode }
  }

  async function admin(req: Req) {
    if (!o.adminKey) throw new HttpError(404, 'Not found.')
    tries.guard(req.ip)
    if (!same(req.header('authorization') ?? '', `Bearer ${o.adminKey}`)) {
      tries.failed(req.ip)
      throw new HttpError(403, 'That admin key is not right.')
    }
    const { uses = 1, days = 14 } = await readJson(req, 10000)
    if (![uses, days].every((n) => Number.isInteger(n) && (n as number) > 0 && (n as number) <= 10000)) throw bad('Use whole numbers above 0.')
    return { code: invite(uses as number, days as number) }
  }

  const handle = (req: Req): Promise<Reply> =>
    answer(async () => {
      const route = `${req.method} ${req.path.slice(4)}`
      if (route === 'GET /health') return json({ ok: true })
      if (route === 'GET /status') return json({ app: 'vibehangar', version: VERSION, initialized: false, hosted: { signups: o.signups } } satisfies Status)
      if (route === 'POST /vaults') return json(await create(req))
      if (route === 'POST /invites') return json(await admin(req))
      throw new HttpError(404, 'Not found.')
    })

  return { handle, invite, forget, tidy }
}
