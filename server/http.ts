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

export const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy':
    // Trusted types: the browser refuses to turn any text into code or markup, and nothing in the app may ask for an exception.
    `default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; require-trusted-types-for 'script'; trusted-types 'none'; style-src 'self'; font-src 'self'; img-src 'self' data: blob:; connect-src 'self' ${[...CONNECTOR_HOSTS, ...REGISTRY_HOSTS].join(' ')}; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
}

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

/** Slows down guessing: after five wrong tries from one address, each further one has to wait longer, up to 15 minutes. Kept in the database, so a restart does not start it over. */
export function brake(db: Db) {
  const HOUR = 3600000
  return {
    guard(ip: string): void {
      const f = db.get<{ until: number }>('SELECT until FROM attempts WHERE who = ?', caller(ip))
      if (!f || f.until <= Date.now()) return
      const s = Math.ceil((f.until - Date.now()) / 1000)
      throw new HttpError(429, `Too many attempts. Try again in ${s > 90 ? `${Math.ceil(s / 60)} minutes` : s === 1 ? '1 second' : `${s} seconds`}.`)
    },
    failed(ip: string): void {
      const now = Date.now()
      db.run('DELETE FROM attempts WHERE at < ?', now - HOUR)
      const count = (db.get<{ count: number }>('SELECT count FROM attempts WHERE who = ?', caller(ip))?.count ?? 0) + 1
      db.run('INSERT OR REPLACE INTO attempts (who, count, until, at) VALUES (?, ?, ?, ?)', caller(ip), count, count < 5 ? 0 : now + Math.min(900, 2 ** (count - 5)) * 1000, now)
    },
    passed: (ip: string): void => void db.run('DELETE FROM attempts WHERE who = ? OR at < ?', caller(ip), Date.now() - HOUR),
  }
}
