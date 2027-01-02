import { readFileSync } from 'node:fs'
import { createServer as createHttp } from 'node:http'
import { createServer as createHttps } from 'node:https'
import { join } from 'node:path'
import { createApp } from './app.ts'
import { createFront } from './front.ts'
import { createHosted, createInvite } from './hosted.ts'
import { SIGNUPS, type Signups } from './registry.ts'

const env = process.env
const root = join(import.meta.dirname, '..')
const port = Number(env.PORT || 7420)
const host = env.HOST || '127.0.0.1'
const tls = env.TLS_CERT_FILE && env.TLS_KEY_FILE
const url = (env.PUBLIC_URL || `${tls ? 'https' : 'http'}://localhost:${port}`).replace(/\/+$/, '')
const common = { dataDir: env.DATA_DIR || join(root, 'data'), webDir: join(root, 'dist/web'), cliFile: join(root, 'dist/cli.mjs'), trustProxy: env.TRUST_PROXY === '1', https: /^https:\/\/(?!localhost|127\.|\[::1\])/.test(url) }

/** HOSTED=1 keeps many separate vaults on this server. Without it there is exactly one. With VAULT there is none: this is then your own copy of the web app for a vault somewhere else. */
function start() {
  if (env.VAULT) {
    const app = createFront({ ...common, vault: env.VAULT, publicUrl: env.PUBLIC_URL })
    return { ...app, hello: () => `The web app comes from this computer. Your vault stays at ${app.at}\n\n  ${url}${app.home}/\n` }
  }
  if (env.HOSTED !== '1') {
    const app = createApp({ ...common, setupCode: env.SETUP_CODE })
    return { ...app, hello: () => (app.initialized() ? '' : `\nFirst start. Open this link to create your vault:\n\n  ${url}/#/setup/${app.setupCode}\n`) }
  }
  const signups = (env.SIGNUPS || 'invite') as Signups
  const size = Number(env.MAX_VAULT_MB || 200)
  if (!SIGNUPS.includes(signups)) throw new Error('SIGNUPS must be open, invite or closed.')
  if (!(size > 0)) throw new Error('MAX_VAULT_MB must be a number above 0.')
  const app = createHosted({ ...common, signups, newPerDay: Number(env.NEW_PER_DAY) || undefined, maxBytes: size * 1024 * 1024 })
  return {
    ...app,
    hello: () => {
      const n = app.count()
      if (n || signups !== 'invite') return `Hosting ${n} ${n === 1 ? 'vault' : 'vaults'}. New vaults: ${signups}.`
      return `\nFirst start. This invitation makes the first vault:\n\n  ${url}/#/new/${createInvite(common.dataDir)}\n\nMore invitations: node server/invite.ts\n`
    },
  }
}

const app = start()
const server = tls ? createHttps({ cert: readFileSync(env.TLS_CERT_FILE!), key: readFileSync(env.TLS_KEY_FILE!) }, app.handler) : createHttp(app.handler)

server.listen(port, host, () => {
  console.log(`Vibehangar is running at ${url}`)
  const hello = app.hello()
  if (hello) console.log(hello)
})

for (const sig of ['SIGINT', 'SIGTERM'] as const)
  process.on(sig, () => {
    server.close(() => {
      app.close()
      process.exit(0)
    })
    server.closeAllConnections()
  })
