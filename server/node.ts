import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { extname, join, relative, sep } from 'node:path'
import { brotliCompressSync, constants } from 'node:zlib'
import { answer, HSTS, HttpError, SECURITY_HEADERS, tooBig, type Reply, type Req } from './http.ts'

/** The part that only exists on a normal server: Node's requests, and the web app's files on disk. */

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.ico': 'image/x-icon',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json',
}

interface Static {
  body: Buffer
  type: string
  tag: string
  /** Made when a browser first asks for it. */
  small?: Buffer
}
export type Statics = Map<string, Static>
export const tagOf = (body: Buffer): string => `W/"${createHash('sha256').update(body).digest('base64url').slice(0, 22)}"`
const readStatic = (path: string): Static => {
  const body = readFileSync(path)
  return { body, type: MIME[extname(path)] ?? 'application/octet-stream', tag: tagOf(body) }
}
export function loadStatic(dir?: string): Statics {
  const out: Statics = new Map()
  if (!dir || !existsSync(dir)) return out
  for (const f of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!f.isFile()) continue
    const path = join(f.parentPath, f.name)
    out.set('/' + relative(dir, path).split(sep).join('/'), readStatic(path))
  }
  return out
}
export function staticFile(req: Req, path: string, statics: Statics, cliFile?: string): Reply {
  if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Not allowed.')
  if (path === '/cli.mjs' && cliFile && !statics.has(path) && existsSync(cliFile)) statics.set(path, readStatic(cliFile))
  const f = statics.get(path === '/' ? '/index.html' : path)
  if (!f) throw new HttpError(404, statics.size ? 'Not found.' : 'The web app is not built yet. Run: npm run build')
  const headers = { 'Content-Type': f.type, 'Cache-Control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache', ETag: f.tag, Vary: 'Accept-Encoding' }
  if (req.header('if-none-match')?.split(/,\s*/).includes(f.tag)) return { status: 304, headers }
  // Text gets three to four times smaller. Fonts and pictures already are.
  if (/^(text\/|application\/(json|manifest)|image\/svg)/.test(f.type) && /\bbr\b/.test(req.header('accept-encoding') ?? '')) {
    f.small ??= brotliCompressSync(f.body, { params: { [constants.BROTLI_PARAM_QUALITY]: 9, [constants.BROTLI_PARAM_SIZE_HINT]: f.body.length } })
    return { status: 200, headers: { ...headers, 'Content-Encoding': 'br' }, body: f.small }
  }
  return { status: 200, headers, body: f.body }
}

async function readBody(req: IncomingMessage, max: number): Promise<Buffer> {
  if (Number(req.headers['content-length'] ?? 0) > max) throw tooBig(max)
  const chunks: Buffer[] = []
  let size = 0
  for await (const c of req as AsyncIterable<Buffer>) {
    size += c.length
    if (size > max) throw tooBig(max)
    chunks.push(c)
  }
  return Buffer.concat(chunks)
}

export interface Front {
  /** Believe the last address in X-Forwarded-For. */
  trustProxy?: boolean
  /** People reach this server at an https:// address. */
  https?: boolean
}
export function toHandler(run: (req: Req) => Promise<Reply> | Reply, { trustProxy, https }: Front) {
  const always = { ...SECURITY_HEADERS, ...(https && HSTS) }
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const r = await answer(() => {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const fwd = trustProxy ? String(req.headers['x-forwarded-for'] ?? '').split(',').pop()?.trim() : ''
      return run({
        method: req.method ?? 'GET', path: url.pathname, query: url.searchParams, ip: fwd || req.socket.remoteAddress || '?',
        header: (name) => req.headers[name]?.toString(), body: (max) => readBody(req, max),
      })
    })
    // Close after refusing an upload, so the rest of it is not read.
    res.writeHead(r.status, { ...always, ...r.headers, ...(!req.complete && { Connection: 'close' }) })
    if (r.body === undefined || typeof r.body === 'string' || r.body instanceof Uint8Array) return void res.end(r.body)
    for (const part of r.body) if (!res.write(part)) await new Promise<void>((next) => (res.once('drain', next), res.once('close', next)))
    res.end()
  }
}
