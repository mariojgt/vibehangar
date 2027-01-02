import { BY_PROGRAM, CONNECTOR_NAME, COUNTERS, HOST_OWN, NO_RELEASES, looksRight, readAccount, readValues, Refused, type LiveResult } from './connectors.ts'
import type { App, Connection, Cost, Data, Domain, Environment, LinkProvider, Live, LiveAlert, LiveCost, LiveEvent, LiveProject, LiveSearch, LiveVisits, Rec, Service } from './model.ts'
import { LEVELS, parseUrl, slugify } from './model.ts'
import { IN_BROWSER } from './leaks.ts'
import { environmentsOf, variables, variablesOf } from './lookup.ts'
import { setVariables, uniqueSlug } from './ops.ts'
import { PROVIDER } from './providers.ts'
import { ApiError } from './api.ts'
import type { Change, Vault } from './vault.ts'

// ------------------------------------------------------------------ which project belongs to which app

const repoKey = (url?: string) => url?.toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/(\.git)?\/*$/, '')
/** Without the www, which some write and some do not. */
export const host = (url?: string): string | undefined => url?.toLowerCase().replace(/^https?:\/\//, '').replace(/[/:].*$/, '').replace(/^www\./, '')

/** The app someone picked, else the one with the same repository, address, domain or name. */
export function appFor(d: Data, c: Connection, p: LiveProject): Rec<App> | undefined {
  const picked = c.projects[p.id]
  if (picked === null) return undefined
  const chosen = picked && d.apps.find((a) => a.id === picked)
  if (chosen) return chosen
  const hosted = d.apps.find((a) => a.needs?.hosted?.some((h) => h.provider === c.provider && h.id === p.id))
  if (hosted) return hosted
  const repo = repoKey(p.repo)
  const byRepo = repo && d.apps.find((a) => a.repos?.some((r) => repoKey(r.url) === repo))
  if (byRepo) return byRepo
  // The id of a script is only in the pages of its own app, unless it was copied to another one.
  const tagged = p.tags?.length ? d.apps.filter((a) => a.needs?.tags?.some((t) => t.id && p.tags!.includes(t.id))) : []
  if (tagged.length === 1) return tagged[0]
  const names = new Set([host(p.url), ...(p.domains ?? []).map((x) => host(x))].filter((x) => x))
  const byAddress = d.environments.find((e) => e.url && names.has(host(e.url)))?.appId ?? d.domains.find((x) => names.has(x.name))?.appIds[0]
  const found = d.apps.find((a) => a.id === byAddress) ?? d.apps.find((a) => a.slug === slugify(p.name, '') && !(repo && a.repos?.length))
  if (found || c.provider !== 'stripe') return found
  // "Tidewatch Pro" is a plan of Tidewatch. And when only one app is paid through Stripe, all of it belongs to that one.
  const plan = d.apps.filter((a) => slugify(p.name, '').startsWith(`${a.slug}-`))
  const only = d.services.find((s) => s.id === c.serviceId)?.appIds ?? []
  return plan.length ? plan.toSorted((a, b) => b.slug.length - a.slug.length)[0] : only.length === 1 ? d.apps.find((a) => a.id === only[0]) : undefined
}

export interface LiveRow extends LiveProject {
  key: string
  connection: Rec<Connection>
  provider: LinkProvider
  app?: Rec<App>
  /** The user said it is not one of their apps. */
  ignored: boolean
}
const rows = new WeakMap<Data, LiveRow[]>()
export function liveRows(d: Data): LiveRow[] {
  let out = rows.get(d)
  if (!out) {
    out = d.live.flatMap((l) => {
      const connection = d.connections.find((c) => c.id === l.connectionId)
      return connection ? l.projects.map((p): LiveRow => ({ ...p, key: `${connection.id}/${p.id}`, connection, provider: connection.provider, app: appFor(d, connection, p), ignored: connection.projects[p.id] === null })) : []
    })
    rows.set(d, out)
  }
  return out
}

/** Whether everybody can read the code of this app. GitHub and GitLab say so, about each of its repositories. */
export function isPublic(d: Data, app: Rec<App>): boolean {
  // One that only has the same name may be something else.
  const mine = liveRows(d).filter((r) => r.app?.id === app.id && (r.provider === 'github' || r.provider === 'gitlab') && (r.connection.projects[r.id] === app.id || app.repos?.some((x) => repoKey(x.url) === repoKey(r.repo))))
  return mine.length > 0 && mine.every((r) => !r.private) && (app.repos ?? []).every((x) => mine.some((r) => repoKey(r.repo) === repoKey(x.url)))
}

const withRow = <T extends { projectId: string }>(d: Data, pick: (l: Live) => T[]): (T & { row: LiveRow })[] => {
  const by = new Map(liveRows(d).map((r) => [r.key, r]))
  return d.live.flatMap((l) => pick(l).flatMap((x) => {
    const row = by.get(`${l.connectionId}/${x.projectId}`)
    return row && !row.ignored ? [{ ...x, row }] : []
  }))
}
export const liveEvents = (d: Data): (LiveEvent & { row: LiveRow })[] => withRow(d, (l) => l.events).sort((a, b) => b.at - a.at)
export const liveAlerts = (d: Data): (LiveAlert & { row: LiveRow })[] => withRow(d, (l) => l.alerts).sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level) || b.at - a.at)

export interface AppLive {
  rows: LiveRow[]
  state: 'failed' | 'running' | 'ok' | 'unknown'
  /** The release and the build of the main branch that matter most: one that failed, or else the latest. */
  deploy?: LiveRow
  check?: LiveRow
  pulls: number
  errors: number
  alerts: number
  urgentAlerts: number
  lastAt: number
}
export function appLive(d: Data, appId: string): AppLive {
  const mine = liveRows(d).filter((r) => r.app?.id === appId && !NO_RELEASES.has(r.provider))
  // An app can be several projects, and a newer success of one does not repair the other. One that nobody touched for months does not count.
  const latest = (f: 'deploy' | 'check') => {
    const all = mine.filter((r) => r[f]).sort((a, b) => b[f]!.at - a[f]!.at)
    return all.find((r) => r[f]!.state === 'failed' && all[0]![f]!.at - r[f]!.at < 60 * 24 * HOUR) ?? all[0]
  }
  const sum = (f: (r: LiveRow) => number | undefined) => mine.reduce((n, r) => n + (f(r) ?? 0), 0)
  const deploy = latest('deploy')
  const check = latest('check')
  const states = [deploy?.deploy?.state, check?.check?.state]
  return {
    rows: mine, deploy, check, pulls: sum((r) => r.pulls), errors: sum((r) => r.errors?.open),
    alerts: sum((r) => r.alerts && Object.values(r.alerts).reduce((a, b) => a + b, 0)), urgentAlerts: sum((r) => r.alerts && r.alerts.critical + r.alerts.high),
    state: states.includes('failed') ? 'failed' : states.includes('running') ? 'running' : states.includes('ok') ? 'ok' : 'unknown',
    lastAt: Math.max(0, ...mine.map((r) => Math.max(r.deploy?.at ?? 0, r.check?.at ?? 0, r.updatedAt ?? 0))),
  }
}

// ------------------------------------------------------------------ visitors

export interface AppVisits {
  /** Everything that counts visitors of this app. */
  rows: LiveRow[]
  /** People, with the same number for the time before. Somebody who used two sites of an app is counted for both. */
  google?: Required<Pick<LiveVisits, 'until' | 'span' | 'people' | 'before' | 'visits' | 'views' | 'days'>>
  search?: LiveSearch
  clarity?: LiveVisits
}
/** Adds lists of days that may end on different days. The oldest end counts, so that no day is only half there. */
function addUp(list: { until: string; days: number[] }[]): { until: string; days: number[] } {
  const until = list.map((x) => x.until).reduce((a, b) => (b < a ? b : a))
  const length = Math.min(...list.map((x) => x.days.length))
  const late = (x: { until: string }) => Math.round((Date.parse(x.until) - Date.parse(until)) / (24 * HOUR))
  return { until, days: Array.from({ length }, (_, i) => list.reduce((n, x) => n + (x.days[x.days.length - late(x) - length + i] ?? 0), 0)) }
}
/** The account that knows about a script that counts visitors, when it can be connected. Search Console comes with Google Analytics. */
export const countedBy = (provider: string): LinkProvider | undefined => (provider === 'google-search-console' ? 'google-analytics' : COUNTERS.has(provider as LinkProvider) ? (provider as LinkProvider) : undefined)
/** Apps whose code has such a script, while nothing is connected that could tell its numbers. */
export const uncounted = (d: Data): Rec<App>[] => d.apps.filter((a) => a.status !== 'archived' && !allVisits(d).has(a.id) && a.needs?.tags?.some((t) => countedBy(t.provider) && !d.connections.some((c) => c.provider === countedBy(t.provider))))
const visitors = new WeakMap<Data, Map<string, AppVisits>>()
/** What is known about the visitors of each app. Apps that nobody counts are not in it. */
export function allVisits(d: Data): Map<string, AppVisits> {
  let out = visitors.get(d)
  if (out) return out
  out = new Map()
  for (const r of liveRows(d)) if (r.app && COUNTERS.has(r.provider)) out.set(r.app.id, { rows: [...(out.get(r.app.id)?.rows ?? []), r] })
  for (const x of out.values()) {
    const sum = <T>(l: T[], f: (x: T) => number | undefined) => l.reduce((n, y) => n + (f(y) ?? 0), 0)
    const sites = x.rows.flatMap((r) => (r.provider === 'google-analytics' && r.visits ? { ...r.visits, days: r.visits.days ?? [] } : []))
    const found = x.rows.flatMap((r) => r.search ?? [])
    const clarity = x.rows.flatMap((r) => (r.provider === 'microsoft-clarity' && r.visits) || [])
    if (sites.length) x.google = { ...addUp(sites), span: sites[0]!.span, people: sum(sites, (y) => y.people), before: sum(sites, (y) => y.before), visits: sum(sites, (y) => y.visits), views: sum(sites, (y) => y.views) }
    if (found.length) {
      const shown = sum(found, (y) => y.shown)
      x.search = { ...addUp(found), span: found[0]!.span, clicks: sum(found, (y) => y.clicks), before: sum(found, (y) => y.before), shown, ...(shown > 0 && { place: Math.round((sum(found, (y) => (y.place ?? 0) * y.shown) / shown) * 10) / 10 }) }
    }
    // These are shares of the visits, which do not add up. The busiest site speaks for the app.
    x.clarity = clarity.toSorted((a, b) => (b.visits ?? 0) - (a.visits ?? 0))[0]
  }
  visitors.set(d, out)
  return out
}
/** How much more or less than before, in percent. Nothing when there is too little to compare. */
export const change = (now: number, before?: number): number | undefined => (before && before >= 10 ? Math.round(((now - before) / before) * 100) : undefined)
/** People were counted every day, and then nobody for three days. That is rarely true, and mostly a script that got lost. */
export const wentQuiet = (x: AppVisits): boolean => {
  const days = x.google?.days ?? []
  const older = days.slice(-17, -3)
  return older.length === 14 && days.slice(-3).every((n) => !n) && older.reduce((a, b) => a + b, 0) >= 70 && older.filter((n) => n).length >= 12
}

// ------------------------------------------------------------------ the variables a host has

export interface HostKeys {
  provider: LinkProvider
  /** More than one when the app is several projects there. */
  rows: LiveRow[]
  /** The production environment here that runs on this host. */
  env?: Rec<Environment>
  /** Saved for production here, and not on the host. */
  missing: string[]
  /** On the host for production, and not saved here. */
  extra: string[]
  /** On both sides. */
  same: string[]
  /** Those of `extra` that the host shows to nobody. */
  hidden: string[]
  /** The page on which the variables are set. */
  url?: string
}
/** Somebody puts a new key into the page that opens. So a link with the name of a service only leads to that service, whatever is saved. */
const onlyAt = (host: string, url?: string): string | undefined => {
  const x = parseUrl(url)
  return x?.protocol === 'https:' && x.hostname === host && !x.port && !x.username ? `${x.origin}${x.pathname.replace(/\/+$/, '')}` : undefined
}
/** Where the secrets of GitHub Actions are set. */
export const actionsPage = (r: LiveRow): string | undefined => {
  const repo = onlyAt('github.com', r.repo)
  return repo && `${repo}/settings/secrets/actions`
}
/** What GitHub Actions uses in the repositories of an app: names that are saved here too, and names that are only there. */
export function actionsSecrets(d: Data, app: Rec<App>): { row: LiveRow; same: string[]; extra: string[] }[] {
  const here = new Set(variablesOf(d, app.id).map((s) => s.key.toUpperCase()))
  const fine = new Set(app.notNeeded)
  return liveRows(d).filter((r) => r.app?.id === app.id && r.secrets?.length).map((row) => ({
    row, same: row.secrets!.filter((k) => here.has(k.toUpperCase())), extra: row.secrets!.filter((k) => !here.has(k.toUpperCase()) && !fine.has(hostMark(k))),
  }))
}
/** The page on which a host lets you change the variables of a project. */
export const settingsPage = (r: LiveRow): string | undefined => {
  if (r.provider === 'cloudflare') return onlyAt('dash.cloudflare.com', r.adminUrl)
  if (r.provider === 'digitalocean') return onlyAt('cloud.digitalocean.com', r.adminUrl)
  if (r.provider === 'render') return onlyAt('dashboard.render.com', r.adminUrl)
  if (r.provider === 'railway') return onlyAt('railway.com', r.adminUrl)
  if (r.provider === 'fly') return onlyAt('fly.io', r.adminUrl && `${r.adminUrl}/secrets`)
  const page = onlyAt(r.provider === 'vercel' ? 'vercel.com' : 'app.netlify.com', r.adminUrl)
  return page && (page.endsWith('/dashboard') ? page : `${page}${r.provider === 'vercel' ? '/settings/environment-variables' : '/configuration/env'}`)
}
/** What a mark under "not needed" is called for a key that one side does not have. */
export const hostMark = (name: string): string => `host:${name}`
/** Compares the names of an app's production keys with what its host has. Nothing when the host was not asked, or did not tell. */
export function hostKeys(d: Data, app: Rec<App>): HostKeys[] {
  const all = liveRows(d).filter((r) => r.app?.id === app.id)
  const rows = all.filter((r) => r.keys)
  const fine = new Set(app.notNeeded)
  const envs = environmentsOf(d, app.id).filter((e) => e.type === 'production')
  return [...new Set(rows.map((r) => r.connection.id))].map((id) => {
    const mine = rows.filter((r) => r.connection.id === id)
    const { provider, serviceId } = mine[0]!.connection
    // An environment that runs somewhere else, such as an API on a server of its own, has other keys.
    const env = envs.find((e) => e.hostId && e.hostId === serviceId) ?? envs.find((e) => !e.hostId)
    const there = new Set(mine.flatMap((r) => r.keys!.filter((k) => k.at.includes('production')).map((k) => k.name)))
    const here = new Set((env ? variables(d, env.id) : variablesOf(d, app.id)).map((s) => s.key))
    const hides = new Set(mine.flatMap((r) => r.keys!.filter((k) => k.hidden).map((k) => k.name)))
    const open = (names: Iterable<string>, other: Set<string>) => [...names].filter((k) => !other.has(k) && !fine.has(hostMark(k))).sort()
    const extra = open(there, here)
    // A Worker only has what it uses while it runs. What a build puts into a page is not there, and one that only sends files has nothing at all.
    const workers = mine.every((r) => r.id.startsWith('worker/'))
    const elsewhere = (k: string) => HOST_OWN.test(k) || k === 'PORT' || (workers && (!there.size || IN_BROWSER.test(k) || /^(CLOUDFLARE|CF)_/.test(k)))
    return {
      provider, rows: mine, env, url: settingsPage(mine[0]!), same: [...here].filter((k) => there.has(k)).sort(), extra, hidden: extra.filter((k) => hides.has(k)),
      // These are made by the host itself, or only say how a program was started.
      missing: env && all.every((r) => r.keys || r.connection.id !== id) ? open(here, there).filter((k) => !elsewhere(k)) : [],
    }
  })
}

/**
 * Saves the values that only the host has. What is saved already stays as it is. When an app is several projects there and
 * they have different values under one name, none of them is saved, or the others would look as if they were here too.
 */
export async function copyFromHost(vault: Vault, newId: () => string, app: Rec<App>, h: HostKeys, o: { fetch?: typeof fetch } = {}): Promise<{ saved: string[]; differ: { name: string; projects: string[] }[] }> {
  const c = h.rows[0]!.connection
  const { token, old } = await vault.readToken(c.id)
  if (!token || (old && !looksRight(c.provider, token))) throw new Error('The saved token does not open. Use "Replace token" under Accounts.')
  const pairs = new Map<string, string>()
  const mixed = new Set<string>()
  for (const r of h.rows) {
    const names = r.keys!.filter((k) => h.extra.includes(k.name) && !h.hidden.includes(k.name)).map((k) => k.name)
    if (names.length) for (const [key, value] of await readValues(c.provider, token, r.id, names, { scope: c.scope, fetch: o.fetch })) {
      if (pairs.has(key) && pairs.get(key) !== value) mixed.add(key)
      pairs.set(key, value)
    }
  }
  const differ = [...mixed].map((name) => ({ name, projects: h.rows.filter((r) => r.keys!.some((k) => k.name === name)).map((r) => r.name) }))
  for (const k of mixed) pairs.delete(k)
  if (!pairs.size) return { saved: [], differ }
  await vault.sync()
  // When production runs somewhere else, these keys do not belong among the ones of that place.
  const other = environmentsOf(vault.data, app.id).some((e) => e.type === 'production')
  // What the page showed may be older than what was just read.
  const now = hostKeys(vault.data, vault.get<App>(app.id) as Rec<App>).find((x) => x.rows[0]!.connection.id === c.id)
  const envId = now?.env?.id ?? (await vault.create({ kind: 'environment', appId: app.id, name: other ? `${CONNECTOR_NAME[c.provider]} production` : 'production', type: 'production', url: h.rows[0]!.url, hostId: c.serviceId }))
  return { differ, saved: (await setVariables(vault, vault.get<Environment>(envId) as Rec<Environment>, [...pairs].map(([key, value]) => ({ key, value })), { newId, keep: () => true })).added }
}

// ------------------------------------------------------------------ what was really charged

export interface Actual {
  connection: Rec<Connection>
  service?: Rec<Service>
  currency: string
  months: LiveCost[]
  thisMonth: number
  /** The last month that is complete, when there is one. */
  last?: LiveCost
}
const monthOf = (now: number, back = 0) => {
  const d = new Date(now)
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - back, 1)).toISOString().slice(0, 7)
}
export function actuals(d: Data, now = Date.now()): Actual[] {
  return d.connections.flatMap((connection) => {
    const costs = d.live.find((l) => l.connectionId === connection.id)?.costs ?? []
    if (!costs.length) return []
    return [{
      connection, service: d.services.find((s) => s.id === connection.serviceId), currency: costs[0]!.currency, months: costs,
      thisMonth: costs.find((m) => m.month === monthOf(now))?.total ?? 0, last: costs.find((m) => m.month === monthOf(now, 1)),
    }]
  })
}
/** How a service's price divides over apps, from what each project really used. Parts add up to 1 or less. */
export function usageShares(d: Data, serviceId: string, now = Date.now()): Map<string, number> | undefined {
  const a = actuals(d, now).find((x) => x.connection.serviceId === serviceId)
  const m = a?.last?.total ? a.last : a?.months.at(-1)
  if (!a || !m || m.total <= 0) return undefined
  const app = new Map(liveRows(d).filter((r) => r.connection.id === a.connection.id && r.app).map((r) => [r.id, r.app!.id]))
  const out = new Map<string, number>()
  for (const p of m.projects) {
    const id = app.get(p.id)
    if (id) out.set(id, (out.get(id) ?? 0) + p.amount / m.total)
  }
  const sum = [...out.values()].reduce((x, y) => x + y, 0)
  if (sum > 1) for (const [id, v] of out) out.set(id, v / sum)
  return out.size ? out : undefined
}

// ------------------------------------------------------------------ refreshing

const HOUR = 3600000
/** How old the data of an account may get while Vibehangar is open. */
const REFRESH_EVERY = 6 * HOUR
export function isDue(d: Data, c: Rec<Connection>, now = Date.now()): boolean {
  const l = d.live.find((x) => x.connectionId === c.id)
  if (!l) return true
  // AWS bills looks at the costs, also the ones that fail.
  return now - l.at > REFRESH_EVERY && now - (l.failedAt ?? 0) > (c.provider === 'aws' ? 24 : 1) * HOUR
}

/** Saves another token. What was read with the old one stays until the new one was used. */
export async function replaceToken(vault: Vault, id: string, secret: string, scope?: string): Promise<void> {
  const saved = vault.data.connections.find((x) => x.id === id)
  if (!saved) throw new Error('This account was disconnected somewhere else.')
  const { id: _, rev: _r, updatedAt: _u, hasSecret: _h, ...c } = saved
  const l = vault.data.live.find((x) => x.connectionId === id)
  // Clarity does not say whose project it is, so what was found out with the old token may be wrong now.
  const again = l && c.provider === 'microsoft-clarity' ? [{ id: l.id, put: { ...bare(l), at: 0, projects: [] }, live: true as const }] : BY_PROGRAM.has(c.provider) && l ? [{ id: l.id, put: { ...bare(l), at: 0 }, live: true as const }] : []
  await vault.commit([{ id, put: { ...c, scope: scope?.trim() || undefined }, secret }, ...again])
}

/** A month as a price. Refunds can be larger than what was used, and then the month cost nothing. */
export const asPrice = (m: LiveCost): Cost => ({ amount: Math.max(0, m.total), currency: m.currency, interval: 'usage' })
/** The change that makes a saved price equal to the last full month, when it is not already. */
function priceChange(service: (Service & { id: string }) | undefined, costs: LiveCost[], now: number): Change[] {
  const last = costs.find((m) => m.month === monthOf(now, 1))
  if (!service || !last || (service.cost?.interval === 'usage' && service.cost.amount === asPrice(last).amount && service.cost.currency === last.currency)) return []
  return [{ id: service.id, put: { ...service, cost: asPrice(last) } }]
}
const bare = (l: Live): Live => ({
  kind: 'live', connectionId: l.connectionId, at: l.at, account: l.account, plan: l.plan, notes: l.notes, projects: l.projects, events: l.events, costs: l.costs, costsAt: l.costsAt, domains: l.domains, alerts: l.alerts, money: l.money,
})
/** Reads the account again and saves the result, or only saves `first` when that was just read. A failure is saved too, next to what was known before. */
export async function refresh(vault: Vault, id: string, o: { now?: number; fetch?: typeof fetch; first?: LiveResult } = {}): Promise<Live> {
  const c = vault.get<Connection>(id)
  if (c?.kind !== 'connection') throw new Error('That connection no longer exists.')
  // Checked first, because AWS bills every look even when the result could not be saved.
  if (!vault.scopes.write || vault.scopes.secrets === 'none') throw new Error('This token may not refresh accounts. It needs to be able to edit and to use secret values.')
  const now = o.now ?? Date.now()
  const before = vault.data.live.find((l) => l.connectionId === id)
  let live: Live
  try {
    const { token: secret, old } = await vault.readToken(id)
    if (!secret || (old && !looksRight(c.provider, secret))) throw new Refused(0, 'The saved token does not open. Use "Replace token" under Accounts.')
    if (old) await vault.commit([{ id, put: c, secret }])
    live = { kind: 'live', connectionId: id, at: now, ...(o.first ?? (await readAccount(c.provider, secret, { scope: c.scope, before, now, fetch: o.fetch, mine: (p) => !!appFor(vault.data, c, p) }))) }
  } catch (e) {
    const none: Live = { kind: 'live', connectionId: id, at: 0, account: c.name, notes: [], projects: [], events: [], costs: [], domains: [], alerts: [] }
    live = { ...(before ? bare(before) : none), error: e instanceof Refused ? e.message : `The answer from ${CONNECTOR_NAME[c.provider]} could not be read.`, failedAt: now }
  }
  const changes: Change[] = [{ id: before?.id ?? `live${id}`, put: live, live: true }]
  if (!live.error && c.updatePrice && c.serviceId) changes.push(...priceChange(vault.get<Service>(c.serviceId), live.costs, now))
  try {
    await vault.commit(changes)
  } catch (e) {
    // Another window or the command line refreshed it at the same moment. Theirs is just as new.
    if (!(e instanceof ApiError && e.status === 409)) throw e
    await vault.sync()
  }
  // A domain that was renewed there has a later date. Somebody may be changing it right now, and then it waits for the next time.
  const renewed = foundDomains(vault.data).filter((x) => x.saved?.expiresOn && live.domains.some((y) => y.name === x.name))
  if (renewed.length) await saveDomains(vault, renewed).catch((e: unknown) => void (e instanceof ApiError && e.status === 409 ? vault.sync() : Promise.reject(e)))
  return live
}

/** The connection that already reads this account. AWS does not say whose costs they are. */
export const connectedAs = (d: Data, provider: LinkProvider, account: string, except?: string): Rec<Connection> | undefined =>
  provider === 'aws' || !account ? undefined : d.connections.find((c) => c.provider === provider && c.id !== except && d.live.some((l) => l.connectionId === c.id && l.account === account))

/** The apps that have a project in this account. */
export const appsIn = (d: Data, connectionId: string): Rec<App>[] => d.apps.filter((a) => liveRows(d).some((r) => r.connection.id === connectionId && r.app?.id === a.id))

/** Logins that are only written down, by service. Someone with three free accounts at one place sees here what is in which. */
export function logins(d: Data): { provider: string; name: string; list: Rec<Service>[] }[] {
  const connected = new Set(d.connections.map((c) => c.serviceId))
  const by = new Map<string, Rec<Service>[]>()
  for (const s of d.services) if (!connected.has(s.id)) by.set(s.provider, [...(by.get(s.provider) ?? []), s])
  return [...by].filter(([, list]) => list.length > 1 || list[0]!.account)
    .map(([provider, list]) => ({ provider, name: PROVIDER.get(provider)?.name ?? list[0]!.name, list: list.toSorted((a, b) => (a.account ?? a.name).localeCompare(b.account ?? b.name)) }))
    .sort((a, b) => b.list.length - a.list.length || a.name.localeCompare(b.name))
}

/** Saves a new account together with the service it belongs to, and what was read from it while checking the token. */
export async function addConnection(vault: Vault, newId: () => string, o: { id?: string; provider: LinkProvider; name?: string; scope?: string; secret: string; first?: LiveResult; now?: number }): Promise<string> {
  const p = PROVIDER.get(o.provider)!
  const mine = vault.data.services.filter((s) => s.provider === o.provider && !vault.data.connections.some((c) => c.serviceId === s.id))
  const service = mine.find((s) => s.cost) ?? mine[0]
  const serviceId = service?.id ?? newId()
  const id = o.id ?? newId()
  const now = o.now ?? Date.now()
  const plain = CONNECTOR_NAME[o.provider]
  const own = o.name?.trim()
  const taken = (n: string) => vault.data.connections.some((c) => c.name === n)
  let name = own || (o.first?.account && taken(plain) ? `${plain} (${o.first.account})` : plain)
  // Nobody knows yet whose account it is, so it gets a number.
  for (let n = 2; !own && !o.first?.account && taken(name); n++) name = `${plain} ${n}`
  const changes: Change[] = [{
    id, secret: o.secret,
    put: { kind: 'connection', provider: o.provider, name, scope: o.scope?.trim() || undefined, serviceId, updatePrice: !service?.cost, projects: {} },
  }]
  const blank: Service & { id: string } = { id: serviceId, kind: 'service', name: own ? (own.toLowerCase().includes(plain.toLowerCase()) ? own : `${plain} (${own})`) : name === plain ? p.name : name, provider: p.id, category: p.category, appIds: [], dashboardUrl: p.dashboard, cost: null }
  const priced = service?.cost ? [] : priceChange(service ?? blank, o.first?.costs ?? [], now)
  if (priced.length) changes.push(...priced)
  else if (!service) {
    const { id: _, ...put } = blank
    changes.push({ id: serviceId, put })
  }
  if (o.first) changes.push({ id: `live${id}`, put: { kind: 'live', connectionId: id, at: now, ...o.first }, live: true })
  await vault.commit(changes)
  return id
}

// ------------------------------------------------------------------ bringing projects in

type Put = Extract<Change, { put: unknown }>
const isHost = (p: LinkProvider) => p === 'vercel' || p === 'netlify' || p === 'cloudflare' || p === 'render' || p === 'railway' || p === 'fly' || p === 'digitalocean'
/** Fills in what the app does not have yet: repository, production address and the service. Never overwrites. */
function fillIn(d: Data, row: LiveRow, app: App & { id: string }, newId: () => string, pending: Map<string, Put>): void {
  const current = <T>(id: string, saved?: T): T | undefined => (pending.get(id)?.put as T | undefined) ?? saved
  const put = (id: string, entity: Put) => void pending.set(id, entity)
  const a = current<App>(app.id, app)!
  if (row.repo && !a.repos?.length) put(app.id, { id: app.id, put: { ...a, repos: [{ url: row.repo }] } })
  const serviceId = row.connection.serviceId
  const s = serviceId ? current<Service>(serviceId, d.services.find((x) => x.id === serviceId)) : undefined
  if (s && serviceId && !s.appIds.includes(app.id)) put(serviceId, { id: serviceId, put: { ...s, appIds: [...s.appIds, app.id] } })
  if (!isHost(row.provider) || !row.url) return
  const env = d.environments.find((e) => e.appId === app.id && e.type === 'production') ?? [...pending.values()].map((c) => ({ ...(c.put as Environment), id: c.id! })).find((e) => e.kind === 'environment' && e.appId === app.id)
  if (!env) {
    const id = newId()
    put(id, { id, put: { kind: 'environment', appId: app.id, name: 'production', type: 'production', url: row.url, hostId: s ? serviceId : undefined } })
  } else if (!env.url || !env.hostId) put(env.id, { id: env.id, put: { ...env, url: env.url ?? row.url, hostId: env.hostId ?? (s ? serviceId : undefined) } })
}

/** Says which app a project belongs to. null hides it; undefined goes back to guessing. */
export async function linkProject(vault: Vault, newId: () => string, row: LiveRow, appId: string | null | undefined): Promise<void> {
  const c = vault.get<Connection>(row.connection.id)!
  const { [row.id]: _, ...others } = c.projects
  const pending = new Map<string, Put>([[c.id, { id: c.id, put: { ...c, projects: appId === undefined ? others : { ...others, [row.id]: appId } } }]])
  const app = appId ? vault.get<App>(appId) : undefined
  if (app) fillIn(vault.data, row, app, newId, pending)
  await vault.commit([...pending.values()])
}

const title = (name: string) => name.replace(/[-_]+/g, ' ').replace(/\b\w/g, (x) => x.toUpperCase()).trim() || name
/** Makes an app for each project. Projects with the same repository become one app. Returns the new app ids. */
export async function importProjects(vault: Vault, newId: () => string, list: LiveRow[]): Promise<string[]> {
  const d = vault.data
  const pending = new Map<string, Put>()
  const made = new Map<string, App & { id: string }>()
  const withRepo = new Set<string>()
  const slugs = new Set<string>()
  const choose = (row: LiveRow, appId: string) => {
    const c = (pending.get(row.connection.id)?.put as Connection | undefined) ?? row.connection
    pending.set(row.connection.id, { id: row.connection.id, put: { ...c, projects: { ...c.projects, [row.id]: appId } } })
  }
  // Hosting first: it knows the address. The repository then joins the same app.
  for (const row of list.toSorted((a, b) => Number(isHost(b.provider)) - Number(isHost(a.provider)))) {
    const repo = repoKey(row.repo)
    const name = `name:${slugify(row.name, '')}`
    const same = made.get(name)
    // Two with the same name are one app, unless each has a repository of its own.
    let app = row.app ?? (repo ? made.get(repo) : undefined) ?? (same && !(repo && withRepo.has(same.id)) ? same : undefined)
    if (!app) {
      let slug = uniqueSlug(d, row.name)
      for (let n = 2; slugs.has(slug); n++) slug = `${uniqueSlug(d, row.name)}-${n}`
      slugs.add(slug)
      app = { id: newId(), kind: 'app', name: same && repo ? `${title(row.name)} (${repo.split('/').at(-2)})` : title(row.name), slug, status: row.deploy?.state === 'ok' ? 'live' : 'building', description: row.description, stack: row.stack ? [row.stack] : [], repos: row.repo ? [{ url: row.repo }] : [] }
      const { id, ...put } = app
      pending.set(id, { id, put })
    }
    if (repo) made.set(repo, app)
    if (!same) made.set(name, app)
    if (repo || app.repos?.length) withRepo.add(app.id)
    choose(row, app.id)
    fillIn(d, row, app, newId, pending)
  }
  await vault.commit([...pending.values()])
  return [...new Set([...made.values()].map((a) => a.id))]
}

export interface FoundDomain { name: string; expiresOn?: string; autoRenew?: boolean; registrar?: string; provider: LinkProvider; appId?: string; saved?: Rec<Domain> }
/** Domains at a provider that are not saved here yet, or that it knows a later date for. */
export function foundDomains(d: Data): FoundDomain[] {
  const out = new Map<string, FoundDomain>()
  for (const l of d.live) {
    const c = d.connections.find((x) => x.id === l.connectionId)
    if (!c) continue
    const app = (name: string) => liveRows(d).find((r) => r.connection.id === c.id && r.domains?.some((x) => x === name || x.endsWith(`.${name}`)))?.app?.id
    for (const x of l.domains) {
      const saved = d.domains.find((y) => y.name === x.name)
      if (!saved || (x.expiresOn && x.expiresOn > (saved.expiresOn ?? ''))) out.set(x.name, { ...x, provider: c.provider, appId: app(x.name), saved })
    }
  }
  return [...out.values()]
}
export async function saveDomains(vault: Vault, list: FoundDomain[]): Promise<void> {
  await vault.commit(list.map((x): Change => x.saved
    ? { id: x.saved.id, put: { ...x.saved, expiresOn: x.expiresOn ?? x.saved.expiresOn, autoRenew: x.autoRenew ?? x.saved.autoRenew, registrar: x.saved.registrar ?? x.registrar } }
    : { put: { kind: 'domain', name: x.name, appIds: x.appId ? [x.appId] : [], expiresOn: x.expiresOn, autoRenew: x.autoRenew, registrar: x.registrar, dnsProvider: CONNECTOR_NAME[x.provider], cost: null } }))
}
