import type { ReactNode } from 'react'
import { balance, type Balance, type Per, type Sides } from '../../shared/costs.ts'
import { leftOf } from '../../shared/stripe.ts'
import type { Data, LiveMonth } from '../../shared/model.ts'
import { dayOf, type EarningAccount, incomeReport, money } from '../../shared/report.ts'
import { plural } from '../../shared/text.ts'
import { monthName } from './actual.tsx'
import { AppIcon, ProviderIcon } from './icons.tsx'
import { Ledger, say } from './ledger.tsx'
import { go } from './store.ts'
import { cx, Tag } from './ui.tsx'

const cents = (n: number) => Math.round(n * 100) / 100
/** "12 pay, 2 late, 1 leaving, 3 trying it". Only what there is. */
export const sayPaying = (x: { paying: number; late: number; ending: number; trials: number }): string =>
  [x.paying && `${x.paying} paying`, x.late && `${x.late} late`, x.ending && `${x.ending} leaving`, x.trials && plural(x.trials, 'trial')].filter(Boolean).join(', ') || 'Nobody pays yet'

/** What came in and what was left of it. The running month is lighter, because it is not complete. */
export function Months({ a }: { a: EarningAccount }) {
  const months = a.months.slice(-12)
  const max = Math.max(...months.map((m) => m.in), 0.01)
  const now = new Date().toISOString().slice(0, 7)
  const label = (m: LiveMonth) => `${monthName(m.month)}${m.month === now ? ' so far' : ''}: ${money(m.in, m.currency)} came in, ${money(leftOf(m), m.currency)} was left`
  return (
    <div className="flex flex-1 flex-col">
      <ol className="flex min-h-28 flex-1 items-stretch gap-1 border-b border-line">{months.map((m, i) => (
        <li key={m.month} tabIndex={0} aria-label={label(m)} className="group relative flex min-w-0 flex-1 flex-col justify-end rounded-t-md hover:bg-ink/4">
          <span className={cx('mx-auto flex w-full max-w-9 flex-col justify-end overflow-hidden rounded-t-[4px]', m.month === now ? 'bg-series/20' : 'bg-series/35')} style={{ height: `${Math.max(0, m.in / max) * 100}%`, minHeight: m.in > 0 ? 2 : 0 }}>
            <span className={m.month === now ? 'bg-series/50' : 'bg-series'} style={{ height: `${m.in > 0 ? Math.min(100, Math.max(0, (leftOf(m) / m.in) * 100)) : 0}%` }} />
          </span>
          <span role="tooltip" className={cx('pointer-events-none absolute bottom-[calc(100%+6px)] z-10 w-max max-w-44 rounded-lg bg-ink px-2.5 py-1 text-[0.87rem] text-surface opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100', i >= months.length / 2 ? 'right-0' : 'left-0')}>{label(m)}</span>
        </li>
      ))}</ol>
      <div aria-hidden className="mt-1.5 flex gap-1 text-center text-[0.84rem] text-ink2">{months.map((m) => <span key={m.month} className="min-w-0 flex-1 overflow-hidden">{monthName(m.month, 'short')}</span>)}</div>
      <p aria-hidden className="mt-2 flex gap-4 text-[0.87rem] text-ink2"><span className="flex items-center gap-1.5"><span className="size-2.5 rounded-[3px] bg-series/35" />Came in</span><span className="flex items-center gap-1.5"><span className="size-2.5 rounded-[3px] bg-series" />Left for you</span></p>
    </div>
  )
}

function Account({ a, wide }: { a: EarningAccount; wide: boolean }) {
  const m = a.last ?? a.thisMonth
  const coins = (n: number) => money(cents(n), a.currency, true)
  const { balance, payout, disputes, oldest } = a.money
  return (
    <article aria-label={a.name} className="flex min-w-0 flex-col rounded-2xl bg-surface p-5 shadow-card">
      <header className="flex items-start gap-3">
        <ProviderIcon id={a.connection.provider} size={38} />
        <div className="min-w-0 flex-1"><h3 className="truncate font-semibold">{a.name}</h3><p className="text-[0.92rem] text-ink2">{a.last ? `Came in during ${monthName(a.last.month)}` : oldest && !m ? 'Many payments, still being read' : 'Came in this month'}</p></div>
        <p className="text-right"><span className="block font-display text-[1.7rem] leading-tight font-semibold tracking-[-0.03em]">{oldest && !m ? '' : coins(m?.in ?? 0)}</span>{a.last && <span className="text-[0.92rem] text-ink2">{coins(a.thisMonth?.in ?? 0)} so far this month</span>}</p>
      </header>
      <div className={cx(wide && 'lg:grid lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:gap-x-10')}>
      {a.months.length > 0 && <div className="mt-5"><Months a={a} /></div>}
      <div>
      {m && (
        <dl className="mt-4 space-y-1">
          {([['Given back', m.refunds], ['Taken back by banks', m.disputes], ['Fees', m.fees], ['Other', m.other]] as const).map(([name, n]) => n !== 0 && <div key={name} className="flex justify-between gap-4"><dt className="text-ink2">{name}</dt><dd className="tabular-nums">{coins(n)}</dd></div>)}
          <div className="flex justify-between gap-4 border-t border-line pt-1 font-semibold"><dt>Left for you</dt><dd className="tabular-nums">{coins(leftOf(m))}</dd></div>
        </dl>
      )}
      <p className="mt-4 text-[0.92rem] text-ink2">
        {oldest && 'Older payments follow, more with each refresh. '}
        {balance.length > 0 && <>{balance.map((b) => money(b.available + b.pending, b.currency, true)).join(' and ')} {balance.length > 1 ? 'are' : 'is'} still there. </>}
        {payout && (payout.failed ? <span className="text-danger">The payout of {money(payout.amount, payout.currency, true)} failed.</span> : <>{money(payout.amount, payout.currency, true)} should reach your bank on {dayOf(payout.at)}.</>)}
      </p>
      {disputes.length > 0 && <p className="mt-2"><Tag tone="bad">{plural(disputes.length, 'dispute')} to answer</Tag></p>}
      </div>
      </div>
    </article>
  )
}

const ROW = 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5 border-t border-line px-5 py-2.5 lg:grid-cols-[minmax(0,19rem)_minmax(0,1fr)_6rem_6rem_6rem]'
/** The same scale for both bars and for every app, so that they can be compared. */
function Row({ icon, name, text, x, max, currency, strong }: { icon?: ReactNode; name: ReactNode; text?: ReactNode; x: Sides; max?: number; currency: string; strong?: boolean }) {
  const bar = (n: number, fill: string) => <span className="block h-2 min-w-[2px] rounded-r-[4px]" style={{ width: `${(n / max!) * 100}%`, background: fill }} />
  return (
    <li className={cx(ROW, 'min-h-14', strong && 'bg-sunken/60 font-semibold')}>
      <span className="flex min-w-0 items-center gap-3">{icon}<span className="min-w-0"><span className="block truncate font-medium">{name}</span>{text && <span className="block text-[0.9rem] text-ink2">{text}</span>}</span></span>
      <span aria-hidden className="space-y-[3px] max-lg:hidden">{max && <>{x.in > 0 && bar(x.in, 'var(--c-series)')}{x.out > 0 && bar(x.out, 'var(--c-series2)')}</>}</span>
      <span className="text-right tabular-nums max-lg:hidden"><span className="sr-only">comes in </span>{say(x.in, currency, true)}</span>
      <span className="text-right tabular-nums max-lg:hidden"><span className="sr-only">goes out </span>{say(x.out, currency, true)}</span>
      <span className={cx('text-right font-medium tabular-nums', x.left < 0 && 'text-danger')}><span className="sr-only">{x.left < 0 ? 'missing ' : 'left '}</span>{say(x.left, currency, true)}</span>
      <span className={cx('col-span-2 text-[0.92rem] font-normal text-ink2 tabular-nums lg:hidden', !!icon && 'pl-[42px]')}>{say(x.in, currency, true)} in, {say(x.out, currency, true)} out</span>
    </li>
  )
}
/** In and out side by side. The rows add up to the numbers at the top of the page. With `max` the ones that leave least are one row together. */
export function InAndOut({ b, currency, per, max: most = Infinity }: { b: Balance; currency: string; per: Per; max?: number }) {
  const apps = b.apps.length > most ? b.apps.slice(0, most - 1) : b.apps
  const more = b.apps.slice(apps.length)
  const sum = (f: (x: Sides) => number) => more.reduce((n, x) => n + f(x), 0)
  const max = Math.max(1, ...b.apps.flatMap((x) => [x.in, x.out]), ...b.loose.map((x) => x.in), b.others.out)
  const row = { max, currency }
  return (
    <section aria-label="In and out, app by app" className="min-w-0 overflow-hidden rounded-2xl bg-surface shadow-card">
      <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 px-5 pt-4 pb-3">
        <h2 className="font-display text-[1.35rem] font-semibold tracking-[-0.015em]">In and out, app by app</h2>
        <p aria-hidden className="flex gap-4 text-ink2 max-lg:hidden"><span className="flex items-center gap-2"><span className="size-2.5 rounded-[3px] bg-series" />Comes in</span><span className="flex items-center gap-2"><span className="size-2.5 rounded-[3px] bg-series2" />Goes out</span></p>
      </header>
      <ul>
        <li aria-hidden className={cx(ROW, 'text-[0.9rem] text-ink2 max-lg:hidden')}><span /><span /><span className="text-right">In</span><span className="text-right">Out</span><span className="text-right">Left</span></li>
        {apps.map((x) => <Row key={x.app.id} {...row} x={x} icon={<AppIcon app={x.app} size={30} />} name={<a href={`#/apps/${x.app.slug}`} className="underline-offset-3 hover:underline">{x.app.name}</a>} text={<>{sayPaying(x.income)}{x.income.more && ', and some by use'}</>} />)}
        {more.length > 0 && <Row currency={currency} x={{ in: sum((x) => x.in), out: sum((x) => x.out), left: sum((x) => x.left) }} icon={<span className="grid size-[30px] shrink-0 place-items-center rounded-[28%] bg-ink/6 text-[0.87rem] text-ink2">+</span>} name={<a href="#/costs" className="underline-offset-3 hover:underline">{more.length} more apps</a>} />}
        {b.loose.map((x) => <Row key={x.row.key} {...row} x={{ in: x.in, out: 0, left: x.in }} icon={<ProviderIcon id={x.row.provider} size={30} />} name={x.row.name} text={<>{sayPaying(x.row.income!)}. <a href="#/accounts" className="underline underline-offset-3">Choose its app</a></>} />)}
        {b.others.out !== 0 && <Row {...row} x={{ in: 0, out: b.others.out, left: -b.others.out }} icon={<span className="size-[30px] shrink-0 rounded-[28%] border border-dashed border-ink3" />} name="Everything else" text={b.others.apps ? `${plural(b.others.apps, 'app')} without income, and what no app uses` : 'What no app uses'} />}
        <Row currency={currency} x={b} strong name={`Total ${per === 'month' ? 'each month' : 'each year'}`} />
      </ul>
      {(b.fees > 0 || b.missing.length > 0) && <div className="space-y-1 border-t border-line px-5 py-3 text-ink2">
        {b.fees > 0 && <p>Less is left than it says here: {say(b.fees, currency, true)} of fees last month are not saved as a cost yet. <button type="button" onClick={() => { const at = document.getElementById('charged'); at ? at.scrollIntoView() : go('costs') }} className="inline-flex min-h-6 items-center underline underline-offset-3">Show what was charged</button></p>}
        {b.missing.length > 0 && <p className="text-warn">Income in {b.missing.join(', ')} is not in the total, because no exchange rate is set. <a href="#/settings" className="underline underline-offset-3">Set rates</a></p>}
      </div>}
    </section>
  )
}

/** What went through each account, month by month. Nothing is shown until one says so. */
export function Income({ d }: { d: Data }) {
  const r = incomeReport(d)
  if (!r) return null
  return (
    <section aria-label="What came in" className="space-y-3">
      <h2 className="font-display text-[1.35rem] font-semibold tracking-[-0.015em]">What came in</h2>
      <div className={cx('grid items-start gap-5', r.accounts.length > 1 && 'lg:grid-cols-2')}>{r.accounts.map((a) => <Account key={a.connection.id} a={a} wide={r.accounts.length === 1} />)}</div>
    </section>
  )
}

/** What an app leaves, in its header. Without income it says only what the app costs. */
export function AppMoney({ d, id, slug, out, currency }: { d: Data; id: string; slug: string; out: number; currency: string }) {
  const x = balance(d)?.apps.find((a) => a.app.id === id)
  // From any tab to the parts of it, which are lower down on a phone.
  return <a href={`#/apps/${slug}/overview`} onClick={() => setTimeout(() => document.getElementById('money')?.scrollIntoView({ block: 'nearest' }), 60)} className="mr-2 rounded-xl px-2 py-1.5 transition-colors hover:bg-ink/5"><Ledger size="small" currency={currency} income={x && { cents: x.in }} out={{ cents: out, title: x ? undefined : 'Costs each month' }} /></a>
}
