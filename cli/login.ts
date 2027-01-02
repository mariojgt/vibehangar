import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { hostname } from 'node:os'
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { Api, ApiError } from '../shared/api.ts'
import { ask, askingHash, checkCode, type Handed } from '../shared/handoff.ts'
import { Vault } from '../shared/vault.ts'
import { lastAddress, type Config } from './config.ts'

/** Where somebody without a server of their own has the vault. */
const LIVE = 'https://vibehangar.com'
export const MINUTES = 10
const isLocal = (host: string) => ['localhost', '127.0.0.1', '[::1]'].includes(host)

/** The address as the rest of the program needs it, whether typed or copied from the browser. */
export function tidy(said: string, allowHttp = false): string {
  if (/^(vhgr|apptrk)_/.test(said)) throw new Error('That is a token. The address comes first, and the token is asked for after it, without showing it.')
  const full = /^https?:\/\//i.test(said) ? said : `${/^(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(said) ? 'http' : 'https'}://${said}`
  if (!said || !URL.canParse(full)) throw new Error('That is not an address. It looks like https://vibehangar.com/v/..., and Connect AI in the web app shows yours.')
  const { protocol, hostname: host, origin, pathname } = new URL(full)
  if (protocol !== 'https:' && !isLocal(host) && !allowHttp)
    throw new Error('This address is not HTTPS, so others on the network could read your sign-in. Use the https:// address, or add --allow-http if the connection is protected another way, such as a VPN.')
  // Copied from the browser, it can have the name of a page at the end.
  const vault = /^\/v\/[^/]+/.exec(pathname)?.[0]
  let path = vault ?? (pathname === '/login' ? '' : pathname)
  while (path.endsWith('/')) path = path.slice(0, -1)
  return origin + path
}

/** What a server says about itself. Nothing when it answers in another way, which the sign-in then explains. */
const statusOf = (url: string) =>
  new Api(url).json<{ hosted?: unknown; version?: string }>('GET', '/status').catch((e: unknown) => {
    if (e instanceof ApiError && !e.status) throw e
    return null
  })

// ------------------------------------------------------------------ with a token

/** The address of one vault, for a token. What is wrong with it is said before anybody looks for the token. */
export async function vaultAddress(given: string | undefined, allowHttp?: boolean): Promise<string> {
  let said = given ?? lastAddress()
  const where = 'Connect AI in the web app shows it, in the command to sign in'
  if (!said) {
    if (!process.stdin.isTTY) throw new Error(`Say the address of your vault. ${where}.`)
    console.log(`What is the address of your vault? ${where}.`)
    const rl = createInterface({ input: process.stdin, output: process.stdout })
    said = (await rl.question('Address: ')).trim()
    rl.close()
  }
  const url = tidy(said, allowHttp)
  if ((await statusOf(url))?.hosted && !/\/v\/[^/]+$/.test(new URL(url).pathname))
    throw new Error(`${url} is the site that all vaults share. With a token, use the address of your own vault, like ${new URL(url).origin}/v/... ${where}.`)
  return url
}

export async function askToken(): Promise<string> {
  if (!process.stdin.isTTY) return readFileSync(0, 'utf8').trim()
  process.stdout.write('Token (hidden): ')
  const rl = createInterface({ input: process.stdin, output: new Writable({ write: (_c, _e, cb) => cb() }), terminal: true })
  const t = await rl.question('')
  rl.close()
  process.stdout.write('\n')
  return t.trim()
}

// ------------------------------------------------------------------ with the browser

export class Cancelled extends Error {}

/** Not over SSH, where the browser is on another computer and could not reach this program. */
export const hasBrowser = (): boolean =>
  !process.env.SSH_CONNECTION && !process.env.SSH_TTY && (process.platform === 'darwin' || process.platform === 'win32' || !!(process.env.DISPLAY || process.env.WAYLAND_DISPLAY || process.env.WSL_DISTRO_NAME))

function openBrowser(url: string): void {
  if (process.env.BROWSER === 'none') return
  const [program, ...args] = process.platform === 'darwin' ? ['open'] : process.platform === 'win32' ? ['rundll32', 'url.dll,FileProtocolHandler'] : ['xdg-open']
  const child = spawn(program!, [...args, url], { stdio: 'ignore', detached: true })
  // The address is in the terminal as well.
  child.on('error', () => {})
  child.unref()
}

const ICON = '<svg viewBox="0 0 512 512" width="56" height="56" aria-hidden="true"><rect width="512" height="512" rx="114" fill="#16181B"/><g transform="translate(77 78) scale(.7)"><g fill="none" stroke="#F1F2EE" stroke-width="44"><path d="M46 400V222a210 210 0 0 1 420 0v178"/><path d="M128 400V222a128 128 0 0 1 256 0v178"/></g><path d="M190 400V222a66 66 0 0 1 132 0v178Z" fill="#FFC61A"/><path d="M256 400v36a32 32 0 0 1-32 32H24" fill="none" stroke="#FFC61A" stroke-width="20"/></g></svg>'
const STYLE = ':root{color-scheme:light dark;--bg:#f1f2ee;--ink:#16181b;--ink2:#4b5054}@media(prefers-color-scheme:dark){:root{--bg:#121416;--ink:#f1f2ee;--ink2:#b7bcbd}}body{background:var(--bg);color:var(--ink);font:17px/1.55 system-ui,sans-serif;-webkit-font-smoothing:antialiased;max-width:30rem;min-height:86vh;margin:0 auto;padding:7vh 1.5rem;box-sizing:border-box;display:flex;flex-direction:column;justify-content:center}h1{font-size:2.3rem;line-height:1.05;letter-spacing:-.03em;text-wrap:balance;margin:1.5rem 0 .75rem}p{color:var(--ink2);text-wrap:pretty;margin:0 0 1.5rem}a{color:var(--ink);font-weight:600;text-underline-offset:3px}'
const safe = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
/** What the browser shows at the end. It has no script, and nothing of the vault in it. */
function show(res: ServerResponse, status: number, title: string, text: string, vault?: string): Promise<void> {
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${safe(title)}</title><style>${STYLE}</style><main>${ICON}<h1>${safe(title)}</h1><p>${safe(text)}</p>${vault ? `<p><a href="${safe(vault)}/">Open my vault</a></p>` : ''}</main></html>`
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', Connection: 'close',
  })
  return new Promise((done) => res.end(html, () => done()))
}

async function bodyOf(req: IncomingMessage): Promise<URLSearchParams> {
  let text = ''
  for await (const part of req) if ((text += String(part)).length > 8000) throw new Error('Too long.')
  return new URLSearchParams(text)
}

export interface Asked {
  site: string
  /** Nobody said where the vault is, so this is a guess. */
  guessed: boolean
  /** On this computer. It leads to the site, once. */
  link: string
  /** The page shows the same one. */
  code: string
}
interface How {
  /** Called once the browser is on its way. */
  asked: (a: Asked) => void
  /** With the login, before the browser shows how it went. Gives back what to say there. */
  done: (login: Config, tools: string[]) => string
  /** The AI tool that needs it. */
  by?: string
  /** AI tools that could be connected at the same time. */
  tools?: string[]
  allowHttp?: boolean
}
/** Since this version the page understands which AI tool asks, and lets the owner choose some. */
const knowsTools = (version = '') => {
  const [a = 0, b = 0, c = 0] = version.split('.').map(Number)
  return a * 1e6 + b * 1e3 + c >= 7130
}

/** Opens the web app, waits until the owner has agreed there, and gives back what the page sent to this computer. */
export async function askBrowser(given: string | undefined, { asked, done: finish, by, tools, allowHttp }: How): Promise<Config & { vault: Vault }> {
  const said = given ?? lastAddress()
  const site = tidy(said ?? LIVE, allowHttp)
  const status = await statusOf(site)
  const hosted = !!status?.hosted
  const { origin, pathname, hostname: host } = new URL(site)
  const front = hosted && !/\/v\/[^/]+$/.test(pathname)

  return new Promise((done, fail) => {
    let opened = false
    let busy = false
    const end = (then: () => void) => (clearTimeout(timer), server.close(), server.closeIdleConnections(), then())
    let request: ReturnType<typeof ask>

    const accept = async (handed: Handed): Promise<Config & { vault: Vault }> => {
      const url = tidy(handed.address, allowHttp)
      // A page that runs on this computer may belong to a vault somewhere else. Any other site only speaks for itself.
      if (new URL(url).origin !== origin && !isLocal(host)) throw new Error('The answer is for another site than the one that was opened.')
      return { url, token: handed.token, vault: await Vault.fromToken(url, handed.token) }
    }

    const server = createServer((req, res) => {
      const answer = async () => {
        // A web page that gives this computer a name of its own does not get in.
        if (req.headers.host !== `127.0.0.1:${port()}`) return show(res, 403, 'Not here', 'Only the browser on this computer can use this address.')
        const { asking, open } = await request
        if (req.method === 'GET' && req.url === '/') {
          // Once: whoever comes second could be somebody else on this computer who saw the address.
          if (opened) return show(res, 410, 'This link was used already', 'It works once. Run the command again to get a new one.')
          opened = true
          res.writeHead(302, { Location: `${site}${front ? '/login' : '/'}${askingHash(asking)}`, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', Connection: 'close' }).end()
          return
        }
        if (req.method !== 'POST' || req.url !== '/done') return show(res, 404, 'Nothing here', 'Go back to your terminal.')
        const body = await bodyOf(req)
        if (body.get('no') === asking.state) {
          await show(res, 200, 'Nothing was connected', 'You chose Cancel. You can close this tab.')
          return end(() => fail(new Cancelled('Cancelled in the browser. Nothing was connected.')))
        }
        const handed = await open(body.get('box') ?? '').catch(() => null)
        if (!handed || busy) return show(res, 400, 'That did not work', 'This answer belongs to another request. Run the command again in your terminal.')
        busy = true
        const result = await accept(handed).catch((e: unknown) => (e instanceof Error ? e : new Error(String(e))))
        if (result instanceof Error) {
          await show(res, 400, 'That did not work', result.message)
          return end(() => fail(result))
        }
        await show(res, 200, 'This computer is connected', finish({ url: result.url, token: result.token }, handed.tools ?? []), result.url)
        end(() => done(result))
      }
      answer().catch(() => void (res.headersSent ? res.end() : show(res, 400, 'That did not work', 'Run the command again in your terminal.')))
    })
    const port = () => (server.address() as AddressInfo | null)?.port ?? 0
    const timer = setTimeout(() => (server.closeAllConnections(), end(() => fail(new Error(`Nobody agreed in the browser within ${MINUTES} minutes. Run the command again.`)))), MINUTES * 60000)
    server.once('error', (e) => end(() => fail(e)))
    server.listen(0, '127.0.0.1', () => {
      request = ask(port(), hostname().replace(/\.(local|lan|home)$/i, ''), knowsTools(status?.version) ? { ...(by && { by }), ...(tools?.length && { tools }) } : {})
      request.then(async ({ asking }) => {
        const link = `http://127.0.0.1:${port()}/`
        asked({ site, guessed: !said, link, code: await checkCode(asking) })
        openBrowser(link)
      }).catch((e: unknown) => end(() => fail(e)))
    })
  })
}
