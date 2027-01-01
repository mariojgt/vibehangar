/** Runs the app's own tests against the Cloudflare version, and then the few about Cloudflare itself. Add --ui for the browser tests. */
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'

const here = join(import.meta.dirname, '..')
const root = join(here, '..')
const env = { ...process.env, TEST_ON: 'cloudflare', WRANGLER_SEND_METRICS: 'false', WRANGLER_LOG: 'error' }
const run = (cmd: string, args: string[], cwd: string) => {
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', env })
  if (r.status) process.exit(r.status)
}
const files = (dir: string, skip: string[] = []) => readdirSync(join(root, dir)).filter((f) => f.endsWith('.test.ts') && !skip.includes(f)).map((f) => `${dir}/${f}`)

run('npx', ['wrangler', 'deploy', '--dry-run', '--outdir', 'dist/worker'], here)
// hosted.test.ts is about folders and files. cloudflare/test/cloud.test.ts asks the same here.
const list = process.argv.includes('--ui') ? [...files('test/ui'), ...files('cloudflare/test/ui')] : [...files('test', ['hosted.test.ts']), ...files('cloudflare/test')]
run(process.execPath, ['--test', '--test-timeout=90000', '--test-concurrency=4', ...list], root)
