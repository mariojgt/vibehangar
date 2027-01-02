/**
 * Checks that a live Vibehangar serves exactly the files that this copy of the code builds to, with the same safety headers.
 * GitHub does this every day for vibehangar.com. To do it yourself:
 *
 *   npm ci --ignore-scripts && npm run build --prefix cloudflare && node scripts/check-site.ts https://vibehangar.com
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { SECURITY_HEADERS } from '../server/http.ts'

const folder = join(import.meta.dirname, '../cloudflare/dist/public')
const own = (name: string) => readFileSync(join(folder, name))

/** Every difference between the site and the files in cloudflare/dist/public. */
export async function checkSite(site: string): Promise<{ problems: string[]; files: number }> {
  const problems: string[] = []
  const mine = JSON.parse(own('build.json').toString()) as { version: string; commit?: string }
  const theirs = (await fetch(new URL('/build.json', site)).then((r) => r.json()).catch(() => ({}))) as typeof mine
  if (theirs.commit !== mine.commit || theirs.version !== mine.version)
    return { files: 0, problems: [`The site says it runs version ${String(theirs.version).slice(0, 20)} from commit ${String(theirs.commit).slice(0, 40)}, and this is version ${mine.version} from commit ${mine.commit}. Check out that commit and build it first.`] }

  const same = async (path: string, want: Buffer, page: boolean) => {
    const r = await fetch(new URL(path, site), { redirect: 'manual' })
    const got = Buffer.from(await r.arrayBuffer())
    if (r.status !== 200) return void problems.push(`${path} answers ${r.status}`)
    if (!got.equals(want)) problems.push(`${path} is not the same`)
    if (page) for (const [k, v] of Object.entries(SECURITY_HEADERS)) if (r.headers.get(k) !== v) problems.push(`${path} is sent with another ${k}`)
  }
  const files = (readdirSync(folder, { recursive: true }) as string[]).map((f) => f.replaceAll('\\', '/')).filter((f) => statSync(join(folder, f)).isFile() && !/(^|\/)[._][^/]*$/.test(f))
  const jobs = files.map((f) => () => same(f === 'index.html' ? '/' : `/${f.replace(/\.html$/, '')}`, own(f), f.endsWith('.html')))
  // A vault has an address of its own, and there the same page finds its scripts at the top of the site.
  jobs.push(() => same('/v/nobody/', Buffer.from(own('login.html').toString().replaceAll('"./assets/', '"/assets/')), true))
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let job = jobs.pop(); job; job = jobs.pop()) await job()
  }))
  return { problems, files: files.length }
}

if (import.meta.main) {
  const site = process.argv[2] ?? 'https://vibehangar.com'
  const { problems, files } = await checkSite(site)
  for (const p of problems) console.error(`DIFFERENT  ${p}`)
  if (problems.length) process.exit(1)
  console.log(`${site} serves exactly this code: ${files} files are the same, and so are the safety headers.`)
}
