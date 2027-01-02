import { deadKeys } from './alive.ts'
import { budgetStates } from './budgets.ts'
import { CONNECTOR_NAME } from './connectors.ts'
import { appCents, costs } from './costs.ts'
import { holdsValue } from './dotenv.ts'
import { IN_REPO, keysIn, LEAK_ORDER, LEAK_TEXT, leaksOf, PUBLIC_RISK, sayLeak } from './leaks.ts'
import { allVisits, wentQuiet, actionsSecrets, actuals, appLive, host, hostKeys, isPublic, type LiveRow, liveRows, usageShares } from './live.ts'
import type { App, Connection, Cost, Data, Domain, Environment, Leak, LiveIncome, LiveMoney, LiveMonth, Rec, Secret, Service } from './model.ts'
import { environmentsOf, variables, variablesOf } from './lookup.ts'
import { appNeeds } from './needs.ts'
import { looksSensitive } from './providers.ts'
import { mainCurrency } from './stripe.ts'

/** Monthly equivalent in the cost's own currency. One-off payments do not count as running cost. */
export function perMonth(c: Cost | null | undefined): number {
  if (!c || !Number.isFinite(c.amount)) return 0
  if (c.interval === 'year') return c.amount / 12
  return c.interval === 'once' ? 0 : c.amount
}

/** Reads an amount as people write it: 1,299.00 and 1.299,00 and 9,50. In a rate a comma is always the decimal one. Null when it is not a number. */
export function readAmount(text: string, rate = false): number | null {
  const t = text.replace(/[\s'’]/g, '')
  const one = /^(\d*)([.,]?)(\d*)$/.exec(t)
  if (one) {
    if (!one[1] && !one[3]) return null
    const thousands = !rate && one[2] === ',' && one[3]!.length === 3 && /^[1-9]\d{0,2}$/.test(one[1]!)
    return Number(`${one[1]}${thousands ? '' : '.'}${one[3]}`)
  }
  const many = /^(\d{1,3}(?:([.,])\d{3})(?:\2\d{3})*)(?:(?!\2)[.,](\d*))?$/.exec(t)
  return many ? Number(`${many[1]!.replace(/[.,]/g, '')}.${many[3] ?? ''}`) : null
}

/** Another main currency. The rates stay right when it is known what one is worth in the other. */
export function changeCurrency(s: Data['settings'], to: string): Pick<Data['settings'], 'currency' | 'rates'> {
  const per = s.rates[to]
  if (to === s.currency || !per || !(per > 0)) return { currency: to, rates: to === s.currency ? s.rates : {} }
  const neat = (n: number) => Number(n.toPrecision(6))
  return { currency: to, rates: { ...Object.fromEntries(Object.entries(s.rates).filter(([c]) => c !== to).map(([c, r]) => [c, neat(r / per)])), [s.currency]: neat(1 / per) } }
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
  /** That amount divided over apps. id is null when no app uses it. */
  split: { id: string | null; monthly: number }[]
  /** True when the division follows real usage instead of being even. */
  measured?: boolean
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

/** A service used by several apps is split by what each one really used when the provider says so, else evenly. */
export function costReport(d: Data): CostReport {
  const lines: CostLine[] = []
  const names = new Map(d.apps.map((a) => [a.id, a.name]))
  const divide = (id: string, appIds: string[], monthly: number): Pick<CostLine, 'split' | 'measured'> => {
    const apps = appIds.filter((a) => names.has(a))
    const shares = usageShares(d, id)
    const parts = new Map<string | null, number>(shares)
    const rest = 1 - [...parts.values()].reduce((a, b) => a + b, 0)
    const even = apps.length ? apps : shares ? [...shares.keys()] : [null]
    if (rest > 0.0001) for (const a of even) parts.set(a, (parts.get(a) ?? 0) + rest / even.length)
    return { split: [...parts].map(([a, n]) => ({ id: a, monthly: n * monthly })), measured: !!shares || undefined }
  }
  const add = (r: Rec<Service> | Rec<Domain>) => {
    if (!r.cost || !r.cost.amount) return
    const monthly = convert(perMonth(r.cost), r.cost.currency, d.settings)
    lines.push({
      id: r.id,
      type: r.kind,
      name: r.name,
      provider: r.kind === 'service' ? r.provider : (r.registrar ?? ''),
      category: r.kind === 'service' ? r.category : 'domain',
      appIds: r.appIds,
      cost: r.cost,
      monthly,
      ...divide(r.id, r.appIds, monthly ?? 0),
      renewsOn: r.kind === 'service' ? r.renewsOn : r.expiresOn,
    })
  }
  d.services.forEach(add)
  d.domains.forEach(add)
  lines.sort((a, b) => (b.monthly ?? 0) - (a.monthly ?? 0))

  const totals = new Map<string | null, number>()
  for (const x of lines.flatMap((l) => l.split)) totals.set(x.id, (totals.get(x.id) ?? 0) + x.monthly)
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

/** When someone last made a commit, in any copy of the project that was scanned. */
export const lastWorked = (a: Pick<App, 'copies'>): number | undefined => Math.max(0, ...(a.copies ?? []).map((c) => c.worked ?? 0)) || undefined

/** How long ago, in days and longer. */
export function since(t: number, now = Date.now()): string {
  const days = -daysUntil(dayOf(t), now)!
  if (days < 1) return 'today'
  if (days === 1) return 'yesterday'
  const [n, unit] = days < 14 ? [days, 'day'] : days < 60 ? [Math.floor(days / 7), 'week'] : days < 730 ? [Math.floor(days / 30.4), 'month'] : [Math.floor(days / 365), 'year']
  return `${n} ${unit}s ago`
}

/** A reminder when a vault that holds keys has no backup, or only an old one. */
export function backupIssue(d: Data, last: number | null | undefined, now = Date.now()): Issue | undefined {
  const keys = d.secrets.length + d.files.length
  if (last === undefined || keys < 3 || (last && now - last < 30 * 86400000)) return undefined
  return { level: 'warning', area: 'backup', title: last ? `The last backup was made ${since(last, now)}` : 'There is no backup yet', detail: `If this vault is lost, the ${keys} keys and files in it are too. Download a backup, or let your computer make one every day.`, link: 'settings' }
}

/** Apps that cost money every month although nobody has worked on them for a long time. */
export function forgotten(d: Data, now = Date.now()): { app: Rec<App>; worked: number; monthly: number }[] {
  const old = d.apps.flatMap((app) => {
    const worked = lastWorked(app)
    // An app that is live and finished can do without commits for much longer.
    return worked && app.status !== 'archived' && now - worked > (app.status === 'live' ? 365 : 90) * 86400000 ? [{ app, worked }] : []
  })
  return old.map((x) => ({ ...x, monthly: appCents(d, x.app.id) / 100 })).filter((x) => x.monthly >= 1).sort((a, b) => b.monthly - a.monthly)
}

/** Whole amounts drop the cents, except in columns (`exact`), where every row should look the same. */
export function money(n: number, currency: string, exact = false): string {
  try {
    return new Intl.NumberFormat('en', {
      style: 'currency', currency, minimumFractionDigits: Number.isInteger(n) && !exact ? 0 : 2, maximumFractionDigits: 2,
    }).format(n)
  } catch {
    return `${n.toFixed(2)} ${currency}`
  }
}

/** The day it is here, not in Greenwich. */
export const dayOf = (t: number | Date): string => {
  const d = new Date(t)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
export function daysUntil(date: string | undefined, now = Date.now()): number | null {
  if (!date) return null
  const t = Date.parse(`${date.slice(0, 10)}T00:00:00Z`)
  return Number.isNaN(t) ? null : Math.round((t - Date.parse(`${dayOf(now)}T00:00:00Z`)) / 86400000)
}

/** What it is about, so that the dashboard can say which part is all right. */
export type Area = 'releases' | 'keys' | 'security' | 'domains' | 'costs' | 'backup'
export interface Issue {
  level: 'critical' | 'warning' | 'info'
  area: Area
  title: string
  detail: string
  appId?: string
  recordId?: string
  /** Page of the web app that shows more. */
  link?: string
}

const list = (items: string[], max = 4) =>
  items.length > max ? `${items.slice(0, max).join(', ')} and ${items.length - max} more` : items.join(', ')

/** Things worth a human's attention. Works on metadata only, so read-only tokens can run it too. */
const LEAK_ISSUE: Record<Leak['where'], (keys: number, leaks: Leak[]) => string> = {
  repo: (n) => `${n === 1 ? 'a key is' : `${n} keys are`} in the Git repository`,
  history: (n) => `${n === 1 ? 'a key that is still in use is' : `${n} keys that are still in use are`} in the history of the repository`,
  code: (n) => `${n === 1 ? 'a key is' : `${n} keys are`} written out in the code`,
  browser: (n) => `${n === 1 ? 'a secret key is' : `${n} secret keys are`} sent to every visitor`,
  next: (_, leaks) => `Git would add ${leaks.length === 1 ? leaks[0]!.file : `${leaks.length} files with keys`} to the next commit`,
}
export function findIssues(d: Data, now = Date.now()): Issue[] {
  const out: Issue[] = []
  const app = new Map(d.apps.map((a) => [a.id, a]))
  const active = d.apps.filter((a) => a.status !== 'archived' && a.status !== 'idea')

  for (const dom of d.domains) {
    const days = daysUntil(dom.expiresOn, now)
    if (days === null || days > 45) continue
    if (days < 0 && dom.autoRenew) out.push({ level: 'warning', area: 'domains', title: `Check that ${dom.name} was renewed`, detail: `The saved date was ${dom.expiresOn}, and it renews by itself. "Look up the date" finds the new one.`, recordId: dom.id, appId: dom.appIds[0] })
    else if (days < 0) out.push({ level: 'critical', area: 'domains', title: `${dom.name} has expired`, detail: `It expired on ${dom.expiresOn}.`, recordId: dom.id, appId: dom.appIds[0] })
    else if (!dom.autoRenew)
      out.push({ level: days <= 14 ? 'critical' : 'warning', area: 'domains', title: `${dom.name} expires ${days ? `in ${days} ${days === 1 ? 'day' : 'days'}` : 'today'}`, detail: `Auto-renew is off${dom.registrar ? ` at ${dom.registrar}` : ''}.`, recordId: dom.id, appId: dom.appIds[0] })
  }

  for (const k of deadKeys(d)) {
    const apps = [...new Set(k.in.map((s) => app.get(s.appId)?.name))]
    const live = k.in.some((s) => d.environments.find((e) => e.id === s.environmentId)?.type === 'production')
    out.push({ level: live ? 'critical' : 'warning', area: 'keys', title: `${k.key} of ${list(apps.filter((x) => x !== undefined))} no longer works`, detail: `Its service refused it ${since(k.secret.checkedAt!, now)}. Make a new one there, and Replace puts it everywhere at once.`, recordId: k.secret.id, appId: k.secret.appId })
  }

  for (const k of endings(d)) {
    const days = daysUntil(k.date, now)
    if (days === null || days > 30) continue
    const live = !k.envs.length || k.envs.some((e) => e.type === 'production')
    const where = k.envs.map((e) => e.name).join(', ')
    out.push({
      level: live ? (days <= 7 ? 'critical' : 'warning') : days < 0 ? 'info' : 'warning',
      area: 'keys',
      title: `${k.name} of ${k.app.name} ${days < 0 ? 'no longer works' : days ? `stops working in ${days} ${days === 1 ? 'day' : 'days'}` : 'stops working today'}`,
      detail: `${where ? `Used in ${where}. ` : ''}Its last day ${days < 0 ? 'was' : 'is'} ${k.date}.`, recordId: k.id, appId: k.app.id,
    })
  }

  for (const s of d.services) {
    if (s.cost?.amount && !s.appIds.some((id) => app.has(id)))
      out.push({ level: 'warning', area: 'costs', title: `Paying for ${s.name} with no app using it`, detail: 'Link it to an app, or cancel it.', recordId: s.id })
  }

  for (const a of active) {
    const envs = environmentsOf(d, a.id)
    const keys = (id: string) => variables(d, id).map((x) => x.key)
    const prod = envs.find((e) => e.type === 'production')
    const local = envs.find((e) => e.type === 'local')
    const hosts = hostKeys(d, a)
    for (const h of hosts) {
      const name = CONNECTOR_NAME[h.provider]
      if (h.missing.length) out.push({ level: 'warning', area: 'keys', title: `${a.name}: ${h.missing.length} ${h.missing.length === 1 ? 'key' : 'keys'} saved for ${h.env!.name} ${h.missing.length === 1 ? 'is' : 'are'} not on ${name}`, detail: list(h.missing), appId: a.id, link: `apps/${a.slug}/variables` })
      if (h.extra.length) out.push({ level: 'info', area: 'keys', title: `${a.name}: ${h.extra.length} ${h.extra.length === 1 ? 'key is' : 'keys are'} only on ${name}`, detail: list(h.extra), appId: a.id, link: `apps/${a.slug}/variables` })
    }
    for (const { row, extra } of actionsSecrets(d, a))
      if (extra.length) out.push({ level: 'info', area: 'keys', title: `${a.name}: ${extra.length} ${extra.length === 1 ? 'key is' : 'keys are'} only on GitHub Actions`, detail: `${list(extra)}, in ${row.id}. GitHub shows the values to nobody.`, appId: a.id, link: `apps/${a.slug}/variables` })
    if (prod && local) {
      // What the host has is not missing in production. It is only not written down here, which is said above.
      const have = new Set([...keys(prod.id), ...hosts.filter((h) => h.env === prod).flatMap((h) => h.extra)])
      const missing = keys(local.id).filter((k) => !have.has(k))
      if (have.size && missing.length)
        out.push({ level: 'warning', area: 'keys', title: `${a.name}: ${missing.length} ${missing.length === 1 ? 'key is' : 'keys are'} in ${local.name} but not ${prod.name}`, detail: list(missing), appId: a.id })
    }
    const lost = appNeeds(d, a).missing.filter((n) => n.group === 'keys' && !(prod && local && n.missingIn!.length === 1 && n.missingIn![0] === prod))
    if (lost.length) out.push({ level: 'warning', area: 'keys', title: `${a.name} needs ${lost.length} ${lost.length === 1 ? 'key' : 'keys'} you have not saved`, detail: list(lost.map((n) => n.title)), appId: a.id, link: `apps/${a.slug}/needs` })
    if (!a.repos?.length)
      out.push({ level: 'info', area: 'backup', title: `${a.name} has no repository`, detail: 'If this machine dies, the code may be gone.', appId: a.id })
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
    out.push({ level: 'info', area: 'security', title: `${names.get(fp)} is the same value in ${apps.size} apps`, detail: `${list([...apps].map((id) => app.get(id)?.name ?? '?'))}. Replacing it means updating all of them.` })
  }

  for (const c of d.connections) {
    const l = d.live.find((x) => x.connectionId === c.id)
    if (l?.error) out.push({ level: 'warning', area: 'releases', title: `${c.name} could not be refreshed`, detail: l.error, link: 'accounts' })
  }
  for (const a of active) {
    const x = appLive(d, a.id)
    if (x.deploy?.deploy?.state === 'failed') out.push({ level: 'critical', area: 'releases', title: `${a.name}: the last release failed`, detail: [CONNECTOR_NAME[x.deploy.provider], x.deploy.deploy.title].filter(Boolean).join(', '), appId: a.id, link: `apps/${a.slug}/releases` })
    for (const r of x.rows) if (r.paused) out.push({ level: 'warning', area: 'releases', title: `${a.name}: ${r.name} on ${CONNECTOR_NAME[r.provider]} is paused`, detail: r.provider === 'supabase' ? 'Supabase stops a free project when nobody uses it. Open it there to start it again.' : 'It does not run until you start it again there.', appId: a.id, link: `apps/${a.slug}/releases` })
    for (const { traffic: t, ...r } of x.rows) if (t && t.failed >= 20 && t.failed / t.requests >= 0.05) out.push({ level: 'warning', area: 'releases', title: `${a.name}: ${Math.round((100 * t.failed) / t.requests)}% of the requests to ${r.name} failed`, detail: `${CONNECTOR_NAME[r.provider]} counted ${t.failed.toLocaleString('en')} of ${t.requests.toLocaleString('en')} in ${t.days} days. Its logs say why.`, appId: a.id, link: `apps/${a.slug}/releases` })
    if (x.check?.check?.state === 'failed') out.push({ level: 'warning', area: 'releases', title: `${a.name}: the build on ${x.check.check.branch ?? 'the main branch'} is broken`, detail: x.check.check.title ?? 'The last checks failed.', appId: a.id, link: `apps/${a.slug}/releases` })
    if (x.urgentAlerts) out.push({ level: 'critical', area: 'security', title: `${a.name}: ${x.urgentAlerts} serious security ${x.urgentAlerts === 1 ? 'alert' : 'alerts'}`, detail: 'Vulnerable packages that have a critical or high rating.', appId: a.id, link: 'security' })
  }
  for (const a of active) {
    const x = allVisits(d).get(a.id)
    if (!x) continue
    const link = `apps/${a.slug}/visitors`
    if (wentQuiet(x)) out.push({ level: 'warning', area: 'releases', title: `${a.name}: Google Analytics counted nobody for 3 days`, detail: 'People came every day before that. The site may be down, or its script got lost in a release.', appId: a.id, link })
    if ((x.clarity?.broken ?? 0) >= 10 && (x.clarity?.visits ?? 0) >= 30) out.push({ level: 'warning', area: 'releases', title: `${a.name}: a script failed in ${x.clarity!.broken}% of the visits`, detail: `Microsoft Clarity saw that in the last ${x.clarity!.span} days. Its recordings show where.`, appId: a.id, link })
  }
  for (const x of actuals(d, now)) {
    const cost = x.service?.cost
    if (!x.last || !cost || cost.currency !== x.currency || cost.interval === 'once') continue
    const gap = x.last.total - perMonth(cost)
    if (Math.abs(gap) >= 5 && Math.abs(gap) > perMonth(cost) * 0.2)
      out.push({ level: gap > 0 ? 'warning' : 'info', area: 'costs', title: `${x.service!.name} charged ${money(x.last.total, x.currency)} last month`, detail: `You have ${money(Math.round(perMonth(cost) * 100) / 100, x.currency)} a month saved.`, recordId: x.service!.id, link: 'costs' })
  }

  const earns = incomeReport(d, now)
  for (const a of earns?.accounts ?? []) {
    const link = 'accounts'
    const say = (x: { amount: number; currency: string }) => money(Math.abs(x.amount), x.currency, true)
    for (const x of a.money.disputes) {
      if (x.due && x.due < now) continue
      const soon = x.due !== undefined && x.due - now < 3 * 86400000
      out.push({ area: 'costs', level: soon ? 'critical' : 'warning', title: `A customer wants ${say(x)} back${x.due ? `, answer by ${dayOf(x.due)}` : ''}`, detail: `They asked their bank for it${x.reason ? `, because: ${x.reason}` : ''}. Without an answer in ${a.name}, the bank takes the money.`, link })
    }
    if (a.money.payout?.failed) out.push({ area: 'costs', level: 'critical', title: `${a.name} could not pay out ${say(a.money.payout)}`, detail: 'Your bank refused it. Check the bank account that is saved there.', link })
    for (const h of a.money.hooks) {
      const where = h.off && d.environments.find((e) => e.type === 'production' && host(e.url) === host(h.host))?.appId
      const mine = active.find((x) => x.id === where)
      if (mine) out.push({ area: 'costs', level: 'warning', title: `${mine.name}: ${a.name} no longer tells it about payments`, detail: `The webhook to ${h.host} is turned off. Somebody did that, or Stripe did because it did not answer. Paid orders may not reach the app.`, appId: mine.id, link })
    }
  }
  for (const { app: a, income: x } of earns?.apps ?? [])
    if (x.late && a.status !== 'archived') out.push({ area: 'costs', level: 'info', title: `${a.name}: ${x.late} ${x.late === 1 ? 'customer is' : 'customers are'} late with paying`, detail: 'Mostly a card that expired. The subscription can end when it stays like that.', appId: a.id, link: `apps/${a.slug}` })

  for (const b of budgetStates(d, now)) {
    if (b.state === 'ok') continue
    const say = (cents: number) => money(cents / 100, d.settings.currency)
    const sum = b.planned + b.extra
    out.push({
      // What is over can be changed. Close is good to know, and would stand there every month.
      level: b.state === 'over' ? 'warning' : 'info', area: 'costs', title: b.state === 'over' ? (b.name ? `${b.name} is ${say(sum - b.limit)} over its budget` : `You pay ${say(sum - b.limit)} a month more than your budget`) : b.name ? `${b.name} is close to its budget` : 'You are close to your budget',
      detail: `${say(sum)} of ${say(b.limit)} a month.${b.extra ? ` ${say(b.extra)} of it was charged this month on top of the saved prices.` : ''}`, ...(b.app && { appId: b.app.id }), link: 'costs',
    })
  }

  for (const x of forgotten(d, now))
    out.push({ level: 'info', area: 'costs', title: `${x.app.name} costs ${money(Math.round(x.monthly * 100) / 100, d.settings.currency)} a month, last worked on ${since(x.worked, now)}`, detail: 'Do you still need it? If not, cancel what only it uses, or archive the app.', appId: x.app.id, link: `apps/${x.app.slug}/services` })

  const yearAgo = now - 365 * 86400000
  const old = d.secrets.filter((s) => looksSensitive(s.key) && s.changedAt < yearAgo)
  if (old.length) out.push({ level: 'info', area: 'security', title: `${old.length} ${old.length === 1 ? 'key has' : 'keys have'} not changed in over a year`, detail: list(old.map((s) => s.key)) })

  // Until version 0.7.19 a variable that was commented out in a .env file became the note of the next one.
  const loose = d.secrets.filter((s) => s.note && holdsValue(s.note))
  const where = loose[0] && app.get(loose[0].appId)
  if (loose.length) out.push({ level: 'critical', area: 'security', title: `${loose.length === 1 ? 'A note holds' : `${loose.length} notes hold`} what looks like a key`, detail: `Every AI token can read notes. Remove it from the note of ${list(loose.map((s) => s.key))}.`, ...(where && { appId: where.id, link: `apps/${where.slug}/variables` }) })

  // A scan leaves such lines out since version 0.7.55. Somebody can still type one in.
  for (const a of d.apps)
    if ([a.setup, a.description, a.notes].some((x) => x && keysIn(x).length))
      out.push({ level: 'critical', area: 'security', title: `${a.name}: what looks like a key is in its texts`, detail: 'Every AI token can read the setup steps, the description and the notes of an app. Save the key as a variable, and take it out of the text.', appId: a.id, link: `apps/${a.slug}/setup` })

  if (d.settings.dashboard?.some((w) => w.text && keysIn(w.text).length)) out.push({ level: 'critical', area: 'security', title: 'A note on the dashboard holds what looks like a key', detail: 'Every AI token can read that note. Save the key as a variable, and take it out of the note.' })

  for (const a of active) {
    const leaks = leaksOf(d, a)
    for (const where of LEAK_ORDER) {
      const mine = leaks.filter((x) => x.where === where)
      if (!mine.length) continue
      const { risk, fix } = LEAK_TEXT[where]
      const open = IN_REPO.includes(where) && isPublic(d, a)
      // Nothing is more urgent than a key that everybody can read.
      out[open ? 'unshift' : 'push']({ level: where === 'next' ? 'warning' : 'critical', area: 'security', title: `${a.name}: ${LEAK_ISSUE[where](new Set(mine.flatMap((x) => x.what)).size, mine)}${open ? ', and everybody can read it' : ''}`, detail: `${list(mine.map(sayLeak))}. ${open ? PUBLIC_RISK : risk} ${fix}`, appId: a.id, link: `apps/${a.slug}/variables` })
    }
  }

  for (const a of active) {
    const open = a.needs?.ai?.exposed ?? []
    const files = [...new Set(open.map((x) => x.file))]
    if (files.length) out.push({ level: files.some((f) => !f.includes('.local.')) ? 'critical' : 'warning', area: 'security', title: `${a.name}: ${open.length === 1 ? 'a key is' : `${open.length} keys are`} written out in ${files.length === 1 ? files[0] : 'AI settings'}`, detail: `${list(open.map((x) => x.what))}. Make a new key, and let the file read it from a variable. If the file was committed, the old key is in the history too.`, appId: a.id, link: `apps/${a.slug}/setup` })
  }

  for (const c of d.computers) {
    const n = c.ai.exposed.length
    if (n) out.push({ level: 'warning', area: 'security', title: `${c.name}: ${n === 1 ? 'a key is' : `${n} keys are`} written out in the settings of your AI tools`, detail: `${list(c.ai.exposed.map((x) => x.what))}. Every program on that computer can read them.`, link: 'tools' })
  }

  const order = { critical: 0, warning: 1, info: 2 }
  return out.sort((a, b) => order[a.level] - order[b.level])
}

/** Keys worth replacing: not changed for half a year, or the same value in several apps. */
export function keyReview(d: Data, now = Date.now()): { old: { secret: Rec<Secret>; days: number }[]; shared: { id: string; key: string; apps: Rec<App>[] }[] } {
  const active = new Set(d.apps.filter((a) => a.status !== 'archived').map((a) => a.id))
  const keys = d.secrets.filter((s) => active.has(s.appId) && s.hasSecret && looksSensitive(s.key))
  const by = new Map<string, Rec<Secret>[]>()
  for (const s of keys) if (s.fp) by.set(s.fp, [...(by.get(s.fp) ?? []), s])
  return {
    old: keys.map((secret) => ({ secret, days: Math.floor((now - secret.changedAt) / 86400000) })).filter((x) => x.days >= 180).sort((a, b) => b.days - a.days),
    shared: [...by.values()].map((l) => ({ id: l[0]!.id, key: l[0]!.key, apps: d.apps.filter((a) => l.some((s) => s.appId === a.id)) })).filter((x) => x.apps.length > 1),
  }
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
  // The next date of each service. A monthly or yearly one repeats after the date that was typed in.
  const seen = new Set<string>()
  for (const e of datesBetween(d, dayOf(now), dayOf(now + within * 86400000))) {
    if (e.type !== 'payment' || seen.has(e.id!)) continue
    seen.add(e.id!)
    out.push({ id: e.id!, name: e.title, kind: 'service', date: e.date, days: daysUntil(e.date, now)!, cost: e.cost })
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
/** What the next 12 months will charge: yearly prices land in the month they renew, unless they are paid for longer. */
export function yearAhead(d: Data, now = Date.now()): { months: MonthPlan[]; undated: string[] } {
  const start = monthIndex(dayOf(now))
  const key = (i: number) => isoDay(Math.floor((start + i) / 12), (start + i) % 12, 1).slice(0, 7)
  // In cents, so that a month is exactly what its parts add up to.
  const recurring = costs(d).rows.reduce((n, l) => n + (l.cost.interval === 'year' ? 0 : l.cents), 0) / 100
  const months: MonthPlan[] = Array.from({ length: 12 }, (_, i) => ({ month: key(i), recurring, renewals: [], total: recurring }))
  const undated: string[] = []
  for (const l of costs(d, 'year').rows) {
    if (l.cost.interval !== 'year' || (l.renewsOn && l.renewsOn.slice(0, 7) > key(11))) continue
    const m = months.find((x) => x.month.slice(5) === l.renewsOn?.slice(5, 7))
    if (!m) {
      undated.push(l.name)
      continue
    }
    m.renewals.push({ id: l.id, name: l.name, amount: l.cents / 100 })
    m.total = Math.round(m.total * 100 + l.cents) / 100
  }
  return { months, undated }
}

export interface Ending {
  id: string
  name: string
  app: Rec<App>
  /** YYYY-MM-DD, the last day it works. */
  date: string
  /** The environments it is saved for. None for a file. */
  envs: Rec<Environment>[]
}
/** Keys, certificates and profiles with an end. One that several environments of an app share is one thing to do. */
export function endings(d: Data): Ending[] {
  const app = new Map(d.apps.filter((a) => a.status !== 'archived').map((a) => [a.id, a]))
  const env = new Map(d.environments.map((e) => [e.id, e]))
  const out = new Map<string, Ending>()
  for (const s of d.secrets) {
    const a = app.get(s.appId)
    const e = env.get(s.environmentId)
    if (!s.expiresOn || !a || !e) continue
    const id = `${a.id}/${s.key}/${s.expiresOn}`
    const same = out.get(id)
    if (same) same.envs.push(e)
    else out.set(id, { id: s.id, name: s.key, app: a, date: s.expiresOn, envs: [e] })
  }
  for (const f of d.files) {
    const a = app.get(f.appId)
    if (f.expiresOn && a) out.set(f.id, { id: f.id, name: f.name, app: a, date: f.expiresOn, envs: [] })
  }
  return [...out.values()].sort((a, b) => a.date.localeCompare(b.date))
}

export interface DateEvent {
  /** YYYY-MM-DD */
  date: string
  type: 'payment' | 'domain' | 'key' | 'task' | 'access'
  title: string
  id?: string
  cost?: Cost | null
  /** A domain that will lapse unless someone renews it. */
  urgent?: boolean
}
/** Month may run past December. A day the month does not have becomes its last one. */
const isoDay = (year: number, month: number, day: number) =>
  new Date(Date.UTC(year, month, Math.min(day, new Date(Date.UTC(year, month + 1, 0)).getUTCDate()))).toISOString().slice(0, 10)
const monthIndex = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1

/** Everything with a date between two days, both included. Payments repeat as often as they are billed. */
export function datesBetween(d: Data, from: string, to: string, tokens: { name: string; expiresAt: number | null }[] = []): DateEvent[] {
  const out: DateEvent[] = []
  const add = (e: DateEvent) => /^\d{4}-\d\d-\d\d$/.test(e.date) && Number.isFinite(Date.parse(e.date)) && e.date >= from && e.date <= to && out.push(e)
  for (const s of d.services) {
    if (daysUntil(s.renewsOn) === null) continue
    const start = s.renewsOn!.slice(0, 10)
    const event = (date: string) => add({ date, type: 'payment', title: s.name, id: s.id, cost: s.cost })
    const every = !s.cost || s.cost.interval === 'once' ? 0 : s.cost.interval === 'year' ? 12 : 1
    if (!every) event(start)
    else
      // Nothing is known about the time before the date that was typed in.
      for (let n = Math.max(monthIndex(from), monthIndex(start)); n <= monthIndex(to); n++)
        if ((n - monthIndex(start)) % every === 0) event(isoDay(Math.floor(n / 12), n % 12, Number(start.slice(8))))
  }
  for (const x of d.domains) if (x.expiresOn) add({ date: x.expiresOn.slice(0, 10), type: 'domain', title: x.name, id: x.id, cost: x.cost, urgent: !x.autoRenew })
  for (const k of endings(d)) add({ date: k.date, type: 'key', title: `${k.name} of ${k.app.name}`, id: k.id })
  for (const t of d.tasks) if (t.due && !t.done) add({ date: t.due.slice(0, 10), type: 'task', title: t.title, id: t.id })
  for (const t of tokens) if (t.expiresAt) add({ date: dayOf(t.expiresAt), type: 'access', title: t.name })
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title))
}

/** What an app earns. Everything but the months is about subscriptions, because only those say what comes next. */
export interface AppIncome extends Omit<LiveIncome, 'monthly'> {
  /** In the currency of the vault. */
  monthly: number
  rows: LiveRow[]
  /** Accounts that belong to this app alone, so that all they earn is its own. */
  accounts: EarningAccount[]
}
export interface EarningAccount { connection: Rec<Connection>; name: string; money: LiveMoney; currency: string; months: LiveMonth[]; thisMonth?: LiveMonth; last?: LiveMonth; app?: Rec<App> }
export interface IncomeReport {
  monthly: number
  apps: { app: Rec<App>; income: AppIncome }[]
  /** Products that earn and belong to no app yet. */
  loose: LiveRow[]
  accounts: EarningAccount[]
  /** Currencies without a rate, whose income is not in the numbers. */
  missing: string[]
}
/** Undefined when no account says what comes in. */
export function incomeReport(d: Data, now = Date.now()): IncomeReport | undefined {
  const accounts = d.live.flatMap((l): EarningAccount[] => {
    const connection = d.connections.find((c) => c.id === l.connectionId)
    if (!connection || !l.money) return []
    const currency = mainCurrency(l.money) ?? d.settings.currency
    const months = l.money.months.filter((m) => m.currency === currency && m.month >= (l.money!.since ?? ''))
    const at = (back: number) => months.find((m) => m.month === monthKey(now, back))
    return [{ connection, name: connection.name, money: l.money, currency, months, thisMonth: at(0), last: at(1), app: liveRows(d).find((r) => r.connection.id === connection.id && r.id === 'account')?.app }]
  })
  if (!accounts.length) return undefined
  const out: IncomeReport = { monthly: 0, apps: [], loose: [], accounts, missing: [] }
  const by = new Map<string, AppIncome>()
  const of = (app: Rec<App>) => by.get(app.id) ?? by.set(app.id, { monthly: 0, paying: 0, late: 0, ending: 0, trials: 0, rows: [], accounts: accounts.filter((a) => a.app?.id === app.id) }).get(app.id)!
  for (const a of accounts) if (a.app && a.money.months.length) of(a.app)
  for (const r of liveRows(d)) {
    if (!r.income || r.ignored) continue
    let monthly = 0
    for (const m of r.income.monthly) {
      const n = convert(m.amount, m.currency, d.settings)
      if (n === null) out.missing.push(m.currency)
      else monthly += n
    }
    out.monthly += monthly
    if (!r.app) {
      out.loose.push(r)
      continue
    }
    const x = of(r.app)
    x.rows.push(r)
    x.monthly += monthly
    for (const k of ['paying', 'late', 'ending', 'trials'] as const) x[k] += r.income[k]
    if (r.income.more) x.more = true
  }
  out.missing = [...new Set(out.missing)].sort()
  out.apps = d.apps.flatMap((app) => (by.has(app.id) ? { app, income: by.get(app.id)! } : [])).sort((a, b) => b.income.monthly - a.income.monthly)
  return out
}
const monthKey = (now: number, back: number) => {
  const t = new Date(now)
  return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - back, 1)).toISOString().slice(0, 7)
}

export interface MoneyFlow {
  total: number
  from: { id: string; name: string; provider?: string; value: number }[]
  to: { id: string; name: string; value: number }[]
  links: { from: string; to: string; value: number }[]
}
/** Who gets the money and which app it is for. Domains count as one payee, and the smallest services and apps are put together. A credit is not a payment, so it is left out. */
export function moneyFlow(d: Data, max = 9, maxApps = Infinity): MoneyFlow {
  const paid = costs(d).rows.filter((l) => l.cents > 0)
  const services = paid.filter((l) => l.type === 'service')
  const shown = new Set((services.length > max ? services.slice(0, max - 1) : services).map((l) => l.id))
  const perApp = new Map<string | null, number>()
  for (const x of paid.flatMap((l) => l.parts)) perApp.set(x.id, (perApp.get(x.id) ?? 0) + x.cents)
  const apps = [...perApp].filter(([id]) => id).sort((a, b) => b[1] - a[1]).map(([id]) => id)
  const own = new Set(apps.length > maxApps ? apps.slice(0, maxApps - 1) : apps)
  const from = new Map<string, MoneyFlow['from'][number]>()
  const links = new Map<string, MoneyFlow['links'][number]>()
  for (const l of paid) {
    const alone = shown.has(l.id)
    const id = alone ? l.id : l.type === 'domain' ? 'domains' : 'rest'
    const payee = from.get(id) ?? { id, name: alone ? l.name : id === 'domains' ? 'Domains' : 'Other services', provider: alone ? l.provider : undefined, value: 0 }
    payee.value += l.cents
    from.set(id, payee)
    for (const part of l.parts) {
      const app = !part.id ? 'none' : own.has(part.id) ? part.id : 'others'
      const link = links.get(`${id}>${app}`) ?? { from: id, to: app, value: 0 }
      link.value += part.cents
      links.set(`${id}>${app}`, link)
    }
  }
  const to = new Map<string, number>()
  for (const l of links.values()) to.set(l.to, (to.get(l.to) ?? 0) + l.value)
  const names = new Map([...d.apps.map((a) => [a.id, a.name] as const), ['others', `${apps.length - own.size} other apps`]])
  const last = (id: string) => (id === 'none' ? 2 : id === 'others' || id === 'rest' ? 1 : 0)
  // Counted in cents, so that the ends of the ribbons add up to the total.
  const whole = <T extends { value: number }>(list: T[]): T[] => list.map((x) => ({ ...x, value: x.value / 100 }))
  return {
    total: paid.reduce((n, l) => n + l.cents, 0) / 100,
    from: whole([...from.values()].sort((a, b) => last(a.id) - last(b.id) || b.value - a.value)),
    to: whole([...to].map(([id, value]) => ({ id, name: names.get(id) ?? 'No app', value })).sort((a, b) => last(a.id) - last(b.id) || b.value - a.value)),
    links: whole([...links.values()].filter((l) => l.value > 0)),
  }
}

export const CHECKS = { code: 'Code', live: 'Address', domain: 'Domain', keys: 'Keys', setup: 'Setup', prices: 'Prices' } as const
export type Check = keyof typeof CHECKS
export interface CheckResult {
  state: 'done' | 'problem' | 'missing'
  text: string
}
/** What is written down about each app that is being built, running or paused. */
export function checklist(d: Data, now = Date.now()): { app: Rec<App>; checks: Record<Check, CheckResult>; done: number }[] {
  const ok = (text: string): CheckResult => ({ state: 'done', text })
  const no = (text: string): CheckResult => ({ state: 'missing', text })
  const bad = (text: string): CheckResult => ({ state: 'problem', text })
  return d.apps.filter((a) => a.status !== 'archived' && a.status !== 'idea').map((app) => {
    const envs = environmentsOf(d, app.id)
    const prod = envs.find((e) => e.type === 'production')
    const all = new Set(variablesOf(d, app.id).map((s) => s.key)).size
    const gap = appNeeds(d, app).missing.filter((n) => n.group === 'keys')
    const inProdOnly = gap.length > 0 && gap.every((n) => n.missingIn?.length === 1 && n.missingIn[0] === prod)
    const domains = d.domains.filter((x) => x.appIds.includes(app.id))
    const lapsing = domains.find((x) => !x.autoRenew && (daysUntil(x.expiresOn, now) ?? 999) <= 45)
    const services = d.services.filter((s) => s.appIds.includes(app.id))
    const unpriced = services.filter((s) => !s.cost).length
    const checks: Record<Check, CheckResult> = {
      code: app.repos?.length ? ok('Repository saved') : no('No repository saved'),
      live: prod?.url ? ok(prod.url.replace(/^https?:\/\//, '')) : no('No production address'),
      domain: lapsing ? bad(`${lapsing.name} ${daysUntil(lapsing.expiresOn, now)! < 0 ? 'has expired' : 'is about to expire'}`) : domains.length ? ok(domains.map((x) => x.name).join(', ')) : no('No domain linked'),
      keys: gap.length ? bad(`${gap.length} ${gap.length === 1 ? 'key is' : 'keys are'} missing${inProdOnly ? ' in production' : ''}`) : all ? ok(`${all} saved`) : no('No keys saved'),
      setup: app.setup ? ok('Setup steps written') : no('No setup steps'),
      prices: !services.length ? no('No services linked') : unpriced ? bad(`${unpriced} ${unpriced === 1 ? 'service has' : 'services have'} no price`) : ok('Every service has a price'),
    }
    return { app, checks, done: Object.values(checks).filter((c) => c.state === 'done').length }
  })
}

export const appsOf = (d: Data, ids: string[]): Rec<App>[] => d.apps.filter((a) => ids.includes(a.id))
