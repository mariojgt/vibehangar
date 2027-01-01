import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { dirname, join } from 'node:path'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import type { Vault } from '../shared/vault.ts'
import { configFile } from './config.ts'
import { createMcpServer } from './mcp.ts'

/** The key other programs need to talk to this one. Made once, readable only by this user. */
export function httpKey(): string {
  const file = join(dirname(configFile()), 'http-key')
  if (existsSync(file)) return readFileSync(file, 'utf8').trim()
  const key = randomBytes(32).toString('base64url')
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  writeFileSync(file, key + '\n', { mode: 0o600 })
  return key
}

const sha = (s: string) => createHash('sha256').update(s).digest()
/** Names by which programs and containers on this computer reach it. Anything else may be a web page that points its own name here. */
const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]', 'host.docker.internal'])
const hostOf = (url: string) => {
  try {
    return new URL(url).hostname
  } catch {
    return ''
  }
}

/**
 * MCP over HTTP for tools that cannot start a program, such as ones in a container.
 * It decrypts, so it only listens on this computer and asks for a key.
 */
export async function serveHttp(open: () => Promise<Vault>, version: string, port: number, key = httpKey()): Promise<{ server: Server; url: string }> {
  let vault: Promise<Vault> | null = null
  const shared = () => (vault ??= open().catch((e: unknown) => {
    vault = null
    throw e
  }))
  const server = createServer((req, res) => {
    const refuse = (status: number, message: string) => void res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32000, message } }))
    if (!LOCAL.has(hostOf(`http://${req.headers.host}`)) || (req.headers.origin && !LOCAL.has(hostOf(req.headers.origin)))) return refuse(403, 'Only programs on this computer can connect.')
    if (!timingSafeEqual(sha(req.headers.authorization ?? ''), sha(`Bearer ${key}`))) return refuse(401, 'Send the key as "Authorization: Bearer <key>". Run app-tracker mcp --http to see it.')
    if (req.url?.split('?')[0] !== '/mcp') return refuse(404, 'The address ends in /mcp.')
    if (req.method !== 'POST') return refuse(405, 'Use POST.')
    // Every request stands alone, so nothing has to be remembered between them.
    const mcp = createMcpServer(shared, version)
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    res.on('close', () => void mcp.close())
    mcp.connect(transport as never).then(() => transport.handleRequest(req, res)).catch(() => res.headersSent || refuse(500, 'Something went wrong.'))
  })
  await new Promise<void>((done, fail) => server.once('error', fail).listen(port, '127.0.0.1', done))
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp` }
}
