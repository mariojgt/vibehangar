/**
 * Puts the built web app where Cloudflare takes its files from, with the same safety headers as the normal server sends.
 * The public pages in site/ go at the top and the app at /login. With SITE=0 there are no public pages, and the app is at both.
 */
import { copyFileSync, cpSync, existsSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { HSTS, SECURITY_HEADERS } from '../server/http.ts'

const from = join(import.meta.dirname, '../dist')
const to = join(import.meta.dirname, 'dist/public')
if (!existsSync(join(from, 'web/index.html')) || !existsSync(join(from, 'cli.mjs'))) {
  console.error('Build the app first: npm run build, in the folder above this one.')
  process.exit(1)
}
rmSync(to, { recursive: true, force: true })
cpSync(join(from, 'web'), to, { recursive: true })
cpSync(join(from, 'cli.mjs'), join(to, 'cli.mjs'))
copyFileSync(join(to, 'index.html'), join(to, 'login.html'))
if (process.env.SITE !== '0') {
  cpSync(join(import.meta.dirname, '../site'), to, { recursive: true })
  copyFileSync(join(import.meta.dirname, '../node_modules/@fontsource-variable/archivo/files/archivo-latin-wdth-normal.woff2'), join(to, 'site/archivo.woff2'))
}
writeFileSync(join(to, '_headers'), `/*\n${Object.entries({ ...SECURITY_HEADERS, ...HSTS }).map(([k, v]) => `  ${k}: ${v}\n`).join('')}\n/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n\n/site/*\n  Cache-Control: public, max-age=86400\n\n# Other sites show this picture next to a link.\n/og/*\n  ! Cross-Origin-Resource-Policy\n  Cross-Origin-Resource-Policy: cross-origin\n`)
console.log('Ready in cloudflare/dist/public')
