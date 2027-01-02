/** Made-up apps for the demo and the browser tests. */
import { newId, utf8 } from '../shared/crypto.ts'
import type { App, Cost, Domain, Environment, Needs, Service } from '../shared/model.ts'
import { setVariables } from '../shared/ops.ts'
import { PROVIDER } from '../shared/providers.ts'
import type { Change, Vault } from '../shared/vault.ts'

export const PASSWORD = 'demo demo demo'

export async function addDemoData(vault: Vault): Promise<void> {
  const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10)
  const month = (amount: number, currency = 'USD'): Cost => ({ amount, currency, interval: 'month' })
  const year = (amount: number): Cost => ({ amount, currency: 'USD', interval: 'year' })
  const usage = (amount: number): Cost => ({ amount, currency: 'USD', interval: 'usage' })

  const ids = { tides: newId(), invoice: newId(), recipe: newId(), status: newId(), notes: newId() }
  const changes: Change[] = [{ id: 'settings', put: { kind: 'settings', currency: 'USD', rates: { EUR: 1.1 } } }]
  const addApp = (id: string, a: Omit<App, 'kind' | 'slug'>) => changes.push({ id, put: { kind: 'app', slug: a.name.toLowerCase().replace(/\W+/g, '-'), ...a } })
  const me = 'ana@example.com'
  const read = (o: Partial<Needs>): Needs => ({ at: Date.now() - 2 * 86400000, tools: [], local: [], keys: [], optional: [], commands: [], files: [], phones: {}, ...o })
  const tool = (id: string, name: string, version?: string, from = 'package.json') => ({ id, name, version, from })
  const uses = (o: Record<string, string>) => Object.entries(o).map(([key, from]) => ({ key, from }))

  const ago = (days: number) => Date.now() - days * 86400000
  const on = (path: string, worked: number, computer = 'Ana-MacBook') => ({ computer, path, seen: ago(1), worked: ago(worked) })

  changes.push({
    id: newId(), put: {
      kind: 'computer', name: 'Ana-MacBook', os: 'macOS', at: ago(1), clients: [{ id: 'claude-code', file: '~/.claude.json' }, { id: 'cursor', file: '~/.cursor/mcp.json' }, { id: 'codex', file: '~/.codex/config.toml' }],
      ai: {
        servers: [{ name: 'vibehangar', in: ['~/.claude.json', '~/.cursor/mcp.json', '~/.codex/config.toml'], runs: 'node' }, { name: 'supabase', in: ['~/.cursor/mcp.json'], runs: '@supabase/mcp-server-supabase' }, { name: 'figma', in: ['~/.claude.json'], runs: 'mcp.figma.com' }, { name: 'github', in: ['~/.claude.json', '~/.cursor/mcp.json'], runs: 'api.githubcopilot.com' }],
        guides: ['~/.claude/CLAUDE.md'], exposed: [{ file: '~/.cursor/mcp.json', what: 'GITHUB_TOKEN' }],
        skills: [{ type: 'skill', name: 'write-release-notes', file: '~/.claude/skills/write-release-notes/SKILL.md' }, { type: 'agent', name: 'reviewer', file: '~/.claude/agents/reviewer.md' }],
      },
    },
  })
  const tidesAi = {
    servers: [{ name: 'supabase', in: ['.mcp.json', '.cursor/mcp.json'], runs: '@supabase/mcp-server-supabase' }, { name: 'sentry', in: ['.mcp.json'], runs: 'mcp.sentry.dev' }, { name: 'playwright', in: ['.mcp.json'], runs: '@playwright/mcp' }],
    guides: ['CLAUDE.md', 'AGENTS.md', '.cursor/rules/design.mdc'], skills: [{ type: 'skill' as const, name: 'release', file: '.claude/skills/release/SKILL.md' }, { type: 'command' as const, name: 'check-tides', file: '.claude/commands/check-tides.md' }],
    exposed: [{ file: '.cursor/mcp.json', what: 'SUPABASE_ACCESS_TOKEN' }],
  }
  addApp(ids.tides, {
    name: 'Tidewatch', status: 'live', description: 'Tide and surf alerts for small harbours', stack: ['Next.js', 'Tailwind', 'TypeScript'], color: '#1c7c8c',
    repos: [{ url: 'https://github.com/example/tidewatch' }], localPath: '/Users/ana/code/tidewatch', copies: [on('/Users/ana/code/tidewatch', 2), on('/home/ana/tidewatch', 40, 'studio-pc')], links: [{ label: 'Design file', url: 'https://figma.com/file/example' }],
    needs: read({
      tools: [tool('node', 'Node.js', '>=24'), tool('pnpm', 'pnpm', '>=10'), tool('docker', 'Docker', undefined, 'compose.yaml')], local: [{ name: 'PostgreSQL', version: '17', from: 'compose.yaml' }, { name: 'Redis', version: '8', from: 'compose.yaml' }],
      keys: uses({ NEXT_PUBLIC_SUPABASE_URL: 'lib/db.ts', SUPABASE_SERVICE_ROLE_KEY: 'lib/db.ts', STRIPE_SECRET_KEY: 'app/api/stripe/route.ts', STRIPE_WEBHOOK_SECRET: 'app/api/stripe/route.ts', RESEND_API_KEY: 'lib/mail.ts', SENTRY_DSN: 'instrumentation.ts', CRON_SECRET: 'app/api/cron/route.ts', MAPBOX_TOKEN: 'components/map.tsx' }),
      optional: ['ALERT_RADIUS_KM', 'LOG_LEVEL', 'NEXT_PUBLIC_SITE_URL'], ai: tidesAi, commands: [{ name: 'Install', run: 'pnpm install' }, { name: 'Database', run: 'pnpm db:push' }, { name: 'Start', run: 'pnpm dev' }, { name: 'Test', run: 'pnpm test' }],
    }),
    setup: '## First run\n\n1. Install Node 24 and pnpm\n2. Copy the variables with `write_env_file`, or download them from the Variables tab\n3. Start it:\n\n```\npnpm install\npnpm db:push\npnpm dev\n```\n\nThe harbour list is seeded by `pnpm seed`. Tide data comes from the **NOAA** feed, which needs no key.',
    notes: 'The Stripe webhook must point to `/api/stripe`. After changing prices, update the plan ids in production too.',
  })
  addApp(ids.invoice, { name: 'Invoice Fox', status: 'live', hints: [{ appId: ids.status, how: 'said', from: 'README.md' }], labels: ['Client work'], description: 'Invoices for freelancers, in four languages', stack: ['Laravel', 'Vue', 'Inertia'], color: '#b3402e', repos: [{ url: 'https://github.com/example/invoice-fox' }], localPath: '/Users/ana/code/invoice-fox', copies: [on('/Users/ana/code/invoice-fox', 12)], needs: read({
    tools: [tool('php', 'PHP', '^8.4', 'composer.json'), tool('composer', 'Composer', undefined, 'composer.json'), tool('node', 'Node.js')], local: [{ name: 'MySQL', from: 'DB_CONNECTION' }],
    keys: uses({ APP_KEY: '.env.example', DB_PASSWORD: '.env.example', STRIPE_SECRET: '.env.example', RESEND_API_KEY: '.env.example', ANTHROPIC_API_KEY: 'app/Services/Reader.php', VAT_CHECK_TOKEN: 'app/Services/Vat.php' }),
    commands: [{ name: 'Install', run: 'composer install && npm install' }, { name: 'Database', run: 'php artisan migrate' }, { name: 'Start', run: 'composer run dev' }],
    leaks: [{ where: 'history', file: '.env', what: ['STRIPE_SECRET'] }, { where: 'code', file: 'app/Services/Vat.php', line: 14, what: ['VAT_CHECK_TOKEN'] }],
  }) })
  addApp(ids.recipe, { name: 'Panela', status: 'building', description: 'Recipe box that scales ingredients', stack: ['Expo', 'React Native'], color: '#a86400', repos: [{ url: 'https://github.com/example/panela' }], localPath: '/Users/ana/code/panela', copies: [on('/Users/ana/code/panela', 0)], phones: { android: { id: 'com.example.panela', version: '0.9.2', build: '41' }, ios: { id: 'com.example.panela', version: '0.9.2', build: '41', appleId: '1234567890' } }, needs: read({
    tools: [tool('node', 'Node.js', '22', '.nvmrc'), tool('eas', 'EAS CLI', undefined, 'eas.json'), tool('xcode', 'Xcode', undefined, 'app.json'), tool('android', 'Android SDK', undefined, 'app.json')],
    keys: uses({ EXPO_PUBLIC_SUPABASE_URL: 'src/db.ts', ANTHROPIC_API_KEY: 'server/read.ts', FAL_KEY: 'server/photo.ts' }), commands: [{ name: 'Install', run: 'npm install' }, { name: 'Start', run: 'npm start' }, { name: 'Build', run: 'eas build --platform all' }],
    phones: { android: { id: 'com.example.panela', version: '0.9.2', build: '41' }, ios: { id: 'com.example.panela', version: '0.9.2', build: '41' } },
  }) })
  addApp(ids.status, { name: 'Pingboard', status: 'live', related: [ids.tides], labels: ['Side projects'], description: 'Public status pages', stack: ['Astro', 'Cloudflare Workers'], color: '#2f5fc4', repos: [{ url: 'https://github.com/example/pingboard' }], localPath: '/Users/ana/code/pingboard', copies: [on('/Users/ana/code/pingboard', 68)] })
  addApp(ids.notes, { name: 'Margin Notes', status: 'paused', labels: ['Side projects'], description: 'Notes next to any web page', stack: ['Browser extension', 'Svelte'], color: '#8b3fb0', localPath: '/Users/ana/old/margin-notes', copies: [on('/Users/ana/old/margin-notes', 250)] })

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
  service('sentry', [ids.tides, ids.invoice], { purpose: 'Error reports', account: undefined })
  service('apple-developer', [ids.recipe], { cost: year(99), renewsOn: day(41), purpose: 'App Store', account: 'apple@example.com' })
  service('google-play', [ids.recipe], { cost: { amount: 25, currency: 'USD', interval: 'once' }, purpose: 'Play Store', account: undefined })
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
  await vault.uploadFile({ appId: ids.recipe, name: 'distribution.p12', purpose: 'Apple distribution certificate', path: 'ios/distribution.p12', expiresOn: day(24) }, utf8('not a real certificate'))
  await vault.uploadFile({ appId: ids.recipe, name: 'AuthKey_DEMO.p8', purpose: 'App Store Connect key' }, utf8('not a real key'))
}
