import { execFile, execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Sql } from '../scripts/demo-history.ts'
import { createApp, type Options } from '../server/app.ts'
import { createHosted, createInvite } from '../server/hosted.ts'

/** Set by cloudflare/test/run.ts, which runs these same tests against the Cloudflare version. */
const cloud = process.env.TEST_ON === 'cloudflare'
/** For the few tests about files on a normal server. */
export const skipOnCloud = cloud && 'only on a normal server'

/** One empty vault with the setup code "test-code". */
export async function startServer(opts: Partial<Options> = {}): Promise<{ url: string; db: Sql; server?: Server; stop: () => Promise<void> }> {
  if (cloud) return ((await import('../cloudflare/test/server.ts' as string)) as { startVault: () => ReturnType<typeof startServer> }).startVault()
  const app = createApp({ dataDir: ':memory:', setupCode: 'test-code', ...opts })
  const server = createServer(app.handler)
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    url,
    db: app.db,
    server,
    stop: async () => {
      server.closeAllConnections()
      await new Promise((r) => server.close(r))
      app.close()
    },
  }
}

/** A server for many people that needs invitations, with the built web app. */
export async function startShared(): Promise<{ url: string; invite: () => Promise<string>; stop: () => Promise<void> }> {
  if (cloud) return ((await import('../cloudflare/test/server.ts' as string)) as { startShared: typeof startShared }).startShared()
  const dataDir = mkdtempSync(join(tmpdir(), 'vibehangar-hosted-ui-'))
  const dist = join(import.meta.dirname, '../dist')
  const app = createHosted({ dataDir, signups: 'invite', maxBytes: 50e6, webDir: join(dist, 'web'), cliFile: join(dist, 'cli.mjs') })
  const server = createServer(app.handler)
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  return {
    url: `http://localhost:${(server.address() as AddressInfo).port}`,
    invite: () => Promise.resolve(createInvite(dataDir)),
    stop: async () => {
      server.closeAllConnections()
      await new Promise((r) => server.close(r))
      app.close()
      rmSync(dataDir, { recursive: true, force: true })
    },
  }
}

// ---------------------------------------------------------------- a made-up project, and the real program

export const STRIPE = 'sk_live_do_not_leak_me_1234'

/** A project folder with everything the scanner looks for. `root` is its parent. */
export function fakeProject(name = 'shop'): { root: string; dir: string } {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'vibehangar-')))
  const dir = join(root, name)
  mkdirSync(join(dir, 'android'), { recursive: true })
  execFileSync('git', ['init', '-q', dir])
  execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', `https://me:ghp_leak@github.com/me/${name}.git`])
  const write = (file: string, text: string) => writeFileSync(join(dir, file), text)
  write('.gitignore', '.env*\n!.env.example\n*.jks\n')
  write('package.json', JSON.stringify({ name, scripts: { dev: 'next dev' }, dependencies: { next: '1', stripe: '1' } }))
  write('.env', `APP_URL=http://localhost:3000\nSTRIPE_SECRET_KEY=${STRIPE}\n`)
  write('.env.production', `NEXT_PUBLIC_SITE_URL=https://www.${name}.dev\nSTRIPE_SECRET_KEY=${STRIPE}2\n`)
  write('.env.example', 'STRIPE_SECRET_KEY=\nRESEND_API_KEY=\n')
  write('android/upload.jks', 'KEYSTORE-BYTES-77')
  return { root, dir }
}

export const CLI = join(import.meta.dirname, '../cli/main.ts')

/** Runs the command line as its own process. Never throws: tests look at the exit code. It must not block: the server is in this process. */
export function cli(args: string[], env: Record<string, string>, input?: string, program = CLI): Promise<{ code: number; out: string; err: string }> {
  return new Promise((done) => {
    const child = execFile(process.execPath, [program, ...args], { timeout: 30000, env: { ...process.env, BROWSER: 'none', ...env } }, (e, out, err) => done({ code: e ? Number(e.code ?? 1) : 0, out, err }))
    child.stdin!.end(input ?? '')
  })
}
