/** Starts a throwaway Vibehangar with made-up apps: npm run demo. Nothing is kept after you stop it. */
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../server/app.ts'
import { createToken, createVault } from '../shared/auth.ts'
import { addDemoData, PASSWORD } from './demo-data.ts'
import { addDemoLive } from './demo-live.ts'
import { addDemoHistory } from './demo-history.ts'

const port = Number(process.env.PORT || 7430)
const url = `http://localhost:${port}`
const root = join(import.meta.dirname, '..')
const dataDir = mkdtempSync(join(tmpdir(), 'vibehangar-demo-'))
const app = createApp({ dataDir, webDir: join(root, 'dist/web'), cliFile: join(root, 'dist/cli.mjs'), setupCode: 'demo' })
const server = createServer(app.handler)
await new Promise<void>((r) => server.listen(port, '127.0.0.1', r))

const { vault } = await createVault(url, 'demo', PASSWORD)
await addDemoData(vault)
await addDemoLive(vault)

const token = await createToken(vault, 'Claude Code', { write: true, secrets: 'use' }, Date.now() + 24 * 86400000)
await addDemoHistory(app.db, vault)
console.log(`Demo running at ${url}\nPassword: ${PASSWORD}`)
if (process.env.SHOW_TOKEN) console.log(`Token: ${token}`)

for (const sig of ['SIGINT', 'SIGTERM'] as const)
  process.on(sig, () => {
    server.closeAllConnections()
    server.close(() => {
      app.close()
      rmSync(dataDir, { recursive: true, force: true })
      process.exit(0)
    })
  })
