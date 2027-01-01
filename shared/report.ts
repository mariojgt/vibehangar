import type { App, Cost, Data, Domain, Rec, Service } from './model.ts'
import { looksSensitive } from './providers.ts'

/** Monthly equivalent in the cost's own currency. One-off payments do not count as running cost. */
export function perMonth(c: Cost | null | undefined): number {
  if (!c || !Number.isFinite(c.amount)) return 0
  if (c.interval === 'year') return c.amount / 12
  return c.interval === 'once' ? 0 : c.amount
}

/** Returns null when no exchange rate is known, so callers can say so rather than guess. */
export function convert(amount: number, from: string, s: Data['settings']): number | null {
  if (from === s.currency) return amount
  const rate = s.rates[from]
  return rate && rate > 0 ? amount * rate : null
}

export interface CostLine {
  id: string
  type: 'service' | 'domain'
  name: string
  provider: string
  category: string
  appIds: string[]
  cost: Cost
  /** In the main currency; null when the exchange rate is missing. */
  monthly: number | null
  renewsOn?: string
}
export interface CostReport {
  currency: string
  monthly: number
  yearly: number
  lines: CostLine[]
  byApp: { id: string | null; name: string; monthly: number }[]
  missingRates: string[]
}

/** A service used by several apps is split evenly between them. */
export function costReport(d: Data): CostReport {
  const lines: CostLine[] = []
  const add = (r: Rec<Service> | Rec<Domain>) => {
    if (!r.cost || !r.cost.amount) return
    lines.push({
      id: r.id,
      type: r.kind,
      name: r.name,
      provider: r.kind === 'service' ? r.provider : (r.registrar ?? ''),
      category: r.kind === 'service' ? r.category : 'domain',
      appIds: r.appIds,
      cost: r.cost,
      monthly: convert(perMonth(r.cost), r.cost.currency, d.settings),
      renewsOn: r.kind === 'service' ? r.renewsOn : r.expiresOn,
    })
  }
  d.services.forEach(add)
  d.domains.forEach(add)
  lines.sort((a, b) => (b.monthly ?? 0) - (a.monthly ?? 0))

  const names = new Map(d.apps.map((a) => [a.id, a.name]))
  const totals = new Map<string | null, number>()
  for (const l of lines) {
    const apps = l.appIds.filter((id) => names.has(id))
    for (const id of apps.length ? apps : [null])
      totals.set(id, (totals.get(id) ?? 0) + (l.monthly ?? 0) / (apps.length || 1))
  }
  const monthly = lines.reduce((n, l) => n + (l.monthly ?? 0), 0)
  return {
    currency: d.settings.currency,
    monthly,
    yearly: monthly * 12,
    lines,
    byApp: [...totals]
      .map(([id, m]) => ({ id, name: id ? names.get(id)! : 'No app', monthly: m }))
      .filter((x) => x.monthly > 0)
      .sort((a, b) => b.monthly - a.monthly),
    missingRates: [...new Set(lines.filter((l) => l.monthly === null).map((l) => l.cost.currency))],
  }
}

export const appMonthly = (r: CostReport, appId: string): number => r.byApp.find((x) => x.id === appId)?.monthly ?? 0

export function money(n: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en', {
      style: 'currency', currency, minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2,
    }).format(n)
  } catch {
    return `${n.toFixed(2)} ${currency}`
  }
}

export function daysUntil(date: string | undefined, now = Date.now()): number | null {
  if (!date) return null
  const t = Date.parse(`${date.slice(0, 10)}T00:00:00Z`)
  return Number.isNaN(t) ? null : Math.ceil((t - now) / 86400000)
}

export interface Issue {
  level: 'critical' | 'warning' | 'info'
  title: string
  detail: string
  appId?: string
  recordId?: string
}

const list = (items: string[], max = 4) =>
  items.length > max ? `${items.slice(0, max).join(', ')} and ${items.length - max} more` : items.join(', ')

/** Things worth a human's attention. Works on metadata only, so read-only tokens can run it too. */
export function findIssues(d: Data, now = Date.now()): Issue[] {
  const out: Issue[] = []
  const app = new Map(d.apps.map((a) => [a.id, a]))
  const active = d.apps.filter((a) => a.status !== 'archived' && a.status !== 'idea')

  for (const dom of d.domains) {
    const days = daysUntil(dom.expiresOn, now)
    if (days === null || days > 45) continue
    if (days < 0) out.push({ level: 'critical', title: `${dom.name} has expired`, detail: `It expired on ${dom.expiresOn}.`, recordId: dom.id, appId: dom.appIds[0] })
    else if (!dom.autoRenew)
      out.push({ level: days <= 14 ? 'critical' : 'warning', title: `${dom.name} expires in ${days} ${days === 1 ? 'day' : 'days'}`, detail: `Auto-renew is off${dom.registrar ? ` at ${dom.registrar}` : ''}.`, recordId: dom.id, appId: dom.appIds[0] })
  }

  for (const s of d.services) {
    if (s.cost?.amount && !s.appIds.some((id) => app.has(id)))
      out.push({ level: 'warning', title: `Paying for ${s.name} with no app using it`, detail: 'Link it to an app, or cancel it.', recordId: s.id })
  }

  for (const a of active) {
    const envs = d.environments.filter((e) => e.appId === a.id)
    const keys = (id: string) => d.secrets.filter((x) => x.environmentId === id).map((x) => x.key)
    const prod = envs.find((e) => e.type === 'production')
    const local = envs.find((e) => e.type === 'local')
    if (prod && local) {
      const have = new Set(keys(prod.id))
      const missing = keys(local.id).filter((k) => !have.has(k))
      if (have.size && missing.length)
        out.push({ level: 'warning', title: `${a.name}: ${missing.length} ${missing.length === 1 ? 'key is' : 'keys are'} in ${local.name} but not ${prod.name}`, detail: list(missing), appId: a.id })
    }
    if (!a.repos?.length)
      out.push({ level: 'info', title: `${a.name} has no repository`, detail: 'If this machine dies, the code may be gone.', appId: a.id })
  }

  const reused = new Map<string, Set<string>>()
  const names = new Map<string, string>()
  for (const s of d.secrets) {
    if (!s.fp || !looksSensitive(s.key)) continue
    reused.set(s.fp, (reused.get(s.fp) ?? new Set()).add(s.appId))
    names.set(s.fp, s.key)
  }
  for (const [fp, apps] of reused) {
    if (apps.size < 2) continue
    out.push({ level: 'info', title: `${names.get(fp)} is the same value in ${apps.size} apps`, detail: `${list([...apps].map((id) => app.get(id)?.name ?? '?'))}. Replacing it means updating all of them.` })
  }

  const yearAgo = now - 365 * 86400000
  const old = d.secrets.filter((s) => looksSensitive(s.key) && s.changedAt < yearAgo)
  if (old.length) out.push({ level: 'info', title: `${old.length} ${old.length === 1 ? 'key has' : 'keys have'} not changed in over a year`, detail: list(old.map((s) => s.key)) })

  const order = { critical: 0, warning: 1, info: 2 }
  return out.sort((a, b) => order[a.level] - order[b.level])
}

export interface Renewal {
  id: string
  name: string
  kind: 'service' | 'domain'
  date: string
  days: number
  cost?: Cost | null
  autoRenew?: boolean
}
export function renewals(d: Data, within = 90, now = Date.now()): Renewal[] {
  const out: Renewal[] = []
  for (const s of d.services) {
    const days = daysUntil(s.renewsOn, now)
    if (days !== null && days >= 0 && days <= within) out.push({ id: s.id, name: s.name, kind: 'service', date: s.renewsOn!, days, cost: s.cost })
  }
  for (const x of d.domains) {
    const days = daysUntil(x.expiresOn, now)
    if (days !== null && days <= within) out.push({ id: x.id, name: x.name, kind: 'domain', date: x.expiresOn!, days, cost: x.cost, autoRenew: x.autoRenew })
  }
  return out.sort((a, b) => a.days - b.days)
}

export interface MonthPlan {
  /** YYYY-MM */
  month: string
  recurring: number
  renewals: { id: string; name: string; amount: number }[]
  total: number
}
/** What the next 12 months will charge: yearly prices land in the month they renew. */
export function yearAhead(d: Data, now = Date.now()): { months: MonthPlan[]; undated: string[] } {
  const start = new Date(now)
  const key = (i: number) => new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + i, 1)).toISOString().slice(0, 7)
  const { lines } = costReport(d)
  const recurring = lines.reduce((n, l) => n + (l.cost.interval === 'month' || l.cost.interval === 'usage' ? (l.monthly ?? 0) : 0), 0)
  const months: MonthPlan[] = Array.from({ length: 12 }, (_, i) => ({ month: key(i), recurring, renewals: [], total: recurring }))
  const undated: string[] = []
  for (const l of lines) {
    if (l.cost.interval !== 'year' || l.monthly === null) continue
    const m = months.find((x) => x.month.slice(5) === l.renewsOn?.slice(5, 7))
    if (!m) {
      undated.push(l.name)
      continue
    }
    m.renewals.push({ id: l.id, name: l.name, amount: l.monthly * 12 })
    m.total += l.monthly * 12
  }
  return { months, undated }
}

export const appsOf = (d: Data, ids: string[]): Rec<App>[] => d.apps.filter((a) => ids.includes(a.id))
