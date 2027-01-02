/**
 * Puts the built web app where Cloudflare takes its files from, with the same safety headers as the normal server sends.
 * The public pages in site/ go at the top and the app at /login. With SITE=0 there are no public pages, and the app is at both.
 */
import { execFileSync } from 'node:child_process'
import { copyFileSync, cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { FILE_HEADERS, HSTS, SECURITY_HEADERS } from '../server/http.ts'
import { noLocalPaths } from '../scripts/no-local-paths.ts'
import { legalPages } from './pages.ts'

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
  for (const p of legalPages(readFileSync(join(import.meta.dirname, '../site/how-it-works.html'), 'utf8'))) writeFileSync(join(to, p.file), p.html)
}
// These are for the files that Cloudflare sends by itself. Everything else goes through src/worker.ts, which has the headers of a page.
const headers = `/*\n${Object.entries({ ...FILE_HEADERS, ...HSTS }).map(([k, v]) => `  ${k}: ${v}\n`).join('')}\n/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n\n/site/*\n  Cache-Control: public, max-age=86400\n\n# Other sites show this picture next to a link.\n/og/*\n  ! Cross-Origin-Resource-Policy\n  Cross-Origin-Resource-Policy: cross-origin\n`
// Cloudflare leaves out a longer line and says nothing, and the files would go out without it.
if (headers.split('\n').some((line) => line.length > 2000)) throw new Error('A line of _headers has more than 2000 characters.')
writeFileSync(join(to, '_headers'), headers)
// Says which code this is, so that anyone can build the same and compare. See scripts/check-site.ts.
const git = (...args: string[]) => execFileSync('git', args, { cwd: import.meta.dirname, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
let commit: string | undefined
try {
  commit = git('status', '--porcelain') ? undefined : git('rev-parse', 'HEAD')
} catch {
  // Not built from a copy of the repository.
}
writeFileSync(join(to, 'build.json'), JSON.stringify({ version: (JSON.parse(readFileSync(join(import.meta.dirname, '../package.json'), 'utf8')) as { version: string }).version, commit, pagePolicy: SECURITY_HEADERS['Content-Security-Policy'] }))
noLocalPaths(to)
console.log('Ready in cloudflare/dist/public')
