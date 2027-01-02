import type { ReactNode } from 'react'
import { money } from '../../shared/report.ts'
import { cx } from './ui.tsx'

/** Amounts are in cents, as shared/costs.ts counts them, so that what is left is exactly the difference. */
export const say = (cents: number, currency: string, exact = false): string => money(cents / 100, currency, exact)

export interface Side { cents: number; title?: string; text?: ReactNode }
/** What goes out. With `income`, what comes in stands before it and what is left after it. Nobody is told about income they have not connected. */
export function Ledger({ out, income, currency, size = 'big' }: { out: Side; income?: Side; currency: string; size?: 'big' | 'small' }) {
  const left = income && income.cents - out.cents
  const list = [
    ...(income ? [{ key: 'in', name: income.title ?? 'Comes in', cents: income.cents, text: income.text, tone: '' }] : []),
    { key: 'out', name: out.title ?? (income ? 'Goes out' : 'You pay each month'), cents: out.cents, text: out.text, tone: '' },
    ...(left !== undefined ? [{ key: 'left', name: left < 0 ? 'Missing' : 'Left', cents: left, text: size === 'big' && left > 0 ? `${Math.floor((left / income!.cents) * 100)}% of what comes in` : undefined, tone: left < 0 ? 'text-danger' : 'text-good' }] : []),
  ]
  const big = size === 'big' ? (income ? 'text-[clamp(1.7rem,3.4vw,2.6rem)]' : 'text-[clamp(2.6rem,5vw,3.9rem)]') : income ? 'text-[1.35rem]' : 'text-[1.5rem]'
  // On a phone three big numbers stand below each other like a sum.
  const sums = size === 'big' && !!income
  return (
    <dl className={cx('flex flex-wrap items-start', size === 'big' ? 'gap-x-10 gap-y-4' : 'gap-x-6 gap-y-2')}>{list.map((x) => (
      <div key={x.key} className={cx('min-w-0', sums && 'max-sm:grid max-sm:w-full max-sm:grid-cols-[1fr_auto] max-sm:items-center max-sm:gap-x-4', sums && x.key === 'left' && 'max-sm:border-t max-sm:border-line max-sm:pt-4')}>
        <dt className="text-ink2">{x.name}</dt>
        <dd className={cx('font-display leading-[1.05] font-semibold tracking-[-0.035em] tabular-nums', big, x.tone, sums && 'max-sm:col-start-2 max-sm:row-span-2 max-sm:row-start-1')}>{say(x.cents, currency)}</dd>
        {x.text && <dd className={cx('mt-1.5 text-[0.95rem] text-ink2', sums && 'max-sm:mt-0')}>{x.text}</dd>}
      </div>
    ))}</dl>
  )
}

/** One measure, one hue: bars from the same line, with the amount where all amounts stand. Less than nothing, such as a credit, has no bar. */
export function MoneyRows({ rows, currency }: { rows: { key: string; name: string; cents: number; icon?: ReactNode; side?: ReactNode; to?: () => void; /** Many things put together, which would dwarf the bars of single ones. */ rest?: boolean }[]; currency: string }) {
  const max = Math.max(1, ...rows.map((r) => (r.rest ? 0 : r.cents)))
  return (
    <ul className="@container">{rows.map((r) => (
      <li key={r.key}><button type="button" disabled={!r.to} onClick={r.to} className="grid min-h-10 w-full grid-cols-[minmax(0,1fr)_auto] content-center items-center gap-x-4 rounded-lg px-2 text-left transition-colors enabled:hover:bg-ink/4 disabled:cursor-default @md:grid-cols-[minmax(0,11rem)_minmax(0,1fr)_auto]">
        <span className="flex min-w-0 items-center gap-2.5">{r.icon}<span className="truncate" title={r.name}>{r.name}</span></span>
        <span aria-hidden className="@max-md:order-last @max-md:col-span-2 @max-md:pl-[34px]">{!r.rest && r.cents > 0 && <span className="block h-1 min-w-[3px] rounded-r-[4px] bg-series @md:h-3.5" style={{ width: `${(Math.max(0, r.cents) / max) * 100}%` }} />}</span>
        <span className="flex items-center justify-end gap-3">{r.side}<span className="min-w-16 text-right tabular-nums">{say(r.cents, currency, true)}</span></span>
      </button></li>
    ))}</ul>
  )
}
