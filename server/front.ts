import { HttpError, json, type Reply, type Req } from './http.ts'
import { loadStatic, staticFile, toHandler, type Front } from './node.ts'

/**
 * Only the web app, from this copy of the code. The vault stays on another server, such as the live one, and every
 * question for it goes there. So that server never sends the code that sees the master password, and cannot change it.
 */

export interface FrontOptions extends Front {
  /** Address of the other server, or of one vault on it. */
  vault: string
  webDir: string
  cliFile?: string
}
const MAX = 32 * 1024 * 1024
const PASS_ON = ['authorization', 'content-type', 'user-agent', 'x-client', 'x-setup-code']
const isLocal = (host: string) => /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$|\.localhost$/.test(host)

export function createFront(o: FrontOptions) {
  const to = URL.parse(o.vault)
  if (!to || !(to.protocol === 'https:' || (to.protocol === 'http:' && isLocal(to.hostname)))) throw new Error('VAULT must be the address of your vault, such as https://vibehangar.com/v/my-vault.')
  const home = to.pathname.replace(/\/+$/, '')
  const statics = loadStatic(o.webDir)
  const page = statics.get('/index.html')
  // The page shows this address in commands for other programs, which must still work when this one is off.
  if (page) page.body = Buffer.from(page.body.toString().replace('<head>', `<head>\n    <meta name="vibehangar-server" content="${to.origin}" />`))

  async function pass(req: Req): Promise<Reply> {
    const headers = Object.fromEntries(PASS_ON.flatMap((h) => (req.header(h) ? [[h, req.header(h)!]] : [])))
    const query = req.query.size ? `?${req.query}` : ''
    const body = /^(GET|HEAD)$/.test(req.method) ? undefined : await req.body(MAX)
    let res: Response
    try {
      // Following it somewhere else would hand over the sign-in.
      res = await fetch(`${to!.origin}${req.path}${query}`, { method: req.method, headers, body: body as BodyInit | undefined, redirect: 'manual', signal: AbortSignal.timeout(120000) })
      // Never as a page, whatever the other server calls it.
      const type = /^application\/json\b/.test(res.headers.get('content-type') ?? '') ? 'application/json' : 'application/octet-stream'
      if (res.status < 300 || res.status >= 400) return { status: res.status, headers: { 'Content-Type': type, 'Cache-Control': 'no-store' }, body: new Uint8Array(await res.arrayBuffer()) }
    } catch {
      throw new HttpError(502, `${to!.host} does not answer. Is this computer online?`)
    }
    throw new HttpError(502, `${to!.host} sends requests somewhere else. Check the address in VAULT.`)
  }

  function handle(req: Req): Promise<Reply> | Reply {
    const { path } = req
    if (path === '/api/health') return json({ ok: true })
    if (home && (path === '/' || path === home)) return { status: 302, headers: { Location: `${home}/` } }
    const inside = home && path.startsWith(`${home}/`) ? path.slice(home.length) : path
    const rest = /^\/v\/[^/]+(\/.*)$/.exec(inside)?.[1] ?? inside
    return rest.startsWith('/api/') ? pass(req) : staticFile(req, rest, statics, o.cliFile)
  }
  return { handler: toHandler(handle, o), at: to.origin + home, home, close: () => {} }
}
