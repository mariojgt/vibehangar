import { TriangleAlert } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { CATEGORY_LABEL, type Category, type Data } from '../../../shared/model.ts'
import { costReport, money, yearAhead } from '../../../shared/report.ts'
import { Charged, lastMonthTotal, monthName as longMonth } from '../actual.tsx'
import { edit } from '../editor.tsx'
import { AppIcon, ProviderIcon } from '../icons.tsx'
import { Income } from '../income.tsx'
import { ConnectPrompt } from '../live.tsx'
import { go, useData } from '../store.ts'
import { Button, Card, cx, Empty, Page, Segmented } from '../ui.tsx'

const cents = (n: number) => Math.round(n * 100) / 100

/** One measure, one hue: bars from a shared baseline with the value at the tip. */
function Bars({ rows, currency }: { rows: { key: string; name: string; value: number; icon?: ReactNode; onClick?: () => void }[]; currency: string }) {
  const max = Math.max(...rows.map((r) => r.value), 0.01)
  const total = rows.reduce((n, r) => n + Math.max(0, r.value), 0)
  return (
    <ul className="space-y-0.5">
      {rows.map((r) => (
        <li key={r.key}>
          <button type="button" disabled={!r.onClick} onClick={r.onClick} className="group relative grid w-full grid-cols-[minmax(0,10.5rem)_1fr] items-center gap-3 rounded-lg py-1.5 text-left hover:bg-ink/4 disabled:cursor-default">
            <span className="flex min-w-0 items-center gap-2.5 pl-2">{r.icon}<span className="truncate" title={r.name}>{r.name}</span></span>
            <span className="flex items-center gap-2 pr-2">
              <span className="h-4 min-w-[3px] rounded-r-[4px] bg-series" style={{ width: `calc((100% - 5.5rem) * ${r.value / max})` }} />
              <span className="text-[0.92rem] whitespace-nowrap tabular-nums">{money(cents(r.value), currency, true)}</span>
            </span>
            <span role="tooltip" className="pointer-events-none absolute -top-8 left-1/2 z-10 -translate-x-1/2 rounded-lg bg-ink px-2.5 py-1 text-[0.85rem] whitespace-nowrap text-surface opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
              {r.name}: {r.value > 0 && `${Math.round((r.value / total) * 100)}% of the total, `}{money(cents(r.value * 12), currency)} a year
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}

const monthName = (m: string, month: 'short' | 'long') => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en', { month, timeZone: 'UTC', ...(month === 'long' && { year: 'numeric' }) })

/** What each of the next 12 months will charge. Months with a yearly renewal carry their total as a label. */
export function YearChart({ d }: { d: Data }) {
  const { months, undated } = yearAhead(d)
  const cur = d.settings.currency
  // A credit has no height, and must not make the other bars taller than the chart.
  const max = Math.max(...months.flatMap((m) => [m.total, m.recurring, m.total - m.recurring]), 0.01)
  const pct = (n: number) => `${Math.max(0, n / max) * 100}%`
  return (
    <div className="pt-1">
      <ul className="flex flex-wrap gap-x-5 gap-y-1 text-[0.92rem] text-ink2">
        <li className="flex items-center gap-2"><span className="size-2.5 rounded-[3px] bg-series" />Every month, {money(cents(months[0]!.recurring), cur)}</li>
        <li className="flex items-center gap-2"><span className="size-2.5 rounded-[3px] bg-series2" />Yearly renewals</li>
      </ul>
      <ol className="mt-12 flex h-[170px] gap-1 border-b border-line sm:gap-2">
        {months.map((m, i) => (
          <li key={m.month} tabIndex={0} aria-label={`${monthName(m.month, 'long')}: ${money(cents(m.total), cur)}${m.renewals.length ? `, including ${m.renewals.map((r) => `${r.name} ${money(cents(r.amount), cur)}`).join(', ')}` : ''}`} className="group relative flex min-w-0 flex-1 flex-col justify-end rounded-t-lg transition-colors hover:bg-ink/4">
            {m.renewals.length > 0 && <span aria-hidden className="mb-1 flex justify-center text-[0.82rem] font-medium whitespace-nowrap tabular-nums">{money(Math.round(m.total), cur)}</span>}
            {m.renewals.length > 0 && <span className="mx-auto mb-0.5 w-full max-w-14 shrink-0 rounded-t-[4px] bg-series2" style={{ height: `max(2px, calc(${pct(m.total - m.recurring)} - 2px))` }} />}
            {m.recurring > 0 && <span className={cx('mx-auto w-full max-w-14 shrink-0 bg-series', !m.renewals.length && 'rounded-t-[4px]')} style={{ height: pct(m.recurring) }} />}
            <span role="tooltip" className={cx('pointer-events-none absolute bottom-[calc(100%+1.6rem)] z-10 w-max max-w-[260px] rounded-xl bg-ink px-3 py-2 text-[0.87rem] text-surface opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100', i < 3 ? 'left-0' : i > 8 ? 'right-0' : 'left-1/2 -translate-x-1/2')}>
              <span className="flex justify-between gap-5 font-semibold"><span>{monthName(m.month, 'long')}</span><span className="tabular-nums">{money(cents(m.total), cur)}</span></span>
              {m.renewals.map((r) => <span key={r.id} className="flex justify-between gap-5"><span className="truncate">{r.name}</span><span className="tabular-nums">{money(cents(r.amount), cur)}</span></span>)}
            </span>
          </li>
        ))}
      </ol>
      <div aria-hidden className="mt-2 flex gap-1 text-center text-[0.84rem] text-ink3 sm:gap-2">{months.map((m) => <span key={m.month} className="min-w-0 flex-1">{monthName(m.month, 'short')}</span>)}</div>
      {undated.length > 0 && <p className="mt-3 text-[0.92rem] text-ink2">Not shown, because no renewal date is saved: {undated.join(', ')}.</p>}
    </div>
  )
}

export const MissingRates = ({ list }: { list: string[] }) => list.length > 0 && (
  <p className="flex flex-wrap items-center gap-x-2 text-warn"><TriangleAlert size={16} />Costs in {list.join(', ')} are not in the total because no exchange rate is set.<a href="#/settings" className="underline underline-offset-3">Set rates</a></p>
)

const RowIcon = ({ d, app }: { d: Data; app: string | null }) => {
  const a = d.apps.find((x) => x.id === app)
  return a ? <AppIcon app={a} size={22} /> : <span className="size-[22px] shrink-0 rounded-md border border-dashed border-ink3" />
}

export function CostsPage() {
  const d = useData()
  const [by, setBy] = useState<'app' | 'category' | 'service'>('app')
  const r = costReport(d)
  const cats = new Map<string, number>()
  for (const l of r.lines) cats.set(l.category, (cats.get(l.category) ?? 0) + (l.monthly ?? 0))
  const rows = by === 'app'
    ? r.byApp.map((x) => ({ key: x.id ?? 'none', name: x.name, value: x.monthly, icon: <RowIcon d={d} app={x.id} />, onClick: x.id ? () => go(`apps/${d.apps.find((a) => a.id === x.id)?.slug}`) : undefined }))
    : by === 'category'
      ? [...cats].sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ key: k, name: CATEGORY_LABEL[k as Category], value: v }))
      : r.lines.map((l) => ({ key: l.id, name: l.name, value: l.monthly ?? 0, icon: <ProviderIcon id={d.services.find((s) => s.id === l.id)?.provider ?? l.provider.toLowerCase()} size={22} />, onClick: () => edit(l.id) }))
  const charged = lastMonthTotal(d)
  const once = r.lines.filter((l) => l.cost.interval === 'once')
  const EVERY = { month: 'Monthly', year: 'Yearly', usage: 'Estimated usage', once: 'One-off' }
  return (
    <Page title="Costs" sub="Yearly prices count as a twelfth each month. A shared service is split by what each app really used when the account reports it, and evenly when it does not.">
      {r.lines.length === 0 ? <Card><Empty title="No costs yet" action={<Button look="primary" onClick={() => go('services')}>Open services</Button>}>Add a price to a service or a domain and it is counted here.</Empty></Card> : (
        <>
          <section data-theme="dark" className="board dots flex flex-wrap items-end gap-x-14 gap-y-6 rounded-3xl px-7 py-8 sm:px-9">
            <div><p className="text-[1.05rem] text-ink2">Each month</p><p className="mt-1 font-display text-[clamp(3.2rem,6vw,4.9rem)] leading-none font-semibold tracking-[-0.045em]">{money(cents(r.monthly), r.currency)}</p></div>
            <div><p className="text-[1.05rem] text-ink2">Each year</p><p className="mt-1 font-display text-[2.2rem] leading-none font-semibold tracking-[-0.03em]">{money(cents(r.yearly), r.currency)}</p></div>
            {charged.month && <div><p className="text-[1.05rem] text-ink2">Really charged in {longMonth(charged.month)}</p><p className="mt-1 font-display text-[2.2rem] leading-none font-semibold tracking-[-0.03em]">{money(cents(charged.total), r.currency)}<span className="ml-2 font-sans text-[1rem] font-normal tracking-normal text-ink2">by {charged.accounts === 1 ? '1 account' : `${charged.accounts} accounts`}</span></p></div>}
            {once.length > 0 && <p className="max-w-[30ch] text-ink2">One-off payments are listed below but not counted here.</p>}
          </section>
          <div className="grid gap-5 lg:grid-cols-[7fr_5fr]">
            <Card title="The next 12 months"><YearChart d={d} /></Card>
            <Card title="Monthly cost" action={<Segmented label="Split by" value={by} onChange={setBy} options={[{ value: 'app', label: 'App' }, { value: 'category', label: 'Type' }, { value: 'service', label: 'Service' }]} />}><div className="pt-2"><Bars currency={r.currency} rows={rows.filter((x) => x.value > 0).slice(0, 12)} /></div></Card>
          </div>
          <Income d={d} />
          <MissingRates list={[...new Set([...r.missingRates, ...charged.missing])]} />
          {d.live.some((l) => l.costs.length) ? <Charged d={d} /> : !d.connections.length && <ConnectPrompt />}
          <Card flush className="relative overflow-x-auto">
            <table className="w-full text-left">
              <thead><tr className="border-b border-line text-ink2">{['Name', 'Type', 'Used by', 'Price', 'Billed', `Per month (${r.currency})`].map((h, i) => <th key={h} className={`px-5 py-3 font-medium whitespace-nowrap ${i === 3 || i === 5 ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
              <tbody>{r.lines.map((l) => (
                <tr key={l.id} className="border-b border-line transition-colors last:border-0 hover:bg-ink/4">
                  <td className="px-5 py-2.5"><button type="button" onClick={() => edit(l.id)} className="text-left font-medium underline-offset-3 hover:underline">{l.name}</button></td>
                  <td className="px-5 py-2.5 text-ink2">{CATEGORY_LABEL[l.category as Category]}</td>
                  <td className="px-5 py-2.5"><span className="flex gap-1">{d.apps.filter((a) => l.appIds.includes(a.id)).map((a) => <span key={a.id} title={a.name}><AppIcon app={a} size={22} /><span className="sr-only">{a.name}</span></span>)}</span></td>
                  <td className="px-5 py-2.5 text-right">{money(l.cost.amount, l.cost.currency, true)}</td>
                  <td className="px-5 py-2.5 text-ink2">{EVERY[l.cost.interval]}</td>
                  <td className="px-5 py-2.5 text-right">{l.monthly === null ? <span className="text-warn">No rate</span> : l.cost.interval === 'once' ? <span className="text-ink3">Not counted</span> : money(cents(l.monthly), r.currency, true)}</td>
                </tr>
              ))}</tbody>
            </table>
          </Card>
        </>
      )}
      {r.lines.length === 0 && <Income d={d} />}
    </Page>
  )
}
