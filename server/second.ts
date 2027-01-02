import { createHmac } from 'node:crypto'
import type { SecondStep } from '../shared/api.ts'
import { CODE_SECONDS, secretBytes } from '../shared/second.ts'
import type { Db } from './db.ts'
import { bad, HttpError, readJson, sha, SMALL, type Req } from './http.ts'

/**
 * The optional second step for the master password: a code from an app on the owner's phone (RFC 6238). With it, a
 * password that somebody else found does not get them the encrypted data. A browser that gave a code once is not asked
 * again for a month: it makes up a long random value, and shows that the next time. Passkeys need a device already, and the recovery key is the way in when the phone is gone.
 */

const DAY = 86400000
const TRUST = 30 * DAY
/** So that the newest browsers stay known, however often somebody signs in. */
const MAX_TRUSTED = 50

interface Row {
  secret: string
  /** The last time step a code was used for. Each works once. */
  last: number
  at: number
  /** Wrong codes since the last right one. They count for the vault and not for an address: whoever gets that far knows the password. */
  wrong: number
  /** Until then no code is looked at. */
  until: number
}

/** The code for one time step. */
export function codeAt(secret: string, step: number): string {
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(step))
  const mac = createHmac('sha1', secretBytes(secret)!).update(counter).digest()
  const n = mac.readUInt32BE(mac[19]! & 15) & 0x7fffffff
  return String(n % 1_000_000).padStart(6, '0')
}
const isDevice = (x: unknown): x is string => typeof x === 'string' && /^[0-9a-f]{64}$/.test(x)
const now = () => Math.floor(Date.now() / 1000 / CODE_SECONDS)

/** The time step this code is for. Clocks may be half a minute apart. */
function stepOf(secret: string, code: unknown, after = 0): number | undefined {
  const digits = typeof code === 'string' ? code.replace(/\s/g, '') : ''
  if (!/^\d{6}$/.test(digits)) return undefined
  let found: number | undefined
  // All three are always compared, so the time it takes says nothing.
  for (const step of [now() - 1, now(), now() + 1]) if (sha(codeAt(secret, step)) === sha(digits) && step > after) found = step
  return found
}

export function createSecond(db: Db, t: { audit: (actor: string, action: string) => void; prove: (ip: string, proof: unknown, message: string) => void }) {
  const row = () => db.get<Row>('SELECT * FROM second WHERE id = 1')
  /** From now on this browser is known. One that sends nothing useful is asked again. */
  const trust = (device: unknown): void => {
    if (!isDevice(device)) return
    db.run('DELETE FROM trusted WHERE expires < ? OR hash NOT IN (SELECT hash FROM trusted ORDER BY expires DESC LIMIT ?)', Date.now(), MAX_TRUSTED - 1)
    db.run('INSERT OR REPLACE INTO trusted (hash, expires) VALUES (?, ?)', sha(device), Date.now() + TRUST)
  }
  /** Every browser has to give a code again, except for the one that asks, if it was known. */
  const forget = (but?: unknown) => void db.run('DELETE FROM trusted WHERE hash <> ?', isDevice(but) ? sha(but) : '')
  const off = (): boolean => (forget(), db.run('DELETE FROM second') > 0)

  /** Before the password is looked at, so the answer does not say whether it was right. True when a code is needed and there is one. */
  function needsCode(b: Record<string, unknown>): boolean {
    if (!row()) return false
    if (isDevice(b.device) && db.get('SELECT 1 FROM trusted WHERE hash = ? AND expires > ?', sha(b.device), Date.now())) return false
    if (typeof b.code !== 'string' || !b.code.trim()) throw new HttpError(428, 'Enter the code from your authenticator app too.')
    return true
  }
  /**
   * After the password was right. Nothing outside may tell a wrong code from a wrong password, or a code that came too
   * soon: each of them would say that the password is right.
   */
  function codeIsRight(code: unknown, device: unknown): boolean {
    const r = row()!
    if (r.until > Date.now()) return false
    const step = stepOf(r.secret, code, r.last)
    if (step === undefined) {
      // Four tries are free. Then each one takes twice as long, up to 15 minutes, until a code is right.
      db.run('UPDATE second SET wrong = wrong + 1, until = ?', r.wrong < 4 ? 0 : Date.now() + Math.min(900, 2 ** (r.wrong - 4)) * 1000)
      return false
    }
    db.run('UPDATE second SET last = ?, wrong = 0, until = 0', step)
    trust(device)
    return true
  }

  async function handle(route: string, req: Req): Promise<unknown> {
    if (route === 'GET /second') {
      const r = row()
      return { on: !!r, since: r?.at ?? null, devices: db.get<{ n: number }>('SELECT COUNT(*) AS n FROM trusted WHERE expires > ?', Date.now())!.n } satisfies SecondStep
    }
    if (route === 'POST /second') {
      const b = await readJson(req, SMALL)
      t.prove(req.ip, b.currentAuth, 'The password is not right.')
      if (row()) throw new HttpError(409, 'This is already turned on. Turn it off first to use another phone.')
      if (!secretBytes(b.secret)) throw bad('Invalid secret.')
      const step = stepOf(b.secret as string, b.code)
      if (step === undefined) throw bad('That code is not right. Check that the time on your phone is correct, and enter the newest code.')
      db.run('INSERT INTO second (id, secret, last, at) VALUES (1, ?, ?, ?)', b.secret as string, step, Date.now())
      trust(b.device)
      t.audit('You', 'second.on')
      return { ok: true }
    }
    if (route === 'POST /second/off') {
      t.prove(req.ip, (await readJson(req, SMALL)).currentAuth, 'The password is not right.')
      if (off()) t.audit('You', 'second.off')
      return { ok: true }
    }
    return undefined
  }
  return { on: () => !!row(), needsCode, codeIsRight, forget, off, handle }
}
