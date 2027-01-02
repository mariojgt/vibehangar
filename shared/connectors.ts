import type { AlertLevel, LinkProvider, Live, LiveAlert, LiveCost, LiveEvent, LiveKey, LiveMoney, LiveProject, LiveRun, RunState } from './model.ts'
import { LEVELS, repoUrl } from './model.ts'
import { signAws, type AwsKeys } from './aws.ts'
import { fromB64, toB64, utf8 } from './crypto.ts'
import { addEntries, fromCoins, incomeOf, mainCurrency, type StEntry, type StSubscription } from './stripe.ts'

/**
 * Reads accounts at other providers. This runs where the vault is unlocked (the browser, the CLI or the MCP server)
 * and talks to the provider directly, so the Vibehangar server never sees a token. Nothing here changes anything there.
 */

export const CONNECTOR_NAME: Record<LinkProvider, string> = { github: 'GitHub', gitlab: 'GitLab', vercel: 'Vercel', netlify: 'Netlify', cloudflare: 'Cloudflare', supabase: 'Supabase', render: 'Render', fly: 'Fly.io', digitalocean: 'DigitalOcean', aws: 'AWS', sentry: 'Sentry', 'google-analytics': 'Google Analytics', 'microsoft-clarity': 'Microsoft Clarity', stripe: 'Stripe', openai: 'OpenAI', anthropic: 'Anthropic', openrouter: 'OpenRouter', elevenlabs: 'ElevenLabs', railway: 'Railway', neon: 'Neon' }
/** These count visitors. They know nothing about releases, and what they list is a part of an app and never one by itself. */
export const COUNTERS: ReadonlySet<LinkProvider> = new Set<LinkProvider>(['google-analytics', 'microsoft-clarity'])
/** These say what a model was paid. */
export const AI_COSTS: ReadonlySet<LinkProvider> = new Set<LinkProvider>(['openai', 'anthropic', 'openrouter', 'elevenlabs'])
/** These say nothing about releases and builds. */
export const NO_RELEASES: ReadonlySet<LinkProvider> = new Set<LinkProvider>([...COUNTERS, 'stripe', ...AI_COSTS])
/**
 * These refuse questions from a web page. The program on the user's computer asks them, with the token from the vault.
 * Our server could pass the questions on, but then it would see the tokens.
 */
export const BY_PROGRAM: ReadonlySet<LinkProvider> = new Set<LinkProvider>(['cloudflare', 'supabase', 'render', 'fly', 'anthropic', 'railway', 'neon'])
/** Where AWS has the new Amplify, and where the one from before, which is now called Amplify Hosting. Each place only knows its own apps. */
const AMPLIFY = ['us-east-1', 'us-east-2', 'us-west-2', 'ap-south-1', 'ap-southeast-2', 'ap-northeast-1', 'eu-west-1', 'eu-west-2', 'eu-north-1'].map((region) => ({ region, service: 'amplifygen3', host: `https://amplifygen3.${region}.api.aws` }))
const AMPLIFY_HOSTING = ['us-east-1', 'us-east-2', 'us-west-1', 'us-west-2', 'ca-central-1', 'sa-east-1', 'eu-west-1', 'eu-west-2', 'eu-west-3', 'eu-central-1', 'eu-north-1', 'eu-south-1', 'ap-south-1', 'ap-southeast-1', 'ap-southeast-2', 'ap-northeast-1', 'ap-northeast-2', 'ap-northeast-3', 'ap-east-1', 'me-south-1']
  .map((region) => ({ region, service: 'amplify', host: `https://amplify.${region}.amazonaws.com` }))
/** The only addresses the web app may contact besides its own server. One that ends with a slash stands for everything below it. */
export const CONNECTOR_HOSTS = [...AMPLIFY.map((x) => x.host), ...AMPLIFY_HOSTING.map((x) => x.host),
  'https://api.github.com', 'https://gitlab.com', 'https://api.digitalocean.com', 'https://api.vercel.com', 'https://api.netlify.com', 'https://ce.us-east-1.amazonaws.com', 'https://sentry.io', 'https://us.sentry.io', 'https://de.sentry.io',
  'https://oauth2.googleapis.com', 'https://analyticsadmin.googleapis.com', 'https://analyticsdata.googleapis.com', 'https://searchconsole.googleapis.com',
  'https://api.stripe.com',
  // Only the addresses that say what was spent. Everything else there takes texts and files from anybody who has a key.
  'https://api.openai.com/v1/organization', 'https://api.openai.com/v1/organization/', 'https://openrouter.ai/api/v1/keys', 'https://openrouter.ai/api/v1/credits', 'https://openrouter.ai/api/v1/analytics/query', 'https://api.elevenlabs.io/v1/user/subscription',
  // Only this one page. The rest of that host collects what people do on websites.
  'https://www.clarity.ms/export-data/api/v1/project-live-insights']

export type LiveResult = Pick<Live, 'account' | 'plan' | 'notes' | 'projects' | 'events' | 'costs' | 'costsAt' | 'domains' | 'alerts' | 'money'>
interface Ctx {
  name: string
  fetch: typeof fetch
  now: number
  /** A team, organization or account name. */
  scope?: string
  before?: Live
  /** Whether a project belongs to an app, so that it is worth another question. */
  mine?: (p: LiveProject) => boolean
}

/** The only errors whose text is saved, because it is ours. Others may quote what they stumbled over, such as a token. */
export class Refused extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/** `say` can tell more about a refusal from what the provider answered. It gives our own words, never those of the answer. */
async function call(c: Ctx, url: string, init: RequestInit = {}, say?: (status: number, body: string) => Refused | undefined): Promise<Response> {
  let res: Response
  try {
    res = await c.fetch(url, { ...init, signal: AbortSignal.timeout(30000), credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' } as RequestInit)
  } catch {
    throw new Refused(0, `Could not reach ${c.name}. Check your internet connection and try again.`)
  }
  if (res.ok) return res
  const body = await res.text().catch(() => '')
  const more = say?.(res.status, body)
  if (more) throw more
  if (res.status === 429 || /rate limit/i.test(body)) throw new Refused(429, `${c.name} asks to wait before trying again.`)
  if (res.status === 401 || /"invalidToken":\s*true|"code":\s*(6003|9109)\b|UnrecognizedClient|InvalidSignature|SignatureDoesNotMatch|InvalidClientTokenId/.test(body)) throw new Refused(401, `${c.name} did not accept this token. It may have expired or been revoked.`)
  if (res.status === 403 || /AccessDenied/.test(body)) throw new Refused(403, `This token is not allowed to read that from ${c.name}.`)
  throw new Refused(res.status, `${c.name} answered with an error (${res.status}).`)
}
const json = async <T>(c: Ctx, url: string, init?: RequestInit, say?: Parameters<typeof call>[3]): Promise<T> => (await (await call(c, url, init, say)).json()) as T

const empty = (account: string): LiveResult => ({ account, notes: [], projects: [], events: [], costs: [], domains: [], alerts: [] })
/** For parts that are nice to have: a missing permission becomes a note instead of a failed refresh. */
async function optional<T>(out: LiveResult, note: string, fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn()
  } catch (e) {
    if (e instanceof Refused && e.status === 401) throw e
    if (!out.notes.includes(note)) out.notes.push(note)
    return undefined
  }
}

const cut = (s: string | null | undefined, n = 120): string | undefined => (s ? (s.length > n ? `${s.slice(0, n - 1)}…` : s).split('\n')[0] : undefined)
const time = (s: string | number | null | undefined): number | undefined => {
  const t = typeof s === 'number' ? s : s ? Date.parse(s) : NaN
  return Number.isFinite(t) ? t : undefined
}
const day = (t: number) => new Date(t).toISOString().slice(0, 10)
/** First day of the month, `back` months ago. */
export const monthStart = (now: number, back = 0): string => {
  const d = new Date(now)
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - back, 1)).toISOString().slice(0, 10)
}

/** What a host sets by itself, and what only its own tools use. */
export const HOST_OWN = /^(VERCEL|NETLIFY|RAILWAY|AMPLIFY|NX|TURBO)(_|$)|^(NODE_ENV|FLY_PROCESS_GROUP|PRIMARY_REGION|_LIVE_UPDATES|_CUSTOM_IMAGE|_BUILD_TIMEOUT|USER_BRANCH|USER_DISABLE_TESTS)$/
/** Asks for the variables of each project that is an app. Some hosts send the values along. They are dropped here, before anything is kept. */
async function readKeys(c: Ctx, out: LiveResult, projects: LiveProject[], read: (id: string) => Promise<LiveKey[] | undefined>): Promise<void> {
  const list = projects.filter((p) => c.mine?.(p) ?? true).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)).slice(0, 40)
  const next = async (): Promise<void> => {
    for (let p = list.shift(); p; p = list.shift()) {
      const { id } = p
      const keys = await optional(out, 'The names of some variables could not be read.', () => read(id))
      const by = new Map<string, LiveKey>()
      for (const k of keys ?? []) {
        if (!/^[\w.-]{1,200}$/.test(k.name) || HOST_OWN.test(k.name) || !k.at.length) continue
        const same = by.get(k.name)
        by.set(k.name, { name: k.name, at: [...new Set([...(same?.at ?? []), ...k.at])], ...((same?.hidden || (k.hidden && k.at.includes('production'))) && { hidden: true }) })
      }
      if (keys) p.keys = [...by.values()].sort((a, b) => a.name.localeCompare(b.name)).slice(0, 2000)
    }
  }
  await Promise.all(Array.from({ length: 6 }, next))
}

/** The names of what GitHub Actions can use in each repository that is an app. Most tokens may read all of them or none. */
async function readActionsSecrets(c: Ctx, out: LiveResult, headers: Record<string, string>): Promise<void> {
  const list = out.projects.filter((p) => c.mine?.(p) ?? true).slice(0, 40)
  let read = 0
  const next = async (): Promise<void> => {
    for (let p = list.shift(); p; p = list.shift()) {
      const { id } = p
      try {
        const r = await json<{ secrets: { name: string }[] }>(c, `https://api.github.com/repos/${id}/actions/secrets?per_page=100`, { headers })
        p.secrets = r.secrets.map((x) => x.name).filter((x) => /^\w{1,200}$/.test(x)).sort()
        read++
      } catch (e) {
        if (e instanceof Refused && e.status === 401) throw e
      }
    }
  }
  const asked = list.length
  await Promise.all(Array.from({ length: 6 }, next))
  if (asked && !read) out.notes.push('The names of Actions secrets could not be read. Give the token "Secrets: Read". GitHub shows their values to nobody, so this is safe.')
}

/** Adds up charges per month, by what was used and by project. */
class Ledger {
  private months = new Map<string, { items: Map<string, number>; projects: Map<string, number> }>()
  private currency: string
  constructor(currency: string) {
    this.currency = currency
  }
  add(month: string, item: string, amount: number, project?: string): void {
    if (!Number.isFinite(amount)) return
    const m = this.months.get(month) ?? { items: new Map<string, number>(), projects: new Map<string, number>() }
    this.months.set(month, m)
    m.items.set(item, (m.items.get(item) ?? 0) + amount)
    if (project) m.projects.set(project, (m.projects.get(project) ?? 0) + amount)
  }
  /** Keeps older months that were read before. `from` is the first day that was asked for: a full month without a charge since then cost nothing. */
  result(before: LiveCost[] = [], from?: string, now = 0): LiveCost[] {
    const cents = (n: number) => Math.round(n * 100) / 100
    const mine = [...this.months].map(([month, m]): LiveCost => {
      const items = [...m.items].map(([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount)
      const rest = items.splice(9).reduce((n, x) => n + x.amount, 0)
      if (cents(rest)) items.push({ name: 'Everything else', amount: rest })
      const total = cents([...m.items.values()].reduce((a, b) => a + b, 0))
      return {
        month, currency: this.currency, total, items: items.map((x) => ({ ...x, amount: cents(x.amount) })).filter((x) => x.amount),
        projects: [...m.projects].map(([id, amount]) => ({ id, amount: cents(amount) })).filter((x) => x.amount > 0).sort((a, b) => b.amount - a.amount).slice(0, 60),
      }
    })
    const have = new Set(mine.map((m) => m.month))
    const all = [...before.filter((m) => !have.has(m.month)), ...mine].sort((a, b) => a.month.localeCompare(b.month))
    const known = new Set(all.map((m) => m.month))
    if (from && all.length)
      for (let back = 1, month; (month = monthStart(now, back).slice(0, 7)) >= from.slice(0, 7) && month > all[0]!.month; back++) if (!known.has(month)) all.push({ month, currency: this.currency, total: 0, items: [], projects: [] })
    return all.sort((a, b) => a.month.localeCompare(b.month)).slice(-24)
  }
}

// ------------------------------------------------------------------ GitHub

const REPOS = `query($login:String!,$after:String){ repositoryOwner(login:$login){ __typename login
  repositories(first:50,after:$after,ownerAffiliations:[OWNER],isArchived:false,orderBy:{field:PUSHED_AT,direction:DESC}){ pageInfo{hasNextPage endCursor}
  nodes{ nameWithOwner url isPrivate isFork pushedAt description homepageUrl primaryLanguage{name} issues(states:OPEN){totalCount} pullRequests(states:OPEN){totalCount}
    defaultBranchRef{ name target{ ... on Commit { messageHeadline committedDate url statusCheckRollup{state} } } }
    vulnerabilityAlerts(first:25,states:OPEN){ ...alerts } } } } }
fragment alerts on RepositoryVulnerabilityAlertConnection { totalCount pageInfo{hasNextPage endCursor} nodes{ number createdAt securityVulnerability{ severity package{name ecosystem} firstPatchedVersion{identifier} } securityAdvisory{summary} } }`
const MORE_ALERTS = `query($owner:String!,$name:String!,$after:String){ repository(owner:$owner,name:$name){ vulnerabilityAlerts(first:100,after:$after,states:OPEN){ ...alerts } } }
${REPOS.slice(REPOS.indexOf('fragment'))}`
interface GhRepo {
  nameWithOwner: string; url: string; isPrivate: boolean; isFork: boolean; pushedAt: string | null; description: string | null; homepageUrl: string | null
  primaryLanguage: { name: string } | null; issues: { totalCount: number } | null; pullRequests: { totalCount: number } | null
  defaultBranchRef: { name: string; target: { messageHeadline?: string; committedDate?: string; url?: string; statusCheckRollup?: { state: string } | null } | null } | null
  vulnerabilityAlerts: { totalCount: number; pageInfo?: { hasNextPage: boolean; endCursor: string }; nodes: { number: number; createdAt: string; securityVulnerability: { severity: string; package: { name: string; ecosystem: string }; firstPatchedVersion: { identifier: string } | null } | null; securityAdvisory: { summary: string } | null }[] } | null
}
const GH_STATE: Record<string, RunState> = { SUCCESS: 'ok', FAILURE: 'failed', ERROR: 'failed', PENDING: 'running', EXPECTED: 'running' }
const SEVERITY: Record<string, AlertLevel> = { CRITICAL: 'critical', HIGH: 'high', MODERATE: 'medium', LOW: 'low' }

async function github(c: Ctx, token: string): Promise<LiveResult> {
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }
  const me = await json<{ login: string; plan?: { name: string } }>(c, 'https://api.github.com/user', { headers })
  const login = c.scope || me.login
  const out = empty(login)
  if (!c.scope && me.plan) out.plan = me.plan.name[0]!.toUpperCase() + me.plan.name.slice(1)

  const repos: GhRepo[] = []
  let organization = false
  let after: string | null = null
  const blocked = new Set<string>()
  for (let page = 0; page < 4; page++) {
    const r: { data?: { repositoryOwner: { __typename: string; repositories: { pageInfo: { hasNextPage: boolean; endCursor: string }; nodes: (GhRepo | null)[] } } | null }; errors?: { message: string; path?: (string | number)[] }[] } =
      await json(c, 'https://api.github.com/graphql', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ query: REPOS, variables: { login, after } }) })
    for (const e of r.errors ?? []) for (const p of e.path ?? []) if (typeof p === 'string') blocked.add(p)
    const owner = r.data?.repositoryOwner
    if (!owner) throw new Refused(404, r.errors?.[0]?.message && !r.data ? `GitHub answered: ${cut(r.errors[0].message)}` : `GitHub has no account called "${login}", or this token cannot see it.`)
    organization = owner.__typename === 'Organization'
    repos.push(...owner.repositories.nodes.filter((x) => x !== null))
    if (!owner.repositories.pageInfo.hasNextPage) break
    after = owner.repositories.pageInfo.endCursor
  }
  if (blocked.has('vulnerabilityAlerts')) out.notes.push('Security alerts could not be read for every repository. Give the token "Dependabot alerts: Read".')

  // Each repository came with its first 25. A project that is no longer looked after can have hundreds, in no order of importance.
  const many = repos.filter((r) => r.vulnerabilityAlerts?.pageInfo?.hasNextPage)
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let r = many.shift(); r; r = many.shift()) {
      const all = r.vulnerabilityAlerts!
      const [owner, name] = r.nameWithOwner.split('/')
      for (let page = 0; page < 10 && all.pageInfo?.hasNextPage; page++) {
        const more = await optional(out, 'Some security alerts could not be read.', () => json<{ data?: { repository: { vulnerabilityAlerts: typeof all } | null } }>(c, 'https://api.github.com/graphql', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ query: MORE_ALERTS, variables: { owner, name, after: all.pageInfo!.endCursor } }) }))
        const next = more?.data?.repository?.vulnerabilityAlerts
        if (!next) break
        all.nodes.push(...next.nodes)
        all.pageInfo = next.pageInfo
      }
    }
  }))
  const unread = repos.reduce((n, r) => n + Math.max(0, (r.vulnerabilityAlerts?.totalCount ?? 0) - (r.vulnerabilityAlerts?.nodes.length ?? 0)), 0)
  if (unread) out.notes.push(`${unread} more security alerts were not read.`)

  for (const r of repos) {
    const commit = r.defaultBranchRef?.target
    const check = commit?.statusCheckRollup ? GH_STATE[commit.statusCheckRollup.state] : undefined
    const alerts = { critical: 0, high: 0, medium: 0, low: 0 }
    for (const a of r.vulnerabilityAlerts?.nodes ?? []) {
      const v = a.securityVulnerability
      if (!v) continue
      const level = SEVERITY[v.severity] ?? 'low'
      alerts[level]++
      out.alerts.push({ projectId: r.nameWithOwner, level, package: v.package.name, ecosystem: v.package.ecosystem.toLowerCase(), title: cut(a.securityAdvisory?.summary) ?? 'Known vulnerability', fixedIn: v.firstPatchedVersion?.identifier, url: `${r.url}/security/dependabot/${a.number}`, at: time(a.createdAt) ?? c.now })
    }
    out.projects.push({
      id: r.nameWithOwner, name: r.nameWithOwner.split('/')[1]!, repo: r.url, adminUrl: r.url, url: r.homepageUrl || undefined, description: cut(r.description, 200), stack: r.primaryLanguage?.name,
      private: r.isPrivate || undefined, fork: r.isFork || undefined, updatedAt: time(r.pushedAt), pulls: r.pullRequests?.totalCount ?? 0, issues: r.issues?.totalCount ?? 0,
      alerts: r.vulnerabilityAlerts ? alerts : undefined,
      check: check && { state: check, at: time(commit?.committedDate) ?? c.now, title: cut(commit?.messageHeadline), branch: r.defaultBranchRef?.name, url: `${r.url}/actions` },
    })
    if (commit?.committedDate) out.events.push({ type: 'push', state: check, at: time(commit.committedDate)!, projectId: r.nameWithOwner, title: cut(commit.messageHeadline) ?? 'Commit', branch: r.defaultBranchRef?.name, url: commit.url ?? r.url })
  }

  // Fine-grained tokens may not read check results, but they can read workflow runs, one repository at a time.
  if (blocked.has('statusCheckRollup')) {
    const recent = out.projects.slice(0, 20)
    await optional(out, 'Build results could not be read. Give the token "Actions: Read".', () => Promise.all(recent.map(async (p) => {
      const branch = repos.find((r) => r.nameWithOwner === p.id)?.defaultBranchRef?.name
      if (!branch) return
      const r = await json<{ workflow_runs: { status: string; conclusion: string | null; created_at: string; display_title: string; html_url: string }[] }>(c, `https://api.github.com/repos/${p.id}/actions/runs?per_page=1&exclude_pull_requests=true&branch=${encodeURIComponent(branch)}`, { headers })
      const run = r.workflow_runs[0]
      if (!run) return
      const state: RunState = run.status !== 'completed' ? 'running' : run.conclusion === 'success' ? 'ok' : ['cancelled', 'skipped', 'neutral', 'stale'].includes(run.conclusion ?? '') ? 'stopped' : 'failed'
      p.check = { state, at: time(run.created_at) ?? c.now, title: cut(run.display_title), branch, url: run.html_url }
    })))
  }

  await readActionsSecrets(c, out, headers)

  const year = new Date(c.now).getUTCFullYear()
  const usage = await optional(out, organization ? 'Costs could not be read. Give the token the organization permission "Administration: Read".' : 'Costs could not be read. Give the token the account permission "Plan: Read".', () =>
    Promise.all([year - 1, year].map((y) => json<{ usageItems?: { date: string; product: string; netAmount: number; repositoryName?: string }[] }>(c, `https://api.github.com/${organization ? 'organizations' : 'users'}/${encodeURIComponent(login)}/settings/billing/usage?year=${y}`, { headers }))))
  if (usage) {
    const ledger = new Ledger('USD')
    const ids = new Map(out.projects.map((p) => [p.name.toLowerCase(), p.id]))
    for (const x of usage.flatMap((u) => u.usageItems ?? [])) {
      const product = x.product[0]!.toUpperCase() + x.product.slice(1)
      ledger.add(x.date.slice(0, 7), product, x.netAmount, x.repositoryName ? ids.get(x.repositoryName.split('/').at(-1)!.toLowerCase()) : undefined)
    }
    out.costs = ledger.result()
  }
  return out
}

// ------------------------------------------------------------------ Vercel

const VERCEL_STATE: Record<string, RunState> = { READY: 'ok', ERROR: 'failed', BUILDING: 'running', INITIALIZING: 'running', QUEUED: 'running', CANCELED: 'stopped', DELETED: 'stopped', BLOCKED: 'stopped' }
interface VcProject {
  id: string; name: string; framework?: string | null; updatedAt?: number; link?: { type?: string; org?: string; repo?: string } | null
  targets?: { production?: { alias?: string[]; readyState?: string; createdAt?: number; url?: string } | null } | null
}
interface VcKey { id?: string; key: string; type?: string; target?: string | string[] | null; gitBranch?: string | null; value?: string; decrypted?: boolean }
type VcKeys = VcKey[] | { envs: VcKey[]; pagination?: { next?: number | null }; hiddenProductionEnvCount?: number }
const vercelAt = (k: VcKey) => [k.target ?? []].flat().flatMap((t) => VERCEL_AT[t] ?? [])
const vercelHides = (k: VcKey) => k.type === 'sensitive' || k.type === 'secret'
const VERCEL_AT: Record<string, LiveKey['at'][number]> = { production: 'production', preview: 'preview', development: 'local' }
interface VcDeployment { uid: string; projectId?: string; name: string; url?: string; created?: number; createdAt?: number; state?: string; readyState?: string; target?: string | null; inspectorUrl?: string; meta?: Record<string, string> }

/** How to ask Vercel, and the teams that this connection is about. */
async function vercelTeams(c: Ctx, token: string) {
  const headers = { Authorization: `Bearer ${token}` }
  const get = <T>(path: string, team?: string) => json<T>(c, `https://api.vercel.com${path}${team ? `${path.includes('?') ? '&' : '?'}teamId=${encodeURIComponent(team)}` : ''}`, { headers })
  const { teams } = await get<{ teams: { id: string; slug: string; name: string; billing?: { plan?: string } }[] }>('/v2/teams?limit=20')
  const chosen = c.scope ? teams.filter((t) => t.slug === c.scope || t.id === c.scope || t.name === c.scope) : teams
  if (c.scope && !chosen.length) throw new Refused(404, `This token sees no Vercel team called "${c.scope}".`)
  return { headers, get, chosen }
}
async function vercel(c: Ctx, token: string): Promise<LiveResult> {
  const { headers, get, chosen } = await vercelTeams(c, token)
  const out = empty(chosen.map((t) => t.name).join(', ') || 'Personal account')
  const plans = [...new Set(chosen.flatMap((t) => (t.billing?.plan ? [t.billing.plan] : [])))]
  if (plans.length) out.plan = plans.map((p) => p[0]!.toUpperCase() + p.slice(1)).join(', ')
  const ledger = new Ledger('USD')
  // The first time reads half a year. Later it is enough to start with the last month that is saved, which may have been running then.
  const last = c.before?.costs.at(-1)
  const [recent, oldest] = [monthStart(c.now, 1), monthStart(c.now, 11)]
  const since = `${last?.month}-01`
  const from = !last ? monthStart(c.now, 5) : since < oldest ? oldest : since < recent ? since : recent
  let later = false
  let read = false

  for (const team of chosen.length ? chosen.map((t) => t.id) : [undefined]) {
    const slug = chosen.find((t) => t.id === team)?.slug
    const [list, deploys] = await Promise.all([
      get<VcProject[] | { projects: VcProject[] }>('/v10/projects?limit=100', team),
      get<{ deployments: VcDeployment[] }>('/v7/deployments?limit=60', team),
    ])
    const projects = Array.isArray(list) ? list : list.projects
    for (const d of deploys.deployments) {
      const state = VERCEL_STATE[d.state ?? d.readyState ?? ''] ?? 'stopped'
      const at = d.created ?? d.createdAt
      if (!at || !d.projectId) continue
      out.events.push({ type: 'deploy', state, at, projectId: d.projectId, title: cut(d.meta?.githubCommitMessage ?? d.meta?.gitlabCommitMessage) ?? d.name, branch: d.meta?.githubCommitRef ?? d.meta?.gitlabCommitRef, url: d.inspectorUrl ?? (d.url && `https://${d.url}`), preview: d.target !== 'production' || undefined })
    }
    const mine: LiveProject[] = []
    for (const p of projects) {
      const prod = p.targets?.production
      const domains = (prod?.alias ?? []).filter((a) => !a.endsWith('.vercel.app'))
      const latest = out.events.find((e) => e.projectId === p.id && !e.preview)
      const address = domains.toSorted((a, b) => a.length - b.length)[0] ?? prod?.alias?.[0]
      mine.push({
        id: p.id, name: p.name, stack: p.framework ?? undefined, updatedAt: p.updatedAt, url: address && `https://${address}`, adminUrl: `https://vercel.com/${slug ?? 'dashboard'}${slug ? `/${p.name}` : ''}`,
        repo: p.link?.org && p.link.repo ? `https://${p.link.type?.startsWith('gitlab') ? 'gitlab' : 'github'}.com/${p.link.org}/${p.link.repo}` : undefined,
        domains: domains.length ? domains : undefined,
        deploy: latest ? { state: latest.state!, at: latest.at, title: latest.title, branch: latest.branch, url: latest.url } : prod?.readyState ? { state: VERCEL_STATE[prod.readyState] ?? 'stopped', at: prod.createdAt ?? c.now } : undefined,
      })
    }
    out.projects.push(...mine)
    await readKeys(c, out, mine, async (id) => {
      const r = await get<VcKeys>(`/v10/projects/${encodeURIComponent(id)}/env`, team)
      // Half a list would call keys missing that are there.
      if (!Array.isArray(r) && (r.pagination?.next || r.hiddenProductionEnvCount)) throw new Refused(403, 'Not all variables can be read.')
      return (Array.isArray(r) ? r : r.envs).filter((k) => k.type !== 'system').map((k) => ({ name: k.key, at: vercelAt(k), hidden: vercelHides(k) }))
    })
    const names = await optional(out, 'Domains could not be read.', () => get<{ domains: { name: string; expiresAt?: number | null; renew?: boolean; boughtAt?: number | null }[] }>('/v5/domains?limit=100', team))
    for (const x of names?.domains ?? []) out.domains.push({ name: x.name, expiresOn: x.expiresAt ? day(x.expiresAt) : undefined, autoRenew: x.renew, registrar: x.boughtAt ? 'Vercel' : undefined })

    await optional(out, 'Costs could not be read. Vercel only shares them for paid teams, with a token that may see billing.', async () => {
      try {
        const res = await call(c, `https://api.vercel.com/v1/billing/charges?from=${from}T00:00:00.000Z&to=${new Date(c.now).toISOString()}${team ? `&teamId=${encodeURIComponent(team)}` : ''}`, { headers })
        for (const line of (await res.text()).split('\n')) {
          if (!line.trim()) continue
          const x = JSON.parse(line) as { BilledCost: number; ChargePeriodStart: string; ServiceName?: string; ChargeDescription?: string; Tags?: { ProjectId?: string } }
          ledger.add(x.ChargePeriodStart.slice(0, 7), x.ServiceName ?? x.ChargeDescription ?? 'Other', x.BilledCost, x.Tags?.ProjectId)
        }
        read = true
      } catch (e) {
        // Not allowed stays that way. Anything else is over soon, and a sum without this team would be wrong.
        if (!(e instanceof Refused && [400, 402, 403, 404].includes(e.status))) later = true
        throw e
      }
    })
  }
  // When no team shares its costs any more, a month without charges is unknown, and not free.
  out.costs = later || !read ? (c.before?.costs ?? []) : ledger.result(c.before?.costs, from, c.now)
  return out
}

// ------------------------------------------------------------------ Netlify

const netlifyState = (s?: string): RunState => (s === 'ready' ? 'ok' : s === 'error' || s === 'rejected' ? 'failed' : s ? 'running' : 'stopped')
interface NfDeploy { id: string; state?: string; title?: string | null; branch?: string; context?: string; created_at?: string; published_at?: string | null; admin_url?: string; error_message?: string | null; skipped?: boolean | null }
interface NfSite {
  id: string; name: string; url?: string; ssl_url?: string; admin_url?: string; custom_domain?: string | null; domain_aliases?: string[] | null; updated_at?: string; account_slug?: string
  published_deploy?: NfDeploy | null; build_settings?: { repo_url?: string | null } | null
}
const NETLIFY_AT: Record<string, LiveKey['at']> = { all: ['production', 'preview', 'local'], production: ['production'], 'deploy-preview': ['preview'], 'branch-deploy': ['preview'], branch: ['preview'], dev: ['local'], 'dev-server': ['local'] }
interface NfKey { key: string; is_secret?: boolean; values?: { context?: string; value?: string }[] }
async function netlify(c: Ctx, token: string): Promise<LiveResult> {
  const headers = { Authorization: `Bearer ${token}` }
  const get = <T>(path: string) => json<T>(c, `https://api.netlify.com/api/v1${path}`, { headers })
  const accounts = await get<{ name: string; slug: string; type_name?: string }[]>('/accounts')
  const chosen = c.scope ? accounts.filter((a) => a.slug === c.scope || a.name === c.scope) : accounts
  if (c.scope && !chosen.length) throw new Refused(404, `This token sees no Netlify team called "${c.scope}".`)
  const out = empty(chosen.map((a) => a.name).join(', ') || 'Netlify')
  out.plan = [...new Set(chosen.flatMap((a) => (a.type_name ? [a.type_name] : [])))].join(', ') || undefined
  out.notes.push('Netlify does not share costs. Type the price into the Netlify service yourself.')
  const sites = (await get<NfSite[]>('/sites?per_page=100')).filter((s) => !c.scope || chosen.some((a) => a.slug === s.account_slug)).sort((a, b) => (time(b.updated_at) ?? 0) - (time(a.updated_at) ?? 0))
  for (const s of sites) {
    const d = s.published_deploy
    const domains = [s.custom_domain, ...(s.domain_aliases ?? [])].filter((x): x is string => !!x)
    out.projects.push({
      id: s.id, name: s.name, url: s.ssl_url ?? s.url, adminUrl: s.admin_url, updatedAt: time(s.updated_at), repo: s.build_settings?.repo_url ? repoUrl(s.build_settings.repo_url) : undefined, domains: domains.length ? domains : undefined,
      deploy: d ? { state: netlifyState(d.state), at: time(d.published_at) ?? time(d.created_at) ?? c.now, title: cut(d.title), branch: d.branch, url: d.admin_url } : undefined,
    })
  }
  await optional(out, 'Some deploys could not be read.', () => Promise.all(sites.slice(0, 12).map(async (s) => {
    const list = (await get<NfDeploy[]>(`/sites/${s.id}/deploys?per_page=6`)).filter((d) => !d.skipped)
    for (const d of list) out.events.push({ type: 'deploy', state: netlifyState(d.state), at: time(d.created_at) ?? c.now, projectId: s.id, title: cut(d.title ?? d.error_message) ?? s.name, branch: d.branch, url: d.admin_url, preview: d.context !== 'production' || undefined })
    // The published deploy is the last good one, so a newer failed one would go unnoticed.
    const last = list.find((d) => d.context === 'production')
    if (last) out.projects.find((p) => p.id === s.id)!.deploy = { state: netlifyState(last.state), at: time(last.created_at) ?? c.now, title: cut(last.title ?? last.error_message), branch: last.branch, url: last.admin_url }
  })))
  await readKeys(c, out, out.projects, async (id) =>
    (await get<NfKey[]>(`/sites/${encodeURIComponent(id)}/env`)).map((k) => ({ name: k.key, at: (k.values ?? []).flatMap((v) => NETLIFY_AT[v.context ?? ''] ?? []), hidden: k.is_secret })))
  return out
}

// ------------------------------------------------------------------ Sentry

async function sentry(c: Ctx, token: string): Promise<LiveResult> {
  const headers = { Authorization: `Bearer ${token}` }
  const all = await json<{ slug: string; name: string; links?: { regionUrl?: string } }[]>(c, 'https://sentry.io/api/0/organizations/', { headers })
  const orgs = c.scope ? all.filter((o) => o.slug === c.scope || o.name === c.scope) : all
  if (!orgs.length) throw new Refused(404, c.scope ? `This token sees no Sentry organization called "${c.scope}".` : 'This token sees no Sentry organization.')
  const out = empty(orgs.map((o) => o.name).join(', '))
  for (const o of orgs.slice(0, 5)) {
    const base = o.links?.regionUrl && CONNECTOR_HOSTS.includes(o.links.regionUrl) ? o.links.regionUrl : 'https://sentry.io'
    const [projects, issues] = await Promise.all([
      json<{ id: string; slug: string; name: string; platform?: string | null }[]>(c, `${base}/api/0/organizations/${o.slug}/projects/`, { headers }),
      json<{ id: string; title: string; count: string; userCount: number; lastSeen: string; permalink: string; level?: string; project: { id: string } }[]>(c, `${base}/api/0/organizations/${o.slug}/issues/?statsPeriod=14d&sort=date&limit=100&query=${encodeURIComponent('is:unresolved')}`, { headers }),
    ])
    if (issues.length === 100) out.notes.push(`${o.name} has more than 100 open errors. Only the latest 100 are counted.`)
    for (const p of projects) {
      const mine = issues.filter((i) => i.project.id === p.id)
      out.projects.push({ id: p.id, name: p.name, stack: p.platform ?? undefined, adminUrl: `https://${o.slug}.sentry.io/projects/${p.slug}/`, errors: { open: mine.length, events: mine.reduce((n, i) => n + (Number(i.count) || 0), 0), users: mine.reduce((n, i) => Math.max(n, i.userCount || 0), 0) }, updatedAt: time(mine[0]?.lastSeen) })
    }
    for (const i of issues.slice(0, 40)) out.events.push({ type: 'error', state: 'failed', at: time(i.lastSeen) ?? c.now, projectId: i.project.id, title: cut(i.title) ?? 'Error', url: i.permalink, count: Number(i.count) || undefined })
  }
  return out
}

// ------------------------------------------------------------------ AWS

function awsKeys(secret: string): AwsKeys | null {
  try {
    const k = JSON.parse(secret) as Partial<AwsKeys> | null
    return typeof k?.accessKeyId === 'string' && typeof k.secretAccessKey === 'string' ? (k as AwsKeys) : null
  } catch {
    return null
  }
}

/** AWS bills each look at the costs, so they are read once a day. Everything else there is free to ask. */
const COSTS_EVERY = 24 * 3600000
const CE_HELP = 'The user needs the permission ce:GetCostAndUsage, and Cost Explorer has to be switched on once in the AWS billing console.'

async function aws(c: Ctx, secret: string): Promise<LiveResult> {
  const keys = awsKeys(secret)
  if (!keys) throw new Refused(0, 'The saved AWS access key is damaged. Save it again.')
  const out = empty(c.scope || 'AWS account')
  const read = c.before?.costsAt ?? c.before?.at ?? 0
  let costs: Refused | undefined
  if (c.now - read < COSTS_EVERY - 60000) {
    out.costs = c.before!.costs
    out.costsAt = read
    out.notes.push(...c.before!.notes.filter((x) => x.startsWith('Costs')))
  } else {
    out.costsAt = c.now
    try {
      await awsCosts(c, keys, out)
    } catch (e) {
      // A user that may only see Amplify is fine too.
      if (!(e instanceof Refused) || e.status !== 403) throw e
      costs = e
      out.costs = c.before?.costs ?? []
      out.notes.push(`Costs could not be read. ${CE_HELP}`)
    }
  }
  const told = await amplify(c, keys, out)
  // Only the look at the costs says for sure that a key is dead, and that one may have been skipped.
  if (told === 'unknown' && out.costsAt !== c.now) throw new Refused(401, 'AWS did not accept this access key. It may have been deleted or switched off.')
  const seen = told === 'read'
  if (!seen && costs) throw new Refused(403, `AWS did not allow this. ${CE_HELP}`)
  if (!seen && out.costs.some((m) => m.items.some((x) => /amplify/i.test(x.name)))) out.notes.push('Your apps on AWS Amplify could not be read. Give the user in AWS the policy that the form for a new AWS account shows.')
  return out
}

/** One request, which AWS bills at $0.01: a year of monthly costs by service. */
async function awsCosts(c: Ctx, keys: AwsKeys, out: LiveResult): Promise<void> {
  const ledger = new Ledger('USD')
  const url = 'https://ce.us-east-1.amazonaws.com/'
  const start = monthStart(c.now, 11)
  const body = JSON.stringify({ TimePeriod: { Start: start, End: day(c.now) }, Granularity: 'MONTHLY', Metrics: ['UnblendedCost'], GroupBy: [{ Type: 'DIMENSION', Key: 'SERVICE' }] })
  const headers = await signAws({ method: 'POST', url, body, headers: { 'Content-Type': 'application/x-amz-json-1.1', 'X-Amz-Target': 'AWSInsightsIndexService.GetCostAndUsage' } }, keys, 'us-east-1', 'ce', c.now)
  const r = await json<{ NextPageToken?: string; ResultsByTime: { TimePeriod: { Start: string }; Groups: { Keys: string[]; Metrics: { UnblendedCost: { Amount: string } } }[] }[] }>(c, url, { method: 'POST', headers, body })
  for (const m of r.ResultsByTime) for (const g of m.Groups) ledger.add(m.TimePeriod.Start.slice(0, 7), (g.Keys[0] ?? 'Other').replace(/^(Amazon|AWS) /, ''), Number(g.Metrics.UnblendedCost.Amount))
  if (r.NextPageToken) out.notes.push('Costs: AWS had more services than fit in one answer, so the smallest ones are missing.')
  out.costs = ledger.result(c.before?.costs, start, c.now)
}

/** Amazon writes times as seconds, and sometimes as text. */
type AwsTime = number | string | null
const awsTime = (t?: AwsTime): number | undefined => time(typeof t === 'number' ? Math.round(t * 1000) : t)
interface AhApp { appId: string; name: string; repository?: string; updateTime?: AwsTime; defaultDomain?: string; environmentVariables?: Record<string, unknown> | null; productionBranch?: { branchName?: string } | null }
interface AhBranch { branchName: string; stage?: string; framework?: string; updateTime?: AwsTime; environmentVariables?: Record<string, unknown> | null; backend?: { stackArn?: string } | null }
interface AhJob { commitMessage?: string; startTime?: AwsTime; endTime?: AwsTime; status?: string }
interface AhDomain { domainName: string; domainStatus?: string; subDomains?: { subDomainSetting?: { prefix?: string; branchName?: string } }[] }
const ahState = (s?: string): RunState => (s === 'SUCCEED' ? 'ok' : s === 'FAILED' ? 'failed' : s?.startsWith('CANCEL') ? 'stopped' : 'running')

interface AmApp { AppName: string; UpdatedAt?: AwsTime; CreatedAt?: AwsTime; SourceConfig?: { GitHubSource?: { RepositoryUrl?: string }; GitLabSource?: { RepositoryUrl?: string } } | null }
interface AmEnvironment { EnvironmentName: string; Type?: string }
interface AmDeployment { EnvironmentName: string; Status?: string; CreatedAt?: AwsTime; EndedAt?: AwsTime; DomainName?: string; Description?: string; SourceConfig?: { GitSource?: { GitRef?: string; CommitMessage?: string } } | null }
const AM_STATE: Record<string, RunState> = { SUCCEEDED: 'ok', FAILED: 'failed', QUEUED: 'running', IN_PROGRESS: 'running' }

/** The apps of both kinds of Amplify, from every region. The values of variables come along, and are dropped right here. Says whether the key may read them, is known but may not, or is not known anywhere. */
async function amplify(c: Ctx, keys: AwsKeys, out: LiveResult): Promise<'read' | 'known' | 'unknown'> {
  type Place = (typeof AMPLIFY)[number]
  const get = async <T>(at: Place, path: string): Promise<T> => json<T>(c, at.host + path, { headers: await signAws({ method: 'GET', url: at.host + path, headers: {}, body: '' }, keys, at.region, at.service, c.now) })
  const all = async <T>(at: Place, path: string, key: string, size = 50): Promise<T[]> => {
    const list: T[] = []
    let after = ''
    for (let i = 0; i < 10; i++) {
      const r = await get<Record<string, unknown>>(at, `${path}?maxResults=${size}${after && `&nextToken=${encodeURIComponent(after)}`}`)
      list.push(...((r[key] as T[] | undefined) ?? []))
      after = String(r.nextToken ?? r.NextToken ?? '')
      if (!after) break
    }
    return list
  }
  let told: 'read' | 'known' | 'unknown' = 'unknown'
  const found: { at: Place; app: AhApp | AmApp; updated: number }[] = []
  await sixAtATime([...AMPLIFY, ...AMPLIFY_HOSTING], async (at) => {
    try {
      const apps = at.service === 'amplify' ? await all<AhApp>(at, '/apps', 'apps', 100) : await all<AmApp>(at, '/apps', 'Apps')
      told = 'read'
      for (const app of apps) found.push({ at, app, updated: awsTime('appId' in app ? app.updateTime : (app.UpdatedAt ?? app.CreatedAt)) ?? 0 })
    } catch (e) {
      if (!(e instanceof Refused)) throw e
      // Not allowed, or a region that this account has not switched on.
      if (e.status === 401) return
      if (told === 'unknown') told = 'known'
      if ([400, 403, 404].includes(e.status)) return
      // Out of reach for a moment. What is there did not go away.
      const own = `${at.service}/${at.region}/`
      const was = c.before?.projects.filter((p) => p.id.startsWith(own)) ?? []
      out.projects.push(...was)
      out.events.push(...(c.before?.events.filter((x) => x.projectId?.startsWith(own)) ?? []))
      if (was.length) out.notes.push(`AWS Amplify in ${at.region} did not answer, so its apps are shown as they were.`)
    }
  })

  const names = new Map<string, LiveKey[]>()
  const mine: LiveProject[] = []
  await sixAtATime(found.sort((a, b) => b.updated - a.updated), async ({ at, app, updated }) => {
    const console = `https://${at.region}.console.aws.amazon.com/amplify/`
    const late = mine.length >= 40
    const ask = <T>(fn: () => Promise<T>): Promise<T | undefined> => (late ? Promise.resolve(undefined) : optional(out, 'Some details of your apps on AWS Amplify could not be read.', fn))
    if ('appId' in app) {
      const id = `${at.service}/${at.region}/${app.appId}`
      const p: LiveProject = { id, name: app.name, description: 'AWS Amplify Hosting', adminUrl: `${console}apps/${encodeURIComponent(app.appId)}/overview`, repo: app.repository && repoUrl(app.repository), updatedAt: updated || undefined }
      mine.push(p)
      const path = `/apps/${encodeURIComponent(app.appId)}`
      const branches = (await ask(() => all<AhBranch>(at, `${path}/branches`, 'branches'))) ?? []
      const live = branches.find((b) => b.branchName === app.productionBranch?.branchName) ?? branches.find((b) => b.stage === 'PRODUCTION') ?? (branches.length === 1 ? branches[0] : undefined)
      const own = ((await ask(() => all<AhDomain>(at, `${path}/domains`, 'domainAssociations'))) ?? []).filter((x) => x.domainStatus === 'AVAILABLE')
        .flatMap((x) => (x.subDomains ?? []).filter((s) => !live || s.subDomainSetting?.branchName === live.branchName).map((s) => [s.subDomainSetting?.prefix, x.domainName].filter(Boolean).join('.')))
      const main = live?.branchName ?? app.productionBranch?.branchName
      const url = own.toSorted((a, b) => a.length - b.length)[0] ?? (main && app.defaultDomain ? `${main.replaceAll('/', '-')}.${app.defaultDomain}` : undefined)
      Object.assign(p, { url: url && `https://${url}`, domains: own.length ? own : undefined, stack: live?.framework || undefined })
      const others = branches.filter((b) => b !== live).sort((a, b) => (awsTime(b.updateTime) ?? 0) - (awsTime(a.updateTime) ?? 0)).slice(0, 2)
      for (const b of live ? [live, ...others] : others) {
        const jobs = (await ask(() => get<{ jobSummaries?: AhJob[] }>(at, `${path}/branches/${encodeURIComponent(b.branchName)}/jobs?maxResults=${b === live ? 8 : 3}`)))?.jobSummaries ?? []
        const runs = jobs.map((j): LiveRun => ({ state: ahState(j.status), at: awsTime(j.endTime) ?? awsTime(j.startTime) ?? c.now, title: cut(j.commitMessage), branch: b.branchName, url: p.adminUrl }))
        if (b === live) p.deploy = runs[0]
        for (const r of runs) out.events.push({ ...r, type: 'deploy', projectId: id, title: r.title ?? app.name, preview: b !== live || undefined })
      }
      // With a backend from Amplify Gen 2 the secrets are somewhere else, and half a list would call keys missing that are there.
      if (live && !branches.some((b) => b.backend?.stackArn)) names.set(id, [
        ...Object.keys(app.environmentVariables ?? {}).map((name): LiveKey => ({ name, at: ['production', 'preview'] })),
        ...branches.flatMap((b) => Object.keys(b.environmentVariables ?? {}).map((name): LiveKey => ({ name, at: [b === live ? 'production' : 'preview'] }))),
      ])
      return
    }
    const id = `${at.service}/${at.region}/${app.AppName}`
    const from = app.SourceConfig?.GitHubSource?.RepositoryUrl ?? app.SourceConfig?.GitLabSource?.RepositoryUrl
    const p: LiveProject = { id, name: app.AppName, description: 'AWS Amplify', adminUrl: console, repo: from && repoUrl(from), updatedAt: updated || undefined }
    mine.push(p)
    const path = `/apps/${encodeURIComponent(app.AppName)}`
    const envs = (await ask(() => all<AmEnvironment>(at, `${path}/environments`, 'Environments'))) ?? []
    const live = envs.find((e) => e.Type === 'PRODUCTION')
    const [runs, domains, aliases, more] = await Promise.all([
      ask(() => get<{ Deployments?: AmDeployment[] }>(at, `${path}/deployments?maxResults=12`)),
      ask(() => all<{ DomainName: string; DomainStatus?: string; Routing?: { alias?: unknown } }>(at, `${path}/domains`, 'DomainAssociations')),
      live && ask(() => all<{ Url?: string }>(at, `${path}/environments/${encodeURIComponent(live.EnvironmentName)}/aliases`, 'Aliases')),
      ask(() => get<{ Backend?: { DatabaseUsage?: { MonthlyBackendCapacityUnitHours?: number } | null } | null }>(at, path)),
    ])
    const own = (domains ?? []).filter((x) => x.DomainStatus === 'ACTIVE' && x.Routing?.alias).map((x) => x.DomainName)
    const list = (runs?.Deployments ?? []).map((x) => ({ x, at: awsTime(x.EndedAt) ?? awsTime(x.CreatedAt) ?? c.now })).sort((a, b) => b.at - a.at)
    const newest = list.find(({ x }) => x.EnvironmentName === live?.EnvironmentName)
    const url = [...own, ...(aliases ?? []).flatMap((x) => (x.Url ? [x.Url.replace(/^https?:\/\//, '').replace(/\/$/, '')] : []))].toSorted((a, b) => Number(own.includes(b)) - Number(own.includes(a)) || a.length - b.length)[0] ?? newest?.x.DomainName
    const hours = more?.Backend?.DatabaseUsage?.MonthlyBackendCapacityUnitHours
    Object.assign(p, {
      url: url && `https://${url}`, domains: own.length ? own : undefined,
      description: more?.Backend ? `AWS Amplify with a database${hours === undefined ? '' : `, which used ${Math.round(hours * 10) / 10} hours this month`}` : p.description,
    })
    for (const { x, at: when } of list) {
      const run: LiveRun = { state: AM_STATE[x.Status ?? ''] ?? 'stopped', at: when, title: cut(x.SourceConfig?.GitSource?.CommitMessage) ?? cut(x.Description), branch: x.SourceConfig?.GitSource?.GitRef, url: console }
      if (x === newest?.x) p.deploy = run
      out.events.push({ ...run, type: 'deploy', projectId: id, title: run.title ?? app.AppName, preview: x.EnvironmentName !== live?.EnvironmentName || undefined })
    }
    if (live && !late) {
      const lists = await ask(() => Promise.all([live, ...envs.filter((e) => e.Type === 'PREVIEW').slice(0, 1)].map(async (e) =>
        (await all<{ Key: string; Type?: string }>(at, `${path}/environments/${encodeURIComponent(e.EnvironmentName)}/environment-variables`, 'EnvironmentVariables')).map((k): LiveKey => ({ name: k.Key, at: [e === live ? 'production' : 'preview'], hidden: k.Type === 'SENSITIVE' || undefined })))))
      if (lists) names.set(id, lists.flat())
    }
  })
  if (found.length > 40) out.notes.push('You have many apps on AWS Amplify. Releases and variables are read for the 40 that changed last.')
  out.projects.push(...mine)
  await readKeys(c, out, mine, (id) => Promise.resolve(names.get(id)))
  return told
}

// ------------------------------------------------------------------ Cloudflare

interface CfAnswer<T> { result: T[] | null; result_info?: { total_count?: number; total_pages?: number; cursor?: string } }
interface CfRun { url?: string; environment?: string; created_on?: string; latest_stage?: { name?: string; status?: string; started_on?: string | null; ended_on?: string | null } | null; deployment_trigger?: { metadata?: { branch?: string; commit_message?: string } } | null }
interface CfPages {
  name: string; subdomain?: string; domains?: string[]; created_on?: string; latest_deployment?: CfRun | null; canonical_deployment?: CfRun | null
  source?: { type?: string; config?: { owner?: string; repo_name?: string } } | null
  deployment_configs?: Partial<Record<'production' | 'preview', { env_vars?: Record<string, { type?: string } | null> | null }>>
}
interface CfWorker { id?: string; name: string; updated_on?: string; deployed_on?: string | null; subdomain?: { enabled?: boolean; url?: string } | null; references?: { domains?: { hostname?: string }[] } | null }
interface CfBinding { name?: string; type?: string; database_id?: string; id?: string; bucket_name?: string; queue_name?: string }
interface CfDeployed { created_on?: string; source?: string; annotations?: Record<string, string> | null }
interface CfBuild { build_outcome?: string | null; status?: string; created_on?: string; running_on?: string | null; stopped_on?: string | null; pull_request?: unknown; build_trigger_metadata?: { branch?: string; commit_message?: string } | null; trigger?: { branch_includes?: string[] } | null }
interface CfSubscription { price?: number; currency?: string; frequency?: string; state?: string; current_period_start?: string; rate_plan?: { public_name?: string } | null; zone?: { name?: string } | null }
const CF_DAYS = 7
const BUILDS = 'Workers Builds Configuration'
const CF_TRAFFIC = `query($account: string, $from: string, $to: string) { viewer { accounts(filter: {accountTag: $account}) { workersInvocationsAdaptive(limit: 5000, filter: {datetime_geq: $from, datetime_leq: $to}) { sum { requests errors } dimensions { scriptName } } } } }`
const CF_MONTHS: Record<string, number> = { weekly: 12 / 52, monthly: 1, quarterly: 3, yearly: 12 }
const mb = (bytes: number) => (bytes >= 1e9 ? `${Math.round(bytes / 1e8) / 10} GB` : bytes >= 1e6 ? `${Math.round(bytes / 1e6)} MB` : 'less than 1 MB')

const firstLine = (s?: string) => s?.split('\n')[0]?.trim().slice(0, 200) || undefined
const since = (s?: string | null) => Date.parse(s ?? '') || 0
function cfRun(x: CfRun | null | undefined): LiveRun | undefined {
  const s = x?.latest_stage
  if (!x || !s) return undefined
  // Each step ends with its own success. Only the last one says that the release is out.
  const state: RunState = s.status === 'failure' ? 'failed' : s.status === 'canceled' || s.status === 'skipped' ? 'stopped' : s.status === 'success' && s.name === 'deploy' ? 'ok' : 'running'
  const meta = x.deployment_trigger?.metadata
  return { state, at: since(s.ended_on) || since(s.started_on) || since(x.created_on), title: firstLine(meta?.commit_message), branch: meta?.branch, url: x.url }
}

/** What the plans cost each month. A plan for a year counts with a twelfth. What is used beyond a plan is not in there, because Cloudflare tells nobody. */
async function cfPlans(c: Ctx, out: LiveResult, accounts: string[], all: <T>(path: string, size?: number) => Promise<T[]>, missing: Set<string>): Promise<void> {
  const ledger = new Map<string, Ledger>()
  const names = new Set<string>()
  let read = 0
  for (const id of accounts) {
    const list = await all<CfSubscription>(`/accounts/${id}/subscriptions`, 50).catch((e: unknown) => {
      if (!(e instanceof Refused)) throw e
      if (e.status === 401 || e.status === 403) missing.add('Billing')
      return undefined
    })
    if (!list) continue
    read++
    for (const x of list) {
      const months = CF_MONTHS[x.frequency ?? 'monthly']
      if (!x.price || !months || !/^(Paid|Provisioned|AwaitingPayment)$/.test(x.state ?? 'Paid')) continue
      const name = [x.rate_plan?.public_name ?? 'Plan', x.zone?.name && `for ${x.zone.name}`].filter(Boolean).join(' ')
      names.add(name)
      const currency = /^[A-Z]{3}$/.test(x.currency ?? '') ? x.currency! : 'USD'
      const own = ledger.get(currency) ?? new Ledger(currency)
      ledger.set(currency, own)
      for (const back of [0, 1]) if (!back || (x.current_period_start && since(x.current_period_start) < Date.parse(monthStart(c.now)))) own.add(monthStart(c.now, back).slice(0, 7), name, x.price / months)
    }
  }
  if (!read) return void (out.costs = c.before?.costs ?? [])
  // Costs are in one currency. Cloudflare charges in US dollars.
  const main = ledger.get('USD') ?? [...ledger.values()][0] ?? new Ledger('USD')
  out.costs = main.result(c.before?.costs, monthStart(c.now, 1), c.now)
  out.plan = names.size ? cut([...names].join(', ')) : read === accounts.length ? 'Free' : undefined
}

async function cloudflare(c: Ctx, token: string): Promise<LiveResult> {
  const headers = { Authorization: `Bearer ${token}` }
  const all = async <T>(path: string, size?: number): Promise<T[]> => {
    const out: T[] = []
    for (let page = 1; page <= 20; page++) {
      const r = await json<CfAnswer<T>>(c, `https://api.cloudflare.com/client/v4${path}?${size ? `per_page=${size}&` : ''}page=${page}`, { headers })
      out.push(...(r.result ?? []))
      const i = r.result_info
      if (!r.result?.length || (i?.total_pages ? page >= i.total_pages : i?.total_count !== undefined ? out.length >= i.total_count : !size || r.result.length < size)) break
    }
    return out
  }
  const seen = await all<{ id: string; name: string }>('/accounts', 50)
  const chosen = c.scope ? seen.filter((a) => a.id === c.scope || a.name.toLowerCase() === c.scope!.toLowerCase()) : seen
  if (!chosen.length) throw new Refused(404, seen.length ? `This token sees no account called "${c.scope}". It sees ${seen.map((a) => a.name).join(', ')}.` : 'This token sees no Cloudflare account. Give it the permission "Account Settings: Read".')
  const out = empty(chosen.map((a) => a.name).join(', '))
  const missing = new Set<string>()
  // Cloudflare answers 1200 questions in 5 minutes, and each Worker takes three.
  let left = 40
  for (const a of chosen) {
    const at = `https://dash.cloudflare.com/${encodeURIComponent(a.id)}`
    for (const p of (await optional(out, 'Pages projects could not be read. Give the token "Cloudflare Pages: Read".', () => all<CfPages>(`/accounts/${a.id}/pages/projects`))) ?? []) {
      const id = `pages/${a.id}/${p.name}`
      const newest = p.latest_deployment?.environment === 'production' ? p.latest_deployment : p.canonical_deployment
      const repo = p.source?.config
      const own = (p.domains ?? []).filter((x) => x !== p.subdomain)
      const keys = new Map<string, LiveKey>()
      for (const where of ['production', 'preview'] as const)
        for (const [name, v] of Object.entries(p.deployment_configs?.[where]?.env_vars ?? {})) {
          if (!/^[\w.-]{1,200}$/.test(name) || HOST_OWN.test(name)) continue
          const k = keys.get(name) ?? { name, at: [] }
          k.at.push(where)
          if (where === 'production' && v?.type === 'secret_text') k.hidden = true
          keys.set(name, k)
        }
      out.projects.push({
        id, name: p.name, description: 'Cloudflare Pages', url: own[0] ?? p.subdomain ? `https://${own[0] ?? p.subdomain}` : undefined, adminUrl: `${at}/pages/view/${encodeURIComponent(p.name)}`, domains: own,
        repo: repo?.owner && repo.repo_name ? repoUrl(`https://${p.source?.type === 'gitlab' ? 'gitlab.com' : 'github.com'}/${repo.owner}/${repo.repo_name}`) : undefined,
        updatedAt: cfRun(newest)?.at || since(p.created_on) || undefined, deploy: cfRun(newest), keys: [...keys.values()].sort((x, y) => x.name.localeCompare(y.name)),
      })
      for (const d of new Set([p.latest_deployment, p.canonical_deployment])) {
        const run = cfRun(d)
        if (run?.at) out.events.push({ type: 'deploy', state: run.state, at: run.at, projectId: id, title: run.title ?? p.name, branch: run.branch, url: run.url, preview: d?.environment === 'preview' || undefined })
      }
    }
    const workers = (await optional(out, 'Workers could not be read. Give the token "Workers Scripts: Read".', () => all<CfWorker>(`/accounts/${a.id}/workers/workers`, 100))) ?? []
    const released = new Map<LiveProject, CfWorker>()
    for (const w of workers) {
      const own = (w.references?.domains ?? []).flatMap((x) => x.hostname ?? []).sort((x, y) => x.length - y.length)
      const free = w.subdomain?.enabled && w.subdomain.url ? w.subdomain.url.replace(/^https?:\/\//, '') : undefined
      const url = own[0] ?? free
      const p: LiveProject = { id: `worker/${a.id}/${w.name}`, name: w.name, description: 'Cloudflare Worker', url: url && `https://${url}`, domains: own.length ? own : undefined, adminUrl: `${at}/workers/services/view/${encodeURIComponent(w.name)}/production`, updatedAt: since(w.deployed_on) || since(w.updated_on) || undefined }
      released.set(p, w)
      out.projects.push(p)
    }
    if (!released.size) continue
    // Each of these is nice to have, and an older token may not know some of them. What is missing is said once, at the end.
    const extra = async <T>(name: string, ask: () => Promise<T>): Promise<T | undefined> => ask().catch((e: unknown) => {
      if (!(e instanceof Refused)) throw e
      // A token that belongs to an account and to nobody gets a 401 for builds, whatever it may do.
      if (name && (e.status === 403 || (e.status === 401 && name !== BUILDS))) missing.add(name)
      return undefined
    })
    const account = `https://api.cloudflare.com/client/v4/accounts/${a.id}`
    const to = new Date(c.now)
    const [databases, traffic, tags] = await Promise.all([
      extra('D1', () => all<{ uuid: string; name: string; file_size?: number }>(`/accounts/${a.id}/d1/database`, 100)),
      extra('Account Analytics', () => json<{ data?: { viewer?: { accounts?: { workersInvocationsAdaptive?: { sum?: { requests?: number; errors?: number }; dimensions?: { scriptName?: string } }[] }[] } } | null; errors?: { message?: string; extensions?: { code?: string } }[] | null }>(c, 'https://api.cloudflare.com/client/v4/graphql', {
        method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ query: CF_TRAFFIC, variables: { account: a.id, from: new Date(c.now - CF_DAYS * 86400000).toISOString(), to: to.toISOString() } }),
      })),
      extra('', () => all<{ id: string; tag?: string }>(`/accounts/${a.id}/workers/scripts`)),
    ])
    // A question that is not allowed comes back as 200 with nothing in it.
    const rows = traffic?.data?.viewer?.accounts?.[0]?.workersInvocationsAdaptive
    if (traffic?.errors?.some((e) => e.extensions?.code === 'authz' || /not authorized|permission|does not have access/i.test(e.message ?? ''))) missing.add('Account Analytics')
    const worth = [...released].filter(([p]) => c.mine?.(p) ?? true).sort(([x], [y]) => (y.updatedAt ?? 0) - (x.updatedAt ?? 0)).slice(0, left)
    left -= worth.length
    await sixAtATime(worth, async ([p, w]) => {
      const script = `${account}/workers/scripts/${encodeURIComponent(w.name)}`
      const tag = tags?.find((x) => x.id === w.name)?.tag
      const [settings, deployed, builds] = await Promise.all([
        extra('', () => json<{ result?: { bindings?: CfBinding[] | null } | null }>(c, `${script}/settings`, { headers })),
        extra('', () => json<{ result?: { deployments?: CfDeployed[] } | null }>(c, `${script}/deployments?per_page=10`, { headers })),
        tag ? extra(BUILDS, () => json<CfAnswer<CfBuild>>(c, `${account}/builds/workers/${encodeURIComponent(tag)}/builds?per_page=10`, { headers })) : undefined,
      ])
      const bindings = settings?.result?.bindings
      if (bindings) {
        // The values of plain variables come along. Only the names go on from here.
        p.keys = bindings.flatMap((b): LiveKey[] => (b.name && /^(plain_text|json|secret_\w+|secrets_store_secret)$/.test(b.type ?? '') && /^[\w.-]{1,200}$/.test(b.name) && !HOST_OWN.test(b.name) ? [{ name: b.name, at: ['production'], ...(b.type!.startsWith('secret') && { hidden: true }) }] : [])).sort((x, y) => x.name.localeCompare(y.name))
        const has = (type: string) => bindings.filter((b) => b.type === type)
        const uses = [
          ...has('d1').map((b) => databases?.find((x) => x.uuid === (b.database_id ?? b.id))).map((x) => (x ? `the D1 database ${x.name}${x.file_size ? ` (${mb(x.file_size)})` : ''}` : 'a D1 database')),
          ...has('r2_bucket').map((b) => `the R2 storage ${b.bucket_name ?? ''}`.trim()),
          ...(has('kv_namespace').length ? [has('kv_namespace').length === 1 ? 'a KV store' : `${has('kv_namespace').length} KV stores`] : []),
          ...(has('durable_object_namespace').length ? ['Durable Objects'] : []), ...has('queue').map((b) => `the queue ${b.queue_name ?? ''}`.trim()), ...(has('ai').length ? ['Workers AI'] : []),
        ]
        if (uses.length) p.description = cut(`Cloudflare Worker with ${[...new Set(uses)].join(', ').replace(/, ([^,]*)$/, ' and $1')}`, 200)
      }
      if (rows) {
        const own = rows.filter((x) => x.dimensions?.scriptName === w.name)
        const sum = (f: 'requests' | 'errors') => own.reduce((n, x) => n + (Number(x.sum?.[f]) || 0), 0)
        p.traffic = { requests: sum('requests'), failed: sum('errors'), days: CF_DAYS }
      }
      const event = (run: LiveRun, title: string, preview?: boolean) => out.events.push({ ...run, type: 'deploy', projectId: p.id, title, preview: preview || undefined })
      const made = (builds?.result ?? []).map((b): LiveRun & { preview: boolean; from: number; to: number } => ({
        state: b.build_outcome === 'success' ? 'ok' : b.build_outcome === 'fail' || b.build_outcome === 'terminated' ? 'failed' : b.build_outcome || b.status === 'stopped' ? 'stopped' : 'running', at: since(b.stopped_on) || since(b.created_on),
        title: firstLine(b.build_trigger_metadata?.commit_message), branch: b.build_trigger_metadata?.branch, url: p.adminUrl, preview: !!b.pull_request || (!!b.trigger?.branch_includes?.length && !b.trigger.branch_includes.includes(b.build_trigger_metadata?.branch ?? '')), from: since(b.created_on), to: since(b.stopped_on) || c.now,
      })).filter((b) => b.at)
      for (const { preview, from: _, to: _to, ...run } of made) event(run, run.title ?? w.name, preview)
      const list = (deployed?.result?.deployments ?? (w.deployed_on ? [{ created_on: w.deployed_on }] : []) as CfDeployed[]).map((x) => ({ x, when: since(x.created_on) })).filter((x) => x.when).sort((x, y) => y.when - x.when)
      const say = ({ annotations: n }: CfDeployed) => firstLine(n?.['workers/message']) ?? (n?.['workers/triggered_by'] === 'secret' ? 'A secret was changed' : n?.['workers/triggered_by'] === 'rollback' ? 'Went back to an older version' : 'New version of the Worker')
      // What a build has put online is told by the build already.
      for (const { x, when } of list) if (!made.some((b) => b.state === 'ok' && when >= b.from && when <= b.to + 60000)) event({ state: 'ok', at: when, url: p.adminUrl }, say(x))
      const online = list[0]
      const main = made.filter((b) => !b.preview).sort((x, y) => y.at - x.at)[0]
      // A build that failed leaves the old version online, so nothing else would tell.
      if (main && main.at >= (online?.when ?? 0) - 60000) p.deploy = { state: main.state, at: main.at, title: main.title, branch: main.branch, url: main.url }
      else if (online) p.deploy = { state: 'ok', at: online.when, title: say(online.x), url: p.adminUrl }
    })
    // The others say at least when they were released.
    for (const [p, w] of released) if (!p.deploy && since(w.deployed_on)) {
      p.deploy = { state: 'ok', at: since(w.deployed_on), url: p.adminUrl }
      if (!out.events.some((e) => e.projectId === p.id)) out.events.push({ type: 'deploy', state: 'ok', at: since(w.deployed_on), projectId: p.id, title: 'New version of the Worker', url: p.adminUrl })
    }
  }
  await cfPlans(c, out, chosen.map((a) => a.id), all, missing)
  if (missing.size) out.notes.push(`For more about your Workers, such as failed builds, requests and what your plan costs, give the token also ${[...missing].map((x) => `"${x}: Read"`).join(', ').replace(/, ([^,]*)$/, ' and $1')}.`)
  const mine = new Set(chosen.map((a) => a.id))
  const names = new Map<string, Live['domains'][number]>()
  // The registrar knows the dates, and the zones are all domains whose DNS is here.
  for (const z of (await optional(out, 'Domains could not be read. Give the token "Zone: Read".', () => all<{ name: string; account?: { id: string } }>('/zones', 50))) ?? [])
    if (!z.account || mine.has(z.account.id)) names.set(z.name, { name: z.name })
  for (const a of chosen) {
    let cursor = ''
    for (let i = 0; i < 20; i++) {
      // Most tokens may not ask this, and a domain that was bought somewhere else is not in it. So nothing is said about it.
      const r = await json<CfAnswer<{ domain_name: string; expires_at?: string | null; auto_renew?: boolean }>>(c, `https://api.cloudflare.com/client/v4/accounts/${a.id}/registrar/registrations?per_page=50${cursor && `&cursor=${encodeURIComponent(cursor)}`}`, { headers }).catch(() => null)
      for (const x of r?.result ?? []) names.set(x.domain_name, { name: x.domain_name, expiresOn: x.expires_at?.slice(0, 10), autoRenew: x.auto_renew, registrar: 'Cloudflare' })
      cursor = r?.result_info?.cursor ?? ''
      if (!cursor || !r?.result?.length) break
    }
  }
  out.domains = [...names.values()]
  return out
}

// ------------------------------------------------------------------ Supabase

interface SbProject { ref?: string; id: string; name: string; organization_slug?: string; organization_id?: string; region?: string; created_at?: string; status?: string }
const SB_SAYS: Record<string, string> = { ACTIVE_UNHEALTHY: 'has problems', INIT_FAILED: 'could not be started', RESTORE_FAILED: 'could not be restored', PAUSE_FAILED: 'could not be paused', REMOVED: 'was removed', GOING_DOWN: 'is being removed', COMING_UP: 'is starting', RESTORING: 'is being restored', UPGRADING: 'is being upgraded' }

async function supabase(c: Ctx, token: string): Promise<LiveResult> {
  const headers = { Authorization: `Bearer ${token}` }
  const orgs = (await json<{ id: string; slug?: string; name: string }[]>(c, 'https://api.supabase.com/v1/organizations', { headers })).map((o) => ({ ...o, slug: o.slug ?? o.id }))
  const chosen = c.scope ? orgs.filter((o) => o.slug === c.scope || o.name.toLowerCase() === c.scope!.toLowerCase()) : orgs
  if (!chosen.length) throw new Refused(404, orgs.length ? `This token sees no organization called "${c.scope}". It sees ${orgs.map((o) => o.name).join(', ')}.` : 'This token sees no Supabase organization.')
  const out = empty(chosen.map((o) => o.name).join(', '))
  const plans = await Promise.all(chosen.slice(0, 20).map((o) => json<{ plan?: string }>(c, `https://api.supabase.com/v1/organizations/${encodeURIComponent(o.slug)}`, { headers }).then((x) => x.plan, () => undefined)))
  const plan = [...new Set(plans.filter((x) => x !== undefined))]
  if (plan.length) out.plan = plan.map((x) => x[0]!.toUpperCase() + x.slice(1)).join(', ')
  const mine = new Set(chosen.flatMap((o) => [o.slug, o.id]))
  for (const p of await json<SbProject[]>(c, 'https://api.supabase.com/v1/projects', { headers })) {
    if (!mine.has(p.organization_slug ?? p.organization_id ?? '')) continue
    const id = p.ref ?? p.id
    const says = SB_SAYS[p.status ?? '']
    out.projects.push({
      id, name: p.name, part: true, adminUrl: `https://supabase.com/dashboard/project/${encodeURIComponent(id)}`, domains: [`${id}.supabase.co`],
      description: [`Database${p.region ? ` in ${p.region}` : ''}`, says && `It ${says}.`].filter(Boolean).join('. '), paused: p.status === 'INACTIVE' || p.status === 'PAUSING' || undefined,
    })
  }
  return out
}

// ------------------------------------------------------------------ Render

interface RnService { id: string; name: string; type: string; ownerId?: string; repo?: string; branch?: string; suspended?: string; dashboardUrl?: string; updatedAt?: string; serviceDetails?: { url?: string; plan?: string } | null }
interface RnDeploy { id: string; status: string; commit?: { message?: string } | null; createdAt?: string; finishedAt?: string | null }
const RN_TYPE: Record<string, string> = { static_site: 'Static site', web_service: 'Web service', private_service: 'Private service', background_worker: 'Background worker', cron_job: 'Cron job' }
const rnState = (s: string): RunState => (s === 'live' || s === 'deactivated' ? 'ok' : s.endsWith('_failed') ? 'failed' : s === 'canceled' ? 'stopped' : 'running')

async function render(c: Ctx, token: string): Promise<LiveResult> {
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/json' }
  const list = async <K extends string, T>(path: string, key: K, pages = 10): Promise<T[]> => {
    const out: T[] = []
    let cursor = ''
    for (let i = 0; i < pages; i++) {
      const r = await json<(Record<K, T> & { cursor?: string })[]>(c, `https://api.render.com/v1${path}${path.includes('?') ? '&' : '?'}limit=100${cursor && `&cursor=${encodeURIComponent(cursor)}`}`, { headers })
      out.push(...r.map((x) => x[key]))
      cursor = r.at(-1)?.cursor ?? ''
      if (r.length < 100 || !cursor) break
    }
    return out
  }
  const owners = await list<'owner', { id: string; name: string; email?: string }>('/owners', 'owner')
  const chosen = c.scope ? owners.filter((o) => o.id === c.scope || o.name.toLowerCase() === c.scope!.toLowerCase()) : owners
  if (!chosen.length) throw new Refused(404, owners.length ? `This key sees no workspace called "${c.scope}". It sees ${owners.map((o) => o.name).join(', ')}.` : 'This key sees no Render workspace.')
  const out = empty(chosen.map((o) => o.name).join(', '))
  const mine = new Set(chosen.map((o) => o.id))
  for (const s of await list<'service', RnService>('/services?includePreviews=false', 'service')) {
    if (s.ownerId && !mine.has(s.ownerId)) continue
    const plan = s.serviceDetails?.plan
    out.projects.push({
      id: s.id, name: s.name, url: s.serviceDetails?.url || undefined, adminUrl: s.dashboardUrl, repo: s.repo && repoUrl(s.repo), updatedAt: since(s.updatedAt) || undefined,
      description: [RN_TYPE[s.type] ?? 'Service', plan && `${plan.replaceAll('_', ' ')} plan`].filter(Boolean).join(', '), paused: s.suspended === 'suspended' || undefined,
    })
  }
  await sixAtATime(out.projects.filter((p) => c.mine?.(p) ?? true).slice(0, 40), async (project) => {
    const runs = await optional(out, 'Some releases could not be read.', () => json<{ deploy: RnDeploy }[]>(c, `https://api.render.com/v1/services/${encodeURIComponent(project.id)}/deploys?limit=5`, { headers }))
    for (const [i, { deploy: d }] of (runs ?? []).entries()) {
      const run: LiveRun = { state: rnState(d.status), at: since(d.finishedAt) || since(d.createdAt), title: firstLine(d.commit?.message), url: project.adminUrl }
      if (!i) project.deploy = run
      if (run.at) out.events.push({ type: 'deploy', state: run.state, at: run.at, projectId: project.id, title: run.title ?? project.name, url: run.url })
    }
  })
  await readKeys(c, out, out.projects, async (id) => (await list<'envVar', { key: string }>(`/services/${encodeURIComponent(id)}/env-vars`, 'envVar')).map((x) => ({ name: x.key, at: ['production' as const] })))
  return out
}

// ------------------------------------------------------------------ Railway

interface Edges<T> { edges: { node: T }[]; pageInfo?: { hasNextPage: boolean; endCursor?: string | null } }
interface RwDeploy { status: string; createdAt: string; meta?: Record<string, unknown> | null; service?: { name: string } | null }
interface RwProject { id: string; name: string; description?: string | null; updatedAt: string; primaryEnvironmentId?: string | null; environments: Edges<{ id: string; name: string; isEphemeral: boolean }> }
interface RwEnvironment {
  environment: { serviceInstances: Edges<{ serviceName: string; source?: { repo?: string | null } | null; domains: { customDomains: { domain: string }[]; serviceDomains: { domain: string }[] }; latestDeployment?: RwDeploy | null }> }
  deployments: Edges<RwDeploy>
}
const RW_LIST = `query($workspace:String!,$after:String){ projects(workspaceId:$workspace,first:100,after:$after){ pageInfo{ hasNextPage endCursor } edges{ node{ id name description updatedAt primaryEnvironmentId environments(first:50,isEphemeral:false){ edges{ node{ id name isEphemeral } } } } } } }`
const RW_PROJECT = `query($project:String!,$environment:String!){ environment(id:$environment,projectId:$project){ serviceInstances(first:100){ edges{ node{ serviceName source{ repo } domains{ customDomains{ domain } serviceDomains{ domain } } latestDeployment{ status createdAt meta } } } } } deployments(first:20,input:{projectId:$project,environmentId:$environment}){ edges{ node{ status createdAt meta service{ name } } } } }`
// Railway has names of variables in one place and values in another. Only the names are asked for.
const RW_KEYS = `query($project:String!,$environment:String!,$after:String){ environment(id:$environment,projectId:$project){ variables(first:500,after:$after){ pageInfo{ hasNextPage endCursor } edges{ node{ name isSealed } } } } }`
const rwState = (s: string): RunState => (s === 'SUCCESS' || s === 'SLEEPING' || s === 'REMOVED' || s === 'REMOVING' ? 'ok' : s === 'FAILED' || s === 'CRASHED' ? 'failed' : s === 'SKIPPED' ? 'stopped' : 'running')
const nodes = <T>(x?: Edges<T> | null): T[] => (x?.edges ?? []).map((e) => e.node)

async function railway(c: Ctx, token: string): Promise<LiveResult> {
  // It answers 200 even when it refuses, and says why in a list of errors.
  const ask = async <T>(query: string, variables: Record<string, unknown> = {}): Promise<T> => {
    const r = await json<{ data?: T | null; errors?: { message?: string }[] }>(c, 'https://backboard.railway.com/graphql/v2', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query, variables }) })
    if (r.data && !r.errors?.length) return r.data
    if (r.errors?.some((e) => /not authorized/i.test(e.message ?? ''))) throw new Refused(403, 'This token is not allowed to read that from Railway.')
    throw new Refused(502, 'Railway answered with an error.')
  }
  const spaces = (await ask<{ apiToken: { workspaces: { id: string; name: string }[] } }>('query{ apiToken{ workspaces{ id name } } }').catch((e: unknown) => {
    if (e instanceof Refused && (e.status === 403 || e.status === 401)) throw new Refused(401, 'Railway did not accept this token. It has to be one of your account or of a workspace. The token of a project does not work here.')
    throw e
  })).apiToken.workspaces
  const chosen = c.scope ? spaces.filter((w) => w.id === c.scope || w.name.toLowerCase() === c.scope!.toLowerCase()) : spaces
  if (!chosen.length) throw new Refused(404, spaces.length ? `This token sees no workspace called "${c.scope}". It sees ${spaces.map((w) => w.name).join(', ')}.` : 'This token sees no Railway workspace.')
  const out = empty(chosen.map((w) => w.name).join(', '))
  const main = new Map<string, string>()
  for (const w of chosen) {
    const plan = (await optional(out, 'The plan could not be read.', () => ask<{ workspace: { plan: string } }>('query($workspace:String!){ workspace(workspaceId:$workspace){ plan } }', { workspace: w.id })))?.workspace.plan
    const say = plan && plan[0]! + plan.slice(1).toLowerCase()
    if (say && !out.plan?.split(', ').includes(say)) out.plan = out.plan ? `${out.plan}, ${say}` : say
    for (let i = 0, after: string | null = null; i < 10; i++) {
      const { projects }: { projects: Edges<RwProject> } = await ask(RW_LIST, { workspace: w.id, after })
      for (const p of nodes(projects)) {
        const all = nodes(p.environments).filter((e) => !e.isEphemeral)
        const env = all.find((e) => e.id === p.primaryEnvironmentId) ?? all.find((e) => /^prod/i.test(e.name)) ?? all[0]
        if (env) main.set(p.id, env.id)
        out.projects.push({ id: p.id, name: p.name, description: cut(p.description), adminUrl: `https://railway.com/project/${encodeURIComponent(p.id)}`, updatedAt: since(p.updatedAt) || undefined })
      }
      after = projects.pageInfo?.endCursor ?? null
      if (!projects.pageInfo?.hasNextPage || !after) break
    }
  }
  const where = (project: string) => ({ project, environment: main.get(project)! })
  await sixAtATime(out.projects.filter((p) => main.has(p.id) && (c.mine?.(p) ?? true)).slice(0, 40), async (p) => {
    const r = await optional(out, 'Some projects could not be read.', () => ask<RwEnvironment>(RW_PROJECT, where(p.id)))
    if (!r) return
    const services = nodes(r.environment.serviceInstances)
    const run = (d: RwDeploy, name?: string): LiveRun => ({
      state: rwState(d.status), at: since(d.createdAt), url: p.adminUrl,
      title: [services.length > 1 && name, firstLine(typeof d.meta?.commitMessage === 'string' ? d.meta.commitMessage : undefined)].filter(Boolean).join(': ') || undefined,
    })
    if (services.length) p.description = cut([p.description, `${services.length === 1 ? '1 service' : `${services.length} services`}: ${services.map((s) => s.serviceName).join(', ')}`].filter(Boolean).join('. '), 200)
    const repo = services.map((s) => s.source?.repo).find((x) => x && /^[\w.-]+\/[\w.-]+$/.test(x))
    if (repo) p.repo = repoUrl(`https://github.com/${repo}`)
    const names = [...services.flatMap((s) => s.domains.customDomains), ...services.flatMap((s) => s.domains.serviceDomains)].map((d) => d.domain.toLowerCase())
    if (names.length) Object.assign(p, { domains: [...new Set(names)].slice(0, 50), url: `https://${names[0]}` })
    // What is broken counts first, because the others still run.
    const order: RunState[] = ['failed', 'running', 'ok', 'stopped']
    const last = services.flatMap((s) => (s.latestDeployment ? [run(s.latestDeployment, s.serviceName)] : [])).sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state) || (b.at ?? 0) - (a.at ?? 0))[0]
    if (last) p.deploy = last
    for (const d of nodes(r.deployments)) {
      const x = run(d, d.service?.name)
      if (x.at) out.events.push({ type: 'deploy', state: x.state, at: x.at, projectId: p.id, title: x.title ?? p.name, url: x.url })
    }
  })
  await readKeys(c, out, out.projects.filter((p) => main.has(p.id)), async (id) => {
    const list: LiveKey[] = []
    for (let i = 0, after: string | null = null; i < 4; i++) {
      const { environment: { variables } }: { environment: { variables: Edges<{ name: string; isSealed: boolean }> } } = await ask(RW_KEYS, { ...where(id), after })
      list.push(...nodes(variables).map((v) => ({ name: v.name, at: ['production' as const], ...(v.isSealed && { hidden: true }) })))
      after = variables.pageInfo?.endCursor ?? null
      if (!variables.pageInfo?.hasNextPage || !after) break
    }
    return list
  })
  return out
}

// ------------------------------------------------------------------ Neon

interface NeProject { id: string; name: string; region_id?: string; pg_version?: number; proxy_host?: string; synthetic_storage_size?: number; branch_logical_size_limit_bytes?: number; compute_last_active_at?: string; updated_at?: string }
async function neon(c: Ctx, token: string): Promise<LiveResult> {
  const ask = <T>(path: string): Promise<T> => json<T>(c, `https://console.neon.tech/api/v2${path}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } })
  const orgs = (await ask<{ organizations?: { id: string; name: string; plan?: string }[] }>('/users/me/organizations')).organizations ?? []
  const chosen = c.scope ? orgs.filter((o) => o.id === c.scope || o.name.toLowerCase() === c.scope!.toLowerCase()) : orgs
  if (!chosen.length) throw new Refused(404, orgs.length ? `This key sees no organization called "${c.scope}". It sees ${orgs.map((o) => o.name).join(', ')}.` : 'This key sees no Neon organization.')
  const out = empty(chosen.map((o) => o.name).join(', '))
  const plans = [...new Set(chosen.flatMap((o) => (o.plan ? [o.plan[0]!.toUpperCase() + o.plan.slice(1).replaceAll('_', ' ')] : [])))]
  if (plans.length) out.plan = plans.join(', ')
  for (const o of chosen) {
    for (let i = 0, cursor = ''; i < 10; i++) {
      const r = await ask<{ projects?: NeProject[]; pagination?: { cursor?: string } }>(`/projects?org_id=${encodeURIComponent(o.id)}&limit=100${cursor && `&cursor=${encodeURIComponent(cursor)}`}`)
      for (const p of r.projects ?? []) {
        out.projects.push({
          id: p.id, name: p.name, part: true, adminUrl: `https://console.neon.tech/app/projects/${encodeURIComponent(p.id)}`,
          // A database that nobody asks goes to sleep by itself, so that is no problem. When it was last used says more.
          updatedAt: since(p.compute_last_active_at) || since(p.updated_at) || undefined,
          description: [`${p.pg_version ? `Postgres ${p.pg_version}` : 'Database'}${p.region_id ? ` in ${p.region_id.replace(/^(aws|azure|gcp)-/, '')}` : ''}`, p.synthetic_storage_size && mb(p.synthetic_storage_size)].filter(Boolean).join(', '),
        })
      }
      cursor = r.pagination?.cursor ?? ''
      if ((r.projects?.length ?? 0) < 100 || !cursor) break
    }
  }
  return out
}

interface FlApp { name: string; machine_count?: number; status?: string }
interface FlMachine { app_name: string; state: string; region?: string; updated_at?: string; config?: { image?: string; metadata?: Record<string, string> } }
interface FlConfig { services?: unknown[]; env?: Record<string, string> }
/** Each release has an image with a name such as "deployment-01J…". What follows is a ULID, which begins with the time. */
function flyReleased(image?: string): number {
  const id = /:deployment-([0-7][0-9A-HJKMNP-TV-Z]{9})[0-9A-HJKMNP-TV-Z]{16}(@|$)/i.exec(image ?? '')?.[1]
  return id ? [...id.toUpperCase()].reduce((n, x) => n * 32 + '0123456789ABCDEFGHJKMNPQRSTVWXYZ'.indexOf(x), 0) : 0
}
async function fly(c: Ctx, secret: string): Promise<LiveResult> {
  const headers = { Authorization: `Bearer ${/^FlyV1\s/.test(secret) || !/^fm\d/.test(secret) ? secret : `FlyV1 ${secret}`}`, Accept: 'application/json' }
  const ask = <T>(path: string): Promise<T> => json<T>(c, `https://api.machines.dev/v1${path}`, { headers })
  const pages = async <T>(path: string, key: string, limit: number): Promise<T[]> => {
    const list: T[] = []
    for (let i = 0, cursor = ''; i < 10; i++) {
      const r = await ask<Record<string, unknown>>(`${path}?limit=${limit}${cursor && `&cursor=${encodeURIComponent(cursor)}`}`)
      list.push(...((r[key] as T[] | null | undefined) ?? []))
      cursor = typeof r.next_cursor === 'string' ? r.next_cursor : ''
      if (!cursor) break
    }
    return list
  }
  const orgs = new Map(((await ask<{ tokens?: { org_slug?: string; organization?: string }[] }>('/tokens/current')).tokens ?? []).flatMap((t) => (t.org_slug ? [[t.org_slug, t.organization || t.org_slug] as const] : [])))
  if (!orgs.size) throw new Refused(404, 'This token belongs to no Fly.io organization. Create one with the command in the steps.')
  const out = empty([...orgs.values()].join(', '))
  for (const slug of orgs.keys()) {
    const org = encodeURIComponent(slug)
    const apps = (await ask<{ apps?: FlApp[] }>(`/apps?org_slug=${org}`)).apps ?? []
    const machines = new Map<string, FlMachine[]>()
    try {
      for (const m of await pages<FlMachine>(`/orgs/${org}/machines`, 'machines', 1000)) machines.set(m.app_name, [...(machines.get(m.app_name) ?? []), m])
    } catch (e) {
      if (e instanceof Refused && e.status === 401) throw e
      // For some organizations Fly.io cannot answer this ("misfired replay"), and does when each app is asked.
      await sixAtATime(apps.filter((a) => a.machine_count !== 0).slice(0, 100), async (a) => {
        machines.set(a.name, (await optional(out, 'Some machines could not be read.', () => ask<FlMachine[]>(`/apps/${encodeURIComponent(a.name)}/machines`))) ?? [])
      })
    }
    for (const a of apps) {
      const all = (machines.get(a.name) ?? []).filter((m) => !/^destroy/.test(m.state))
      // Databases and the like, which Fly.io made for an app.
      const part = all.some((m) => /(^|\/)flyio\//.test(m.config?.image ?? ''))
      const on = all.filter((m) => m.state === 'started').length
      const regions = [...new Set(all.map((m) => m.region).filter(Boolean))].sort()
      const number = all.map((m) => m.config?.metadata?.fly_release_version).find((v) => v && /^\d{1,9}$/.test(v))
      const at = Math.max(0, ...all.map((m) => flyReleased(m.config?.image)))
      const n = all.length || (a.machine_count ?? 0)
      const project: LiveProject = {
        id: a.name, name: a.name, adminUrl: `https://fly.io/apps/${encodeURIComponent(a.name)}`, updatedAt: at || undefined, ...(part ? { part } : { url: `https://${a.name}.fly.dev` }),
        // Machines that nobody needs go to sleep by themselves, so that is no problem.
        description: `${n} ${n === 1 ? 'machine' : 'machines'}${all.length ? `, ${on ? `${on} running` : 'asleep'}` : ''}${regions.length ? `, in ${regions.join(', ')}` : ''}`,
      }
      if (all.length && !part) {
        project.deploy = { state: all.some((m) => m.state === 'failed') ? 'failed' : 'ok', at, title: number && `Release ${number}`, url: project.adminUrl }
        if (at) out.events.push({ type: 'deploy', state: project.deploy.state, at, projectId: a.name, title: project.deploy.title ?? a.name, url: project.adminUrl })
      }
      out.projects.push(project)
    }
  }
  await sixAtATime(out.projects.filter((p) => c.mine?.(p) ?? true).slice(0, 40), async (p) => {
    const certs = await optional(out, 'Some addresses could not be read.', () => pages<{ hostname?: string }>(`/apps/${encodeURIComponent(p.id)}/certificates`, 'certificates', 500))
    const names = (certs ?? []).flatMap((x) => (x.hostname ? [x.hostname.toLowerCase()] : []))
    if (!names.length) return
    p.domains = names.slice(0, 50)
    p.url = `https://${names.find((x) => !x.startsWith('*.')) ?? `${p.id}.fly.dev`}`
  })
  await readKeys(c, out, out.projects, async (id) => {
    const app = encodeURIComponent(id)
    const [secrets, machines] = await Promise.all([ask<{ secrets?: { name: string }[] }>(`/apps/${app}/secrets`), ask<{ config?: FlConfig }[]>(`/apps/${app}/machines`)])
    const p = out.projects.find((x) => x.id === id)!
    // Without a service nobody can reach it from outside.
    if (!p.domains && machines.length && machines.every((m) => m.config && !m.config.services?.length)) delete p.url
    return [...(secrets.secrets ?? []).map((x): LiveKey => ({ name: x.name, at: ['production'], hidden: true })), ...[...new Set(machines.flatMap((m) => Object.keys(m.config?.env ?? {})))].map((name): LiveKey => ({ name, at: ['production'] }))]
  })
  return out
}

/** Goes through a list with six questions at a time. */
async function sixAtATime<T>(list: T[], ask: (x: T) => Promise<void>): Promise<void> {
  const left = [...list]
  const next = async (): Promise<void> => {
    for (let x = left.shift(); x !== undefined; x = left.shift()) await ask(x)
  }
  await Promise.all(Array.from({ length: 6 }, next))
}

// ------------------------------------------------------------------ GitLab

interface GlProject { id: number; name: string; path_with_namespace: string; web_url: string; last_activity_at?: string; default_branch?: string | null; open_issues_count?: number; visibility?: string; description?: string | null; forked_from_project?: unknown }
interface GlCommit { title?: string; committed_date?: string; web_url?: string; last_pipeline?: { status?: string; web_url?: string; updated_at?: string } | null }
const glState = (s?: string): RunState => (s === 'success' ? 'ok' : s === 'failed' ? 'failed' : s === 'canceled' || s === 'canceling' || s === 'skipped' || s === 'manual' ? 'stopped' : 'running')

async function gitlab(c: Ctx, token: string): Promise<LiveResult> {
  const headers = { Authorization: `Bearer ${token}` }
  const api = 'https://gitlab.com/api/v4'
  const me = await json<{ username: string }>(c, `${api}/user`, { headers })
  const out = empty(c.scope || me.username)
  const found: GlProject[] = []
  for (let page = 1; page <= 2; page++) {
    const r = await json<GlProject[]>(c, `${api}/${c.scope ? `groups/${encodeURIComponent(c.scope)}/projects?include_subgroups=true` : 'projects?membership=true'}&archived=false&order_by=last_activity_at&per_page=100&page=${page}`, { headers })
    found.push(...r)
    if (r.length < 100) break
  }
  const by = new Map<string, GlProject>()
  for (const p of found) {
    by.set(String(p.id), p)
    out.projects.push({
      id: String(p.id), name: p.name, repo: p.web_url, adminUrl: p.web_url, description: p.description || undefined, private: p.visibility !== 'public', fork: p.forked_from_project ? true : undefined,
      updatedAt: since(p.last_activity_at) || undefined, issues: p.open_issues_count,
    })
  }
  await sixAtATime(out.projects.filter((p) => c.mine?.(p) ?? true).slice(0, 40), async (p) => {
    const branch = by.get(p.id)?.default_branch
    if (!branch) return
    const [last, pulls] = await Promise.all([
      optional(out, 'Some builds could not be read.', () => json<GlCommit>(c, `${api}/projects/${p.id}/repository/commits/${encodeURIComponent(branch)}`, { headers })),
      // Only the number is wanted, which comes with the answer.
      call(c, `${api}/projects/${p.id}/merge_requests?state=opened&per_page=1`, { headers }).then(async (r) => (await r.arrayBuffer(), r.headers.get('x-total')), () => null),
    ])
    if (pulls && /^\d+$/.test(pulls)) p.pulls = Number(pulls)
    if (!last) return
    const run = last.last_pipeline
    const title = firstLine(last.title)
    if (run) p.check = { state: glState(run.status), at: since(run.updated_at) || since(last.committed_date), title, branch, url: run.web_url }
    const at = since(last.committed_date)
    if (at) out.events.push({ type: 'push', state: run ? glState(run.status) : undefined, at, projectId: p.id, title: title ?? p.name, branch, url: last.web_url })
  })
  return out
}

// ------------------------------------------------------------------ DigitalOcean

interface DoSource { github?: { repo?: string }; gitlab?: { repo?: string }; envs?: { key: string; type?: string }[] }
interface DoApp { id: string; live_url?: string; updated_at?: string; spec?: { name?: string; envs?: DoSource['envs'] } & Partial<Record<'services' | 'static_sites' | 'workers' | 'jobs' | 'functions', DoSource[]>> }
interface DoDeployment { phase?: string; cause?: string; created_at?: string; updated_at?: string }
interface DoDroplet { id: number; name: string; status?: string; created_at?: string; region?: { slug?: string }; size?: { price_monthly?: number }; networks?: { v4?: { ip_address: string; type: string }[] } }
const doState = (s = ''): RunState => (s === 'ACTIVE' || s === 'SUPERSEDED' ? 'ok' : s === 'ERROR' ? 'failed' : s === 'CANCELED' ? 'stopped' : 'running')

async function digitalocean(c: Ctx, token: string): Promise<LiveResult> {
  const headers = { Authorization: `Bearer ${token}` }
  const api = 'https://api.digitalocean.com/v2'
  const { account } = await json<{ account: { email?: string; team?: { name?: string } } }>(c, `${api}/account`, { headers })
  const out = empty([account.email, account.team?.name].filter(Boolean).join(', ') || 'DigitalOcean')
  const all = async <K extends string, T>(path: string, key: K): Promise<T[]> => {
    const list: T[] = []
    for (let page = 1; page <= 5; page++) {
      const r = await json<Partial<Record<K, T[] | null>> & { links?: { pages?: { next?: string } } }>(c, `${api}${path}?per_page=200&page=${page}`, { headers })
      list.push(...(r[key] ?? []))
      if (!r.links?.pages?.next) break
    }
    return list
  }
  for (const a of (await optional(out, 'Apps could not be read. Give the token "app: read".', () => all<'apps', DoApp>('/apps', 'apps'))) ?? []) {
    const parts = (['services', 'static_sites', 'workers', 'jobs', 'functions'] as const).flatMap((k) => a.spec?.[k] ?? [])
    const from = parts.find((x) => x.github?.repo || x.gitlab?.repo)
    const keys = new Map<string, LiveKey>()
    for (const v of [...(a.spec?.envs ?? []), ...parts.flatMap((x) => x.envs ?? [])])
      if (/^\w{1,200}$/.test(v.key) && !HOST_OWN.test(v.key)) keys.set(v.key, { name: v.key, at: ['production'], ...((v.type === 'SECRET' || keys.get(v.key)?.hidden) && { hidden: true }) })
    out.projects.push({
      id: a.id, name: a.spec?.name ?? 'App', description: 'App Platform', url: a.live_url || undefined, adminUrl: `https://cloud.digitalocean.com/apps/${encodeURIComponent(a.id)}`, updatedAt: since(a.updated_at) || undefined,
      repo: from?.github?.repo ? `https://github.com/${from.github.repo}` : from?.gitlab?.repo ? `https://gitlab.com/${from.gitlab.repo}` : undefined, keys: [...keys.values()].sort((x, y) => x.name.localeCompare(y.name)),
    })
  }
  await sixAtATime(out.projects.filter((p) => c.mine?.(p) ?? true).slice(0, 40), async (p) => {
    const r = await optional(out, 'Some releases could not be read.', () => json<{ deployments?: DoDeployment[] | null }>(c, `${api}/apps/${encodeURIComponent(p.id)}/deployments?per_page=5`, { headers }))
    for (const [i, x] of (r?.deployments ?? []).entries()) {
      const run: LiveRun = { state: doState(x.phase), at: since(x.updated_at) || since(x.created_at), title: firstLine(x.cause), url: p.adminUrl }
      if (!i) p.deploy = run
      if (run.at) out.events.push({ type: 'deploy', state: run.state, at: run.at, projectId: p.id, title: run.title ?? p.name, url: run.url })
    }
  })
  for (const s of (await optional(out, 'Servers could not be read. Give the token "droplet: read".', () => all<'droplets', DoDroplet>('/droplets', 'droplets'))) ?? []) {
    const ip = s.networks?.v4?.find((x) => x.type === 'public')?.ip_address
    out.projects.push({
      id: `droplet/${s.id}`, name: s.name, part: true, paused: s.status === 'off' || undefined, adminUrl: `https://cloud.digitalocean.com/droplets/${s.id}`, domains: ip ? [ip] : undefined, updatedAt: since(s.created_at) || undefined,
      description: [`Server${s.region?.slug ? ` in ${s.region.slug}` : ''}`, ip, s.size?.price_monthly && `$${s.size.price_monthly} a month`].filter(Boolean).join(', '),
    })
  }
  out.domains = ((await optional(out, 'Domains could not be read. Give the token "domain: read".', () => all<'domains', { name: string }>('/domains', 'domains'))) ?? []).map((x) => ({ name: x.name }))
  const bills = await optional(out, 'Costs could not be read. Give the token "billing: read".', () => json<{ invoices?: { amount: string; invoice_period: string }[] | null; invoice_preview?: { amount?: string; invoice_period?: string } | null }>(c, `${api}/customers/my/invoices?per_page=24`, { headers }))
  const ledger = new Ledger('USD')
  for (const b of [...(bills?.invoices ?? []), bills?.invoice_preview]) if (b?.amount && /^\d{4}-\d{2}$/.test(b.invoice_period ?? '')) ledger.add(b.invoice_period!, 'DigitalOcean', Number(b.amount))
  out.costs = ledger.result(c.before?.costs, undefined, c.now)
  return out
}

// ------------------------------------------------------------------ what AI costs

/** What is known from before, unless it was the bill of somebody else. */
const knownCosts = (c: Ctx, account: string): LiveCost[] => (!c.before || (account && c.before.account && c.before.account !== account) ? [] : c.before.costs)
/** The first day to ask for: a year back, or only the newest months when the others are known. The last one is read again, because bills settle late. */
function costsFrom(c: Ctx, known: LiveCost[]): string {
  const last = known.at(-1)?.month
  const [year, month] = [monthStart(c.now, 11), monthStart(c.now, 1)]
  return !last || last < year.slice(0, 7) ? year : last > month.slice(0, 7) ? month : `${last}-01`
}
/** Asks for one month after the other, the newest first, and stops where the provider has nothing older. Gives the first day that was read. */
async function monthByMonth(c: Ctx, from: string, read: (month: string, start: string, end: string) => Promise<void>): Promise<string> {
  let first = monthStart(c.now)
  for (let back = 0; monthStart(c.now, back) >= from; back++) {
    const start = monthStart(c.now, back)
    try {
      await read(start.slice(0, 7), `${start}T00:00:00Z`, back ? `${monthStart(c.now, back - 1)}T00:00:00Z` : `${new Date(c.now).toISOString().slice(0, 19)}Z`)
    } catch (e) {
      if (back && e instanceof Refused && [400, 403, 404].includes(e.status)) break
      throw e
    }
    first = start
  }
  return first
}
/** A part of an AI account that has costs of its own. */
const aiPart = (id: string, name: string, description: string, adminUrl: string): LiveProject => ({ id, name: cut(name)!, part: true, description, adminUrl })

interface OaPage { data: { start_time: number; results: { amount?: { value?: number | string; currency?: string }; line_item?: string | null; project_id?: string | null }[] }[]; has_more?: boolean; next_page?: string | null }

async function openai(c: Ctx, token: string): Promise<LiveResult> {
  const api = 'https://api.openai.com/v1/organization'
  const headers = { Authorization: `Bearer ${token}` }
  const admin = 'What was spent can only be read with an admin key. Those start with sk-admin- and are made in the settings of your organization.'
  if (/^sk-(?!admin-)/.test(token)) throw new Refused(0, `This is a normal key. ${admin}`)
  const say = (status: number) => (status === 403 ? new Refused(403, `OpenAI did not allow this. ${admin}`) : undefined)
  const own = await json<{ id: string; title?: string | null; name?: string | null }>(c, api, { headers }).catch((e: unknown) => {
    if (e instanceof Refused && (e.status === 403 || e.status === 404)) return undefined
    throw e
  })
  const out = empty(own?.title || own?.name || own?.id || '')
  const known = knownCosts(c, out.account)
  const from = costsFrom(c, known)
  let ledger: Ledger | undefined
  let page = ''
  for (let i = 0; i < 12; i++) {
    const r = await json<OaPage>(c, `${api}/costs?start_time=${Date.parse(from) / 1000}&bucket_width=1d&limit=180&group_by=project_id&group_by=line_item${page && `&page=${encodeURIComponent(page)}`}`, { headers }, say)
    for (const day of r.data) for (const x of day.results) {
      ledger ??= new Ledger((x.amount?.currency ?? 'usd').toUpperCase())
      // "gpt-x, input" and "gpt-x, output" are the same model.
      ledger.add(new Date(day.start_time * 1000).toISOString().slice(0, 7), x.line_item?.split(',')[0]!.trim() || 'Other', Number(x.amount?.value ?? 0), x.project_id ?? undefined)
    }
    page = (r.has_more && r.next_page) || ''
    if (!page) break
  }
  if (page) out.notes.push('Costs: OpenAI had more than fits in a few answers, so some are missing.')
  out.costs = (ledger ?? new Ledger('USD')).result(known, from, c.now)
  const paid = new Set(out.costs.flatMap((m) => m.projects.map((p) => p.id)))
  await optional(out, 'The names of your projects at OpenAI could not be read, so costs cannot be split over your apps.', async () => {
    let after = ''
    for (let i = 0; i < 10; i++) {
      const r = await json<{ data: { id: string; name?: string | null; status?: string }[]; has_more?: boolean; last_id?: string | null }>(c, `${api}/projects?limit=100&include_archived=true${after && `&after=${encodeURIComponent(after)}`}`, { headers })
      for (const p of r.data) if (p.status !== 'archived' || paid.has(p.id)) out.projects.push(aiPart(p.id, p.name || p.id, 'A project at OpenAI', 'https://platform.openai.com/usage'))
      after = (r.has_more && r.last_id) || ''
      if (!after) break
    }
  })
  return out
}

interface AnCosts { data: { group: { workspace_id?: string | null; model?: string | null }; cost: { amount: string } }[]; has_more?: boolean; next_page?: string | null }

async function anthropic(c: Ctx, token: string): Promise<LiveResult> {
  const api = 'https://api.anthropic.com/v1/organizations'
  const headers = { 'x-api-key': token, 'anthropic-version': '2026-10-21' }
  const admin = 'What was spent can only be read with an admin key. Those start with sk-ant-admin and are made in the Claude Console.'
  if (/^sk-ant-api/.test(token)) throw new Refused(0, `This is a normal key. ${admin}`)
  // The key of a Claude Enterprise organization may read costs and nothing else. Whether a key is dead, the costs tell.
  const own = await json<{ id: string; name?: string }>(c, `${api}/me`, { headers }).catch((e: unknown) => {
    if (e instanceof Refused && e.status >= 400 && e.status < 429) return undefined
    throw e
  })
  const out = empty(own?.name || own?.id || '')
  const known = knownCosts(c, out.account)
  const ledger = new Ledger('USD')
  const from = await monthByMonth(c, costsFrom(c, known), async (month, start, end) => {
    let page = ''
    for (let i = 0; i < 10; i++) {
      const r = await json<AnCosts>(c, `${api}/analytics/cost?${new URLSearchParams([['starting_at', start], ['ending_at', end], ['group_by[]', 'workspace_id'], ['group_by[]', 'model'], ['limit', '1000'], ...(page ? [['page', page]] : [])])}`,
        { headers: { ...headers, 'anthropic-beta': 'analytics-usage-cost-2026-08-24' } }, (status) => (status === 403 ? new Refused(403, `Anthropic did not allow this. ${admin}`) : undefined))
      // Amounts are in cents.
      for (const x of r.data) ledger.add(month, x.group.model || 'Other', Number(x.cost.amount) / 100, x.group.workspace_id ?? undefined)
      page = (r.has_more && r.next_page) || ''
      if (!page) break
    }
  })
  out.costs = ledger.result(known, from, c.now)
  const paid = new Set(out.costs.flatMap((m) => m.projects.map((p) => p.id)))
  if (own) await optional(out, 'The names of your workspaces at Anthropic could not be read, so costs cannot be split over your apps.', async () => {
    let after = ''
    for (let i = 0; i < 5; i++) {
      const r = await json<{ data: { id: string; name: string; archived_at?: string | null }[]; has_more?: boolean; last_id?: string | null }>(c, `${api}/workspaces?limit=1000&include_archived=true&include_default=true${after && `&after_id=${encodeURIComponent(after)}`}`, { headers })
      for (const w of r.data) if (!w.archived_at || paid.has(w.id)) out.projects.push(aiPart(w.id, w.name, 'A workspace at Anthropic', 'https://platform.claude.com/spending/cost'))
      after = (r.has_more && r.last_id) || ''
      if (!after) break
    }
  })
  return out
}

async function openrouter(c: Ctx, token: string): Promise<LiveResult> {
  const api = 'https://openrouter.ai/api/v1'
  const headers = { Authorization: `Bearer ${token}` }
  const say = (status: number) => (status === 403 ? new Refused(403, 'OpenRouter did not allow this. Costs can only be read with a management key, which you make in the settings of OpenRouter. "Read only" is enough.') : undefined)
  const out = empty('')
  const known = knownCosts(c, '')
  const keys = new Map<string, string>()
  for (let offset = 0; offset < 1000; offset += 100) {
    const r = await json<{ data: { hash: string; name?: string | null; label?: string }[] }>(c, `${api}/keys?include_disabled=true&include_expired=true&offset=${offset}`, { headers }, say)
    for (const k of r.data) keys.set(k.hash, k.name || 'Key without a name')
    if (r.data.length < 100) break
  }
  const byName = new Map([...keys].map(([hash, name]) => [name, hash]))
  const ledger = new Ledger('USD')
  const from = await monthByMonth(c, costsFrom(c, known), async (month, start, end) => {
    // Only what OpenRouter takes from your credit. What goes through your own key of another company is on the bill of that one.
    const body = JSON.stringify({ metrics: ['credits_usage'], dimensions: ['api_key_id', 'model'], order_by: { field: 'credits_usage', direction: 'desc' }, time_range: { start, end }, limit: 1000 })
    const r = await json<{ data: { data: { api_key_id?: string | null; model?: string | null; credits_usage?: number | string | null }[]; metadata?: { truncated?: boolean } } }>(c, `${api}/analytics/query`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body }, say)
    for (const x of r.data.data) {
      // Rows have the name of a key. One that was deleted since is not in the list any more.
      const key = x.api_key_id ? (keys.has(x.api_key_id) ? x.api_key_id : (byName.get(x.api_key_id) ?? x.api_key_id)) : undefined
      if (key && !keys.has(key)) keys.set(key, key)
      ledger.add(month, x.model || 'Other', Number(x.credits_usage ?? 0), key)
    }
    const less = 'Costs: OpenRouter had more models and keys than fit in one answer, so the smallest ones are missing.'
    if (r.data.metadata?.truncated && !out.notes.includes(less)) out.notes.push(less)
  })
  out.costs = ledger.result(known, from, c.now)
  out.projects = [...keys].map(([hash, name]) => aiPart(hash, name, 'A key at OpenRouter', 'https://openrouter.ai/activity'))
  // A key for one workspace may not ask this.
  const credit = await json<{ data: { total_credits: number; total_usage: number } }>(c, `${api}/credits`, { headers }).catch(() => undefined)
  if (credit) out.notes.push(`$${Math.max(0, credit.data.total_credits - credit.data.total_usage).toFixed(2)} of your credit is left.`)
  return out
}

const EL_MONTHS: Record<string, number> = { monthly_period: 1, '3_month_period': 3, '6_month_period': 6, annual_period: 12 }
interface ElPlan { tier?: string; character_count?: number; character_limit?: number; next_character_count_reset_unix?: number | null; currency?: string | null; billing_period?: string | null; next_invoice?: { amount_due_cents?: number } | null }

/** ElevenLabs tells the next bill and not the ones before, so the months before add up from what was seen. */
async function elevenlabs(c: Ctx, token: string): Promise<LiveResult> {
  const x = await json<ElPlan>(c, 'https://api.elevenlabs.io/v1/user/subscription', { headers: { 'xi-api-key': token } }, (_, body) =>
    (/missing_permissions/.test(body) ? new Refused(403, 'This key may not read your plan. Give it "User: Read" in the settings of ElevenLabs.') : undefined))
  const out = empty('')
  if (x.tier) out.plan = (x.tier[0]!.toUpperCase() + x.tier.slice(1)).replaceAll('_', ' ')
  if (x.character_limit) out.notes.push(`${Math.round(((x.character_count ?? 0) / x.character_limit) * 100)}% of the credits for this month are used.`)
  const months = EL_MONTHS[x.billing_period ?? 'monthly_period']
  const ledger = new Ledger((x.currency ?? 'usd').toUpperCase())
  if (x.next_invoice?.amount_due_cents && months) {
    const price = x.next_invoice.amount_due_cents / 100 / months
    // When these credits began before this month, the plan was there last month too.
    const began = x.next_character_count_reset_unix ? x.next_character_count_reset_unix * 1000 - 31 * 86400000 : c.now
    ledger.add(monthStart(c.now).slice(0, 7), `${out.plan ?? 'Plan'} plan`, price)
    if (began < Date.parse(monthStart(c.now)) && !c.before?.costs.some((m) => m.month === monthStart(c.now, 1).slice(0, 7))) ledger.add(monthStart(c.now, 1).slice(0, 7), `${out.plan ?? 'Plan'} plan`, price)
  }
  out.costs = ledger.result(c.before?.costs, undefined, c.now)
  return out
}

// ------------------------------------------------------------------ Google Analytics and Search Console

export interface GoogleKey { client_email: string; private_key: string; private_key_id?: string }
/** What is needed of the key file of a service account. The rest of it stays out of the vault, also the addresses in it, which could lead anywhere. */
export function googleKey(file: string): GoogleKey | undefined {
  try {
    const k = JSON.parse(file) as Partial<Record<string, unknown>>
    const { client_email, private_key, private_key_id } = k
    if (typeof client_email !== 'string' || !/^[^\s@]{1,100}@[\w.-]{1,100}\.gserviceaccount\.com$/.test(client_email) || typeof private_key !== 'string' || !/^-----BEGIN PRIVATE KEY-----\s/.test(private_key)) return undefined
    return { client_email, private_key, ...(typeof private_key_id === 'string' && { private_key_id }) }
  } catch {
    return undefined
  }
}
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token'
/** Both can only read. */
const GOOGLE_SCOPES = ['analytics', 'webmasters'].map((x) => `https://www.googleapis.com/auth/${x}.readonly`).join(' ')
/** Signs a request with the key, here, and gets a pass for an hour. The key itself is not sent, not even to Google. */
async function googlePass(c: Ctx, key: GoogleKey): Promise<string> {
  const bad = new Refused(401, 'Google did not accept this key. It may have been deleted, or the clock of this computer is wrong.')
  let signed: string
  try {
    const der = fromB64(key.private_key.replace(/-----[A-Z ]+-----|\s+/g, ''))
    const signer = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])
    const at = Math.floor(c.now / 1000)
    const text = [{ alg: 'RS256', typ: 'JWT', kid: key.private_key_id }, { iss: key.client_email, scope: GOOGLE_SCOPES, aud: GOOGLE_TOKEN, iat: at, exp: at + 3600 }].map((x) => toB64(utf8(JSON.stringify(x)))).join('.')
    signed = `${text}.${toB64(new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', signer, utf8(text))))}`
  } catch {
    throw new Refused(401, 'The key in this file cannot be read. Download a new one from Google.')
  }
  const r = await json<{ access_token?: string }>(c, GOOGLE_TOKEN, { method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: signed }) }, (status) => (status === 400 || status === 401 ? bad : undefined))
  if (!r.access_token) throw bad
  return r.access_token
}

interface GaStream { webStreamData?: { measurementId?: string; defaultUri?: string }; androidAppStreamData?: { packageName?: string }; iosAppStreamData?: { bundleId?: string } }
interface GaReport { rows?: { dimensionValues?: { value?: string }[]; metricValues?: { value?: string }[] }[]; metadata?: { timeZone?: string } }
const SPAN = 28
const addDay = (d: string, n: number) => day(Date.parse(d) + n * 86400000)
/** Yesterday where the site is. The day there can be another one than here. */
function yesterday(now: number, timeZone?: string): string {
  try {
    return addDay(new Intl.DateTimeFormat('en-CA', { timeZone: timeZone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now), -1)
  } catch {
    return day(now - 86400000)
  }
}
const num = (x: unknown): number => (Number.isFinite(Number(x)) ? Number(x) : 0)
/** One number for each of the days up to `until`. A day that is not in the answer had nobody. */
const daily = (by: Map<string, number>, until: string, back = 0): number[] => Array.from({ length: SPAN }, (_, i) => by.get(addDay(until, i - SPAN + 1 - back)) ?? 0)
const total = (list: number[]) => list.reduce((a, b) => a + b, 0)

async function googleAnalytics(c: Ctx, secret: string): Promise<LiveResult> {
  const key = googleKey(secret)
  if (!key) throw new Refused(0, 'This is not the key file of a service account. It is a JSON file from Google Cloud, and it has "private_key" and "client_email" in it.')
  const out = empty(key.client_email)
  const headers = { Authorization: `Bearer ${await googlePass(c, key)}` }
  const google = <T>(api: string, url: string, body?: object) => json<T>(c, url, body ? { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { headers },
    (status, text) => (status === 403 && /SERVICE_DISABLED|has not been used in project/.test(text) ? new Refused(403, `The ${api} is not turned on in Google Cloud, in the project that this key belongs to. Turn it on, and wait a few minutes.`) : undefined))
  const failed: Refused[] = []
  /** Somebody may use only one of the two, so one that does not answer is a note and the other still works. */
  const part = async <T>(fn: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await fn()
    } catch (e) {
      const why = e instanceof Refused ? e : new Refused(0, 'Something in the answer from Google could not be read.')
      if (why.status === 401 || why.status === 429) throw why
      if (!out.notes.includes(why.message)) out.notes.push(why.message)
      failed.push(why)
      return undefined
    }
  }
  const worth = (list: LiveProject[], most: number) => list.toSorted((a, b) => Number(c.mine?.(b) ?? false) - Number(c.mine?.(a) ?? false)).slice(0, most)

  const admin = 'https://analyticsadmin.googleapis.com/v1beta'
  const ADMIN = 'Google Analytics Admin API'
  const properties = await part(async () => {
    const list: LiveProject[] = []
    let next = ''
    for (let i = 0; i < 5; i++) {
      const r = await google<{ accountSummaries?: { displayName?: string; propertySummaries?: { property: string; displayName?: string }[] }[]; nextPageToken?: string }>(ADMIN, `${admin}/accountSummaries?pageSize=200${next && `&pageToken=${encodeURIComponent(next)}`}`)
      for (const a of r.accountSummaries ?? []) for (const p of a.propertySummaries ?? []) {
        const id = /^properties\/(\d{1,20})$/.exec(p.property)?.[1]
        if (id) list.push({ id: `properties/${id}`, name: p.displayName || `Property ${id}`, part: true, description: ['Visitors', a.displayName].filter(Boolean).join(', '), adminUrl: `https://analytics.google.com/analytics/web/#/p${id}/reports/intelligenthome` })
      }
      next = r.nextPageToken ?? ''
      if (!next) break
    }
    return list
  })
  // The ids of its scripts come first, because they say which app a property belongs to.
  await sixAtATime([...(properties ?? [])].slice(0, 200), async (p) => {
    const streams = (await part(() => google<{ dataStreams?: GaStream[] }>(ADMIN, `${admin}/${p.id}/dataStreams?pageSize=200`)))?.dataStreams ?? []
    const web = streams.flatMap((s) => s.webStreamData ?? [])
    p.tags = web.flatMap((s) => s.measurementId ?? [])
    p.url = web.find((s) => /^https?:/.test(s.defaultUri ?? ''))?.defaultUri
    const hosts = web.flatMap((s) => hostIn(s.defaultUri) ?? [])
    if (hosts.length) p.domains = [...new Set(hosts)]
  })
  await sixAtATime(worth(properties ?? [], 60), async (p) => {
    const metrics = (...names: string[]) => names.map((name) => ({ name }))
    const range = (from: number, to: number, name?: string) => ({ startDate: `${from}daysAgo`, endDate: to === 1 ? 'yesterday' : `${to}daysAgo`, ...(name && { name }) })
    const r = await part(() => google<{ reports?: GaReport[] }>('Google Analytics Data API', `https://analyticsdata.googleapis.com/v1beta/${p.id}:batchRunReports`, {
      requests: [
        { dimensions: [{ name: 'date' }], metrics: metrics('activeUsers'), dateRanges: [range(SPAN, 1)], limit: '100' },
        // Somebody who came on three days is one person in the total, so it is not the sum of the days.
        { metrics: metrics('activeUsers', 'sessions', 'screenPageViews'), dateRanges: [range(SPAN, 1, 'now'), range(SPAN * 2, SPAN + 1, 'before')] },
      ],
    }))
    if (!r?.reports) return
    const [days, totals] = r.reports
    const until = yesterday(c.now, days?.metadata?.timeZone)
    const by = new Map((days?.rows ?? []).map((x) => [(x.dimensionValues?.[0]?.value ?? '').replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3'), num(x.metricValues?.[0]?.value)]))
    const at = (name: string) => totals?.rows?.find((x) => x.dimensionValues?.some((v) => v.value === name))?.metricValues?.map((v) => num(v.value)) ?? [0, 0, 0]
    const now = at('now')
    p.visits = { until, span: SPAN, people: now[0]!, visits: now[1]!, views: now[2]!, before: at('before')[0]!, days: daily(by, until) }
  })

  const SEARCH = 'Google Search Console API'
  const sites = await part(async () => (await google<{ siteEntry?: { siteUrl: string; permissionLevel?: string }[] }>(SEARCH, 'https://searchconsole.googleapis.com/webmasters/v3/sites')).siteEntry ?? [])
  // A whole domain has the numbers of every address in it, so the same site is not listed twice.
  const whole = new Set((sites ?? []).flatMap((s) => /^sc-domain:(.+)$/.exec(s.siteUrl)?.[1] ?? []))
  const found = (sites ?? []).flatMap((s): LiveProject[] => {
    const name = /^sc-domain:(.+)$/.exec(s.siteUrl)?.[1] ?? hostIn(s.siteUrl)
    if (!name || s.permissionLevel === 'siteUnverifiedUser' || (!s.siteUrl.startsWith('sc-domain:') && whole.has(name.replace(/^www\./, '')))) return []
    return [{ id: s.siteUrl, name, part: true, description: 'Google Search', url: s.siteUrl.startsWith('http') ? s.siteUrl : `https://${name}`, domains: [name], adminUrl: `https://search.google.com/search-console/performance/search-analytics?resource_id=${encodeURIComponent(s.siteUrl)}` }]
  })
  await sixAtATime(worth(found, 60), async (p) => {
    const r = await part(() => google<{ rows?: { keys?: string[]; clicks?: number; impressions?: number; position?: number }[] }>(SEARCH, `https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent(p.id)}/searchAnalytics/query`, { startDate: day(c.now - 62 * 86400000), endDate: day(c.now), dimensions: ['date'], rowLimit: 100 }))
    if (!r) return
    const rows = (r.rows ?? []).filter((x) => /^\d{4}-\d\d-\d\d$/.test(x.keys?.[0] ?? ''))
    // Google needs two or three days for these numbers.
    const until = rows.map((x) => x.keys![0]!).reduce((a, b) => (b > a ? b : a), day(c.now - 3 * 86400000))
    const clicks = new Map(rows.map((x) => [x.keys![0]!, num(x.clicks)]))
    const mine = rows.filter((x) => x.keys![0]! > addDay(until, -SPAN))
    const shown = total(mine.map((x) => num(x.impressions)))
    const days = daily(clicks, until)
    p.search = { until, span: SPAN, clicks: total(days), before: total(daily(clicks, until, SPAN)), shown, days, ...(shown > 0 && { place: Math.round((total(mine.map((x) => num(x.position) * num(x.impressions))) / shown) * 10) / 10 }) }
  })

  if (!properties && !sites) throw failed[0]!
  out.projects = [...(properties ?? []), ...found]
  if (!out.projects.length) out.notes.push(`This key works, but it may not see anything yet. Add ${key.client_email} as a viewer in Google Analytics, and as a user in Search Console.`)
  return out
}
const hostIn = (url?: string): string | undefined => {
  const h = /^https?:\/\/([^/:?#\s]{3,200})/i.exec(url ?? '')?.[1]?.toLowerCase()
  return h?.includes('.') ? h : undefined
}

// ------------------------------------------------------------------ Microsoft Clarity

type ClarityRow = Record<string, string | number | null | undefined>
const CLARITY = 'https://www.clarity.ms/export-data/api/v1/project-live-insights'
/** Clarity answers ten questions a day, and only about the last three days. */
const CLARITY_SPAN = 3
async function microsoftClarity(c: Ctx, token: string): Promise<LiveResult> {
  const ask = async (more = '') => {
    const r = await json<{ metricName?: string; information?: ClarityRow[] | null }[]>(c, `${CLARITY}?numOfDays=${CLARITY_SPAN}${more}`, { headers: { Authorization: `Bearer ${token}` } }, (status) =>
      (status === 429 ? new Refused(429, 'Microsoft Clarity answers 10 questions a day for each project, and those are used up. Try again tomorrow.') : status === 403 ? new Refused(401, 'Microsoft Clarity did not accept this token. Make a new one in the settings of the project, under Data Export.') : undefined))
    // The same names are written in several ways there: "RageClickCount" and "Rage Click Count", "Url" and "URL".
    const plain = (x: string) => x.replace(/\W/g, '').toLowerCase()
    return new Map((Array.isArray(r) ? r : []).map((m) => [plain(m.metricName ?? ''), (m.information ?? []).map((row) => new Map(Object.entries(row).map(([k, v]) => [plain(k), v])))]))
  }
  const all = await ask()
  const before = c.before?.projects[0]
  let hosts = before?.domains ?? []
  if (!hosts.length) {
    // The answer does not say whose project it is, but the addresses people were on do.
    const by = new Map<string, number>()
    for (const row of (await ask('&dimension1=URL')).get('traffic') ?? []) {
      const h = hostIn(String(row.get('url') ?? ''))
      if (h) by.set(h, (by.get(h) ?? 0) + num(row.get('totalsessioncount')))
    }
    hosts = [...by].sort((a, b) => b[1] - a[1]).map(([h]) => h).slice(0, 10)
  }
  const traffic = all.get('traffic')?.[0]
  const share = (metric: string) => {
    const x = all.get(metric)?.[0]?.get('sessionswithmetricpercentage')
    return x === undefined || x === null || !Number.isFinite(Number(x)) ? undefined : Math.round(Number(x) * 10) / 10
  }
  const people = traffic?.get('distinctusercount') ?? traffic?.get('distantusercount')
  const name = hosts[0]
  const out = empty(name ?? '')
  if (!name) out.notes.push('Nobody was on this site in the last 3 days, so it is not known yet which one it is. Choose the app under "Projects found".')
  const id = before?.id ?? 'project'
  out.projects.push({
    id, name: name ?? before?.name ?? 'Clarity project', part: true, description: 'Visits, as Microsoft Clarity records them', adminUrl: 'https://clarity.microsoft.com/projects', ...(name && { url: `https://${name}`, domains: hosts }),
    visits: {
      until: day(c.now), span: CLARITY_SPAN, visits: num(traffic?.get('totalsessioncount')), bots: num(traffic?.get('totalbotsessioncount')), ...(people !== undefined && people !== null && { people: num(people) }),
      rage: share('rageclickcount'), dead: share('deadclickcount'), broken: share('scripterrorcount'),
    },
  })
  return out
}

// ------------------------------------------------------------------ Stripe

const STRIPE = 'https://api.stripe.com/v1'
/** Which shape the answers have. Stripe keeps older ones, so an update there cannot change what is read here. */
const STRIPE_VERSION = '2025-02-24.acacia'
/** Pages of 100 in one go. Stripe wants apps that only read to ask little, and the rest follows with the next refresh. */
const STRIPE_PAGES = 20
interface StList<T> { data: T[]; has_more?: boolean }
interface StProduct { id: string; name: string; active?: boolean; url?: string | null; updated?: number }
async function stripe(c: Ctx, key: string): Promise<LiveResult> {
  if (/^sk_/.test(key)) throw new Refused(0, 'This key can do everything, also move money. Make one that may only read, with "Assign permissions". It starts with rk_live_.')
  if (/^rk_test_/.test(key)) throw new Refused(0, 'This key is for test payments, which are not real income. Turn test mode off in Stripe, and make the key there.')
  if (!/^rk_live_/.test(key)) throw new Refused(0, 'This is not a key with its own permissions. Such a key starts with rk_live_.')
  const out = empty('')
  const headers = { Authorization: `Bearer ${key}`, 'Stripe-Version': STRIPE_VERSION }
  const ask = <T>(path: string, query: Record<string, string> = {}) => json<T>(c, `${STRIPE}/${path}?${new URLSearchParams(query)}`, { headers })
  const closed = new Set<string>()
  /** Somebody may allow only a part of it, so one that does not answer is a note and the others still work. */
  const part = async <T>(what: string, fn: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await fn()
    } catch (e) {
      if (!(e instanceof Refused) || e.status !== 403) throw e
      closed.add(what)
      return undefined
    }
  }
  const pages = async <T extends { id: string }>(path: string, query: Record<string, string> = {}, most = STRIPE_PAGES) => {
    const list: T[] = []
    for (let i = 0; i < most; i++) {
      const r = await ask<StList<T>>(path, { limit: '100', ...query, ...(list.length && { starting_after: list.at(-1)!.id }) })
      list.push(...r.data)
      if (!r.has_more || !r.data.length) return { list, more: false }
    }
    return { list, more: true }
  }

  const subscriptions = part('subscriptions', async () => {
    try {
      return await pages<StSubscription>('subscriptions', { 'expand[0]': 'data.discounts', 'expand[1]': 'data.items.data.discounts' })
    } catch (e) {
      if (!(e instanceof Refused) || (e.status !== 400 && e.status !== 403)) throw e
      const r = await pages<StSubscription>('subscriptions')
      out.notes.push('The discounts could not be read, so the income may be less than it says.')
      return r
    }
  })
  const since = monthStart(c.now, 11)
  const first = String(Date.parse(since) / 1000)
  const books = part('the balance', async () => {
    const was = c.before?.money
    const read = async (from: Pick<LiveMoney, 'months' | 'newest' | 'oldest'>) => {
      let { newest, oldest } = from
      let months = from.months.filter((m) => m.month >= since.slice(0, 7))
      let left = STRIPE_PAGES
      const page = (query: Record<string, string>) => ask<StList<StEntry>>('balance_transactions', { limit: '100', 'created[gte]': first, ...query })
      // What came after the last look.
      let behind = !!newest
      while (behind && left-- > 0) {
        const r = await page({ ending_before: newest! })
        months = addEntries(months, r.data)
        newest = r.data[0]?.id ?? newest
        behind = !!r.has_more && r.data.length > 0
      }
      // And what was before it, until a year is read.
      let more = !newest || !!oldest
      while (more && left-- > 0) {
        const r = await page(oldest ? { starting_after: oldest } : {})
        months = addEntries(months, r.data)
        newest ??= r.data[0]?.id
        oldest = r.data.at(-1)?.id ?? oldest
        more = !!r.has_more && r.data.length > 0
      }
      const start = months[0]?.month
      return { unread: behind || more, months, newest, ...(more && { oldest, since: start && addMonth(start) }) }
    }
    try {
      return await read({ months: was?.months ?? [], newest: was?.newest, oldest: was?.oldest })
    } catch (e) {
      // An entry it does not know: the key was replaced with one of another account.
      if (!was?.newest || !(e instanceof Refused) || (e.status !== 400 && e.status !== 404)) throw e
      return read({ months: [] })
    }
  })
  const balance = part('the balance', () => ask<Record<'available' | 'pending', { amount: number; currency: string }[]>>('balance'))
  const products = part('products', () => pages<StProduct>('products', {}, 5))
  const payouts = part('payouts', () => ask<StList<{ amount: number; currency: string; arrival_date: number; status: string; created: number }>>('payouts', { limit: '10' }))
  const disputes = part('disputes', () => ask<StList<{ amount: number; currency: string; status: string; reason?: string; evidence_details?: { due_by?: number | null } }>>('disputes', { limit: '100' }))
  const hooks = part('webhook endpoints', () => ask<StList<{ url: string; status: string }>>('webhook_endpoints', { limit: '100' }))
  // Its name is nice to have, and the page where you make the key does not offer it to everybody.
  const account = ask<{ business_profile?: { name?: string | null } | null; settings?: { dashboard?: { display_name?: string | null } } }>('account').catch(() => undefined)
  // All are waited for, so that none of them fails with nobody listening.
  await Promise.allSettled([subscriptions, books, balance, products, payouts, disputes, hooks])
  const [subs, book, now, goods, paid, asked, ends, who] = [await subscriptions, await books, await balance, await products, await payouts, await disputes, await hooks, await account]
  if (!subs && !book) throw new Refused(403, 'This key may read neither subscriptions nor the balance. Give it "Read" for both.')
  if (closed.size) out.notes.unshift(`This key may not read ${[...closed].sort().join(', ').replace(/, ([^,]*)$/, ' and $1')}, so that is missing here.`)
  if (book?.unread) out.notes.push('There are many payments. They are read bit by bit, more with each refresh.')
  if (subs?.more) out.notes.push(`Only the newest ${subs.list.length} subscriptions are counted.`)
  out.account = who?.settings?.dashboard?.display_name || who?.business_profile?.name || ''

  const income = incomeOf(subs?.list ?? [])
  const worth = (id: string) => income.get(id)?.monthly[0]?.amount ?? 0
  const known = new Map((goods?.list ?? []).map((p) => [p.id, p]))
  const hosts = [...new Set((ends?.data ?? []).flatMap((h) => hostIn(h.url) ?? []))]
  out.projects = [
    // One app often has an account to itself. Then this is where its sales without a subscription are.
    { id: 'account', name: out.account || 'All payments', part: true, description: 'Everything that goes through this account', adminUrl: 'https://dashboard.stripe.com/payments', ...(hosts.length === 1 && { domains: hosts }) },
    ...[...new Set([...income.keys(), ...[...known.values()].filter((p) => p.active).map((p) => p.id)])].filter((id) => id).toSorted((a, b) => worth(b) - worth(a)).slice(0, 150).map((id): LiveProject => {
      const p = known.get(id)
      const url = p?.url && /^https?:/.test(p.url) ? p.url : undefined
      return { id, name: p?.name || id, part: true, description: 'A product in Stripe', adminUrl: `https://dashboard.stripe.com/products/${encodeURIComponent(id)}`, ...(url && { url }), ...(income.has(id) && { income: income.get(id) }) }
    }),
  ]
  const coins = (x: { amount: number; currency: string }) => ({ amount: fromCoins(x.amount, x.currency), currency: x.currency.toUpperCase() })
  const both = new Map<string, { currency: string; available: number; pending: number }>()
  for (const kind of ['available', 'pending'] as const)
    for (const x of (now?.[kind] ?? []).map(coins)) both.set(x.currency, { ...(both.get(x.currency) ?? { currency: x.currency, available: 0, pending: 0 }), [kind]: x.amount })
  // A failed one matters until a later one worked.
  const last = (paid?.data ?? []).toSorted((a, b) => b.created - a.created)
  const payout = last[0]?.status === 'failed' ? last[0] : last.filter((p) => p.status === 'pending' || p.status === 'in_transit').sort((a, b) => a.arrival_date - b.arrival_date)[0]
  const byHost = new Map<string, boolean>()
  for (const h of ends?.data ?? []) {
    const host = hostIn(h.url)
    if (host) byHost.set(host, (byHost.get(host) ?? true) && h.status === 'disabled')
  }
  out.money = {
    months: book?.months ?? [], newest: book?.newest, ...(book && 'oldest' in book && { oldest: book.oldest, since: book.since }), balance: [...both.values()].filter((b) => b.available || b.pending),
    ...(payout && { payout: { ...coins(payout), at: payout.arrival_date * 1000, ...(payout.status === 'failed' && { failed: true }) } }),
    disputes: (asked?.data ?? []).filter((x) => x.status.endsWith('needs_response')).map((x) => ({ ...coins(x), ...(x.evidence_details?.due_by && { due: x.evidence_details.due_by * 1000 }), ...(x.reason && { reason: x.reason.replaceAll('_', ' ') }) })),
    hooks: [...byHost].map(([host, off]) => ({ host, ...(off && { off }) })),
  }
  // What Stripe keeps is a price like that of any other service.
  const currency = mainCurrency(out.money)
  out.costs = out.money.months.filter((m) => m.currency === currency && m.month >= (out.money!.since ?? '') && m.fees < 0).map((m) => ({ month: m.month, currency: m.currency, total: -m.fees, items: [{ name: 'Fees', amount: -m.fees }], projects: [] }))
  return out
}
const addMonth = (month: string): string => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1)).toISOString().slice(0, 7)

// ------------------------------------------------------------------

const LOOKS: Record<LinkProvider, (secret: string) => boolean> = {
  github: (s) => /^(gh[a-z]_|github_pat_)\w{20,}$/.test(s),
  vercel: (s) => /^(vc[a-z]_\w{20,}|[A-Za-z0-9]{24})$/.test(s),
  netlify: (s) => /^(nf[a-z]_[\w-]{20,}|[\w-]{43})$/.test(s),
  // No older version could save these, so there is nothing to tell apart.
  gitlab: (s) => /^\S{20,}$/.test(s),
  digitalocean: (s) => /^\S{20,}$/.test(s),
  cloudflare: (s) => /^\S{20,}$/.test(s),
  supabase: (s) => /^\S{20,}$/.test(s),
  render: (s) => /^\S{20,}$/.test(s),
  // The word in front belongs to the token.
  fly: (s) => /^(FlyV1\s)?\S{20,}$/.test(s),
  sentry: (s) => /^(sntry[a-z]_\S{20,}|[0-9a-f]{64})$/.test(s),
  aws: (s) => /^A[KS]IA[A-Z0-9]{16}$/.test(awsKeys(s)?.accessKeyId ?? ''),
  'google-analytics': (s) => !!googleKey(s),
  'microsoft-clarity': (s) => /^\S{20,}$/.test(s),
  stripe: (s) => /^rk_live_\w{20,}$/.test(s),
  openai: (s) => /^\S{20,}$/.test(s),
  anthropic: (s) => /^\S{20,}$/.test(s),
  openrouter: (s) => /^\S{20,}$/.test(s),
  elevenlabs: (s) => /^\S{20,}$/.test(s),
  railway: (s) => /^\S{20,}$/.test(s),
  neon: (s) => /^\S{20,}$/.test(s),
}
/** Whether this could be a token of that provider, and not something else that ended up in its place. */
export const looksRight = (provider: LinkProvider, secret: string): boolean => LOOKS[provider](secret.trim())

const READ: Record<LinkProvider, (c: Ctx, secret: string) => Promise<LiveResult>> = { github, gitlab, vercel, netlify, cloudflare, supabase, render, railway, neon, fly, digitalocean, sentry, aws, 'google-analytics': googleAnalytics, 'microsoft-clarity': microsoftClarity, stripe, openai, anthropic, openrouter, elevenlabs }

const MAX_ALERTS = 300

export async function readAccount(provider: LinkProvider, secret: string, o: { scope?: string; before?: Live; now?: number; fetch?: typeof fetch; mine?: Ctx['mine'] } = {}): Promise<LiveResult> {
  const c: Ctx = { name: CONNECTOR_NAME[provider], fetch: o.fetch ?? ((...a) => fetch(...a)), now: o.now ?? Date.now(), scope: o.scope?.trim() || undefined, before: o.before, mine: o.mine }
  const out = await READ[provider](c, secret.trim())
  const newest = (a: { at: number }, b: { at: number }) => b.at - a.at
  // The worst ones first, so that those are never the ones that are left out.
  const alerts = out.alerts.sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level) || newest(a, b)) as LiveAlert[]
  if (alerts.length > MAX_ALERTS) out.notes.push(`The ${MAX_ALERTS} most serious of ${alerts.length} security alerts are listed.`)
  return { ...out, events: out.events.sort(newest).slice(0, 80) as LiveEvent[], projects: out.projects.slice(0, 200) as LiveProject[], alerts: alerts.slice(0, MAX_ALERTS) }
}

// ------------------------------------------------------------------ values, only when someone asks for them

/** Reads the production values of these variables of one project. Names that the host keeps to itself are left out. */
export async function readValues(provider: LinkProvider, secret: string, project: string, names: string[], o: { scope?: string; fetch?: typeof fetch } = {}): Promise<Map<string, string>> {
  const c: Ctx = { name: CONNECTOR_NAME[provider], fetch: o.fetch ?? ((...a) => fetch(...a)), now: Date.now(), scope: o.scope?.trim() || undefined }
  const token = secret.trim()
  const want = new Set(names)
  const out = new Map<string, string>()
  const id = encodeURIComponent(project)
  if (provider === 'netlify') {
    const keys = await json<NfKey[]>(c, `https://api.netlify.com/api/v1/sites/${id}/env`, { headers: { Authorization: `Bearer ${token}` } })
    for (const k of keys) {
      const value = (k.values?.find((v) => v.context === 'production') ?? k.values?.find((v) => v.context === 'all'))?.value
      if (want.has(k.key) && !k.is_secret && typeof value === 'string') out.set(k.key, value)
    }
  } else if (provider === 'vercel') {
    const { get, chosen } = await vercelTeams(c, token)
    for (const team of chosen.length ? chosen.map((t) => t.id) : [undefined]) {
      const r = await get<VcKeys>(`/v10/projects/${id}/env`, team).catch((e: unknown) => {
        // The project belongs to one of the other teams.
        if (e instanceof Refused && (e.status === 403 || e.status === 404) && chosen.length > 1) return null
        throw e
      })
      if (!r) continue
      const list = (Array.isArray(r) ? r : r.envs).filter((k) => want.has(k.key) && k.id && !k.gitBranch && !vercelHides(k) && vercelAt(k).includes('production'))
      const next = async (): Promise<void> => {
        for (let k = list.shift(); k; k = list.shift()) {
          const x = await get<VcKey>(`/v1/projects/${id}/env/${encodeURIComponent(k.id!)}`, team)
          // A value that is still locked looks like any other text, so only what Vercel calls open is taken.
          if (typeof x.value === 'string' && (x.decrypted === true || x.type === 'plain')) out.set(k.key, x.value)
        }
      }
      await Promise.all(Array.from({ length: 6 }, next))
      break
    }
  } else throw new Error(`${c.name} has no variables that can be copied.`)
  return out
}
