import { ChevronRight, Globe, PiggyBank, TriangleAlert } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { balance, billed, chargedMonth, costs, groupCosts, waste, type Billed, type CostGroup, type CostRow, type Costs, type CostsBy, type Per, type Waste } from '../../../shared/costs.ts'
import { CATEGORY_LABEL, type Category, type Cost, type Data } from '../../../shared/model.ts'
import { actuals } from '../../../shared/live.ts'
import { datesBetween, dayOf, money, since, yearAhead } from '../../../shared/report.ts'
import { plural } from '../../../shared/text.ts'
import { Charged, monthName as longMonth } from '../actual.tsx'
import { Budgets } from '../budgets.tsx'
import { create, edit } from '../editor.tsx'
import { FirstSteps } from '../first.tsx'
import { MoneyFlowChart } from '../flow.tsx'
import { AppIcon, ProviderIcon } from '../icons.tsx'
import { InAndOut, Income, sayPaying } from '../income.tsx'
import { Ledger, say } from '../ledger.tsx'
import { ConnectPrompt } from '../live.tsx'
import { addDays, showDay } from '../log.tsx'
import { go, useData } from '../store.ts'
import { Button, Card, cx, Empty, Page, Segmented } from '../ui.tsx'

const cents = (n: number) => Math.round(n * 100) / 100

const monthName = (m: string, month: 'short' | 'long') => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en', { month, timeZone: 'UTC', ...(month === 'long' && { year: 'numeric' }) })

/** What each of the next 12 months will charge. Months with a yearly renewal carry their total as a label, and the one that is picked is taken apart below. */
export function YearChart({ d }: { d: Data }) {
  const { months, undated } = useMemo(() => yearAhead(d), [d])
  const [picked, setPicked] = useState(0)
  const cur = d.settings.currency
  const month = months[picked]!
  const every = costs(d).rows.filter((l) => l.cost.interval !== 'year')
  // A credit has no height, and must not make the other bars taller than the chart.
  const max = Math.max(...months.flatMap((m) => [m.total, m.recurring, m.total - m.recurring]), 0.01)
  const pct = (n: number) => `${Math.max(0, n / max) * 100}%`
  return (
    <div className="pt-1">
      <ul className="flex flex-wrap gap-x-5 gap-y-1 text-[0.92rem] text-ink2">
        <li className="flex items-center gap-2"><span className="size-2.5 rounded-[3px] bg-series" />Every month, {money(cents(months[0]!.recurring), cur)}</li>
        <li className="flex items-center gap-2"><span className="size-2.5 rounded-[3px] bg-series2" />Yearly renewals</li>
      </ul>
      <div className="max-sm:-mx-1 max-sm:overflow-x-auto max-sm:px-1"><div className="max-sm:min-w-[294px]">
      <ol className="mt-12 flex h-[170px] border-b border-line sm:gap-2">
        {months.map((m, i) => (
          <li key={m.month} aria-label={`${monthName(m.month, 'long')}: ${money(cents(m.total), cur)}${m.renewals.length ? `, including ${m.renewals.map((r) => `${r.name} ${money(cents(r.amount), cur)}`).join(', ')}` : ''}`} className="group relative min-w-0 flex-1">
            <button type="button" aria-pressed={picked === i} onClick={() => setPicked(i)} className={cx('flex h-full w-full flex-col justify-end rounded-t-lg transition-colors max-sm:px-0.5', picked === i ? 'bg-ink/6' : 'hover:bg-ink/4')}>
              <span className="sr-only">What {monthName(m.month, 'long')} is made of</span>
            {m.renewals.length > 0 && <span aria-hidden className="mb-1 flex justify-center text-[0.82rem] font-medium whitespace-nowrap tabular-nums">{money(Math.round(m.total), cur)}</span>}
            {m.renewals.length > 0 && <span className="mx-auto mb-0.5 w-full max-w-14 shrink-0 rounded-t-[4px] bg-series2" style={{ height: `max(2px, calc(${pct(m.total - m.recurring)} - 2px))` }} />}
            {m.recurring > 0 && <span className={cx('mx-auto w-full max-w-14 shrink-0 bg-series', !m.renewals.length && 'rounded-t-[4px]')} style={{ height: pct(m.recurring) }} />}
            </button>
            <span role="tooltip" className={cx('pointer-events-none absolute bottom-[calc(100%+1.6rem)] z-10 w-max max-sm:hidden max-w-[260px] rounded-xl bg-ink px-3 py-2 text-[0.87rem] text-surface opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100', i < 3 ? 'left-0' : i > 8 ? 'right-0' : 'left-1/2 -translate-x-1/2')}>
              <span className="flex justify-between gap-5 font-semibold"><span>{monthName(m.month, 'long')}</span><span className="tabular-nums">{money(cents(m.total), cur)}</span></span>
              {m.renewals.map((r) => <span key={r.id} className="flex justify-between gap-5"><span className="truncate">{r.name}</span><span className="tabular-nums">{money(cents(r.amount), cur)}</span></span>)}
            </span>
          </li>
        ))}
      </ol>
      <div aria-hidden className="mt-2 flex text-center text-[0.84rem] text-ink3 sm:gap-2">{months.map((m, i) => <span key={m.month} className={cx('min-w-0 flex-1', picked === i && 'font-semibold text-ink')}><span className="sm:hidden">{monthName(m.month, 'short').slice(0, 1)}</span><span className="max-sm:hidden">{monthName(m.month, 'short')}</span></span>)}</div>
      </div></div>
      <dl className="mt-4 rounded-xl bg-sunken px-4 py-3">
        <div className="flex justify-between gap-4 pb-1.5 font-semibold"><dt>{monthName(month.month, 'long')}</dt><dd className="tabular-nums">{money(month.total, cur, true)}</dd></div>
        {every.length > 0 && <div className="flex justify-between gap-4 py-0.5"><dt className="min-w-0 truncate text-ink2">Every month: {every.slice(0, 3).map((l) => l.name).join(', ')}{every.length > 3 && ` and ${every.length - 3} more`}</dt><dd className="tabular-nums">{money(month.recurring, cur, true)}</dd></div>}
        {month.renewals.map((r) => <div key={r.id} className="flex justify-between gap-4 py-0.5"><dt className="min-w-0 truncate text-ink2">{r.name}, paid once a year</dt><dd className="tabular-nums">{money(r.amount, cur, true)}</dd></div>)}
      </dl>
      {undated.length > 0 && <p className="mt-3 text-[0.92rem] text-ink2">Not shown, because no renewal date is saved: {undated.join(', ')}.</p>}
    </div>
  )
}

export const MissingRates = ({ list }: { list: string[] }) => list.length > 0 && (
  <p className="flex flex-wrap items-center gap-x-2 text-warn"><TriangleAlert size={16} />Costs in {list.join(', ')} are not in the total because no exchange rate is set.<a href="#/settings" className="underline underline-offset-3">Set rates</a></p>
)

// ------------------------------------------------------------------ what it is made of

/** As somebody would say it: `$20 a month`, `about $18 a month`. */
export const sayPrice = (c: Cost): string => `${c.interval === 'usage' ? 'about ' : ''}${money(c.amount, c.currency)}${{ month: ' a month', usage: ' a month', year: ' a year', once: ' once' }[c.interval]}`

export const CostIcon = ({ row, size = 28 }: { row: { type: string; provider: string }; size?: number }) =>
  row.type === 'domain' ? <span className="grid shrink-0 place-items-center rounded-[28%] bg-soft text-accent-ink" style={{ width: size, height: size }}><Globe size={size * 0.56} /></span> : <ProviderIcon id={row.provider} size={size} />
const openRow = (row: CostRow) => (row.type === 'domain' ? edit(row.id) : go(`services/${row.id}`))

/** Which part of a shared price an app pays, and why that much. */
const shareText = (row: CostRow, id: string | null, currency: string): string => {
  const n = row.parts.length
  if (n < 2) return id ? 'Only for this app' : 'No app uses it'
  return `${row.measured ? 'By real usage' : `1 of ${n} apps`}, ${say(row.cents, currency)} in all`
}

function ServiceParts({ d, row, c }: { d: Data; row: CostRow; c: Costs }) {
  const s = d.services.find((x) => x.id === row.id)
  const domain = d.domains.find((x) => x.id === row.id)
  const today = dayOf(Date.now())
  const next = datesBetween(d, today, addDays(today, 366)).find((e) => e.id === row.id && e.cost)
  const last = actuals(d).find((a) => a.service?.id === row.id)?.last
  const facts: [string, ReactNode][] = [
    ['Plan', s?.plan], ['Price', sayPrice(row.cost)],
    [c.per === 'month' ? 'In a year' : 'In a month', say(costs(d, c.per === 'month' ? 'year' : 'month').rows.find((x) => x.id === row.id)?.cents ?? 0, c.currency)],
    [domain ? 'Runs out' : 'Next payment', next ? showDay(next.date, { month: 'long', day: 'numeric', year: 'numeric' }) : 'No date saved'],
    ['Login', s?.account ?? domain?.account], ['Really charged', last && `${money(last.total, last.currency)} in ${longMonth(last.month)}`],
  ]
  const max = Math.max(1, ...row.parts.map((p) => p.cents))
  return (
    <div className="grid gap-x-10 gap-y-5 lg:grid-cols-[minmax(0,4fr)_minmax(0,6fr)]">
      <div>
        <dl className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-x-3 gap-y-1">{facts.map(([k, v]) => v && <div key={k} className="contents"><dt className="text-ink2">{k}</dt><dd className="[overflow-wrap:anywhere]">{v}</dd></div>)}</dl>
        <div className="mt-3 flex flex-wrap gap-2">{!domain && <Button small onClick={() => go(`services/${row.id}`)}>Open {row.name}</Button>}<Button small onClick={() => edit(row.id)}>Change the price</Button></div>
      </div>
      <div>
        <p className="mb-1 text-ink2">{row.parts.some((p) => p.id) ? (row.parts.length === 1 ? 'Only one app uses it' : `Shared by ${plural(row.parts.length, 'app')}, ${row.measured ? 'by what each one really used' : 'in equal parts'}`) : 'No app uses it. Link it to one, or cancel it.'}</p>
        <ul>{row.parts.map((p) => {
          const a = d.apps.find((x) => x.id === p.id)
          return (
            <li key={p.id ?? ''} className="grid min-h-9 grid-cols-[minmax(0,1fr)_5rem] items-center gap-x-3 sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)_5rem]">
              {a ? <a href={`#/apps/${a.slug}/services`} className="flex min-h-8 min-w-0 items-center gap-2.5 underline-offset-3 hover:underline"><AppIcon app={a} size={22} /><span className="truncate">{a.name}</span></a> : <span className="text-ink2">No app</span>}
              <span aria-hidden className="max-sm:hidden">{p.cents > 0 && <span className="block h-2.5 min-w-[3px] rounded-r-[4px] bg-series" style={{ width: `${(p.cents / max) * 100}%` }} />}</span>
              <span className="text-right tabular-nums">{say(p.cents, c.currency, true)}</span>
            </li>
          )
        })}</ul>
      </div>
    </div>
  )
}

const BY: { value: CostsBy; label: string }[] = [{ value: 'service', label: 'Service' }, { value: 'app', label: 'App' }, { value: 'type', label: 'Type' }, { value: 'login', label: 'Login' }]
const MANY = 15
/** What was chosen stays while the page is left and opened again. */
let chosen: { by: CostsBy; per: Per } = { by: 'service', per: 'month' }

/** The total in its parts, and each part in what it is made of. The rows always add up to the total below them. */
function Explorer({ d, c }: { d: Data; c: Costs }) {
  const [by, setBy] = useState(chosen.by)
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const [all, setAll] = useState(false)
  const groups = useMemo(() => groupCosts(d, c, by), [d, c, by])
  const shown = all || groups.length <= MANY + 1 ? groups : groups.slice(0, MANY)
  const rest = groups.slice(shown.length)
  const max = Math.max(1, ...groups.map((g) => g.cents))
  const choose = (v: CostsBy) => ((chosen = { ...chosen, by: v }), setBy(v), setOpen(new Set()), setAll(false))
  const flip = (key: string) => setOpen((o) => { const n = new Set(o); return n.delete(key) ? n : n.add(key) })
  const app = (id: string) => d.apps.find((a) => a.id === id)
  const look = (g: CostGroup): { name: string; icon: ReactNode; text: string } => {
    const row = g.items[0]!.row
    const a = app(g.key)
    const items = plural(g.items.length, 'item')
    if (by === 'service') return { name: row.name, icon: <CostIcon row={row} />, text: `${sayPrice(row.cost)}, ${row.parts.length > 1 ? `${row.parts.length} apps` : (app(row.parts[0]?.id ?? '')?.name ?? 'no app')}` }
    if (by === 'app') return { name: g.name || 'No app', icon: a ? <AppIcon app={a} size={28} /> : <span className="size-7 shrink-0 rounded-lg border border-dashed border-ink3" />, text: items }
    return { name: by === 'type' ? CATEGORY_LABEL[g.key as Category] : g.name || 'No login written down', icon: <span className="flex shrink-0 gap-0.5">{g.items.slice(0, 3).map((x) => <CostIcon key={x.row.id} row={x.row} size={22} />)}</span>, text: items }
  }
  return (
    <section aria-label="What you pay for" className="min-w-0 overflow-hidden rounded-2xl bg-surface shadow-card">
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 pt-3 pb-3">
        <h2 className="font-display text-[1.35rem] font-semibold tracking-[-0.015em]">What you pay for</h2>
        <div className="flex flex-wrap items-center gap-2"><Button look="quiet" small onClick={() => setOpen(open.size ? new Set() : new Set(shown.map((g) => g.key)))}>{open.size ? 'Close all' : 'Open all'}</Button><Segmented label="Put together by" value={by} onChange={choose} options={BY} /></div>
      </header>
      <ul>{shown.map((g) => {
        const { name, icon, text } = look(g)
        const on = open.has(g.key)
        const id = `part-${by}-${g.key}`
        return (
          <li key={g.key} className="border-t border-line">
            <button type="button" aria-expanded={on} aria-controls={on ? id : undefined} onClick={() => flip(g.key)} className="grid min-h-14 w-full grid-cols-[1rem_minmax(0,1fr)_auto] items-center gap-x-3 px-4 py-2 text-left transition-colors hover:bg-ink/3 sm:px-5 lg:grid-cols-[1rem_minmax(0,19rem)_minmax(0,1fr)_3.2rem_6rem] lg:gap-x-4">
              <ChevronRight aria-hidden size={17} className={cx('text-ink3 transition-transform', on && 'rotate-90')} />
              <span className="flex min-w-0 items-center gap-3">{icon}<span className="min-w-0"><span className="block truncate font-medium">{name}</span><span className="block truncate text-[0.9rem] text-ink2">{text}</span></span></span>
              <span aria-hidden className="max-lg:hidden">{g.cents > 0 && <span className="block h-4 min-w-[3px] rounded-r-[4px] bg-series" style={{ width: `${(g.cents / max) * 100}%` }} />}</span>
              <span className="text-right text-ink2 tabular-nums max-lg:hidden">{g.cents < 0 ? 'Credit' : c.total > 0 && <>{Math.round((g.cents / c.total) * 100) || '<1'}%</>}</span>
              <span className="text-right font-medium tabular-nums">{say(g.cents, c.currency, true)}</span>
            </button>
            {on && (
              <div id={id} className="appear border-t border-line bg-sunken/60 px-4 py-4 sm:pr-5 sm:pl-13">{by === 'service' ? <ServiceParts d={d} row={g.items[0]!.row} c={c} /> : (
                <>
                  <ul>{g.items.map((x) => (
                    <li key={x.row.id}><button type="button" onClick={() => openRow(x.row)} className="grid min-h-11 w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 rounded-lg px-2 text-left transition-colors hover:bg-ink/5">
                      <span className="flex min-w-0 items-center gap-2.5"><CostIcon row={x.row} size={24} /><span className="min-w-0 sm:flex sm:items-baseline sm:gap-3"><span className="block truncate">{x.row.name}</span><span className="block truncate text-[0.9rem] text-ink2">{by === 'app' ? shareText(x.row, x.id, c.currency) : sayPrice(x.row.cost)}</span></span></span>
                      <span className="text-right tabular-nums">{say(x.cents, c.currency, true)}</span>
                    </button></li>
                  ))}</ul>
                  {by === 'app' && g.key && <Button small className="mt-2 ml-2" onClick={() => go(`apps/${app(g.key)!.slug}`)}>Open {name}</Button>}
                </>
              )}</div>
            )}
          </li>
        )
      })}</ul>
      {rest.length > 0 && <button type="button" onClick={() => setAll(true)} className="flex min-h-12 w-full items-center justify-between gap-4 border-t border-line px-5 text-left transition-colors hover:bg-ink/3"><span className="font-medium">Show {rest.length} more</span><span className="tabular-nums">{say(rest.reduce((n, g) => n + g.cents, 0), c.currency, true)}</span></button>}
      <p className="flex items-center justify-between gap-4 border-t border-line bg-sunken/60 px-5 py-3.5 font-semibold"><span>Total {c.per === 'month' ? 'each month' : 'each year'}</span><span className="tabular-nums">{say(c.total, c.currency, true)}</span></p>
    </section>
  )
}

// ------------------------------------------------------------------ the page

const BILLED: Record<Billed, { name: string; fill: string }> = { month: { name: 'Paid every month', fill: 'bg-[#338ced]' }, usage: { name: 'Estimated usage', fill: 'bg-[#e76624]' }, year: { name: 'Paid once a year', fill: 'bg-[#00a888]' } }

function Total({ d, c, onPer }: { d: Data; c: Costs; onPer: (v: Per) => void }) {
  const b = balance(d, c.per)
  const pays = b && [...b.apps.map((x) => x.income), ...b.loose.map((x) => x.row.income!)].reduce((n, x) => ({ paying: n.paying + x.paying, late: 0, ending: 0, trials: 0 }), { paying: 0, late: 0, ending: 0, trials: 0 })
  const parts = billed(c)
  const other = costs(d, c.per === 'month' ? 'year' : 'month')
  const real = useMemo(() => chargedMonth(d), [d])
  const gap = real.compared - real.saved
  const things = `for ${[['service', 'service'], ['domain', 'domain']].flatMap(([type, word]) => { const n = c.rows.filter((r) => r.type === type).length; return n ? [plural(n, word!)] : [] }).join(' and ')}`
  return (
    <section data-theme="dark" aria-label="All together" className="board dots rounded-3xl px-5 py-6 sm:px-9 sm:py-8">
      <div className="mb-3 flex justify-end sm:-mt-1 sm:mb-0 sm:float-right"><Segmented label="Count by" value={c.per} onChange={onPer} options={[{ value: 'month', label: 'A month' }, { value: 'year', label: 'A year' }]} /></div>
      <Ledger income={b && { cents: b.in, title: c.per === 'month' ? 'Comes in each month' : 'Comes in each year', text: `${sayPaying(pays!)}, by subscription` }} out={{ cents: c.total, title: b ? undefined : c.per === 'month' ? 'You pay each month' : 'You pay each year', text: b && things }} currency={c.currency} />
      {!b && <p className="mt-2 text-ink2">{say(other.total, c.currency)} {c.per === 'month' ? 'a year' : 'a month'}, {things}</p>}
      {b && <p className="mt-7 -mb-3 text-ink2">What goes out</p>}
      {c.total > 0 && <div aria-hidden className="mt-6 flex h-3.5 gap-[2px] overflow-hidden rounded-[4px]">{parts.map((x) => x.cents > 0 && <span key={x.by} className={BILLED[x.by].fill} style={{ flex: x.cents }} />)}</div>}
      <dl className="mt-4 flex flex-wrap gap-x-10 gap-y-3">{parts.map((x) => (
        <div key={x.by}><dt className="flex items-center gap-2 text-ink2"><span aria-hidden className={cx('size-2.5 rounded-[3px]', BILLED[x.by].fill)} />{BILLED[x.by].name}</dt><dd className="text-[1.15rem] font-semibold tabular-nums">{say(x.cents, c.currency, true)}<span className="ml-2 text-[0.92rem] font-normal text-ink2">{x.by === 'year' && c.per === 'month' ? 'a twelfth of it' : plural(x.n, 'item')}</span></dd></div>
      ))}
        {real.month && <div className="sm:ml-auto"><dt className="text-ink2">Really charged in {longMonth(real.month)}</dt><dd className="text-[1.15rem] font-semibold tabular-nums">{say(real.total, c.currency, true)}<span className="ml-2 text-[0.92rem] font-normal text-ink2">by {plural(real.accounts, 'account')}{real.compared ? gap ? `, ${say(Math.abs(gap), c.currency)} ${gap > 0 ? 'more' : 'less'} than saved here` : ', as saved here' : ''}</span></dd></div>}
      </dl>
      <p className="mt-5 max-w-[88ch] text-[0.95rem] text-ink2">{c.per === 'month' ? 'A yearly price counts as a twelfth each month. ' : 'A monthly price counts twelve times. '}A shared service is split by what each app really used when the account reports it, and in equal parts when it does not.</p>
    </section>
  )
}

const why = (x: Waste['items'][number]): string => {
  const names = x.apps.length > 2 ? plural(x.apps.length, 'app') : x.apps.map((a) => a.name).join(' and ')
  if (x.why === 'unused') return 'No app uses it'
  return x.why === 'resting' ? `Only for ${names}, ${x.apps.length === 1 ? `which is ${x.apps[0]!.status}` : 'paused or archived'}` : `Only for ${names}, last worked on ${since(x.worked!)}`
}
export function WasteCard({ d, currency }: { d: Data; currency: string }) {
  const w = useMemo(() => waste(d), [d])
  const [all, setAll] = useState(false)
  const list = [...w.items].sort((a, b) => b.cents - a.cents)
  const shown = all || list.length <= 6 ? list : list.slice(0, 5)
  return (
    <Card title="Where you may save" flush className="flex flex-col">
      {w.total > 0 && <p className="px-5 pb-3"><span className="font-display text-[1.9rem] leading-tight font-semibold tracking-[-0.03em]">{say(w.total, currency)}</span><span className="ml-2 text-ink2">a month at most</span></p>}
      {list.length > 0 && <ul>{shown.map((x) => (
        <li key={x.row.id} className="border-t border-line"><button type="button" onClick={() => openRow(x.row)} className="grid min-h-14 w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 px-5 py-2 text-left transition-colors hover:bg-ink/4"><CostIcon row={x.row} /><span className="min-w-0"><span className="block truncate font-medium">{x.row.name}</span><span className="block text-[0.92rem] text-ink2">{why(x)}</span></span><span className="tabular-nums">{say(x.cents, currency, true)}</span></button></li>
      ))}</ul>}
      {shown.length < list.length && <Button look="quiet" small className="mt-1 ml-3" onClick={() => setAll(true)}>Show {list.length - shown.length} more</Button>}
      {w.twice.length > 0 && <div className="mt-1 border-t border-line px-5 pt-3 pb-2 text-ink2">{w.twice.slice(0, 3).map((x) => <p key={x.provider} className="mb-1.5">You pay {plural(x.rows.length, 'time')} at the same provider: {x.rows.map((r) => r.name).join(', ')}. One may be enough.</p>)}</div>}
      {!list.length && !w.twice.length && <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-8 text-center text-ink2"><PiggyBank aria-hidden size={30} className="text-accent-ink" /><p className="max-w-[40ch]">Nothing stands out. Services that no app uses, or only apps that are paused or forgotten, show up here.</p></div>}
    </Card>
  )
}

function NextPayments({ d }: { d: Data }) {
  const today = dayOf(Date.now())
  const seen = new Set<string>()
  const list = datesBetween(d, today, addDays(today, 366)).filter((e) => e.cost?.amount && !seen.has(e.id!) && seen.add(e.id!)).slice(0, 4)
  return (
    <Card title="Next payments" flush className="flex-1">{list.length ? (
      <ul>{list.map((e) => (
        <li key={e.id} className="border-t border-line first:border-0"><button type="button" onClick={() => edit(e.id!)} className="grid min-h-12 w-full grid-cols-[4rem_minmax(0,1fr)_auto] items-center gap-3 px-5 py-1.5 text-left transition-colors hover:bg-ink/4"><span className="text-ink2">{showDay(e.date)}</span><span className="truncate font-medium">{e.title}</span><span className="tabular-nums">{money(e.cost!.amount, e.cost!.currency, true)}</span></button></li>
      ))}</ul>
    ) : <p className="px-5 pb-4 text-ink2">No dates are saved. Add a renewal date to a service, and it shows up here.</p>}</Card>
  )
}

export function CostsPage() {
  const d = useData()
  const [per, setPer] = useState(chosen.per)
  const c = costs(d, per)
  const missing = [...new Set([...c.unknown.map((l) => l.cost.currency), ...chargedMonth(d).missing])]
  if (!c.rows.length && !c.once.length && !c.unknown.length) return (
    <Page title="Costs" sub="What you pay, for what, and for which app.">
      <Card><Empty bay title="No costs yet" action={d.services.length ? <Button look="primary" onClick={() => go('services')}>Open services</Button> : d.apps.length ? <Button look="primary" onClick={() => create('service')}>Add service</Button> : <FirstSteps />}>Add a price to a service or a domain and it is counted here.</Empty></Card>
      <Income d={d} />
      {d.live.some((l) => l.costs.length) ? <Charged d={d} /> : !d.connections.length && <ConnectPrompt />}
    </Page>
  )
  const side = [...c.unknown, ...c.once]
  const b = balance(d, per)
  return (
    <Page title="Costs" sub="What you pay, for what, and for which app. Open any line to see what it is made of.">
      <Total d={d} c={c} onPer={(v) => ((chosen = { ...chosen, per: v }), setPer(v))} />
      <MissingRates list={missing} />
      <Budgets d={d} />
      {b && <InAndOut b={b} currency={c.currency} per={per} />}
      {c.rows.length > 0 && <Explorer d={d} c={c} />}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <Card title="The next 12 months"><YearChart d={d} /></Card>
        <div className="flex min-w-0 flex-col gap-5"><WasteCard d={d} currency={c.currency} /><NextPayments d={d} /></div>
      </div>
      {c.rows.some((l) => l.cents > 0) && <MoneyFlowChart d={d} />}
      <Income d={d} />
      {d.live.some((l) => l.costs.length) ? <Charged d={d} /> : !d.connections.length && <ConnectPrompt />}
      {side.length > 0 && (
        <Card title="Not in the totals" flush>
          <ul>{side.map((l) => (
            <li key={l.id} className="border-t border-line first:border-0"><button type="button" onClick={() => edit(l.id)} className="grid min-h-13 w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 px-5 py-2 text-left transition-colors hover:bg-ink/4"><CostIcon row={l} /><span className="min-w-0"><span className="block truncate font-medium">{l.name}</span><span className="block text-[0.92rem] text-ink2">{l.cost.interval === 'once' ? 'Paid once, so it is not a running cost' : `No exchange rate for ${l.cost.currency} is set`}</span></span><span className="tabular-nums">{money(l.cost.amount, l.cost.currency, true)}</span></button></li>
          ))}</ul>
        </Card>
      )}
    </Page>
  )
}
