import { actuals, type LiveRow } from './live.ts'
import type { App, Data, Rec } from './model.ts'
import { type AppIncome, convert, costReport, forgotten, incomeReport, type CostLine } from './report.ts'

/** Costs in whole cents. However they are put together, by service, app, type or login, the parts add up to the same total to the cent. */

export interface CostPart {
  /** Null when no app uses it. */
  id: string | null
  cents: number
}
export interface CostRow extends CostLine {
  cents: number
  parts: CostPart[]
}
export type Per = 'month' | 'year'
export interface Costs {
  currency: string
  per: Per
  total: number
  /** What is counted, the biggest first. */
  rows: CostRow[]
  /** Paid once, so not a running cost. */
  once: CostLine[]
  /** In a currency without an exchange rate, so not counted. */
  unknown: CostLine[]
}

/** Rounds to whole numbers that add up to `total`: everything is rounded down, and what is left goes to the ones that lost most. A whole number never changes. When all lost the same, `turn` says whose turn it is, so that it is not always the first one. */
export function share(exact: number[], total = Math.round(exact.reduce((a, b) => a + b, 0)), turn = 0): number[] {
  // 9.99 times 100 is 998.9999999999999.
  const neat = exact.map((n) => Math.round(n * 1e4) / 1e4)
  const out = neat.map(Math.floor)
  const order = neat.map((n, i) => ({ i, lost: n - out[i]! })).sort((a, b) => b.lost - a.lost || ((a.i + turn) % exact.length) - ((b.i + turn) % exact.length))
  const left = total - out.reduce((a, b) => a + b, 0)
  for (let n = 0; order.length && n < Math.abs(left); n++) out[order[(left > 0 ? n : order.length - 1 - (n % order.length)) % order.length]!.i]! += Math.sign(left)
  return out
}

const made = new WeakMap<Data, Partial<Record<Per, Costs>>>()
export function costs(d: Data, per: Per = 'month'): Costs {
  const kept = made.get(d) ?? {}
  made.set(d, kept)
  return (kept[per] ??= count(d, per))
}
function count(d: Data, per: Per): Costs {
  const r = costReport(d)
  const times = (per === 'year' ? 12 : 1) * 100
  const running = r.lines.filter((l) => l.cost.interval !== 'once' && l.monthly !== null)
  const cents = share(running.map((l) => l.monthly! * times))
  const rows = running.map((l, i): CostRow => {
    const parts = share(l.split.map((x) => x.monthly * times), cents[i], i)
    return { ...l, cents: cents[i]!, parts: l.split.map((x, n) => ({ id: x.id, cents: parts[n]! })).sort((a, b) => b.cents - a.cents) }
  })
  return {
    currency: r.currency, per, rows, total: cents.reduce((a, b) => a + b, 0),
    once: r.lines.filter((l) => l.cost.interval === 'once'),
    unknown: r.lines.filter((l) => l.cost.interval !== 'once' && l.monthly === null),
  }
}

export type CostsBy = 'service' | 'app' | 'type' | 'login'
export interface CostGroup {
  key: string
  /** Empty when there is none: no app uses it, or nobody wrote the login down. */
  name: string
  cents: number
  /** What it is made of: services and domains, or the apps when it is a service itself. */
  items: { row: CostRow; id: string | null; cents: number }[]
}
/** The same money, put together in another way. The groups add up to the total, and the items of a group to the group. */
export function groupCosts(d: Data, c: Costs, by: CostsBy): CostGroup[] {
  const names = new Map(d.apps.map((a) => [a.id, a.name]))
  const logins = new Map(d.services.map((s) => [s.id, s.account?.trim()]))
  const out = new Map<string, CostGroup>()
  const add = (key: string, name: string, item: CostGroup['items'][number]) => {
    const g = out.get(key) ?? { key, name, cents: 0, items: [] }
    g.cents += item.cents
    g.items.push(item)
    out.set(key, g)
  }
  for (const row of c.rows) {
    const whole = { row, id: null, cents: row.cents }
    if (by === 'type') add(row.category, row.category, whole)
    else if (by === 'login') add(logins.get(row.id)?.toLowerCase() ?? '', logins.get(row.id) ?? '', whole)
    else for (const p of row.parts) by === 'app' ? add(p.id ?? '', names.get(p.id ?? '') ?? '', { row, id: p.id, cents: p.cents }) : add(row.id, row.name, { row, id: p.id, cents: p.cents })
  }
  for (const g of out.values()) g.items.sort((a, b) => b.cents - a.cents)
  return [...out.values()].sort((a, b) => Number(!a.key) - Number(!b.key) || b.cents - a.cents || a.name.localeCompare(b.name))
}

/** What one app costs, in cents. */
export const appCents = (d: Data, appId: string, per: Per = 'month'): number =>
  costs(d, per).rows.reduce((n, r) => n + (r.parts.find((p) => p.id === appId)?.cents ?? 0), 0)

/** How it is billed. The three add up to the total. */
export type Billed = 'month' | 'usage' | 'year'
export const billed = (c: Costs): { by: Billed; cents: number; n: number }[] =>
  (['month', 'usage', 'year'] as const).map((by) => {
    const mine = c.rows.filter((r) => r.cost.interval === by)
    return { by, cents: mine.reduce((n, r) => n + r.cents, 0), n: mine.length }
  }).filter((x) => x.n)

export type WasteWhy = 'unused' | 'resting' | 'forgotten'
export interface Waste {
  /** Cents a month, when all of it were cancelled. Everything is counted once. */
  total: number
  items: { why: WasteWhy; row: CostRow; cents: number; apps: Rec<App>[]; worked?: number }[]
  /** Paid for more than once at the same provider. That can be right, so it is not in the total. */
  twice: { provider: string; rows: CostRow[] }[]
}
/** Where money may be wasted: what no app uses, and what only apps use that are paused, archived or that nobody has touched for long. */
export function waste(d: Data, now = Date.now()): Waste {
  const c = costs(d)
  const app = new Map(d.apps.map((a) => [a.id, a]))
  const old = new Map(forgotten(d, now).map((x) => [x.app.id, x.worked]))
  const items = c.rows.flatMap((row): Waste['items'] => {
    if (row.cents <= 0) return []
    const apps = row.appIds.flatMap((id) => app.get(id) ?? [])
    // Real usage can name an app that nobody linked.
    const used = new Set([...apps.map((a) => a.id), ...row.parts.flatMap((p) => (p.id && p.cents > 0 ? [p.id] : []))])
    const all = [...used].map((id) => app.get(id)!)
    if (!all.length) return [{ why: 'unused', row, cents: row.cents, apps: [] }]
    if (all.every((a) => a.status === 'paused' || a.status === 'archived')) return [{ why: 'resting', row, cents: row.cents, apps: all }]
    return all.every((a) => old.has(a.id)) ? [{ why: 'forgotten', row, cents: row.cents, apps: all, worked: Math.max(...all.map((a) => old.get(a.id)!)) }] : []
  })
  const by = new Map<string, CostRow[]>()
  for (const r of c.rows) if (r.type === 'service' && r.cents > 0) by.set(r.provider, [...(by.get(r.provider) ?? []), r])
  return { total: items.reduce((n, x) => n + x.cents, 0), items, twice: [...by].filter(([, rows]) => rows.length > 1).map(([provider, rows]) => ({ provider, rows })) }
}

export interface ChargedMonth {
  /** YYYY-MM, the last one that is complete. */
  month?: string
  total: number
  accounts: number
  /** What is saved here for those of them that have a price, and what they charged. */
  saved: number
  compared: number
  /** Currencies without an exchange rate. */
  missing: string[]
}
/** What the connected accounts really charged last month, next to what is saved for the same accounts. */
export function chargedMonth(d: Data, now = Date.now()): ChargedMonth {
  const rows = new Map(costs(d).rows.map((r) => [r.id, r]))
  const all = actuals(d, now).flatMap((a) => (a.last ? [{ service: a.service?.id, month: a.last.month, total: a.last.total, currency: a.last.currency, here: convert(a.last.total, a.last.currency, d.settings) }] : []))
  const list = all.filter((m) => m.here !== null)
  const cents = share(list.map((m) => m.here! * 100))
  const out: ChargedMonth = { month: list[0]?.month, total: cents.reduce((a, b) => a + b, 0), accounts: list.length, saved: 0, compared: 0, missing: [...new Set(all.filter((m) => m.here === null && m.total).map((m) => m.currency))] }
  list.forEach((m, i) => {
    const row = rows.get(m.service ?? '')
    if (row) ((out.saved += row.cents), (out.compared += cents[i]!))
  })
  return out
}

/** Everything in cents. What is left is always the difference, so that it can be checked with a pen. */
export interface Sides { in: number; out: number; left: number }
export interface Balance extends Sides {
  /** Apps with subscriptions, the one that leaves most first. */
  apps: ({ app: Rec<App>; income: AppIncome } & Sides)[]
  /** Products that earn and belong to no app yet. */
  loose: { row: LiveRow; in: number }[]
  /** What is paid for everything else: apps that earn nothing, and what no app uses. */
  others: { apps: number; out: number }
  /** What the accounts took in fees last month, when the service has no price here. Until it has, too much seems to be left. */
  fees: number
  /** Currencies without a rate, whose income is not counted. */
  missing: string[]
}
const weighed = new WeakMap<Data, Partial<Record<Per, Balance | null>>>()
/**
 * What comes in next to what goes out. Only subscriptions count, because only they come again. The fees of Stripe are a
 * cost of that service and are not taken off here. Undefined when nobody has a subscription to tell of.
 */
export function balance(d: Data, per: Per = 'month'): Balance | undefined {
  const kept = weighed.get(d) ?? {}
  weighed.set(d, kept)
  if (kept[per] === undefined) kept[per] = weigh(d, per) ?? null
  return kept[per] ?? undefined
}
function weigh(d: Data, per: Per): Balance | undefined {
  const r = incomeReport(d)
  const apps = (r?.apps ?? []).filter((x) => x.income.rows.length)
  if (!r || apps.length + r.loose.length === 0) return undefined
  const loose = r.loose.map((row) => ({ row, sum: row.income!.monthly.reduce((n, m) => n + (convert(m.amount, m.currency, d.settings) ?? 0), 0) }))
  const cents = share([...apps.map((x) => x.income.monthly), ...loose.map((x) => x.sum)].map((n) => n * (per === 'year' ? 1200 : 100)))
  const sides = (i: number, o: number): Sides => ({ in: i, out: o, left: i - o })
  const list = apps.map((x, i) => ({ ...x, ...sides(cents[i]!, appCents(d, x.app.id, per)) })).sort((a, b) => b.left - a.left)
  const { total, rows } = costs(d, per)
  const mine = new Set(list.map((x) => x.app.id))
  const others = new Set(rows.flatMap((x) => x.parts.flatMap((p) => (p.id && p.cents && !mine.has(p.id) ? [p.id] : []))))
  return {
    ...sides(cents.reduce((a, b) => a + b, 0), total), apps: list,
    loose: loose.map((x, i) => ({ row: x.row, in: cents[apps.length + i]! })).sort((a, b) => b.in - a.in),
    others: { apps: others.size, out: total - list.reduce((n, x) => n + x.out, 0) },
    fees: r.accounts.reduce((n, a) => n + (rows.some((x) => x.id === a.connection.serviceId) ? 0 : Math.round(-(convert(a.last?.fees ?? 0, a.currency, d.settings) ?? 0) * 100)), 0),
    missing: r.missing,
  }
}
