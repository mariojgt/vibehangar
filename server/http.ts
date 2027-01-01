import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { extname, join, relative, sep } from 'node:path'
import { CONNECTOR_HOSTS } from '../shared/connectors.ts'

/** What a server for one vault and a server for many have in common. */

const MB = 1024 * 1024
export const MAX_JSON = 20 * MB

export class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}
export const bad = (msg: string) => new HttpError(400, msg)

export const obj = (v: unknown): Record<string, unknown> => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw bad('Expected a JSON object.')
  return v as Record<string, unknown>
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.ico': 'image/x-icon',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json',
}
const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy':
    `default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; connect-src 'self' ${CONNECTOR_HOSTS.join(' ')}; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
}

export async function readBody(req: IncomingMessage, max: number): Promise<Buffer> {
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
export async function readJson(req: IncomingMessage, max = MAX_JSON): Promise<Record<string, unknown>> {
  if (!req.headers['content-type']?.startsWith('application/json')) throw new HttpError(415, 'Send JSON.')
  const body = await readBody(req, max)
  try {
    return obj(JSON.parse(body.toString('utf8')))
  } catch (e) {
    throw e instanceof HttpError ? e : bad('That is not valid JSON.')
  }
}

/** Slows down guessing: after five wrong tries from one address, each further one has to wait longer. */
export function brake() {
  const failures = new Map<string, { count: number; until: number }>()
  return {
    guard(ip: string): void {
      const f = failures.get(ip)
      if (f && f.until > Date.now()) throw new HttpError(429, `Too many attempts. Try again in ${Math.ceil((f.until - Date.now()) / 1000)} seconds.`)
    },
    failed(ip: string): void {
      if (failures.size > 10000) failures.clear()
      const count = (failures.get(ip)?.count ?? 0) + 1
      failures.set(ip, { count, until: count < 5 ? 0 : Date.now() + Math.min(60, 2 ** (count - 5)) * 1000 })
    },
    passed: (ip: string): void => void failures.delete(ip),
  }
}
export function clientIp(req: IncomingMessage, trustProxy?: boolean): string {
  const fwd = trustProxy ? String(req.headers['x-forwarded-for'] ?? '').split(',').pop()?.trim() : ''
  return fwd || req.socket.remoteAddress || '?'
}

export type Statics = Map<string, { body: Buffer; type: string }>
export function loadStatic(dir?: string): Statics {
  const out: Statics = new Map()
  if (!dir || !existsSync(dir)) return out
  for (const name of readdirSync(dir, { recursive: true }) as string[]) {
    const path = join(dir, name)
    if (!statSync(path).isFile()) continue
    out.set('/' + relative(dir, path).split(sep).join('/'), { body: readFileSync(path), type: MIME[extname(path)] ?? 'application/octet-stream' })
  }
  return out
}

export function sendStatic(req: IncomingMessage, res: ServerResponse, path: string, statics: Statics, cliFile?: string): void {
  if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Not allowed.')
  if (path === '/cli.mjs' && cliFile && existsSync(cliFile)) {
    res.writeHead(200, { 'Content-Type': MIME['.mjs'], 'Cache-Control': 'no-cache' })
    res.end(readFileSync(cliFile))
    return
  }
  const f = statics.get(path === '/' ? '/index.html' : path)
  if (!f) throw new HttpError(404, statics.size ? 'Not found.' : 'The web app is not built yet. Run: npm run build')
  res.writeHead(200, { 'Content-Type': f.type, 'Cache-Control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' })
  res.end(f.body)
}
export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(body))
}

/** Adds the security headers and turns errors into answers. */
export const answer = (run: (req: IncomingMessage, res: ServerResponse) => Promise<void>) => async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v)
  try {
    await run(req, res)
  } catch (e) {
    const known = e instanceof HttpError
    if (!known) console.error('Request failed:', e)
    if (res.headersSent) return void res.destroy()
    // Close after refusing an upload, so the rest of it is not read.
    if (!req.complete) res.setHeader('Connection', 'close')
    sendJson(res, known ? e.status : 500, { error: known ? e.message : 'Something went wrong on the server. Check its log.' })
  }
}
