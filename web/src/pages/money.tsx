import { CircleAlert, Info, TriangleAlert } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { miniGraph } from '../../../shared/graph.ts'
import { CATEGORY_LABEL, type Category, type Data } from '../../../shared/model.ts'
import { costReport, findIssues, money, renewals, yearAhead, type CostReport, type Issue } from '../../../shared/report.ts'
import { Canvas } from '../canvas.tsx'
import { create, edit } from '../editor.tsx'
import { AppIcon, ProviderIcon } from '../icons.tsx'
import { go, useData } from '../store.ts'
import { Button, Card, cx, Empty, Page, Segmented } from '../ui.tsx'
import { TaskRows } from './app.tsx'

const cents = (n: number) => Math.round(n * 100) / 100

/** One measure, one hue: bars from a shared baseline with the value at the tip. */
function Bars({ rows, currency }: { rows: { key: string; name: string; value: number; icon?: ReactNode; onClick?: () => void }[]; currency: string }) {
  const max = Math.max(...rows.map((r) => r.value), 0.01)
  const total = rows.reduce((n, r) => n + r.value, 0)
  return (
    <ul className="space-y-0.5">
      {rows.map((r) => (
        <li key={r.key}>
          <button type="button" disabled={!r.onClick} onClick={r.onClick} className="group relative grid w-full grid-cols-[minmax(0,10.5rem)_1fr] items-center gap-3 rounded-lg py-1.5 text-left hover:bg-ink/4 disabled:cursor-default">
            <span className="flex min-w-0 items-center gap-2.5 pl-2">{r.icon}<span className="truncate" title={r.name}>{r.name}</span></span>
            <span className="flex items-center gap-2 pr-2">
              <span className="h-4 min-w-[3px] rounded-r-[4px] bg-series" style={{ width: `calc((100% - 5.5rem) * ${r.value / max})` }} />
              <span className="text-[0.92rem] whitespace-nowrap tabular-nums">{money(cents(r.value), currency)}</span>
            </span>
            <span role="tooltip" className="pointer-events-none absolute -top-8 left-1/2 z-10 -translate-x-1/2 rounded-lg bg-ink px-2.5 py-1 text-[0.85rem] whitespace-nowrap text-surface opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
              {r.name}: {Math.round((r.value / total) * 100)}% of the total, {money(cents(r.value * 12), currency)} a year
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}

const monthName = (m: string, month: 'short' | 'long') => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en', { month, timeZone: 'UTC', ...(month === 'long' && { year: 'numeric' }) })

/** What each of the next 12 months will charge. Months with a yearly renewal carry their total as a label. */
function YearChart({ d }: { d: Data }) {
  const { months, undated } = yearAhead(d)
  const cur = d.settings.currency
  const max = Math.max(...months.map((m) => m.total), 0.01)
  const pct = (n: number) => `${(n / max) * 100}%`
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
            {m.renewals.length > 0 && <span className="mx-auto mb-0.5 w-full max-w-9 shrink-0 rounded-t-[4px] bg-series2" style={{ height: `calc(${pct(m.total - m.recurring)} - 2px)`, minHeight: 2 }} />}
            {m.recurring > 0 && <span className={cx('mx-auto w-full max-w-9 shrink-0 bg-series', !m.renewals.length && 'rounded-t-[4px]')} style={{ height: pct(m.recurring) }} />}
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

const MissingRates = ({ r }: { r: CostReport }) => r.missingRates.length > 0 && (
  <p className="flex flex-wrap items-center gap-x-2 text-warn"><TriangleAlert size={16} />Costs in {r.missingRates.join(', ')} are not in the total because no exchange rate is set.<a href="#/settings" className="underline underline-offset-3">Set rates</a></p>
)

const RowIcon = ({ d, app }: { d: Data; app: string | null }) => {
  const a = d.apps.find((x) => x.id === app)
  return a ? <AppIcon app={a} size={22} /> : <span className="size-[22px] shrink-0 rounded-md border border-dashed border-ink3" />
}

const LEVEL = { critical: { Icon: CircleAlert, tone: 'text-danger', name: 'Urgent' }, warning: { Icon: TriangleAlert, tone: 'text-warn', name: 'Warning' }, info: { Icon: Info, tone: 'text-ink3', name: 'Note' } }

export function OverviewPage() {
  const d = useData()
  const [all, setAll] = useState(false)
  const r = costReport(d)
  const issues = findIssues(d)
  const soon = renewals(d, 90)
  const open = d.tasks.filter((t) => !t.done).sort((a, b) => Number(b.priority === 'high') - Number(a.priority === 'high') || (a.due ?? '9999').localeCompare(b.due ?? '9999'))
  const appName = new Map(d.apps.map((a) => [a.id, a.name]))
  const slug = (id?: string) => d.apps.find((a) => a.id === id)?.slug
  const graph = useMemo(() => miniGraph(d, innerWidth < 640 ? 70 : innerWidth < 1280 ? 200 : 400), [d])
  const colors = useMemo(() => new Map(d.apps.map((a) => [a.id, a.color])), [d])
  const openIssue = (i: Issue) => (i.recordId ? () => edit(i.recordId!) : i.appId ? () => go(`apps/${slug(i.appId)}${i.title.includes(' in ') ? '/variables' : ''}`) : undefined)

  if (!d.apps.length)
    return (
      <Page title="Welcome" sub="Three ways to get your apps in here. You can mix them.">
        <div className="grid gap-5 md:grid-cols-3">
          {[
            { t: 'Let an AI tool do it', b: 'Connect Claude Code, Cursor or any other MCP tool, then ask it to scan your projects folder.', a: <Button look="primary" onClick={() => go('connect')}>Connect AI</Button> },
            { t: 'Use the command line', b: 'The same scanner works without AI. It shows what it found first and saves only when you say so.', a: <Button onClick={() => go('connect')}>Get the command</Button> },
            { t: 'Add an app by hand', b: 'Give it a name, then paste its .env file. Each key is linked to the service it belongs to.', a: <Button onClick={() => create('app', {}, (id) => go(`apps/${id}`))}>Add app</Button> },
          ].map((x) => <Card key={x.t}><h2 className="font-display text-[1.35rem] leading-tight font-semibold tracking-[-0.015em]">{x.t}</h2><p className="mt-1.5 mb-4 text-ink2">{x.b}</p>{x.a}</Card>)}
        </div>
      </Page>
    )

  return (
    <Page title="Overview">
      <section data-theme="dark" className="board relative grid overflow-hidden rounded-3xl lg:grid-cols-[minmax(310px,4fr)_8fr]">
        <div className="relative z-10 flex flex-col justify-center px-7 pt-8 pb-2 lg:py-10 lg:pr-0 lg:pl-9">
          <p className="text-[1.05rem] text-ink2">You spend each month</p>
          <p className="mt-1 font-display text-[clamp(3.2rem,5.4vw,4.9rem)] leading-none font-semibold tracking-[-0.045em]">{money(cents(r.monthly), r.currency)}</p>
          <p className="mt-4 max-w-[34ch] text-ink2">{money(cents(r.yearly), r.currency)} a year across {d.apps.filter((a) => a.status !== 'archived').length} apps, {d.services.length} services and {d.domains.length} domains.</p>
          <div className="mt-2"><MissingRates r={r} /></div>
          <div className="mt-4"><Button onClick={() => go('map')}>Open the full map</Button></div>
        </div>
        <Canvas bare graph={graph} appColors={colors} height="h-[380px] lg:h-[450px]" onOpen={(n) => (n.type === 'app' ? go(`apps/${slug(n.id)}`) : edit(n.id))} />
      </section>
      <div className="grid gap-5 lg:grid-cols-[7fr_5fr]">
        <Card title="Needs attention" flush>
          {issues.length ? (
            <>
              <ul>{(all ? issues : issues.slice(0, 6)).map((i, n) => {
                const { Icon, tone, name } = LEVEL[i.level]
                const click = openIssue(i)
                return (
                  <li key={n}><button type="button" disabled={!click} onClick={click} className="flex w-full gap-3 px-5 py-2.5 text-left transition-colors enabled:hover:bg-ink/4 disabled:cursor-default">
                    <Icon size={18} className={`mt-[3px] shrink-0 ${tone}`} aria-label={name} /><span className="min-w-0"><span className="block font-medium">{i.title}</span><span className="block text-[0.92rem] text-ink2">{i.detail}</span></span>
                  </button></li>
                )
              })}</ul>
              {issues.length > 6 && <Button look="quiet" small className="mt-1 ml-3" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${issues.length}`}</Button>}
            </>
          ) : <p className="px-5 pb-4 text-ink2">All good. Expiring domains, missing production keys and unused paid services show up here.</p>}
        </Card>
        <div className="min-w-0 space-y-5">
          <Card title="Coming up" flush>
            {soon.length ? <ul>{soon.slice(0, 6).map((x) => (
              <li key={x.id}><button type="button" onClick={() => edit(x.id)} className="flex w-full items-baseline gap-3 px-5 py-2 text-left transition-colors hover:bg-ink/4">
                <span className="min-w-0 flex-1 truncate font-medium">{x.name}</span><span className="text-ink2 tabular-nums">{x.cost?.amount ? money(x.cost.amount, x.cost.currency) : ''}</span><span className="w-24 text-right text-ink2 tabular-nums">{x.days < 0 ? 'Expired' : x.days === 0 ? 'Today' : `in ${x.days} ${x.days === 1 ? 'day' : 'days'}`}</span>
              </button></li>
            ))}</ul> : <p className="px-5 pb-4 text-ink2">No renewals in the next 90 days.</p>}
          </Card>
          {open.length > 0 && <Card title="Open tasks" flush><TaskRows list={open.slice(0, 6)} apps={appName} /></Card>}
        </div>
      </div>
      <div className="grid gap-5 lg:grid-cols-[5fr_7fr]">
        <Card title="Cost by app" action={<Button look="quiet" small onClick={() => go('costs')}>All costs</Button>}>
          {r.byApp.length ? <Bars currency={r.currency} rows={r.byApp.slice(0, 6).map((x) => ({ key: x.id ?? 'none', name: x.name, value: x.monthly, icon: <RowIcon d={d} app={x.id} />, onClick: x.id ? () => go(`apps/${slug(x.id!)}`) : () => go('services') }))} /> : <p className="pb-2 text-ink2">No costs saved yet. Open a service and add what you pay for it.</p>}
        </Card>
        {r.lines.length > 0 && <Card title="The next 12 months"><YearChart d={d} /></Card>}
      </div>
    </Page>
  )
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
  const once = r.lines.filter((l) => l.cost.interval === 'once')
  const EVERY = { month: 'Monthly', year: 'Yearly', usage: 'Estimated usage', once: 'One-off' }
  return (
    <Page title="Costs" sub="A service used by several apps is split evenly between them. Yearly prices count as a twelfth each month.">
      {r.lines.length === 0 ? <Card><Empty title="No costs yet" action={<Button look="primary" onClick={() => go('services')}>Open services</Button>}>Add a price to a service or a domain and it is counted here.</Empty></Card> : (
        <>
          <section data-theme="dark" className="board dots flex flex-wrap items-end gap-x-14 gap-y-6 rounded-3xl px-7 py-8 sm:px-9">
            <div><p className="text-[1.05rem] text-ink2">Each month</p><p className="mt-1 font-display text-[clamp(3.2rem,6vw,4.9rem)] leading-none font-semibold tracking-[-0.045em]">{money(cents(r.monthly), r.currency)}</p></div>
            <div><p className="text-[1.05rem] text-ink2">Each year</p><p className="mt-1 font-display text-[2.2rem] leading-none font-semibold tracking-[-0.03em]">{money(cents(r.yearly), r.currency)}</p></div>
            {once.length > 0 && <p className="max-w-[30ch] text-ink2">One-off payments are listed below but not counted here.</p>}
          </section>
          <div className="grid gap-5 lg:grid-cols-[7fr_5fr]">
            <Card title="The next 12 months"><YearChart d={d} /></Card>
            <Card title="Monthly cost" action={<Segmented label="Split by" value={by} onChange={setBy} options={[{ value: 'app', label: 'App' }, { value: 'category', label: 'Type' }, { value: 'service', label: 'Service' }]} />}><div className="pt-2"><Bars currency={r.currency} rows={rows.filter((x) => x.value > 0).slice(0, 12)} /></div></Card>
          </div>
          <MissingRates r={r} />
          <Card flush className="overflow-x-auto">
            <table className="w-full text-left">
              <thead><tr className="border-b border-line text-ink2">{['Name', 'Type', 'Used by', 'Price', 'Billed', `Per month (${r.currency})`].map((h, i) => <th key={h} className={`px-5 py-3 font-medium whitespace-nowrap ${i === 3 || i === 5 ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
              <tbody>{r.lines.map((l) => (
                <tr key={l.id} className="border-b border-line transition-colors last:border-0 hover:bg-ink/4">
                  <td className="px-5 py-2.5"><button type="button" onClick={() => edit(l.id)} className="text-left font-medium underline-offset-3 hover:underline">{l.name}</button></td>
                  <td className="px-5 py-2.5 text-ink2">{CATEGORY_LABEL[l.category as Category]}</td>
                  <td className="px-5 py-2.5"><span className="flex gap-1">{d.apps.filter((a) => l.appIds.includes(a.id)).map((a) => <span key={a.id} title={a.name}><AppIcon app={a} size={22} /><span className="sr-only">{a.name}</span></span>)}</span></td>
                  <td className="px-5 py-2.5 text-right">{money(l.cost.amount, l.cost.currency)}</td>
                  <td className="px-5 py-2.5 text-ink2">{EVERY[l.cost.interval]}</td>
                  <td className="px-5 py-2.5 text-right">{l.monthly === null ? <span className="text-warn">No rate</span> : l.cost.interval === 'once' ? <span className="text-ink3">Not counted</span> : money(cents(l.monthly), r.currency)}</td>
                </tr>
              ))}</tbody>
            </table>
          </Card>
        </>
      )}
    </Page>
  )
}
