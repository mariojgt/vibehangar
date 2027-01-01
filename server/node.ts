import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { extname, join, relative, sep } from 'node:path'
import { answer, HSTS, HttpError, SECURITY_HEADERS, tooBig, type Reply, type Req } from './http.ts'

/** The part that only exists on a normal server: Node's requests, and the web app's files on disk. */

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.ico': 'image/x-icon',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json',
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
export function staticFile(req: Req, path: string, statics: Statics, cliFile?: string): Reply {
  if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Not allowed.')
  if (path === '/cli.mjs' && cliFile && existsSync(cliFile)) return { status: 200, headers: { 'Content-Type': MIME['.mjs']!, 'Cache-Control': 'no-cache' }, body: readFileSync(cliFile) }
  const f = statics.get(path === '/' ? '/index.html' : path)
  if (!f) throw new HttpError(404, statics.size ? 'Not found.' : 'The web app is not built yet. Run: npm run build')
  return { status: 200, headers: { 'Content-Type': f.type, 'Cache-Control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' }, body: f.body }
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
