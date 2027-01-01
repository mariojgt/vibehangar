/** Starts a throwaway App Tracker with made-up apps: npm run demo. Nothing is kept after you stop it. */
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../server/app.ts'
import { createToken, createVault } from '../shared/auth.ts'
import { newId, utf8 } from '../shared/crypto.ts'
import type { App, Cost, Domain, Environment, Service } from '../shared/model.ts'
import { setVariables } from '../shared/ops.ts'
import { PROVIDER } from '../shared/providers.ts'
import type { Change } from '../shared/vault.ts'

const port = Number(process.env.PORT || 7430)
const url = `http://localhost:${port}`
const PASSWORD = 'demo demo demo'
const root = join(import.meta.dirname, '..')
const dataDir = mkdtempSync(join(tmpdir(), 'app-tracker-demo-'))
const app = createApp({ dataDir, webDir: join(root, 'dist/web'), cliFile: join(root, 'dist/cli.mjs'), setupCode: 'demo' })
const server = createServer(app.handler)
await new Promise<void>((r) => server.listen(port, '127.0.0.1', r))

const { vault } = await createVault(url, 'demo', PASSWORD)
const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10)
const month = (amount: number, currency = 'USD'): Cost => ({ amount, currency, interval: 'month' })
const year = (amount: number): Cost => ({ amount, currency: 'USD', interval: 'year' })
const usage = (amount: number): Cost => ({ amount, currency: 'USD', interval: 'usage' })

const ids = { tides: newId(), invoice: newId(), recipe: newId(), status: newId(), notes: newId() }
const changes: Change[] = [{ id: 'settings', put: { kind: 'settings', currency: 'USD', rates: { EUR: 1.1 } } }]
const addApp = (id: string, a: Omit<App, 'kind' | 'slug'>) => changes.push({ id, put: { kind: 'app', slug: a.name.toLowerCase().replace(/\W+/g, '-'), ...a } })
const me = 'ana@example.com'

addApp(ids.tides, {
  name: 'Tidewatch', status: 'live', description: 'Tide and surf alerts for small harbours', stack: ['Next.js', 'Tailwind', 'TypeScript'], color: '#1c7c8c',
  repos: [{ url: 'https://github.com/example/tidewatch' }], localPath: '/Users/ana/code/tidewatch', links: [{ label: 'Design file', url: 'https://figma.com/file/example' }],
  setup: '## First run\n\n1. Install Node 24 and pnpm\n2. Copy the variables with `write_env_file`, or download them from the Variables tab\n3. Start it:\n\n```\npnpm install\npnpm db:push\npnpm dev\n```\n\nThe harbour list is seeded by `pnpm seed`. Tide data comes from the **NOAA** feed, which needs no key.',
  notes: 'The Stripe webhook must point to `/api/stripe`. After changing prices, update the plan ids in production too.',
})
addApp(ids.invoice, { name: 'Invoice Fox', status: 'live', description: 'Invoices for freelancers, in four languages', stack: ['Laravel', 'Vue', 'Inertia'], color: '#b3402e', repos: [{ url: 'https://github.com/example/invoice-fox' }], localPath: '/Users/ana/code/invoice-fox' })
addApp(ids.recipe, { name: 'Panela', status: 'building', description: 'Recipe box that scales ingredients', stack: ['Expo', 'React Native'], color: '#a86400', repos: [{ url: 'https://github.com/example/panela' }] })
addApp(ids.status, { name: 'Pingboard', status: 'live', description: 'Public status pages', stack: ['Astro', 'Cloudflare Workers'], color: '#2f5fc4', repos: [{ url: 'https://github.com/example/pingboard' }] })
addApp(ids.notes, { name: 'Margin Notes', status: 'paused', description: 'Notes next to any web page', stack: ['Svelte'], color: '#8b3fb0' })

const service = (provider: string, appIds: string[], extra: Partial<Service> = {}) => {
  const id = newId()
  const p = PROVIDER.get(provider)!
  changes.push({ id, put: { kind: 'service', provider, name: p.name, category: p.category, dashboardUrl: p.dashboard, account: me, appIds, ...extra } })
  return id
}
const vercel = service('vercel', [ids.tides, ids.notes], { cost: month(20), plan: 'Pro', purpose: 'Web hosting', renewsOn: day(12) })
const hetzner = service('hetzner', [ids.invoice], { cost: month(8.5, 'EUR'), plan: 'CX32', purpose: 'App server', account: 'billing@example.com' })
const cloudflare = service('cloudflare', [ids.status, ids.tides, ids.invoice], { cost: month(5), plan: 'Workers Paid', purpose: 'Workers and DNS' })
service('supabase', [ids.tides, ids.recipe, ids.notes], { cost: month(25), plan: 'Pro', purpose: 'Database and sign-in' })
service('stripe', [ids.tides, ids.invoice], { purpose: 'Subscriptions' })
service('resend', [ids.tides, ids.invoice, ids.status], { cost: month(20), purpose: 'Alert emails' })
service('anthropic', [ids.recipe, ids.invoice], { cost: usage(18), purpose: 'Reads photos of receipts and recipes' })
service('sentry', [ids.tides, ids.invoice], { purpose: 'Error reports' })
service('apple-developer', [ids.recipe], { cost: year(99), renewsOn: day(41), purpose: 'App Store' })
service('google-play', [ids.recipe], { cost: { amount: 25, currency: 'USD', interval: 'once' }, purpose: 'Play Store' })
service('digitalocean', [], { cost: month(6), purpose: 'Old droplet', account: 'billing@example.com' })

const env = (appId: string, e: Omit<Environment, 'kind' | 'appId'>) => {
  const id = newId()
  changes.push({ id, put: { kind: 'environment', appId, ...e } })
  return id
}
const tidesProd = env(ids.tides, { name: 'production', type: 'production', url: 'https://tidewatch.example', hostId: vercel, region: 'fra1', envFile: '.env.production', deploy: 'Push to `main`. Vercel builds and releases it.\n\nDatabase changes first:\n\n```\npnpm db:migrate --env production\n```' })
const tidesLocal = env(ids.tides, { name: 'local', type: 'local', url: 'http://localhost:3000', envFile: '.env.local' })
const foxProd = env(ids.invoice, { name: 'production', type: 'production', url: 'https://invoicefox.example', hostId: hetzner, region: 'nbg1', envFile: '.env' })
const panelaLocal = env(ids.recipe, { name: 'local', type: 'local', envFile: '.env' })
env(ids.status, { name: 'production', type: 'production', url: 'https://pingboard.example', hostId: cloudflare })

const domain = (name: string, appIds: string[], extra: Partial<Domain> = {}) => changes.push({ put: { kind: 'domain', name, appIds, registrar: 'Porkbun', dnsProvider: 'Cloudflare', account: me, autoRenew: true, cost: year(12), ...extra } })
domain('tidewatch.example', [ids.tides], { expiresOn: day(203), environmentId: tidesProd })
domain('invoicefox.example', [ids.invoice], { expiresOn: day(19), autoRenew: false, registrar: 'Namecheap', cost: year(14) })
domain('pingboard.example', [ids.status], { expiresOn: day(77), cost: year(34) })

const task = (appId: string, title: string, extra = {}) => changes.push({ put: { kind: 'task', appId, title, done: false, createdAt: Date.now(), ...extra } })
task(ids.tides, 'Move webhook secret out of the old project', { priority: 'high' })
task(ids.recipe, 'Submit build to TestFlight', { due: day(6) })
task(ids.invoice, 'Renew the domain or turn on auto-renew', { priority: 'high', due: day(15) })
task(ids.tides, 'Add a sitemap', { done: true })
await vault.commit(changes)

const fake = (prefix: string) => prefix + 'demo'.padEnd(20, '0') + prefix.length
const vars = (id: string, v: Record<string, string>) => setVariables(vault, vault.get<Environment>(id)!, Object.entries(v).map(([key, value]) => ({ key, value })), { newId })
await vars(tidesLocal, {
  NEXT_PUBLIC_SITE_URL: 'http://localhost:3000', NEXT_PUBLIC_SUPABASE_URL: 'https://demo.supabase.example', SUPABASE_SERVICE_ROLE_KEY: fake('service-'), STRIPE_SECRET_KEY: fake('stripe-test-'),
  STRIPE_WEBHOOK_SECRET: fake('webhook-'), RESEND_API_KEY: fake('resend-shared-'), SENTRY_DSN: 'https://demo@sentry.example/1', CRON_SECRET: fake('cron-'),
})
await vars(tidesProd, {
  NEXT_PUBLIC_SITE_URL: 'https://tidewatch.example', NEXT_PUBLIC_SUPABASE_URL: 'https://demo.supabase.example', SUPABASE_SERVICE_ROLE_KEY: fake('service-live-'), STRIPE_SECRET_KEY: fake('stripe-live-'),
  RESEND_API_KEY: fake('resend-shared-'), SENTRY_DSN: 'https://demo@sentry.example/1',
})
await vars(foxProd, { APP_KEY: fake('app-key-'), DB_PASSWORD: fake('db-'), STRIPE_SECRET: fake('stripe-fox-'), RESEND_API_KEY: fake('resend-shared-'), ANTHROPIC_API_KEY: fake('anthropic-') })
await vars(panelaLocal, { EXPO_PUBLIC_SUPABASE_URL: 'https://demo.supabase.example', ANTHROPIC_API_KEY: fake('anthropic-panela-') })
await vault.uploadFile({ appId: ids.recipe, name: 'upload-key.jks', purpose: 'Play Store upload key', path: 'android/app/upload-key.jks' }, utf8('not a real keystore'))
await vault.uploadFile({ appId: ids.recipe, name: 'AuthKey_DEMO.p8', purpose: 'App Store Connect key' }, utf8('not a real key'))

const token = await createToken(vault, 'Claude Code', { write: true, secrets: 'use' }, null)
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
