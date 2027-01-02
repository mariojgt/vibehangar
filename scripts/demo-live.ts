import { newId } from '../shared/crypto.ts'
import { monthStart } from '../shared/connectors.ts'
import type { Connection, Live, LiveCost, LiveEvent, LiveProject, RunState } from '../shared/model.ts'
import type { Change, Vault } from '../shared/vault.ts'

/** Made-up accounts for the demo, as if they were refreshed a few minutes ago. The tokens are not real. */
export async function addDemoLive(vault: Vault, now = Date.now()): Promise<void> {
  const d = vault.data
  const ago = (hours: number) => now - hours * 3600000
  const service = (provider: string) => d.services.find((s) => s.provider === provider)?.id
  const month = (back: number) => monthStart(now, back).slice(0, 7)
  const changes: Change[] = []
  const add = (c: Omit<Connection, 'kind' | 'projects'>, l: Partial<Live>, projects: Connection['projects'] = {}) => {
    const id = newId()
    changes.push({ id, secret: 'demo-token-that-does-not-work', put: { kind: 'connection', projects, ...c } })
    changes.push({ id: `live${id}`, live: true, put: { kind: 'live', connectionId: id, at: now - 240000, account: 'example', notes: [], projects: [], events: [], costs: [], domains: [], alerts: [], ...l } })
  }
  const costs = (rows: Record<string, number>[], projects: (total: number) => LiveCost['projects'] = () => []): LiveCost[] =>
    rows.map((r, i) => {
      const total = Math.round(Object.values(r).reduce((a, b) => a + b, 0) * 100) / 100
      return { month: month(rows.length - 1 - i), currency: 'USD', total, items: Object.entries(r).map(([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount), projects: projects(total) }
    })

  const repo = (name: string, p: Partial<LiveProject>, run: [RunState, number, string] | null): LiveProject => ({
    id: `example/${name}`, name, repo: `https://github.com/example/${name}`, adminUrl: `https://github.com/example/${name}`, private: true, pulls: 0, issues: 0, alerts: { critical: 0, high: 0, medium: 0, low: 0 },
    ...(run && { updatedAt: ago(run[1]), check: { state: run[0], at: ago(run[1]), title: run[2], branch: 'main', url: `https://github.com/example/${name}/actions` } }), ...p,
  })
  const push = (name: string, hours: number, title: string, state: RunState): LiveEvent => ({ type: 'push', state, at: ago(hours), projectId: `example/${name}`, title, branch: 'main', url: `https://github.com/example/${name}/commits/main` })
  const alert = (name: string, level: 'critical' | 'high' | 'medium' | 'low', pkg: string, title: string, fixedIn: string, days: number, ecosystem = 'npm') => ({ projectId: `example/${name}`, level, package: pkg, ecosystem, title, fixedIn, url: `https://github.com/example/${name}/security/dependabot`, at: ago(days * 24) })
  const github = newId()
  changes.push({ id: github, put: { kind: 'service', provider: 'github', name: 'GitHub', category: 'other', dashboardUrl: 'https://github.com', purpose: 'Code and builds', appIds: d.apps.filter((a) => a.repos?.length).map((a) => a.id), cost: { amount: 4.8, currency: 'USD', interval: 'usage' } } })
  add({ provider: 'github', name: 'GitHub', serviceId: github, updatePrice: true }, {
    plan: 'Pro',
    projects: [
      repo('tidewatch', { stack: 'TypeScript', pulls: 3, issues: 7, secrets: ['EXPO_TOKEN', 'RESEND_API_KEY', 'STORE_UPLOAD_KEY'], alerts: { critical: 0, high: 1, medium: 1, low: 0 } }, ['ok', 2.1, 'Show the next high tide on the map']),
      repo('invoice-fox', { stack: 'PHP', pulls: 1, issues: 2, alerts: { critical: 0, high: 0, medium: 1, low: 1 } }, ['failed', 5.4, 'Round VAT per line']),
      repo('panela', { stack: 'TypeScript', pulls: 0, issues: 4 }, ['running', 0.1, 'Scale baking times too']),
      repo('pingboard', { stack: 'Astro', pulls: 2, issues: 1 }, ['ok', 49, 'Weekly dependency update']),
      repo('receipt-lab', { stack: 'Python', description: 'Experiments with reading receipts' }, ['ok', 260, 'Try a smaller model']),
    ],
    events: [push('panela', 0.1, 'Scale baking times too', 'running'), push('tidewatch', 2.1, 'Show the next high tide on the map', 'ok'), push('invoice-fox', 5.4, 'Round VAT per line', 'failed'), push('pingboard', 49, 'Weekly dependency update', 'ok'), push('receipt-lab', 260, 'Try a smaller model', 'ok')],
    alerts: [
      alert('tidewatch', 'high', 'example-parser', 'Made-up example: a long input can freeze the server', '4.2.1', 3), alert('tidewatch', 'medium', 'example-cookies', 'Made-up example: cookie attributes are not checked', '1.9.0', 12),
      alert('invoice-fox', 'medium', 'example/pdf', 'Made-up example: remote images are loaded', '3.0.4', 20, 'composer'), alert('invoice-fox', 'low', 'example-colors', 'Made-up example: slow color parsing', '2.1.0', 41),
    ],
    costs: costs([{ Actions: 0 }, { Actions: 1.2 }, { Actions: 2.4, Packages: 0.3 }, { Actions: 3.1, Packages: 0.3 }, { Actions: 4.4, Packages: 0.4 }, { Actions: 0.6 }], (t) => [{ id: 'example/tidewatch', amount: Math.round(t * 70) / 100 }, { id: 'example/pingboard', amount: Math.round(t * 30) / 100 }]),
  })

  const site = (id: string, name: string, git: string | undefined, run: [RunState, number, string], domain?: string): LiveProject => ({
    id, name, stack: 'nextjs', repo: git && `https://github.com/example/${git}`, url: `https://${domain ?? `${name}.vercel.app`}`, adminUrl: `https://vercel.com/example/${name}`, domains: domain ? [domain] : undefined, updatedAt: ago(run[1]),
    deploy: { state: run[0], at: ago(run[1]), title: run[2], branch: 'main', url: `https://vercel.com/example/${name}` },
  })
  const release = (projectId: string, hours: number, title: string, state: RunState, branch = 'main'): LiveEvent => ({ type: 'deploy', state, at: ago(hours), projectId, title, branch, url: 'https://vercel.com/example', preview: branch !== 'main' || undefined })
  add({ provider: 'vercel', name: 'Vercel', serviceId: service('vercel'), updatePrice: false }, {
    account: 'Example team', plan: 'Pro',
    projects: [{
      ...site('prj_tide', 'tidewatch', 'tidewatch', ['ok', 2, 'Show the next high tide on the map'], 'tidewatch.example'),
      // One that was forgotten there, and two that were only ever typed in there.
      keys: ['NEXT_PUBLIC_SITE_URL', 'NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'RESEND_API_KEY', 'CRON_SECRET'].map((name) => ({ name, at: ['production' as const] })),
    }, site('prj_notes', 'margin-notes', undefined, ['ok', 410, 'Bring back the sidebar']), site('prj_land', 'harbour-landing', undefined, ['failed', 30, 'New hero image'])],
    events: [release('prj_tide', 2, 'Show the next high tide on the map', 'ok'), release('prj_tide', 3.2, 'Tide map, second try', 'ok', 'tide-map'), release('prj_tide', 4, 'Tide map', 'failed', 'tide-map'), release('prj_land', 30, 'New hero image', 'failed'), release('prj_tide', 52, 'Faster harbour list', 'ok'), release('prj_notes', 410, 'Bring back the sidebar', 'ok')],
    costs: costs([{ 'Pro seat': 20, 'Fast Data Transfer': 1.1 }, { 'Pro seat': 20, 'Fast Data Transfer': 2.3 }, { 'Pro seat': 20, 'Fast Data Transfer': 3.8, 'Function Duration': 1.4 }, { 'Pro seat': 20, 'Fast Data Transfer': 6.2, 'Function Duration': 3.5 }, { 'Pro seat': 20, 'Fast Data Transfer': 9.6, 'Function Duration': 7.25 }, { 'Pro seat': 20, 'Fast Data Transfer': 0.4 }], (t) => [{ id: 'prj_tide', amount: Math.round((t - 20) * 90) / 100 }, { id: 'prj_notes', amount: Math.round((t - 20) * 10) / 100 }]),
    domains: [{ name: 'tidewatch.example', autoRenew: true }, { name: 'harbour-landing.example', expiresOn: new Date(now + 160 * 86400000).toISOString().slice(0, 10), autoRenew: true, registrar: 'Vercel' }],
  })

  const aws = newId()
  changes.push({ id: aws, put: { kind: 'service', provider: 'aws', name: 'AWS', category: 'hosting', dashboardUrl: 'https://console.aws.amazon.com', purpose: 'Receipt uploads and backups', account: 'billing@example.com', appIds: d.apps.filter((a) => ['invoice-fox', 'panela'].includes(a.slug)).map((a) => a.id), cost: { amount: 11.42, currency: 'USD', interval: 'usage' } } })
  add({ provider: 'aws', name: 'AWS', serviceId: aws, updatePrice: true }, {
    account: 'AWS account',
    costs: costs([{ S3: 2.1, Lambda: 0.4 }, { S3: 2.6, Lambda: 0.6 }, { S3: 3.2, Lambda: 0.9, CloudFront: 1.1 }, { S3: 4.1, Lambda: 1.4, CloudFront: 1.8 }, { S3: 5.3, Lambda: 2.0, CloudFront: 2.2 }, { S3: 6.02, Lambda: 2.5, CloudFront: 2.9 }, { S3: 0.2 }]),
  })
  const space = (id: string, name: string): LiveProject => ({ id, name, part: true, description: 'A workspace at Anthropic', adminUrl: 'https://platform.claude.com/spending/cost' })
  // The names of the models are made up too, because the real ones change all the time.
  add({ provider: 'anthropic', name: 'Anthropic', serviceId: service('anthropic'), updatePrice: true }, {
    account: 'Example team', projects: [space('wrkspc_panela', 'panela'), space('wrkspc_fox', 'invoice-fox')],
    costs: costs([{ 'large model': 2.2, 'small model': 0.9 }, { 'large model': 4.1, 'small model': 1.3 }, { 'large model': 6.4, 'small model': 1.9 }, { 'large model': 9.2, 'small model': 2.6 }, { 'large model': 14.1, 'small model': 3.9 }, { 'large model': 1.2, 'small model': 0.3 }], (t) => [{ id: 'wrkspc_panela', amount: Math.round(t * 62) / 100 }, { id: 'wrkspc_fox', amount: Math.round(t * 38) / 100 }]),
  })
  const fault = (projectId: string, hours: number, title: string, count: number): LiveEvent => ({ type: 'error', state: 'failed', at: ago(hours), projectId, title, count, url: 'https://sentry.io' })
  add({ provider: 'sentry', name: 'Sentry', serviceId: service('sentry'), updatePrice: false }, {
    projects: [
      { id: '101', name: 'tidewatch', stack: 'javascript-nextjs', adminUrl: 'https://sentry.io', errors: { open: 2, events: 37, users: 9 }, updatedAt: ago(1) },
      { id: '102', name: 'invoice-fox', stack: 'php-laravel', adminUrl: 'https://sentry.io', errors: { open: 5, events: 214, users: 31 }, updatedAt: ago(0.6) },
    ],
    events: [fault('102', 0.6, 'DivisionByZeroError: VAT rate is 0', 58), fault('101', 1, 'TypeError: harbour is undefined', 21), fault('102', 9, 'PDF renderer timed out', 44)],
  })

  // Made-up visitors: quieter on weekends, and the same each time.
  const today = new Date(now).toISOString().slice(0, 10)
  const back = (n: number) => new Date(Date.parse(today) - n * 86400000).toISOString().slice(0, 10)
  const days = (size: number, growth: number, late: number) => Array.from({ length: 28 }, (_, i) => Math.round(size * (1 + (growth * i) / 28) * ([0, 6].includes(new Date(back(27 - i + late)).getUTCDay()) ? 0.62 : 1) * (0.86 + ((i * 37) % 29) / 100)))
  const all = (list: number[]) => list.reduce((a, b) => a + b, 0)
  const counts = (size: number, growth: number, name: string, tag: string, before: number): LiveProject => {
    const list = days(size, growth, 1)
    const people = Math.round(all(list) * 0.71)
    return { id: `properties/${tag.length}${size}`, name, part: true, description: 'Visitors, Example', tags: [tag], adminUrl: 'https://analytics.google.com', visits: { until: back(1), span: 28, people, before: Math.round(people * before), visits: Math.round(all(list) * 1.3), views: Math.round(all(list) * 3.4), days: list } }
  }
  const found = (size: number, name: string, place: number, before: number): LiveProject => {
    const list = days(size, 0.5, 3)
    return { id: `sc-domain:${name}`, name, part: true, description: 'Google Search', domains: [name], adminUrl: 'https://search.google.com/search-console', search: { until: back(3), span: 28, clicks: all(list), before: Math.round(all(list) * before), shown: all(list) * 31, place, days: list } }
  }
  const by = (slug: string) => d.apps.find((a) => a.slug === slug)?.id
  const mine = (pairs: [string, string][]) => Object.fromEntries(pairs.flatMap(([project, slug]) => (by(slug) ? [[project, by(slug)!]] : [])))
  const sites = [counts(118, 0.6, 'Tidewatch', 'G-DEM0T1DE01', 0.78), counts(34, -0.3, 'Invoice Fox', 'G-DEM0F0X001', 1.16), found(41, 'tidewatch.example', 8.4, 0.7)]
  add({ provider: 'google-analytics', name: 'Google Analytics', updatePrice: false }, { account: 'vibehangar@example.iam.gserviceaccount.com', projects: sites }, mine([[sites[0]!.id, 'tidewatch'], [sites[1]!.id, 'invoice-fox'], [sites[2]!.id, 'tidewatch']]))
  add({ provider: 'microsoft-clarity', name: 'Microsoft Clarity', updatePrice: false }, {
    account: 'panela.example', projects: [{ id: 'project', name: 'panela.example', part: true, description: 'Visits, as Microsoft Clarity records them', domains: ['panela.example'], adminUrl: 'https://clarity.microsoft.com/projects', visits: { until: today, span: 3, visits: 214, people: 167, bots: 31, rage: 1.4, dead: 6.1, broken: 2.3 } }],
  }, mine([['project', 'panela']]))
  // Made-up income. The newest month has just begun.
  const rows = [[612, 0, -28], [655, -9, -30], [701, 0, -32], [742, -18, -34], [790, 0, -36], [846, -9, -39], [905, 0, -42], [968, -27, -45], [1034, -9, -48], [1102, 0, -51], [1187, -18, -55], [164, 0, -8]] as const
  const earned = rows.map(([paid, refunds, fees], i) => ({ month: month(rows.length - 1 - i), currency: 'USD', in: paid, refunds, disputes: 0, fees, other: 0 }))
  const plan = (id: string, name: string, amount: number, paying: number, late: number, ending: number, trials: number): LiveProject =>
    ({ id, name, part: true, description: 'A product in Stripe', adminUrl: 'https://dashboard.stripe.com/products', income: { monthly: [{ currency: 'USD', amount }], paying, late, ending, trials } })
  add({ provider: 'stripe', name: 'Stripe', serviceId: service('stripe'), updatePrice: false }, {
    projects: [{ id: 'account', name: 'All payments', part: true, description: 'Everything that goes through this account', adminUrl: 'https://dashboard.stripe.com/payments' }, plan('prod_tide', 'Tidewatch Pro', 774, 86, 2, 3, 11), plan('prod_fox', 'Invoice Fox', 342, 18, 1, 0, 2)],
    costs: earned.map((m) => ({ month: m.month, currency: 'USD', total: -m.fees, items: [{ name: 'Fees', amount: -m.fees }], projects: [] })),
    money: {
      months: earned, balance: [{ currency: 'USD', available: 118.4, pending: 76.2 }], payout: { at: now + 2 * 86400000, amount: 241.16, currency: 'USD' },
      disputes: [{ amount: 9, currency: 'USD', due: now + 9 * 86400000, reason: 'subscription canceled' }], hooks: [{ host: 'tidewatch.example' }],
    },
  })
  await vault.commit(changes)
}
