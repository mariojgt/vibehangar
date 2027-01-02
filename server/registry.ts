import { randomBytes, randomInt } from 'node:crypto'
import type { Status } from '../shared/api.ts'
import { prepareRegistry, type Db } from './db.ts'
import { answer, bad, brake, caller, HttpError, json, readJson, sha, type Reply, type Req } from './http.ts'
import { codeMail, type SendMail } from './mail.ts'
import { same, VERSION } from './vault.ts'

/** The list of vaults on a server for many people: who may create one, and which names are taken. It knows nothing about what is in them. */

export type Signups = 'open' | 'invite' | 'closed'
export const SIGNUPS: Signups[] = ['open', 'invite', 'closed']
export interface RegistryOptions {
  signups: Signups
  /** With open sign-ups, so many new vaults fit in 24 hours, from everybody together. So nobody can fill up the server overnight. */
  newPerDay?: number
  /** Makes the place where the vault is kept. The name is free again when this fails. */
  make?: (name: string, setupCode: string) => Promise<void> | void
  /** Deletes a vault that nobody set up. False when someone did, and then it stays. */
  drop: (name: string) => Promise<boolean> | boolean
  /** Lets whoever runs the server make invitations from elsewhere, where there is no command line. */
  adminKey?: string
  /** With this, people sign up and sign in with their email address. Only the live version has it. Elsewhere a vault has a name that its owner chooses. */
  mail?: SendMail
  /** So many emails may be sent in 24 hours. The mail service stops at some number too, and then nobody could sign in. */
  mailsPerDay?: number
  /** Keeps the server awake until something that nobody waits for is done. */
  later?: (work: Promise<unknown>) => void
}

const HOUR = 3600000
const DAY = 24 * HOUR
const NAME = /^[a-z0-9](?:[a-z0-9-]{1,28})[a-z0-9]$/
const RESERVED = new Set(['admin', 'api', 'app', 'assets', 'login', 'new', 'root', 'settings', 'setup', 'signup', 'support', 'www'])
const EMAIL = /^[^\s@<>"(),:;\\[\]]{1,64}@[a-z0-9](?:[a-z0-9.-]{0,250})\.[a-z0-9-]{2,63}$/
const CODE_MINUTES = 10
const CODE_TRIES = 5
/** Codes for one address from one visitor, in an hour and in a day. */
const [PAIR_HOUR, PAIR_DAY] = [5, 8]
/** Codes that one visitor may ask for in a day, for any address. So nobody can use up the emails of everybody. */
const VISITOR_DAY = 15
/** Codes for one address in a day, whoever asks. Much higher than for one visitor, so a stranger alone cannot keep its owner out. */
const ADDRESS_DAY = 25
/** New accounts and sign-ins each have their own part of the emails of a day. Neither uses up the other, or shows how many of the other there were. */
const FOR_SIGNUPS = 0.4
/** Whoever already got a code today stops here, so that some are left for those who did not. */
const FOR_REPEATS = 0.75
/** These count the emails of everybody, without saying whose they were. */
const [SIGN_INS, SIGN_UPS] = ['*', '*new']
/** The address of an account's vault. Nobody can guess it, so a stolen password alone does not say where to use it. */
const secretName = () => `u-${Array.from(randomBytes(20), (b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b & 31]).join('')}`
export const isName = (name: string) => NAME.test(name)
export const noVault = () => new HttpError(404, 'There is no vault with this name.')

/** `/v/ana/api/status` is `/api/status` in the vault "ana". */
export function inVault(path: string): { name: string; rest: string } | undefined {
  const m = /^\/v\/([^/]+)(\/.*)?$/.exec(path)
  return m ? { name: m[1]!, rest: m[2] ?? '' } : undefined
}

/** What the first page of a server with many vaults needs to know. */
export const frontStatus = (signups: Signups, accounts: boolean): Status => ({ app: 'vibehangar', version: VERSION, initialized: false, hosted: { signups, accounts } })

export function createRegistry(db: Db, o: RegistryOptions) {
  prepareRegistry(db)
  const tries = brake(db)
  const salt = randomBytes(16).toString('hex')

  /** Returns the code for an invitation link. Only its hash is stored. */
  function invite(uses = 1, days = 14): string {
    const code = randomBytes(12).toString('base64url')
    db.run('DELETE FROM invites WHERE expires_at < ? OR uses < 1', Date.now())
    db.run('INSERT INTO invites (hash, uses, expires_at) VALUES (?, ?, ?)', sha(code), uses, Date.now() + days * DAY)
    return code
  }
  /** An account goes away together with its vault, and the address with it. */
  const forget = (name: string) =>
    db.tx(() => {
      db.run('DELETE FROM accounts WHERE vault = ?', name)
      db.run('DELETE FROM vaults WHERE name = ?', name)
    })

  /** Scrambled addresses of visitors and of people who asked for a code. The privacy policy says how long they stay. */
  function forgetVisitors(now = Date.now()): void {
    for (const t of ['attempts', 'made']) db.run(`DELETE FROM ${t} WHERE at < ?`, now - HOUR)
    db.run('DELETE FROM mails WHERE at < ?', now - DAY)
    db.run('DELETE FROM codes WHERE expires_at < ?', now)
  }

  /** Frees names that were taken but never set up. Returns when to look again, if there are any left. */
  async function tidy(now = Date.now()): Promise<number | undefined> {
    forgetVisitors(now)
    for (const { name } of db.all<{ name: string }>('SELECT name FROM vaults WHERE setup_code IS NOT NULL AND created_at <= ?', now - DAY)) {
      if (await o.drop(name)) forget(name)
      else db.run('UPDATE vaults SET setup_code = NULL WHERE name = ?', name)
    }
    const next = db.get<{ at: number | null }>('SELECT MIN(created_at) AS at FROM vaults WHERE setup_code IS NOT NULL')?.at
    return next ? next + DAY : undefined
  }

  /** Returns the hash of an invitation that still works. */
  function checkInvite(req: Req, code: unknown): string {
    const hash = sha(typeof code === 'string' ? code.trim() : '')
    tries.guard(req.ip)
    if (!db.get('SELECT 1 FROM invites WHERE hash = ? AND uses > 0 AND expires_at > ?', hash, Date.now())) {
      tries.failed(req.ip)
      throw new HttpError(403, 'That invitation is not valid. It may have been used or expired.')
    }
    return hash
  }
  function checkPace(req: Req): void {
    const now = Date.now()
    db.run('DELETE FROM made WHERE at < ?', now - HOUR)
    if (db.get<{ n: number }>('SELECT COUNT(*) AS n FROM made WHERE who = ?', caller(req.ip))!.n >= 5) throw new HttpError(429, 'Too many new accounts from this address. Try again in an hour.')
    if (o.signups === 'open' && o.newPerDay && db.get<{ n: number }>('SELECT COUNT(*) AS n FROM vaults WHERE created_at > ?', now - DAY)!.n >= o.newPerDay) throw new HttpError(429, 'There are no more new accounts today. Try again tomorrow.')
  }
  /** Takes the name, uses up the invitation and makes the vault, or none of it. */
  async function place(req: Req, name: string, invited: string | null, email?: string) {
    const setupCode = randomBytes(12).toString('base64url')
    const now = Date.now()
    db.tx(() => {
      db.run('INSERT INTO vaults (name, created_at, setup_code) VALUES (?, ?, ?)', name, now, setupCode)
      if (email) db.run('INSERT INTO accounts (email, vault, created_at) VALUES (?, ?, ?)', email, name, now)
      db.run('INSERT INTO made (who, at) VALUES (?, ?)', caller(req.ip), now)
      if (invited) db.run('UPDATE invites SET uses = uses - 1 WHERE hash = ?', invited)
    })
    try {
      await o.make?.(name, setupCode)
    } catch (e) {
      forget(name)
      if (invited) db.run('UPDATE invites SET uses = uses + 1 WHERE hash = ?', invited)
      throw e
    }
    return { path: `/v/${name}/`, setupCode }
  }
  const full = () => new HttpError(403, 'This server does not take new vaults.')

  async function create(req: Req) {
    if (o.signups === 'closed') throw full()
    if (o.mail) throw new HttpError(403, 'Create an account with your email address instead.')
    const body = await readJson(req, 10000)
    const name = typeof body.name === 'string' ? body.name.trim().toLowerCase() : ''
    if (!NAME.test(name) || RESERVED.has(name)) throw bad('Choose a username of 3 to 30 letters, numbers or dashes.')
    checkPace(req)
    const invited = o.signups === 'invite' ? checkInvite(req, body.invite) : null
    if (db.get('SELECT 1 FROM vaults WHERE name = ?', name)) throw new HttpError(409, 'That username is taken. Choose another one.')
    return place(req, name, invited)
  }

  // ---- accounts. An email address only says where someone's vault is. Opening it still takes the master password.

  const emailOf = (v: unknown): string => {
    const email = typeof v === 'string' ? v.trim().toLowerCase() : ''
    if (email.length > 254 || !EMAIL.test(email)) throw bad('That does not look like an email address.')
    return email
  }

  /** Sends a code. Signing in gives the same answer whether or not there is an account, so nobody can find out who has one. */
  async function sendCode(req: Req) {
    const body = await readJson(req, 10000)
    const email = emailOf(body.email)
    const fresh = body.fresh === true
    if (fresh && o.signups === 'closed') throw full()
    const invited = fresh && o.signups === 'invite' ? checkInvite(req, body.invite) : null
    const now = Date.now()
    forgetVisitors(now)
    // Someone who asks for codes for the address of another person soon reaches their own limit, and that person still gets theirs.
    // One customer of some providers has 65,000 of the networks that count as one elsewhere, so here the larger part counts.
    const [address, visitor] = [sha(email), caller(req.ip, 3)]
    const pair = sha(`${address} ${visitor}`)
    const sent = (by: string, since = now - DAY) => db.get<{ n: number; last: number | null }>('SELECT COUNT(*) AS n, MAX(at) AS last FROM mails WHERE who = ? AND at > ?', by, since)!
    const mine = sent(pair)
    if (sent(pair, now - HOUR).n >= PAIR_HOUR) throw new HttpError(429, 'Too many codes. Try again in an hour.')
    if (mine.n >= PAIR_DAY || sent(visitor).n >= VISITOR_DAY || sent(address).n >= ADDRESS_DAY) throw new HttpError(429, 'Too many codes for today. If you saved the address of your vault, open it there. Otherwise try again tomorrow.')
    if (mine.last && mine.last > now - 30000) throw new HttpError(429, 'A code is on its way. Wait half a minute before you ask for another one.')
    const everyone = fresh ? SIGN_UPS : SIGN_INS
    const room = (o.mailsPerDay ?? 1e9) * (fresh ? FOR_SIGNUPS : 1 - FOR_SIGNUPS) * (!fresh && sent(address).n ? FOR_REPEATS : 1)
    // The end is not at the same number for everybody. Otherwise someone could see whether the code for another address
    // used up the last one. It stays the same for one visitor, and asking again counts, so that trying often says no more.
    const less = parseInt(sha(`${salt} ${visitor} ${Math.floor(now / DAY)}`).slice(0, 8), 16) % Math.ceil(room / 10)
    const used = sent(everyone).n >= room - less
    if (used && fresh) {
      db.run('INSERT INTO mails (who, at) VALUES (?, ?)', visitor, now)
      throw new HttpError(429, 'No more emails can be sent today. Try again tomorrow.')
    }
    for (const by of [pair, address, visitor]) db.run('INSERT INTO mails (who, at) VALUES (?, ?)', by, now)

    // The page that asked keeps this, and has to show it together with the code. So nobody else can use up the tries or replace the code.
    const ticket = randomBytes(16).toString('base64url')
    // Only an address with an account uses up an email. So whoever signs in does not hear that there are none left, and the page says for everybody what to do when no email comes.
    if (!fresh && (used || !db.get('SELECT 1 FROM accounts WHERE email = ?', email))) return { ok: true, ticket }
    const who = sha(`${email} ${ticket}`)
    db.run('INSERT INTO mails (who, at) VALUES (?, ?)', everyone, now)
    const code = String(randomInt(1000000)).padStart(6, '0')
    db.run('INSERT OR REPLACE INTO codes (who, hash, fresh, invite, tries, expires_at) VALUES (?, ?, ?, ?, 0, ?)', who, sha(`${email} ${code}`), fresh ? 1 : 0, invited, now + CODE_MINUTES * 60000)
    const work = o.mail!(codeMail(email, code, CODE_MINUTES)).then(() => true, (e: unknown) => (console.error('An email was not sent:', e), false))
    // Waiting for it here would show that there is an account.
    if (!fresh) o.later?.(work)
    else if (!(await work)) {
      db.run('DELETE FROM codes WHERE who = ?', who)
      // It still counts for the visitor, or they could go on without end.
      for (const by of [pair, everyone]) db.run('DELETE FROM mails WHERE rowid IN (SELECT rowid FROM mails WHERE who = ? AND at = ? LIMIT 1)', by, now)
      throw new HttpError(502, 'The email could not be sent. Try again later.')
    }
    return { ok: true, ticket }
  }

  /** Says where the vault of this address is, and makes one for someone new. */
  async function useCode(req: Req) {
    const body = await readJson(req, 10000)
    const email = emailOf(body.email)
    const who = sha(`${email} ${typeof body.ticket === 'string' ? body.ticket : ''}`)
    tries.guard(req.ip)
    const wrong = () => new HttpError(403, `That code is not right, or it is older than ${CODE_MINUTES} minutes.`)
    const row = db.get<{ hash: string; fresh: number; invite: string | null; tries: number }>('SELECT * FROM codes WHERE who = ? AND expires_at > ?', who, Date.now())
    if (!row || !same(row.hash, sha(`${email} ${typeof body.code === 'string' ? body.code.replace(/\s/g, '') : ''}`))) {
      tries.failed(req.ip)
      // A few tries for each code, from any number of places.
      if (row && row.tries + 1 >= CODE_TRIES) db.run('DELETE FROM codes WHERE who = ?', who)
      else db.run('UPDATE codes SET tries = tries + 1 WHERE who = ?', who)
      throw wrong()
    }
    const has = db.get<{ vault: string; setup_code: string | null }>('SELECT a.vault, v.setup_code FROM accounts a JOIN vaults v ON v.name = a.vault WHERE a.email = ?', email)
    if (!has && !row.fresh) throw wrong()
    if (!has) {
      checkPace(req)
      if (row.invite && !db.get('SELECT 1 FROM invites WHERE hash = ? AND uses > 0 AND expires_at > ?', row.invite, Date.now())) throw new HttpError(403, 'That invitation is not valid. It may have been used or expired.')
    }
    db.run('DELETE FROM codes WHERE who = ?', who)
    tries.passed(req.ip)
    // The setup code is for someone who left before choosing a password. It does nothing in a vault that has one.
    return has ? { path: `/v/${has.vault}/`, setupCode: has.setup_code ?? undefined } : place(req, secretName(), row.invite, email)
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
      if (route === 'GET /status') return json(frontStatus(o.signups, !!o.mail))
      if (req.method === 'POST') forgetVisitors()
      if (route === 'POST /vaults') return json(await create(req))
      if (o.mail && route === 'POST /code') return json(await sendCode(req))
      if (o.mail && route === 'POST /account') return json(await useCode(req))
      if (route === 'POST /invites') return json(await admin(req))
      throw new HttpError(404, 'Not found.')
    })

  return { handle, invite, forget, tidy }
}
