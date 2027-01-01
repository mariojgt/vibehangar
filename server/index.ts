import { readFileSync } from 'node:fs'
import { createServer as createHttp } from 'node:http'
import { createServer as createHttps } from 'node:https'
import { join } from 'node:path'
import { createApp } from './app.ts'

const env = process.env
const root = join(import.meta.dirname, '..')
const port = Number(env.PORT || 7420)
const host = env.HOST || '127.0.0.1'
const tls = env.TLS_CERT_FILE && env.TLS_KEY_FILE

const app = createApp({
  dataDir: env.DATA_DIR || join(root, 'data'),
  webDir: join(root, 'dist/web'),
  cliFile: join(root, 'dist/cli.mjs'),
  setupCode: env.SETUP_CODE,
  trustProxy: env.TRUST_PROXY === '1',
})

const server = tls
  ? createHttps({ cert: readFileSync(env.TLS_CERT_FILE!), key: readFileSync(env.TLS_KEY_FILE!) }, app.handler)
  : createHttp(app.handler)

server.listen(port, host, () => {
  const url = (env.PUBLIC_URL || `${tls ? 'https' : 'http'}://localhost:${port}`).replace(/\/+$/, '')
  console.log(`App Tracker is running at ${url}`)
  if (!app.initialized()) console.log(`\nFirst start. Open this link to create your vault:\n\n  ${url}/#/setup/${app.setupCode}\n`)
})

for (const sig of ['SIGINT', 'SIGTERM'] as const)
  process.on(sig, () => {
    server.close(() => {
      app.close()
      process.exit(0)
    })
    server.closeAllConnections()
  })
