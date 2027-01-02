import { HttpError, json, type Reply, type Req } from './http.ts'
import { loadStatic, staticFile, tagOf, toHandler, type Front } from './node.ts'

/**
 * Only the web app, from this copy of the code. The vault stays on another server, such as the live one, and every
 * question for it goes there. So that server never sends the code that sees the master password, and cannot change it.
 */

export interface FrontOptions extends Front {
  /** Address of the other server, or of one vault on it. */
  vault: string
  webDir: string
  cliFile?: string
  /** The address people open this page at, when it is not this computer. */
  publicUrl?: string
}
const MAX = 32 * 1024 * 1024
const PASS_ON = ['authorization', 'content-type', 'user-agent', 'x-client', 'x-setup-code']
const isLocal = (host: string) => /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$|\.localhost$/.test(host)
/** Numbers and names without a dot, such as `nas`. Nobody can have such a name on the internet. */
const isNear = (host: string) => /^(\d+\.\d+\.\d+\.\d+|[\w-]+|\[[\da-f:.]+\])$|\.(localhost|local)$/i.test(host)
/** How long the other server may take, in milliseconds. A large file on a slow line needs more time. */
export const patience = (bytes: number): number => 120000 + Math.ceil(bytes / 100)

/** How long an answer may pause, in milliseconds. */
const QUIET = 60000
async function read(res: Response, more: () => void): Promise<Uint8Array> {
  const parts: Uint8Array[] = []
  for await (const part of res.body ?? []) more(), parts.push(part as Uint8Array)
  return Buffer.concat(parts)
}

export function createFront(o: FrontOptions) {
  const to = URL.parse(o.vault)
  if (!to || !(to.protocol === 'https:' || (to.protocol === 'http:' && isLocal(to.hostname)))) throw new Error('VAULT must be the address of your vault, such as https://vibehangar.com/v/my-vault.')
  const home = to.pathname.replace(/\/+$/, '')
  const statics = loadStatic(o.webDir)
  const page = statics.get('/index.html')
  // The page shows this address in commands for other programs, which must still work when this one is off.
  if (page) {
    page.body = Buffer.from(page.body.toString().replace('<head>', `<head>\n    <meta name="vibehangar-server" content="${to.origin}" />`))
    page.tag = tagOf(page.body)
  }
  const ours = o.publicUrl ? URL.parse(o.publicUrl)?.hostname : undefined

  async function pass(req: Req): Promise<Reply> {
    const headers = Object.fromEntries(PASS_ON.flatMap((h) => (req.header(h) ? [[h, req.header(h)!]] : [])))
    const query = req.query.size ? `?${req.query}` : ''
    const body = /^(GET|HEAD)$/.test(req.method) ? undefined : await req.body(MAX)
    // While an answer arrives there is no limit, as without this program in between. Only when nothing comes any more.
    const stop = new AbortController()
    let timer = setTimeout(() => stop.abort(), patience(body?.length ?? 0))
    try {
      // Following it somewhere else would hand over the sign-in.
      const res = await fetch(`${to!.origin}${req.path}${query}`, { method: req.method, headers, body: body as BodyInit | undefined, redirect: 'manual', signal: stop.signal })
      // Never as a page, whatever the other server calls it.
      const type = /^application\/json\b/.test(res.headers.get('content-type') ?? '') ? 'application/json' : 'application/octet-stream'
      if (res.status < 300 || res.status >= 400) return { status: res.status, headers: { 'Content-Type': type, 'Cache-Control': 'no-store' }, body: await read(res, () => (clearTimeout(timer), (timer = setTimeout(() => stop.abort(), QUIET)))) }
    } catch {
      throw new HttpError(502, `${to!.host} does not answer. Is this computer online?`)
    } finally {
      clearTimeout(timer)
    }
    throw new HttpError(502, `${to!.host} sends requests somewhere else. Check the address in VAULT.`)
  }

  function handle(req: Req): Promise<Reply> | Reply {
    const { path } = req
    if (path === '/api/health') return json({ ok: true })
    // A website can let its own name point to this computer, and would then be allowed to read what this page says and to use it.
    const host = URL.parse(`http://${req.header('host') ?? ''}`)?.hostname ?? ''
    if (!isNear(host) && host !== ours) throw new HttpError(421, 'This page does not go by that name. Open it at localhost, or start it with PUBLIC_URL set to its address.')
    if (home && (path === '/' || path === home)) return { status: 302, headers: { Location: `${home}/` } }
    const inside = home && path.startsWith(`${home}/`) ? path.slice(home.length) : path
    const rest = /^\/v\/[^/]+(\/.*)$/.exec(inside)?.[1] ?? inside
    return rest.startsWith('/api/') ? pass(req) : staticFile(req, rest, statics, o.cliFile)
  }
  return { handler: toHandler(handle, o), at: to.origin + home, home, close: () => {} }
}
