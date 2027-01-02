import { createHash } from 'node:crypto'
import { CONNECTOR_HOSTS } from '../shared/connectors.ts'
import { REGISTRY_HOSTS } from '../shared/registry.ts'
import type { Db } from './db.ts'

/** Requests and answers without a web server, so one set of code serves Node and Cloudflare. */

const MB = 1024 * 1024
export const MAX_JSON = 20 * MB
/** For what anyone can send without signing in, so a stranger cannot fill the memory. */
export const SMALL = 20000

export interface Req {
  method: string
  /** Starts with a slash, without the query. */
  path: string
  query: URLSearchParams
  ip: string
  header(name: string): string | undefined
  /** Stops reading when there is more than this. */
  body(max: number): Promise<Uint8Array>
}
export interface Reply {
  status: number
  headers: Record<string, string>
  body?: string | Uint8Array | Iterable<Uint8Array>
}

export class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}
export const bad = (msg: string) => new HttpError(400, msg)
export const tooBig = (max: number) => new HttpError(413, `That is larger than the ${Math.round(max / MB)} MB limit.`)

export const obj = (v: unknown): Record<string, unknown> => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw bad('Expected a JSON object.')
  return v as Record<string, unknown>
}
export const sha = (s: string) => createHash('sha256').update(s).digest('hex')

// A form may only go to a program on this computer, which is how `login` gets its token.
// Trusted types: the browser refuses to turn any text into code or markup, and nothing in the app may ask for an exception.
const policy = (hosts: string[]) =>
  `default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; require-trusted-types-for 'script'; trusted-types 'none'; style-src 'self'; font-src 'self'; img-src 'self' data: blob:; connect-src ${["'self'", ...hosts].join(' ')}; manifest-src 'self'; base-uri 'none'; form-action http://127.0.0.1:*; frame-ancestors 'none'`

export const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy': policy([...CONNECTOR_HOSTS, ...REGISTRY_HOSTS]),
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
}

/** For files that are no page, such as a script or a picture. Only a page asks the services, so these name none, and that keeps them short enough for Cloudflare. */
export const FILE_HEADERS: Record<string, string> = { ...SECURITY_HEADERS, 'Content-Security-Policy': policy([]) }

/** Makes browsers refuse to open this address without encryption for a year, whatever a link or a stranger's Wi-Fi says. */
export const HSTS = { 'Strict-Transport-Security': 'max-age=31536000' }

export async function readJson(req: Req, max = MAX_JSON): Promise<Record<string, unknown>> {
  if (!req.header('content-type')?.startsWith('application/json')) throw new HttpError(415, 'Send JSON.')
  const body = await req.body(max)
  try {
    return obj(JSON.parse(new TextDecoder().decode(body)))
  } catch (e) {
    throw e instanceof HttpError ? e : bad('That is not valid JSON.')
  }
}
export const json = (body: unknown, status = 200): Reply => ({ status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(body) })

/** Turns errors into answers. What went wrong inside stays in the server's log. */
export async function answer(run: () => Promise<Reply> | Reply): Promise<Reply> {
  try {
    return await run()
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status)
    console.error('Request failed:', e)
    return json({ error: 'Something went wrong on the server. Check its log.' }, 500)
  }
}

/** Who is asking, as a hash. One IPv6 connection has billions of addresses, so there only the first `parts` of eight count. */
export function caller(ip: string, parts = 4): string {
  if (!ip.includes(':') || ip.includes('.')) return sha(ip)
  const [left = '', right] = ip.split('::')
  const start = left ? left.split(':') : []
  const end = right ? right.split(':') : []
  const all = right === undefined ? start : [...start, ...Array<string>(Math.max(0, 8 - start.length - end.length)).fill('0'), ...end]
  return sha(all.slice(0, parts).map((x) => parseInt(x, 16) || 0).join(':'))
}

/** What a try counts for, and how many wrong ones are free. */
export type Counted = [who: string, free: number]

const HOUR = 3600000
/** After a number of wrong tries, each further one has to wait longer, up to 15 minutes. Kept in the database, so a restart does not start it over. */
export const limiter = (db: Db) => ({
  guard(parts: Counted[]): void {
    const until = Math.max(...parts.map(([who]) => db.get<{ until: number }>('SELECT until FROM attempts WHERE who = ?', who)?.until ?? 0))
    if (until <= Date.now()) return
    const s = Math.ceil((until - Date.now()) / 1000)
    throw new HttpError(429, `Too many attempts. Try again in ${s > 90 ? `${Math.ceil(s / 60)} minutes` : s === 1 ? '1 second' : `${s} seconds`}.`)
  },
  failed(parts: Counted[]): void {
    const now = Date.now()
    db.run('DELETE FROM attempts WHERE at < ?', now - HOUR)
    for (const [who, free] of parts) {
      const count = (db.get<{ count: number }>('SELECT count FROM attempts WHERE who = ?', who)?.count ?? 0) + 1
      db.run('INSERT OR REPLACE INTO attempts (who, count, until, at) VALUES (?, ?, ?, ?)', who, count, count < free ? 0 : now + Math.min(900, 2 ** (count - free)) * 1000, now)
    }
  },
  passed(...who: string[]): void {
    for (const w of who) db.run('DELETE FROM attempts WHERE who = ? OR at < ?', w, Date.now() - HOUR)
  },
})

/**
 * The limit for one network address. One customer of some providers has 65,000 networks that count as an address each.
 * So the larger part counts as well, after many more tries, because others may share it.
 */
export function visitor(ip: string, free = 5, together = 200): Counted[] {
  return [[caller(ip), free], ...(ip.includes(':') && !ip.includes('.') ? [[`${caller(ip, 3)}/48`, together] as Counted] : [])]
}
export function brake(db: Db) {
  const l = limiter(db)
  return { guard: (ip: string) => l.guard(visitor(ip)), failed: (ip: string) => l.failed(visitor(ip)), passed: (ip: string) => l.passed(caller(ip)) }
}
