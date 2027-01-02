import { costs, groupCosts } from './costs.ts'
import { actuals } from './live.ts'
import { CATEGORY_LABEL, type App, type Budget, type Category, type Data, type Rec, type Service } from './model.ts'
import { convert } from './report.ts'

/** What somebody wants to spend in a month at most, next to what it is. */

/** From here on it is close. Most prices are the same every month, so a lower number would warn forever. */
export const CLOSE = 0.9
export interface BudgetState {
  budget: Budget
  /** The name of the app, the service or the type. Empty for everything together. */
  name: string
  /** In cents of the main currency, a month. */
  limit: number
  /** What the saved prices add up to. */
  planned: number
  /** What was charged this month already on top of that. */
  extra: number
  state: 'ok' | 'close' | 'over'
  app?: Rec<App>
  service?: Rec<Service>
}

/** What the accounts have charged this month beyond the saved price, in cents. A month that has just begun says nothing yet, so the saved price counts until more was charged. */
function extras(d: Data, now: number): { service?: Rec<Service>; cents: number; part: (app: string) => number }[] {
  const rows = new Map(costs(d).rows.map((r) => [r.id, r]))
  const by = new Map<string, { service?: Rec<Service>; charged: number }>()
  for (const a of actuals(d, now)) {
    const here = convert(a.thisMonth, a.currency, d.settings)
    // Two accounts can belong to one service.
    const key = a.service?.id ?? a.connection.id
    if (here) by.set(key, { service: a.service, charged: (by.get(key)?.charged ?? 0) + here * 100 })
  }
  return [...by].flatMap(([id, { service, charged }]) => {
    const row = rows.get(id)
    const cents = Math.round(charged) - (row?.cents ?? 0)
    if (cents <= 0) return []
    const apps = service?.appIds.filter((x) => d.apps.some((a) => a.id === x)) ?? []
    return [{ service, cents, part: (app: string) => (row ? (row.cents > 0 ? (row.parts.find((p) => p.id === app)?.cents ?? 0) / row.cents : 0) : apps.includes(app) ? 1 / apps.length : 0) }]
  })
}

/** One budget, or undefined when what it is for is gone, or its currency has no rate. */
export function budgetState(d: Data, budget: Budget, now = Date.now()): BudgetState | undefined {
  const limit = convert(budget.limit, budget.currency, d.settings)
  const app = budget.of === 'app' ? d.apps.find((a) => a.id === budget.key) : undefined
  const service = budget.of === 'service' ? d.services.find((s) => s.id === budget.key) : undefined
  const type = budget.of === 'type' ? CATEGORY_LABEL[budget.key as Category] : undefined
  if (limit === null || !(limit > 0) || !(budget.of === 'all' || app || service || type)) return undefined
  const c = costs(d)
  const planned = budget.of === 'all' ? c.total : (groupCosts(d, c, budget.of as 'app' | 'type' | 'service').find((g) => g.key === budget.key)?.cents ?? 0)
  const extra = extras(d, now).reduce((n, x) => n + (budget.of === 'all' || (service ? x.service?.id === service.id : type && x.service?.category === budget.key) ? x.cents : app ? Math.round(x.cents * x.part(app.id)) : 0), 0)
  const cents = Math.round(limit * 100)
  const part = (planned + extra) / cents
  return { budget, name: app?.name ?? service?.name ?? type ?? '', limit: cents, planned, extra, state: part > 1 ? 'over' : part >= CLOSE ? 'close' : 'ok', app, service }
}
export const budgetStates = (d: Data, now = Date.now()): BudgetState[] => (d.settings.budgets ?? []).flatMap((b) => budgetState(d, b, now) ?? [])
