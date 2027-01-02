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
  const add = (c: Omit<Connection, 'kind' | 'projects'>, l: Partial<Live>) => {
    const id = newId()
    changes.push({ id, secret: 'demo-token-that-does-not-work', put: { kind: 'connection', projects: {}, ...c } })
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
  const fault = (projectId: string, hours: number, title: string, count: number): LiveEvent => ({ type: 'error', state: 'failed', at: ago(hours), projectId, title, count, url: 'https://sentry.io' })
  add({ provider: 'sentry', name: 'Sentry', serviceId: service('sentry'), updatePrice: false }, {
    projects: [
      { id: '101', name: 'tidewatch', stack: 'javascript-nextjs', adminUrl: 'https://sentry.io', errors: { open: 2, events: 37, users: 9 }, updatedAt: ago(1) },
      { id: '102', name: 'invoice-fox', stack: 'php-laravel', adminUrl: 'https://sentry.io', errors: { open: 5, events: 214, users: 31 }, updatedAt: ago(0.6) },
    ],
    events: [fault('102', 0.6, 'DivisionByZeroError: VAT rate is 0', 58), fault('101', 1, 'TypeError: harbour is undefined', 21), fault('102', 9, 'PDF renderer timed out', 44)],
  })
  await vault.commit(changes)
}
