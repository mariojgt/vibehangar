import { ArrowDown, ArrowUp, CreditCard } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { budgetState, budgetStates } from '../../../shared/budgets.ts'
import { nextDates } from '../../../shared/calendar.ts'
import { appCents, balance, billed, costs, customers, groupCosts, groupsOf, priceChanges, type Billed, type CostGroup, type Costs, type CostsBy } from '../../../shared/costs.ts'
import { actuals } from '../../../shared/live.ts'
import { CATEGORY_LABEL, type Budget, type Category, type Data } from '../../../shared/model.ts'
import { incomeReport, money } from '../../../shared/report.ts'
import { leftOf } from '../../../shared/stripe.ts'
import { plural } from '../../../shared/text.ts'
import { monthName } from '../actual.tsx'
import { BudgetForm, BudgetRows, BudgetView } from '../budgets.tsx'
import { openDate } from '../calendar.tsx'
import { edit } from '../editor.tsx'
import { MoneyFlowChart } from '../flow.tsx'
import { AppIcon, ProviderIcon } from '../icons.tsx'
import { InAndOut, Months, sayPaying } from '../income.tsx'
import { Ledger, MoneyRows, say } from '../ledger.tsx'
import { showDay } from '../log.tsx'
import { CostIcon, MissingRates, WasteCard, YearChart } from '../pages/money.tsx'
import { go } from '../store.ts'
import { Button, Card, cx, Segmented } from '../ui.tsx'
import { Frame, Nothing, SeeAll, type WidgetProps } from './frame.tsx'

type Row = Parameters<typeof MoneyRows>[0]['rows'][number]
/** The biggest groups as lines. The rest is one line more, so that all of them add up. */
function rowsOf(d: Data, c: Costs, groups: CostGroup[], by: CostsBy, max: number, side?: (g: CostGroup) => ReactNode): Row[] {
  const top = groups.length > max ? groups.slice(0, max - 1) : groups
  const rest = groups.slice(top.length)
  const rows = top.map((g): Row => {
    const a = d.apps.find((x) => x.id === g.key)
    const row = g.items[0]!.row
    const look: Record<CostsBy, [name: string, icon: ReactNode, to: () => void]> = {
      service: [row.name, <CostIcon row={row} size={24} />, () => (row.type === 'domain' ? edit(row.id) : go(`services/${row.id}`))],
      app: [g.name || 'No app', a ? <AppIcon app={a} size={24} /> : <span className="size-6 shrink-0 rounded-md border border-dashed border-ink3" />, () => go(a ? `apps/${a.slug}/services` : 'costs')],
      type: [CATEGORY_LABEL[g.key as Category], <CostIcon row={row} size={24} />, () => go('costs')],
      login: [g.name || 'No login written down', <CostIcon row={row} size={24} />, () => go('costs')],
    }
    const [name, icon, to] = look[by]
    return { key: g.key, cents: g.cents, name, icon, side: side && <span className="text-[0.9rem] text-ink2 @max-md:hidden">{side(g)}</span>, to }
  })
  if (rest.length) rows.push({ key: 'rest', cents: rest.reduce((n, g) => n + g.cents, 0), name: `${rest.length} more`, icon: <span className="grid size-6 shrink-0 place-items-center rounded-md bg-ink/6 text-[0.8rem] text-ink2">+</span>, rest: true, to: () => go('costs') })
  return rows
}
const noRate = (c: Costs) => [...new Set(c.unknown.map((l) => l.cost.currency))]
const NoPrices = ({ flush }: { flush?: boolean }) => <Nothing flush={flush} button="Open services" to="services">Nothing has a price yet. Add what you pay to a service or a domain, and see here what each app costs you.</Nothing>

/** What is paid and for what. The rows and the rest add up to the number on top. */
export function MoneyWidget({ d }: WidgetProps) {
  const [by, setBy] = useState<'service' | 'app'>('service')
  const c = costs(d)
  const b = balance(d)
  const earns = new Map(b?.apps.map((x) => [x.app.id, x.in]))
  const groups = useMemo(() => groupCosts(d, c, by), [d, c, by])
  const next = nextDates(d, { types: ['payment', 'domain'] }).list.find((e) => e.cost?.amount)
  if (!c.rows.length) return <Card title="What you pay" className="flex flex-col"><p className="mb-4 max-w-[52ch] text-ink2">Nothing has a price yet. Add what you pay to a service or a domain, and see here what each app costs you.</p><Button icon={CreditCard} onClick={() => go('services')}>Open services</Button><div className="mt-3"><MissingRates list={noRate(c)} /></div></Card>
  const rows = rowsOf(d, c, groups, by, 7, (g) => {
    if (by === 'app') return earns.has(g.key) ? `${say(earns.get(g.key)!, c.currency)} comes in` : plural(g.items.length, 'item')
    const used = d.apps.filter((x) => g.items[0]!.row.appIds.includes(x.id))
    return used.length === 1 ? used[0]!.name : used.length ? plural(used.length, 'app') : 'No app'
  })
  return (
    <Card title="Money" className="flex flex-col" action={<Segmented label="Put together by" value={by} onChange={setBy} options={[{ value: 'service', label: 'By service' }, { value: 'app', label: 'By app' }]} />}>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-x-8 gap-y-2">
        <Ledger income={b && { cents: b.in }} out={{ cents: c.total }} currency={c.currency} />
        <p className="text-ink2">{say(costs(d, 'year').total, c.currency)} {b ? 'goes out in a year' : 'a year'}{next && <><br />Next: {next.title}, {say(Math.round(next.cost!.amount * 100), next.cost!.currency)} on {showDay(next.date)}</>}</p>
      </div>
      <div className="-mx-2"><MoneyRows rows={rows} currency={c.currency} /></div>
      <MissingRates list={noRate(c)} />
      <div className="mt-3 flex items-center justify-between gap-4 border-t border-line pt-3"><Button look="quiet" small className="-ml-3" onClick={() => go('costs')}>See the full breakdown</Button><p className="tabular-nums"><span className="mr-3 text-ink2">Total</span><strong className="font-semibold">{say(c.total, c.currency, true)}</strong></p></div>
    </Card>
  )
}

const BILLED: Record<Billed, [string, string]> = { month: ['monthly', 'bg-series'], usage: ['by use', 'bg-series2'], year: ['yearly', 'bg-[#00a888]'] }
/** One number. For one app it says what part of everything that is. */
export function TotalWidget({ d, w }: WidgetProps) {
  const c = costs(d)
  const cents = w.app ? appCents(d, w.app) : c.total
  const year = w.app ? appCents(d, w.app, 'year') : costs(d, 'year').total
  const parts = billed(c).filter((x) => x.cents > 0)
  return (
    <Frame d={d} w={w} title="Costs each month" action={<SeeAll to="costs">Open</SeeAll>}>{!c.rows.length ? <NoPrices /> : (
      <>
        <p><span className="font-display text-[2.5rem] leading-none font-semibold tracking-[-0.035em] tabular-nums">{say(cents, c.currency)}</span></p>
        <p className="mt-1.5 text-ink2">{say(year, c.currency)} a year</p>
        <div className="mt-auto pt-3">
          {w.app ? (
            <><span aria-hidden className="block h-2.5 overflow-hidden rounded-[4px] bg-track"><span className="block h-full bg-series" style={{ width: `${c.total > 0 ? Math.min(100, Math.max(0, (cents / c.total) * 100)) : 0}%` }} /></span><p className="mt-2 text-[0.92rem] text-ink2">{c.total > 0 && cents > 0 ? `${Math.round((cents / c.total) * 100) || 'Less than 1'}% of ${say(c.total, c.currency)} for everything` : 'It costs nothing'}</p></>
          ) : (
            <><span aria-hidden className="flex h-2.5 gap-[2px] overflow-hidden rounded-[4px]">{parts.map((x) => <span key={x.by} className={BILLED[x.by][1]} style={{ flex: x.cents }} />)}</span><p className="mt-2 flex flex-wrap gap-x-3.5 text-[0.92rem] whitespace-nowrap text-ink2 tabular-nums">{parts.map((x) => <span key={x.by} className="flex items-center gap-1.5"><span aria-hidden className={cx('size-2.5 rounded-[3px]', BILLED[x.by][1])} />{say(x.cents, c.currency)} {BILLED[x.by][0]}</span>)}</p></>
          )}
        </div>
      </>
    )}</Frame>
  )
}

export const BY: Record<CostsBy, string> = { service: 'service', app: 'app', type: 'type', login: 'login' }
export function CostsWidget({ d, w }: WidgetProps) {
  const c = costs(d)
  const asked = w.by && Object.hasOwn(BY, w.by) ? (w.by as CostsBy) : 'service'
  // The apps of one app would be a single line.
  const by = w.app && asked === 'app' ? 'service' : asked
  const groups = useMemo(() => (w.app && by !== 'app' ? groupsOf(d, c, by, w.app) : groupCosts(d, c, by)), [d, c, by, w.app])
  const total = groups.reduce((n, g) => n + g.cents, 0)
  return (
    <Frame d={d} w={w} title={`Costs by ${BY[by]}`} action={<SeeAll to="costs">Open</SeeAll>}>{!c.rows.length ? <NoPrices /> : !groups.length ? <Nothing button="Open its services" to={`apps/${d.apps.find((a) => a.id === w.app)?.slug}/services`}>Nothing that this app uses has a price yet.</Nothing> : (
      <>
        <div className="-mx-2"><MoneyRows rows={rowsOf(d, c, groups, by, 7)} currency={c.currency} /></div>
        <p className="mt-auto flex items-baseline justify-between gap-4 border-t border-line pt-2.5 tabular-nums"><span className="text-ink2">Each month</span><strong className="font-semibold">{say(total, c.currency, true)}</strong></p>
      </>
    )}</Frame>
  )
}

/** One budget, or all of them when none was chosen. */
export function BudgetWidget({ d, w, setUp }: WidgetProps) {
  const [form, setForm] = useState<{ budget?: Budget } | null>(null)
  const cur = d.settings.currency
  const chosen = d.settings.budgets?.find((b) => b.id === w.budget)
  const one = chosen && budgetState(d, chosen)
  const all = w.budget ? [] : budgetStates(d).sort((a, b) => (b.planned + b.extra) / b.limit - (a.planned + a.extra) / a.limit)
  const single = one ?? (all.length === 1 ? all[0] : undefined)
  return (
    <Frame d={d} w={w} title={all.length > 1 ? 'Budgets' : 'Budget'} flush action={single ? <Button look="quiet" small onClick={() => setForm({ budget: single.budget })}>Change</Button> : all.length > 1 && <SeeAll to="costs" />}>
      {single ? <div className="flex flex-1 flex-col justify-center px-5 pb-3"><BudgetView s={single} currency={cur} /></div>
        : all.length ? <BudgetRows list={all.slice(0, 2)} currency={cur} onOpen={(budget) => setForm({ budget })} />
          : w.budget ? <Nothing flush button="Choose another one" to={setUp}>This budget was deleted, or what it was for is gone.</Nothing>
            : <Nothing flush button="Set a budget" to={() => setForm({})}>How much do you want to pay in a month at most? You see here how close you are.</Nothing>}
      {form && <BudgetForm d={d} budget={form.budget} onClose={() => setForm(null)} />}
    </Frame>
  )
}

export function PaymentsWidget({ d, w }: WidgetProps) {
  const { list, soon } = useMemo(() => nextDates(d, { types: ['payment', 'domain'], app: w.app }), [d, w.app])
  const paid = list.filter((e) => e.cost?.amount)
  return (
    <Frame d={d} w={w} title="Next payments" flush>{paid.length ? (
      <>
        <p className="px-5 pb-2 text-ink2"><strong className="font-semibold text-ink tabular-nums">{money(Math.round(soon * 100) / 100, d.settings.currency)}</strong> in the next 30 days</p>
        <ul>{paid.slice(0, 7).map((e) => (
          <li key={e.id} className="border-t border-line"><button type="button" onClick={() => openDate(e)} className="grid min-h-11 w-full grid-cols-[3.6rem_minmax(0,1fr)_auto] items-center gap-3 px-5 py-1 text-left transition-colors hover:bg-ink/4"><span className="text-ink2">{showDay(e.date)}</span><span className="truncate font-medium">{e.title}</span><span className="tabular-nums">{money(e.cost!.amount, e.cost!.currency, true)}</span></button></li>
        ))}</ul>
      </>
    ) : <Nothing flush button="Open services" to="services">No date is saved for a payment. Add a renewal date to a service, and it shows up here.</Nothing>}</Frame>
  )
}

export const YearWidget = ({ d, w }: WidgetProps) => <Frame d={d} w={w} title="The next 12 months">{costs(d).rows.length ? <YearChart d={d} /> : <NoPrices />}</Frame>

/** What the accounts charged, compared with the month before. */
export function PricesWidget({ d, w }: WidgetProps) {
  const list = useMemo(() => priceChanges(d), [d])
  const told = d.live.some((l) => l.costs.length)
  return (
    <Frame d={d} w={w} title="Price changes" flush action={told && <SeeAll to="costs">Open</SeeAll>}>{list.length ? (
      <ul>{list.slice(0, 3).map((x) => {
        const by = x.last - x.before
        const Icon = by > 0 ? ArrowUp : ArrowDown
        return (
          <li key={x.id} className="grid min-h-11 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 px-5 py-0.5" title={`${money(x.before, x.currency, true)} the month before, ${money(x.last, x.currency, true)} in ${monthName(x.month)}`}>
            <ProviderIcon id={x.provider} size={26} />
            <span className="min-w-0 leading-snug"><span className="block truncate font-medium">{x.name}</span>{x.why && <span className="block truncate text-[0.87rem] text-ink2">{x.why.name}</span>}</span>
            <span className={cx('flex items-center gap-1 font-medium tabular-nums', by > 0 ? 'text-warn' : 'text-good')}><Icon aria-hidden size={15} strokeWidth={2.4} />{money(Math.abs(Math.round(by * 100) / 100), x.currency, true)}<span className="sr-only">{by > 0 ? 'more' : 'less'} than the month before</span></span>
          </li>
        )
      })}</ul>
    ) : told ? <Nothing flush>{actuals(d).some((a) => a.last) ? 'Every account charged as much as the month before.' : 'This needs two months to compare. The accounts have told about one so far.'}</Nothing> : <Nothing flush button="Connect an account" to="accounts">GitHub, Vercel, AWS and some others say what they charged. Connect one to see here when it gets more.</Nothing>}</Frame>
  )
}

export const SaveWidget = ({ d }: WidgetProps) => <WasteCard d={d} currency={d.settings.currency} />
export const FlowWidget = ({ d, w }: WidgetProps) => (costs(d).rows.some((l) => l.cents > 0) ? <MoneyFlowChart d={d} /> : <Frame d={d} w={w} title="Where the money goes"><NoPrices /></Frame>)

// ------------------------------------------------------------------ income

const NoIncome = ({ flush }: { flush?: boolean }) => <Nothing flush={flush} button="Connect an account" to="accounts">Connect Stripe with a key that may only read, and see what your apps earn.</Nothing>

/** For one app or for everything. Three numbers that add up, so that nobody has to believe the last one. */
export function ProfitWidget({ d, w }: WidgetProps) {
  const b = balance(d)
  const x = w.app ? b?.apps.find((a) => a.app.id === w.app) : b
  const cur = d.settings.currency
  const row = (name: string, cents: number) => <div className="flex items-baseline justify-between gap-4"><dt className="text-ink2">{name}</dt><dd className="font-medium tabular-nums">{say(cents, cur, true)}</dd></div>
  return (
    <Frame d={d} w={w} title="In, out and left" action={x && <SeeAll to="costs">Open</SeeAll>}>{!x ? b ? <Nothing button="Open accounts" to="accounts">This app has no income here. Choose which products belong to it on the page of the account.</Nothing> : <NoIncome /> : w.size === 'small' ? (
      <dl className="flex flex-1 flex-col gap-0.5">
        {row('Comes in', x.in)}{row('Goes out', x.out)}
        <div className="mt-auto flex items-baseline justify-between gap-4 border-t border-line pt-1.5"><dt className="font-medium">{x.left < 0 ? 'Missing' : 'Left'}</dt><dd className={cx('font-display text-[1.7rem] leading-tight font-semibold tracking-[-0.03em] tabular-nums', x.left < 0 ? 'text-danger' : 'text-good')}>{say(x.left, cur)}</dd></div>
      </dl>
    ) : <div className="flex flex-1 flex-col justify-center"><Ledger income={{ cents: x.in, text: sayPaying(customers(d, w.app)!) }} out={{ cents: x.out }} currency={cur} /></div>}</Frame>
  )
}

export function EarnsWidget({ d, w }: WidgetProps) {
  const b = balance(d)
  return b ? <InAndOut b={b} currency={d.settings.currency} per="month" max={w.size === 'large' ? 6 : 5} /> : <Frame d={d} w={w} title="What each app leaves"><NoIncome /></Frame>
}

export function MonthsWidget({ d, w }: WidgetProps) {
  const list = incomeReport(d)?.accounts.filter((a) => a.months.length) ?? []
  const a = list[0]
  const m = a?.last ?? a?.thisMonth
  return (
    <Frame d={d} w={w} title="What came in" action={a && <SeeAll to="costs">Open</SeeAll>}>{!a || !m ? <NoIncome /> : (
      <>
        <p><span className="font-display text-[1.9rem] leading-tight font-semibold tracking-[-0.03em] tabular-nums">{money(Math.round(m.in * 100) / 100, a.currency)}</span><span className="ml-2 text-ink2">in {monthName(m.month)}{a.last ? '' : ' so far'}</span></p>
        <p className="mb-4 text-ink2">{money(Math.round(leftOf(m) * 100) / 100, a.currency)} was left after fees and refunds{list.length > 1 && `, and ${plural(list.length - 1, 'more account')}`}</p>
        <Months a={a} />
      </>
    )}</Frame>
  )
}

export function LateWidget({ d, w }: WidgetProps) {
  const x = customers(d, w.app)
  const facts = x && ([['late', x.late, 'text-warn'], ['leaving', x.ending, 'text-ink'], ['trying it', x.trials, 'text-ink']] as const)
  return (
    <Frame d={d} w={w} title="Customers" action={x && <SeeAll to="costs">Open</SeeAll>}>{!x ? <NoIncome /> : (
      <>
        <p><span className="font-display text-[2.5rem] leading-none font-semibold tracking-[-0.035em] tabular-nums">{x.paying}</span><span className="ml-2 text-ink2">{x.paying === 1 ? 'pays' : 'pay'} by subscription</span></p>
        <dl className="mt-auto flex gap-x-7 pt-3">{facts!.map(([name, n, tone]) => <div key={name} className="flex flex-col-reverse"><dt className="text-[0.92rem] text-ink2">{name}</dt><dd className={cx('text-[1.25rem] leading-tight font-semibold tabular-nums', n ? tone : 'text-ink3')}>{n}</dd></div>)}</dl>
      </>
    )}</Frame>
  )
}
