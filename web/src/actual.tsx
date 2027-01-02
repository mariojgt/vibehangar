import { actuals, asPrice, type Actual } from '../../shared/live.ts'
import type { Connection, Data, LiveCost, Service } from '../../shared/model.ts'
import { convert, money, perMonth } from '../../shared/report.ts'
import { ProviderIcon } from './icons.tsx'
import { act, useData } from './store.ts'
import { Button, cx, Tag, Toggle } from './ui.tsx'

const cents = (n: number) => Math.round(n * 100) / 100
export const monthName = (m: string, month: 'short' | 'long' = 'long') => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en', { month, timeZone: 'UTC' })

/** Last month's charges of the connected accounts, in the main currency. Those without an exchange rate are named instead. */
export function lastMonthTotal(d: Data): { total: number; accounts: number; month?: string; missing: string[] } {
  const all = actuals(d).flatMap((a) => (a.last ? [{ ...a.last, here: convert(a.last.total, a.last.currency, d.settings) }] : []))
  const list = all.filter((m) => m.here !== null)
  return { total: list.reduce((n, m) => n + m.here!, 0), accounts: list.length, month: list[0]?.month, missing: [...new Set(all.filter((m) => m.here === null && m.total).map((m) => m.currency))] }
}

/** One measure, one hue. The running month is lighter, because it is not complete. */
function History({ a }: { a: Actual }) {
  const months = a.months.slice(-12)
  const max = Math.max(...months.map((m) => m.total), 0.01)
  const now = new Date().toISOString().slice(0, 7)
  const label = (m: LiveCost) => `${monthName(m.month)}: ${money(m.total, m.currency)}${m.month === now ? ' so far' : ''}`
  return (
    <div>
      <ol className="flex h-24 items-stretch gap-1 border-b border-line">{months.map((m, i) => (
        <li key={m.month} tabIndex={0} aria-label={label(m)} className="group relative flex min-w-0 flex-1 flex-col justify-end rounded-t-md hover:bg-ink/4">
          <span className={cx('mx-auto w-full max-w-9 rounded-t-[4px]', m.month === now ? 'bg-series/45' : 'bg-series')} style={{ height: `${Math.max(0, m.total / max) * 100}%`, minHeight: m.total > 0 ? 2 : 0 }} />
          <span role="tooltip" className={cx('pointer-events-none absolute bottom-[calc(100%+6px)] z-10 w-max rounded-lg bg-ink px-2.5 py-1 text-[0.87rem] text-surface opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100', i < months.length / 2 ? 'left-0' : 'right-0')}>{label(m)}</span>
        </li>
      ))}</ol>
      <div aria-hidden className="mt-1.5 flex gap-1 text-center text-[0.84rem] text-ink2">{months.map((m) => <span key={m.month} className="min-w-0 flex-1 overflow-hidden">{monthName(m.month, 'short')}</span>)}</div>
    </div>
  )
}

/** What each connected account really charged, next to the price that is saved here. */
export function Charged({ d }: { d: Data }) {
  const list = actuals(d)
  if (!list.length) return null
  return (
    <section aria-label="What was really charged" className="space-y-3">
      <h2 className="font-display text-[1.35rem] font-semibold tracking-[-0.015em]">What was really charged</h2>
      <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">{list.map((a) => <AccountCost key={a.connection.id} a={a} />)}</div>
    </section>
  )
}
function AccountCost({ a }: { a: Actual }) {
  useData()
  const { connection: c, service: s, last, currency } = a
  const saved = s?.cost && s.cost.currency === currency && s.cost.interval !== 'once' ? cents(perMonth(s.cost)) : null
  const same = last !== undefined && saved === asPrice(last).amount
  const use = () => s && last && void act((v) => v.patch<Service>(s.id, { cost: asPrice(last) }), 'Price updated')
  const keep = (on: boolean) => void act(async (v) => {
    await v.patch<Connection>(c.id, { updatePrice: on })
    if (on && s && last && !same) await v.patch<Service>(s.id, { cost: asPrice(last) })
  }, 'Saved')
  const shown = last ?? a.months.at(-1)!
  return (
    <article className="flex min-w-0 flex-col rounded-2xl bg-surface p-5 shadow-card">
      <header className="flex items-start gap-3">
        <ProviderIcon id={c.provider} size={38} />
        <div className="min-w-0 flex-1"><h3 className="truncate font-semibold">{c.name}</h3><p className="text-[0.92rem] text-ink2">{last ? `In ${monthName(last.month)}` : 'So far this month'}</p></div>
        <p className="text-right"><span className="block font-display text-[1.7rem] leading-tight font-semibold tracking-[-0.03em]">{money(shown.total, currency, true)}</span>{last && <span className="text-[0.92rem] text-ink2">{money(a.thisMonth, currency, true)} so far this month</span>}</p>
      </header>
      <div className="mt-5"><History a={a} /></div>
      <dl className="mt-4 mb-4 space-y-1">{shown.items.slice(0, 4).map((i) => <div key={i.name} className="flex justify-between gap-4"><dt className="truncate text-ink2">{i.name}</dt><dd className="tabular-nums">{money(i.amount, currency, true)}</dd></div>)}</dl>
      {s && last && (
        <footer className="mt-auto space-y-1 border-t border-line pt-3">
          <div className="flex min-h-9 flex-wrap items-center justify-between gap-2"><span className="text-ink2">{saved === null ? 'No price saved yet' : `You have ${money(saved, currency)} saved`}</span>{same ? <Tag tone="good">Matches</Tag> : <Button small onClick={use}>Use {money(last.total, currency)}</Button>}</div>
          <Toggle label="Update the price every month" checked={!!c.updatePrice} onChange={keep} />
        </footer>
      )}
    </article>
  )
}
