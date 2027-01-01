import { execFile, execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp, type Options } from '../server/app.ts'

export async function startServer(opts: Partial<Options> = {}) {
  const app = createApp({ dataDir: ':memory:', setupCode: 'test-code', ...opts })
  const server = createServer(app.handler)
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    url,
    app,
    server,
    stop: async () => {
      server.closeAllConnections()
      await new Promise((r) => server.close(r))
      app.close()
    },
  }
}

// ---------------------------------------------------------------- a made-up project, and the real program

export const STRIPE = 'sk_live_do_not_leak_me_1234'

/** A project folder with everything the scanner looks for. `root` is its parent. */
export function fakeProject(name = 'shop'): { root: string; dir: string } {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'app-tracker-')))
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
    const child = execFile(process.execPath, [program, ...args], { timeout: 30000, env: { ...process.env, ...env } }, (e, out, err) => done({ code: e ? Number(e.code ?? 1) : 0, out, err }))
    child.stdin!.end(input ?? '')
  })
}
