import { leftOf } from '../../shared/stripe.ts'
import type { Data, LiveMonth } from '../../shared/model.ts'
import { type AppIncome, dayOf, type EarningAccount, incomeReport, money } from '../../shared/report.ts'
import { monthName } from './actual.tsx'
import { AppIcon, ProviderIcon } from './icons.tsx'
import { Card, cx, Tag } from './ui.tsx'

const cents = (n: number) => Math.round(n * 100) / 100
const count = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`
/** "12 pay, 2 late, 1 leaving, 3 trying it". Only what there is. */
export const sayPaying = (x: { paying: number; late: number; ending: number; trials: number }): string =>
  [x.paying && `${x.paying} paying`, x.late && `${x.late} late`, x.ending && `${x.ending} leaving`, x.trials && count(x.trials, 'trial')].filter(Boolean).join(', ') || 'Nobody pays yet'

/** What came in and what was left of it. The running month is lighter, because it is not complete. */
function Months({ a }: { a: EarningAccount }) {
  const months = a.months.slice(-12)
  const max = Math.max(...months.map((m) => m.in), 0.01)
  const now = new Date().toISOString().slice(0, 7)
  const label = (m: LiveMonth) => `${monthName(m.month)}${m.month === now ? ' so far' : ''}: ${money(m.in, m.currency)} came in, ${money(leftOf(m), m.currency)} was left`
  return (
    <div>
      <ol className="flex h-28 items-stretch gap-1 border-b border-line">{months.map((m, i) => (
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

function Account({ a }: { a: EarningAccount }) {
  const m = a.last ?? a.thisMonth
  const say = (n: number) => money(cents(n), a.currency, true)
  const { balance, payout, disputes, oldest } = a.money
  return (
    <article aria-label={a.name} className="flex min-w-0 flex-col rounded-2xl bg-surface p-5 shadow-card">
      <header className="flex items-start gap-3">
        <ProviderIcon id={a.connection.provider} size={38} />
        <div className="min-w-0 flex-1"><h3 className="truncate font-semibold">{a.name}</h3><p className="text-[0.92rem] text-ink2">{a.last ? `Came in during ${monthName(a.last.month)}` : oldest && !m ? 'Many payments, still being read' : 'Came in this month'}</p></div>
        <p className="text-right"><span className="block font-display text-[1.7rem] leading-tight font-semibold tracking-[-0.03em]">{oldest && !m ? '' : say(m?.in ?? 0)}</span>{a.last && <span className="text-[0.92rem] text-ink2">{say(a.thisMonth?.in ?? 0)} so far this month</span>}</p>
      </header>
      {a.months.length > 0 && <div className="mt-5"><Months a={a} /></div>}
      {m && (
        <dl className="mt-4 space-y-1">
          {([['Given back', m.refunds], ['Taken back by banks', m.disputes], ['Fees', m.fees], ['Other', m.other]] as const).map(([name, n]) => n !== 0 && <div key={name} className="flex justify-between gap-4"><dt className="text-ink2">{name}</dt><dd className="tabular-nums">{say(n)}</dd></div>)}
          <div className="flex justify-between gap-4 border-t border-line pt-1 font-semibold"><dt>Left for you</dt><dd className="tabular-nums">{say(leftOf(m))}</dd></div>
        </dl>
      )}
      <p className="mt-4 text-[0.92rem] text-ink2">
        {oldest && 'Older payments follow, more with each refresh. '}
        {balance.length > 0 && <>{balance.map((b) => money(b.available + b.pending, b.currency, true)).join(' and ')} {balance.length > 1 ? 'are' : 'is'} still there. </>}
        {payout && (payout.failed ? <span className="text-danger">The payout of {money(payout.amount, payout.currency, true)} failed.</span> : <>{money(payout.amount, payout.currency, true)} should reach your bank on {dayOf(payout.at)}.</>)}
      </p>
      {disputes.length > 0 && <p className="mt-2"><Tag tone="bad">{count(disputes.length, 'dispute')} to answer</Tag></p>}
    </article>
  )
}

/** What comes in, by account and by app. Nothing is shown until an account says so. */
export function Income({ d }: { d: Data }) {
  const r = incomeReport(d)
  if (!r) return null
  const say = (n: number) => money(cents(n), d.settings.currency, true)
  const apps = r.apps.filter((x) => x.income.rows.length)
  return (
    <section aria-label="What comes in" className="space-y-3">
      <h2 className="font-display text-[1.35rem] font-semibold tracking-[-0.015em]">What comes in</h2>
      <div className="grid items-start gap-5 lg:grid-cols-2">
        {r.accounts.map((a) => <Account key={a.connection.id} a={a} />)}
        <Card title="Subscriptions" action={<span className="pr-2 font-display text-[1.25rem] font-semibold tracking-[-0.02em] tabular-nums">{say(r.monthly)} <span className="font-sans text-[0.92rem] font-normal tracking-normal text-ink2">a month</span></span>}>
          {apps.length + r.loose.length === 0 ? <p className="text-ink2">Nobody has a subscription yet.</p> : (
            <ul className="divide-y divide-line">
              {apps.map(({ app, income }) => (
                <li key={app.id} className="flex items-center gap-3 py-2.5">
                  <AppIcon app={app} size={30} />
                  <div className="min-w-0 flex-1"><a href={`#/apps/${app.slug}`} className="font-medium hover:underline">{app.name}</a><p className="text-[0.92rem] text-ink2">{sayPaying(income)}{income.more && ', and some by use'}</p></div>
                  <span className="tabular-nums">{say(income.monthly)}</span>
                </li>
              ))}
              {r.loose.map((p) => (
                <li key={p.key} className="flex items-center gap-3 py-2.5">
                  <ProviderIcon id={p.provider} size={30} />
                  <div className="min-w-0 flex-1"><p className="truncate font-medium">{p.name}</p><p className="text-[0.92rem] text-ink2">{sayPaying(p.income!)}. <a href="#/accounts" className="underline underline-offset-3">Choose its app</a></p></div>
                  <span className="tabular-nums">{p.income!.monthly.map((m) => money(m.amount, m.currency, true)).join(' + ') || say(0)}</span>
                </li>
              ))}
            </ul>
          )}
          {r.missing.length > 0 && <p className="mt-3 text-[0.92rem] text-warn">Income in {r.missing.join(', ')} is not in the total, because no exchange rate is set. <a href="#/settings" className="underline underline-offset-3">Set rates</a></p>}
        </Card>
      </div>
    </section>
  )
}

/** One line on the page of an app, next to what it costs. */
export const Earns = ({ x, currency }: { x: AppIncome; currency: string }) => (
  <a href="#/costs" title={`Subscriptions, each month: ${sayPaying(x)}`} className="mr-2 rounded-lg px-1 py-2 text-right leading-tight underline-offset-3 hover:underline"><span className="font-display text-[1.5rem] font-semibold tracking-[-0.02em] text-good tabular-nums">{money(cents(x.monthly), currency)}</span><span className="text-ink2"> comes in</span></a>
)
