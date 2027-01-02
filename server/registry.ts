import { createHmac, randomBytes, randomInt } from 'node:crypto'
import type { Status } from '../shared/api.ts'
import { DEFAULT_KDF } from '../shared/crypto.ts'
import { prepareRegistry, type Db } from './db.ts'
import { answer, bad, brake, caller, HttpError, json, limiter, readJson, sha, SMALL, visitor, type Counted, type Reply, type Req } from './http.ts'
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
  /** Asks a vault something for a visitor, as if they had its address. */
  ask?: (name: string, req: Req) => Promise<Reply> | Reply
  /** Lets whoever runs the server make invitations from elsewhere, where there is no command line. */
  adminKey?: string
  /** With this, people sign up with their email address. Without it they choose a username. */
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
/** 100 random bits. Nobody can guess the address of a vault, or find out whose it is from it. */
const random = (kind: 'u' | 'k') => `${kind}-${Array.from(randomBytes(20), (b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b & 31]).join('')}`
/** Under which the vault is kept as well. */
const isOwnAddress = (name: string) => /^u-[a-z0-9]{20}$/.test(name)
/** Of a vault that is kept under a username. The list knows which. */
export const isNewAddress = (name: string) => /^k-[a-z0-9]{20}$/.test(name)
/** The address from before, which is the username. It only answers somebody who is signed in already, such as an AI tool with its token. To everybody else there is nothing. */
export const isOldAddress = (name: string) => !isOwnAddress(name) && !isNewAddress(name)
export const isName = (name: string) => NAME.test(name)
export const noVault = () => new HttpError(404, 'There is no vault at this address.')
/** Wrong passwords for one username, whoever tries: from one visitor, and from everywhere. Then from one visitor, for any username. */
const [PAIR_TRIES, LOGIN_TRIES, VISITOR_TRIES] = [5, 30, 30]
/** So many usernames that are taken may one visitor try in an hour. */
const TAKEN_TRIES = 20

/** `/v/ana/api/status` is `/api/status` in the vault "ana". */
export function inVault(path: string): { name: string; rest: string } | undefined {
  const m = /^\/v\/([^/]+)(\/.*)?$/.exec(path)
  return m ? { name: m[1]!, rest: m[2] ?? '' } : undefined
}

/** The same for a wrong username, password, recovery key, passkey or code, so that it tells a stranger nothing. */
export const WRONG_LOGIN = 'This does not match. Check the username and the password. If you use a code from your phone, enter it as well.'

/** What the first page of a server with many vaults needs to know. */
export const frontStatus = (signups: Signups, accounts: boolean): Status => ({ app: 'vibehangar', version: VERSION, initialized: false, hosted: { signups, accounts } })

export function createRegistry(db: Db, o: RegistryOptions) {
  prepareRegistry(db)
  const tries = brake(db)
  const limit = limiter(db)
  if (!db.get('SELECT 1 FROM decoy'))
    db.tx(() => {
      db.run('INSERT INTO decoy (id, value) VALUES (1, ?)', randomBytes(32).toString('base64url'))
      // Until now the address of a vault was the username of its owner. Nothing in the vault changes.
      for (const { name, created_at } of db.all<{ name: string; created_at: number }>('SELECT name, created_at FROM vaults WHERE name NOT IN (SELECT vault FROM accounts)')) {
        db.run('INSERT INTO accounts (email, vault, created_at) VALUES (?, ?, ?)', name, name, created_at)
        db.run('INSERT INTO addresses (address, vault) VALUES (?, ?)', random('k'), name)
      }
    })
  const decoy = db.get<{ value: string }>('SELECT value FROM decoy')!.value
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
      for (const t of ['accounts', 'addresses']) db.run(`DELETE FROM ${t} WHERE vault = ?`, name)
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
  async function place(req: Req, login: string, invited: string | null) {
    const name = random('u')
    const setupCode = randomBytes(12).toString('base64url')
    const now = Date.now()
    db.tx(() => {
      db.run('INSERT INTO vaults (name, created_at, setup_code) VALUES (?, ?, ?)', name, now, setupCode)
      db.run('INSERT INTO accounts (email, vault, created_at) VALUES (?, ?, ?)', login, name, now)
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
    // Signing up cannot hide that a username is taken. But nobody can go through a long list of them.
    const probes = sha(`taken ${caller(req.ip, 3)}`)
    const taken = () => db.get<{ n: number }>('SELECT COUNT(*) AS n FROM made WHERE who = ?', probes)!.n
    if (taken() >= TAKEN_TRIES) throw new HttpError(429, 'Too many tries. Try again in an hour.')
    if (db.get('SELECT 1 FROM accounts WHERE email = ?', name)) {
      db.run('INSERT INTO made (who, at) VALUES (?, ?)', probes, Date.now())
      throw new HttpError(409, 'That username is taken. Choose another one.')
    }
    return place(req, name, invited)
  }

  // ---- signing in with a username. The answers never say whether there is such an account, and only the right password gets the address of the vault.

  const loginOf = (v: unknown): string => (typeof v === 'string' ? v.trim().toLowerCase().slice(0, 254) : '')
  // An account with an email address needs the code from the email, so for those there is nothing here.
  const vaultOf = (login: string) =>
    login.includes('@') ? undefined : db.get<{ name: string; address: string | null }>('SELECT v.name, d.address FROM accounts a JOIN vaults v ON v.name = a.vault LEFT JOIN addresses d ON d.vault = a.vault WHERE a.email = ?', login)
  /** Where the vault with this address is kept. */
  const find = (address: string) => db.get<{ vault: string }>('SELECT vault FROM addresses WHERE address = ?', address)?.vault

  async function inside(name: string, req: Req, method: string, path: string, body = ''): Promise<{ status: number; body: Record<string, unknown> }> {
    const r = await o.ask!(name, { ...req, method, path, body: () => Promise.resolve(new TextEncoder().encode(body)) })
    // A fault of ours is not a wrong password.
    if (r.status >= 500) throw new HttpError(502, 'The server could not answer. Try again in a moment.')
    return { status: r.status, body: JSON.parse(String(r.body)) as Record<string, unknown> }
  }

  /** What the browser needs to turn the password into the value it signs in with. Made up, but always the same, when there is no such account. */
  async function saltOf(req: Req) {
    const login = loginOf((await readJson(req, SMALL)).login)
    const at = vaultOf(login)
    const s = at && (await inside(at.name, req, 'GET', '/api/status')).body
    const madeUp = (what: string) => createHmac('sha256', decoy).update(what).digest()
    // Few accounts have this, so all others get one as well.
    const browserOff = s?.browserOff ?? madeUp(`off ${login}`).toString('base64url')
    return s?.initialized ? { kdf: s.kdf, salt: s.salt, browserOff } : { kdf: DEFAULT_KDF, salt: madeUp(login).subarray(0, 16).toString('base64url'), browserOff }
  }

  async function signIn(req: Req) {
    const body = await readJson(req, SMALL)
    const login = loginOf(body.login)
    const pair = sha(`login ${login} ${caller(req.ip)}`)
    const everybody = sha(`login ${login}`)
    const from = visitor(req.ip, VISITOR_TRIES).map(([who, free]): Counted => [`login ${who}`, free])
    const counted: Counted[] = [[pair, PAIR_TRIES], [everybody, LOGIN_TRIES], ...from]
    limit.guard(counted)
    const at = vaultOf(login)
    const r = at && (await inside(at.name, req, 'POST', '/api/login', JSON.stringify({ ...body, login: undefined })))
    // The vault has its own count, for whoever has its address.
    if (r?.status === 429) throw new HttpError(429, String(r.body.error))
    if (r?.status !== 200) {
      limit.failed(counted)
      throw new HttpError(401, WRONG_LOGIN)
    }
    // Not what this visitor got wrong for other usernames: one account of their own must not buy them more tries.
    limit.passed(pair, everybody)
    return { ...r.body, path: `/v/${at!.address ?? at!.name}/` }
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
    return has ? { path: `/v/${has.vault}/`, setupCode: has.setup_code ?? undefined } : place(req, email, row.invite)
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
      if (o.ask && route === 'POST /salt') return json(await saltOf(req))
      if (o.ask && route === 'POST /login') return json(await signIn(req))
      if (o.mail && route === 'POST /code') return json(await sendCode(req))
      if (o.mail && route === 'POST /account') return json(await useCode(req))
      if (route === 'POST /invites') return json(await admin(req))
      throw new HttpError(404, 'Not found.')
    })

  return { handle, invite, forget, tidy, find }
}
