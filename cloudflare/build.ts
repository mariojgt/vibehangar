/** Puts the built web app where Cloudflare takes its files from, with the same safety headers as the normal server sends. */
import { cpSync, existsSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SECURITY_HEADERS } from '../server/http.ts'

const from = join(import.meta.dirname, '../dist')
const to = join(import.meta.dirname, 'dist/public')
if (!existsSync(join(from, 'web/index.html')) || !existsSync(join(from, 'cli.mjs'))) {
  console.error('Build the app first: npm run build, in the folder above this one.')
  process.exit(1)
}
rmSync(to, { recursive: true, force: true })
cpSync(join(from, 'web'), to, { recursive: true })
cpSync(join(from, 'cli.mjs'), join(to, 'cli.mjs'))
writeFileSync(join(to, '_headers'), `/*\n${Object.entries(SECURITY_HEADERS).map(([k, v]) => `  ${k}: ${v}\n`).join('')}\n/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n`)
console.log('Ready in cloudflare/dist/public')
