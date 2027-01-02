/**
 * Checks that a live Vibehangar serves exactly the files that a copy of the code builds to, and sends nothing else along.
 * GitHub does this every day for vibehangar.com. docs/SECURITY.md says how to do it yourself.
 *
 *   node scripts/check-site.ts https://vibehangar.com [the folder cloudflare/dist/public of the commit that the site runs] [names of vaults]
 *
 * With the name of your vault, the part after /v/ in its address, it also looks at what that one gets.
 *
 * It uses nothing but Node, so that this newest checker can look at a site that runs an older commit.
 */
import { randomInt } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { extname, join } from 'node:path'

const TYPES: Record<string, RegExp> = {
  '.html': /^text\/html$/, '.js': /^(text|application)\/javascript$/, '.mjs': /^(text|application)\/javascript$/, '.css': /^text\/css$/, '.json': /^application\/json$/, '.svg': /^image\/svg\+xml$/, '.png': /^image\/png$/,
  '.webp': /^image\/webp$/, '.woff2': /^font\/woff2$/, '.xml': /^(text|application)\/xml$/, '.txt': /^text\/plain$/, '.webmanifest': /^application\/manifest\+json$/,
}
/** What Cloudflare adds on its own, and what cannot change what a page does. Everything else could, such as "Refresh", "Link" or "Set-Cookie". */
const HARMLESS = /^(date|server|age|etag|last-modified|content-length|content-encoding|transfer-encoding|connection|keep-alive|vary|accept-ranges|server-timing|nel|cf-ray|cf-cache-status)$/
const ONLY_AS: Record<string, RegExp> = { 'alt-svc': /^h3=":443"; ma=\d+$/, 'report-to': /^\{"group":"cf-nel","max_age":\d+,"endpoints":\[\{"url":"https:\/\/a\.nel\.cloudflare\.com\/report\/v4\?s=[^"]*"\}\]\}$/ }
/** A page must not stay in browsers, or a wrong one would be there long after it was put right. */
const NOT_KEPT = ['public, max-age=0, must-revalidate', 'no-cache']

/** The headers that the file _headers asks for, by the rules of Cloudflare: every rule that fits adds its lines, and "! Name" takes one away. */
function wanted(rules: string): (path: string) => Map<string, string> {
  const blocks: { start: string; lines: string[] }[] = []
  for (const line of rules.split('\n')) {
    if (line.startsWith('/')) blocks.push({ start: line.trim().replace(/\*$/, ''), lines: [] })
    else if (line.trim() && !line.startsWith('#')) blocks.at(-1)?.lines.push(line.trim())
  }
  return (path) => {
    const out = new Map<string, string>()
    for (const line of blocks.filter((b) => path.startsWith(b.start)).flatMap((b) => b.lines)) {
      if (line.startsWith('!')) out.delete(line.slice(1).trim().toLowerCase())
      else out.set(line.slice(0, line.indexOf(':')).toLowerCase(), line.slice(line.indexOf(':') + 1).trim())
    }
    return out
  }
}
const some = (n: number) => Array.from({ length: n }, () => 'abcdefghijkmnpqrstuvwxyz23456789'[randomInt(32)]).join('')

/** Every difference between the site and the files in the folder. */
export async function checkSite(site: string, folder = join(import.meta.dirname, '../cloudflare/dist/public'), vaults: string[] = []): Promise<{ problems: string[]; files: number }> {
  const problems: string[] = []
  const own = (name: string) => readFileSync(join(folder, name))
  const get = (path: string) => fetch(new URL(path, site), { redirect: 'manual', signal: AbortSignal.timeout(30000) })
  const mine = JSON.parse(own('build.json').toString()) as { version: string; commit?: string; pagePolicy?: string }
  const theirs = (await get('/build.json').then((r) => r.json()).catch(() => ({}))) as typeof mine
  if (theirs.commit !== mine.commit || theirs.version !== mine.version)
    return { files: 0, problems: [`The site says it runs version ${String(theirs.version).slice(0, 20)} from commit ${String(theirs.commit).slice(0, 40)}, and this is version ${mine.version} from commit ${mine.commit}. Check out that commit and build it first.`] }
  const fileHeaders = wanted(own('_headers').toString())
  /** Only the files in these two folders come straight from Cloudflare. All others get what a page gets. */
  const headersOf = (path: string) => {
    const out = fileHeaders(path)
    if (mine.pagePolicy && !/^\/(assets|site)\//.test(path)) out.set('content-security-policy', mine.pagePolicy)
    return out
  }

  const same = async (path: string, want: Buffer, file: string) => {
    const r = await get(path)
    const got = Buffer.from(await r.arrayBuffer())
    if (r.status !== 200) return void problems.push(`${path} answers ${r.status}`)
    if (!got.equals(want)) problems.push(`${path} is not the same`)
    const headers = headersOf(path)
    for (const [k, v] of headers) if (r.headers.get(k) !== v) problems.push(`${path} is sent with another ${k}`)
    if (!TYPES[extname(file)]?.test((r.headers.get('content-type') ?? '').replace(/; ?charset=utf-8$/i, ''))) problems.push(`${path} is sent as another kind of file`)
    if (!headers.has('cache-control') && !NOT_KEPT.includes(r.headers.get('cache-control') ?? '')) problems.push(`${path} is sent with another cache-control`)
    for (const [k, v] of r.headers) if (!headers.has(k) && !/^(content-type|cache-control)$/.test(k) && !HARMLESS.test(k) && !ONLY_AS[k]?.test(v)) problems.push(`${path} is sent with something extra: ${k}`)
  }
  const files = (readdirSync(folder, { recursive: true }) as string[]).map((f) => f.replaceAll('\\', '/')).filter((f) => f !== '_headers' && statSync(join(folder, f)).isFile())
  const jobs = files.map((f) => () => same(f === 'index.html' ? '/' : `/${f.replace(/\.html$/, '')}`, own(f), f))
  // A vault has an address of its own, and there the same page finds its scripts at the top of the site. Which vaults are asked for is different every time.
  const inVault = Buffer.from(own('login.html').toString().replaceAll('"./assets/', '"/assets/'))
  for (const name of ['nobody', some(8), `u-${some(20)}`, `u-${some(20)}`, ...vaults]) {
    jobs.push(() => same(`/v/${name}/`, inVault, 'login.html'))
    // Older pages told people to get the program from there.
    jobs.push(() => same(`/v/${name}/cli.mjs`, own('cli.mjs'), 'cli.mjs'))
  }
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let job = jobs.pop(); job; job = jobs.pop()) await job()
  }))
  return { problems, files: files.length }
}

if (import.meta.main) {
  const site = process.argv[2] ?? 'https://vibehangar.com'
  const { problems, files } = await checkSite(site, process.argv[3], process.argv.slice(4))
  for (const p of problems) console.error(`DIFFERENT  ${p}`)
  if (problems.length) process.exit(1)
  console.log(`${site} serves exactly this code: ${files} files are the same, and so is what is sent with them.`)
}
