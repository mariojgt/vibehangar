import type { AlertLevel, LinkProvider, Live, LiveAlert, LiveCost, LiveEvent, LiveKey, LiveProject, LiveRun, RunState } from './model.ts'
import { LEVELS, repoUrl } from './model.ts'
import { signAws, type AwsKeys } from './aws.ts'

/**
 * Reads accounts at other providers. This runs where the vault is unlocked (the browser, the CLI or the MCP server)
 * and talks to the provider directly, so the Vibehangar server never sees a token. Nothing here changes anything there.
 */

export const CONNECTOR_NAME: Record<LinkProvider, string> = { github: 'GitHub', gitlab: 'GitLab', vercel: 'Vercel', netlify: 'Netlify', cloudflare: 'Cloudflare', supabase: 'Supabase', render: 'Render', digitalocean: 'DigitalOcean', aws: 'AWS', sentry: 'Sentry' }
/**
 * These refuse questions from a web page. The program on the user's computer asks them, with the token from the vault.
 * Our server could pass the questions on, but then it would see the tokens.
 */
export const BY_PROGRAM: ReadonlySet<LinkProvider> = new Set<LinkProvider>(['cloudflare', 'supabase', 'render'])
/** The only hosts the web app may contact besides its own server. */
export const CONNECTOR_HOSTS = ['https://api.github.com', 'https://gitlab.com', 'https://api.digitalocean.com', 'https://api.vercel.com', 'https://api.netlify.com', 'https://ce.us-east-1.amazonaws.com', 'https://sentry.io', 'https://us.sentry.io', 'https://de.sentry.io']

export type LiveResult = Pick<Live, 'account' | 'plan' | 'notes' | 'projects' | 'events' | 'costs' | 'domains' | 'alerts'>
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

async function call(c: Ctx, url: string, init: RequestInit = {}): Promise<Response> {
  let res: Response
  try {
    res = await c.fetch(url, { ...init, signal: AbortSignal.timeout(30000), credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' } as RequestInit)
  } catch {
    throw new Refused(0, `Could not reach ${c.name}. Check your internet connection and try again.`)
  }
  if (res.ok) return res
  const body = await res.text().catch(() => '')
  if (res.status === 429 || /rate limit/i.test(body)) throw new Refused(429, `${c.name} asks to wait before trying again.`)
  if (res.status === 401 || /"invalidToken":\s*true|"code":\s*(6003|9109)\b|UnrecognizedClient|InvalidSignature|SignatureDoesNotMatch|InvalidClientTokenId/.test(body)) throw new Refused(401, `${c.name} did not accept this token. It may have expired or been revoked.`)
  if (res.status === 403 || /AccessDenied/.test(body)) throw new Refused(403, `This token is not allowed to read that from ${c.name}.`)
  throw new Refused(res.status, `${c.name} answered with an error (${res.status}).`)
}
const json = async <T>(c: Ctx, url: string, init?: RequestInit): Promise<T> => (await (await call(c, url, init)).json()) as T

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
export const HOST_OWN = /^(VERCEL|NETLIFY|NX|TURBO)(_|$)|^NODE_ENV$/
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

/** One request, which AWS bills at $0.01: a year of monthly costs by service. */
async function aws(c: Ctx, secret: string): Promise<LiveResult> {
  const keys = awsKeys(secret)
  if (!keys) throw new Refused(0, 'The saved AWS access key is damaged. Save it again.')
  const out = empty(c.scope || 'AWS account')
  const ledger = new Ledger('USD')
  const url = 'https://ce.us-east-1.amazonaws.com/'
  const start = monthStart(c.now, 11)
  const body = JSON.stringify({ TimePeriod: { Start: start, End: day(c.now) }, Granularity: 'MONTHLY', Metrics: ['UnblendedCost'], GroupBy: [{ Type: 'DIMENSION', Key: 'SERVICE' }] })
  const headers = await signAws({ method: 'POST', url, body, headers: { 'Content-Type': 'application/x-amz-json-1.1', 'X-Amz-Target': 'AWSInsightsIndexService.GetCostAndUsage' } }, keys, 'us-east-1', 'ce', c.now)
  let r: { NextPageToken?: string; ResultsByTime: { TimePeriod: { Start: string }; Groups: { Keys: string[]; Metrics: { UnblendedCost: { Amount: string } } }[] }[] }
  try {
    r = await json(c, url, { method: 'POST', headers, body })
  } catch (e) {
    if (e instanceof Refused && e.status === 403) throw new Refused(403, 'AWS did not allow this. The user needs the permission ce:GetCostAndUsage, and Cost Explorer has to be switched on once in the AWS billing console.')
    throw e
  }
  for (const m of r.ResultsByTime) for (const g of m.Groups) ledger.add(m.TimePeriod.Start.slice(0, 7), (g.Keys[0] ?? 'Other').replace(/^(Amazon|AWS) /, ''), Number(g.Metrics.UnblendedCost.Amount))
  if (r.NextPageToken) out.notes.push('AWS had more services than fit in one answer, so the smallest ones are missing.')
  out.costs = ledger.result(c.before?.costs, start, c.now)
  return out
}

// ------------------------------------------------------------------ Cloudflare

interface CfAnswer<T> { result: T[] | null; result_info?: { total_count?: number; total_pages?: number; cursor?: string } }
interface CfRun { url?: string; environment?: string; created_on?: string; latest_stage?: { name?: string; status?: string; started_on?: string | null; ended_on?: string | null } | null; deployment_trigger?: { metadata?: { branch?: string; commit_message?: string } } | null }
interface CfPages {
  name: string; subdomain?: string; domains?: string[]; created_on?: string; latest_deployment?: CfRun | null; canonical_deployment?: CfRun | null
  source?: { type?: string; config?: { owner?: string; repo_name?: string } } | null
  deployment_configs?: Partial<Record<'production' | 'preview', { env_vars?: Record<string, { type?: string } | null> | null }>>
}
interface CfWorker { name: string; updated_on?: string; deployed_on?: string | null; subdomain?: { enabled?: boolean; url?: string } | null }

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
    for (const w of (await optional(out, 'Workers could not be read. Give the token "Workers Scripts: Read".', () => all<CfWorker>(`/accounts/${a.id}/workers/workers`, 100))) ?? []) {
      const id = `worker/${a.id}/${w.name}`
      const released = since(w.deployed_on)
      const adminUrl = `${at}/workers/services/view/${encodeURIComponent(w.name)}/production`
      out.projects.push({
        id, name: w.name, description: 'Cloudflare Worker', url: w.subdomain?.enabled && w.subdomain.url ? (/^https?:/.test(w.subdomain.url) ? w.subdomain.url : `https://${w.subdomain.url}`) : undefined, adminUrl,
        updatedAt: released || since(w.updated_on) || undefined, deploy: released ? { state: 'ok', at: released, url: adminUrl } : undefined,
      })
      if (released) out.events.push({ type: 'deploy', state: 'ok', at: released, projectId: id, title: 'New version of the Worker', url: adminUrl })
    }
  }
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
  sentry: (s) => /^(sntry[a-z]_\S{20,}|[0-9a-f]{64})$/.test(s),
  aws: (s) => /^A[KS]IA[A-Z0-9]{16}$/.test(awsKeys(s)?.accessKeyId ?? ''),
}
/** Whether this could be a token of that provider, and not something else that ended up in its place. */
export const looksRight = (provider: LinkProvider, secret: string): boolean => LOOKS[provider](secret.trim())

const READ: Record<LinkProvider, (c: Ctx, secret: string) => Promise<LiveResult>> = { github, gitlab, vercel, netlify, cloudflare, supabase, render, digitalocean, sentry, aws }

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
