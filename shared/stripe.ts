import type { LiveIncome, LiveMoney, LiveMonth } from './model.ts'

/** What Stripe's answers mean. Asking for them is in connectors.ts. */

export interface StPrice { product?: string | { id: string }; currency: string; unit_amount?: number | null; unit_amount_decimal?: string | null; billing_scheme?: string; recurring?: { interval: string; interval_count?: number; usage_type?: string } | null }
interface StCoupon { percent_off?: number | null; amount_off?: number | null; currency?: string | null; duration?: string }
/** Newer versions of their API keep the coupon one step deeper. */
type StDiscount = string | { coupon?: StCoupon | null; source?: { coupon?: StCoupon | string | null } | null }
export interface StSubscription { id: string; status: string; currency: string; cancel_at_period_end?: boolean; cancel_at?: number | null; pause_collection?: unknown; discounts?: StDiscount[] | null; items?: { data?: { quantity?: number; price: StPrice; discounts?: StDiscount[] | null }[] } }
export interface StEntry { id: string; amount: number; fee: number; currency: string; created: number; reporting_category?: string }

/** Stripe counts in the smallest coin. These have none, and the others have three places. Its list differs from the usual one: krónur come with two. */
const NO_COINS = new Set(['BIF', 'CLP', 'DJF', 'GNF', 'JPY', 'KMF', 'KRW', 'MGA', 'PYG', 'RWF', 'VND', 'VUV', 'XAF', 'XOF', 'XPF'])
const THREE = new Set(['BHD', 'JOD', 'KWD', 'OMR', 'TND'])
const places = (currency: string) => (NO_COINS.has(currency) ? 0 : THREE.has(currency) ? 3 : 2)
export const fromCoins = (n: number, currency: string): number => n / 10 ** places(currency.toUpperCase())
/** Sums stay exact, because nothing is smaller than a coin. */
const tidy = (n: number, currency: string) => Number(n.toFixed(places(currency)))

const PER_MONTH: Record<string, number> = { day: 365 / 12, week: 52 / 12, month: 1, year: 1 / 12 }
const coupons = (list?: StDiscount[] | null): StCoupon[] => (list ?? []).flatMap((x) => {
  const c = typeof x === 'string' ? undefined : (x.coupon ?? x.source?.coupon)
  // One that counts for a single invoice says nothing about the months after it.
  return c && typeof c === 'object' && c.duration !== 'once' ? [c] : []
})
const off = (amount: number, list: StCoupon[]) => Math.max(0, list.reduce((n, c) => n * (1 - (c.percent_off ?? 0) / 100) - (c.amount_off ?? 0), amount))

/**
 * What subscriptions bring in each month, by product. It counts as Stripe's own "MRR" does: those that are active or late,
 * without trials, tax, one-time discounts and what is billed by use.
 */
export function incomeOf(subscriptions: StSubscription[]): Map<string, LiveIncome> {
  const out = new Map<string, { income: LiveIncome; sums: Map<string, number> }>()
  for (const s of subscriptions) {
    const trial = s.status === 'trialing'
    if (!trial && s.status !== 'active' && s.status !== 'past_due') continue
    const items = (s.items?.data ?? []).filter((i) => i.price.recurring).map((i) => {
      const { price } = i
      const per = (PER_MONTH[price.recurring!.interval] ?? 0) / (price.recurring!.interval_count || 1)
      const each = Number(price.unit_amount_decimal ?? price.unit_amount ?? NaN)
      const more = price.recurring!.usage_type === 'metered' || price.billing_scheme === 'tiered' || !Number.isFinite(each)
      // A discount is on what one invoice says, so it comes off before the year is divided.
      return { product: typeof price.product === 'string' ? price.product : (price.product?.id ?? ''), per, more, invoice: more ? 0 : off(each * (i.quantity ?? 1), coupons(i.discounts)) }
    })
    const all = items.reduce((n, i) => n + i.invoice, 0)
    const left = all && off(all, coupons(s.discounts)) / all
    for (const id of new Set(items.map((i) => i.product))) {
      const mine = items.filter((i) => i.product === id)
      let p = out.get(id)
      if (!p) out.set(id, (p = { income: { monthly: [], paying: 0, late: 0, ending: 0, trials: 0 }, sums: new Map() }))
      if (trial) {
        p.income.trials++
        continue
      }
      if (mine.some((i) => i.more)) p.income.more = true
      // Somebody on a free plan, or whose payments are stopped for a while, pays nothing.
      const monthly = s.pause_collection ? 0 : mine.reduce((n, i) => n + i.invoice * i.per, 0) * left
      if (!monthly && !(mine.some((i) => i.more) && !s.pause_collection)) continue
      p.income.paying++
      if (s.status === 'past_due') p.income.late++
      if (s.cancel_at_period_end || s.cancel_at) p.income.ending++
      const currency = s.currency.toUpperCase()
      p.sums.set(currency, (p.sums.get(currency) ?? 0) + monthly)
    }
  }
  return new Map([...out].map(([id, { income, sums }]) => [id, { ...income, monthly: [...sums].filter(([, n]) => n > 0).map(([currency, n]) => ({ currency, amount: Math.round(fromCoins(n, currency) * 100) / 100 })).sort((a, b) => b.amount - a.amount) }]))
}

/** Money on its way to the bank, put in from there or held back for a while is neither earned nor spent. */
const MOVED = new Set(['payout', 'payout_reversal', 'topup', 'topup_reversal', 'connect_reserved_funds', 'risk_reserved_funds'])
const PART: Record<string, 'in' | 'refunds' | 'disputes' | 'fees'> = {
  charge: 'in', platform_earning: 'in', refund: 'refunds', refund_failure: 'refunds', charge_failure: 'refunds', partial_capture_reversal: 'refunds', platform_earning_refund: 'refunds',
  dispute: 'disputes', dispute_reversal: 'disputes', fee: 'fees', network_cost: 'fees', tax: 'fees',
}
/** Adds entries of the books to the months they are in. Entries never change afterwards: a refund is a new one. */
export function addEntries(months: LiveMonth[], entries: StEntry[]): LiveMonth[] {
  const by = new Map(months.map((m) => [`${m.month} ${m.currency}`, { ...m }]))
  for (const e of entries) {
    const kind = e.reporting_category ?? ''
    if (MOVED.has(kind) && !e.fee) continue
    const currency = e.currency.toUpperCase()
    const month = new Date(e.created * 1000).toISOString().slice(0, 7)
    const key = `${month} ${currency}`
    let m = by.get(key)
    if (!m) by.set(key, (m = { month, currency, in: 0, refunds: 0, disputes: 0, fees: 0, other: 0 }))
    const part = PART[kind] ?? 'other'
    if (!MOVED.has(kind)) m[part] = tidy(m[part] + fromCoins(e.amount, currency), currency)
    m.fees = tidy(m.fees - fromCoins(e.fee, currency), currency)
  }
  return [...by.values()].sort((a, b) => a.month.localeCompare(b.month) || a.currency.localeCompare(b.currency))
}
export const leftOf = (m: LiveMonth): number => tidy(m.in + m.refunds + m.disputes + m.fees + m.other, m.currency)

/** What the money is counted in. Most accounts have one. */
export const mainCurrency = (money: Pick<LiveMoney, 'months' | 'balance'>): string | undefined => {
  const by = new Map<string, number>()
  for (const m of money.months) by.set(m.currency, (by.get(m.currency) ?? 0) + m.in)
  return [...by].sort((a, b) => b[1] - a[1])[0]?.[0] ?? money.balance[0]?.currency
}
