import { CircleAlert, Info, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { CATEGORY_LABEL, type Category } from '../../../shared/model.ts'
import { costReport, findIssues, money, renewals, type CostReport, type Issue } from '../../../shared/report.ts'
import { create, edit } from '../editor.tsx'
import { AppIcon } from '../icons.tsx'
import { go, useData } from '../store.ts'
import { Button, Card, Empty, Page, Segmented } from '../ui.tsx'
import { TaskRows } from './app.tsx'

const cents = (n: number) => Math.round(n * 100) / 100

/** One measure, one hue: bars from a shared baseline with the value at the tip. */
function Bars({ rows, currency }: { rows: { key: string; name: string; value: number; onClick?: () => void }[]; currency: string }) {
  const max = Math.max(...rows.map((r) => r.value), 0.01)
  const total = rows.reduce((n, r) => n + r.value, 0)
  return (
    <ul className="space-y-0.5">
      {rows.map((r) => (
        <li key={r.key}>
          <button type="button" disabled={!r.onClick} onClick={r.onClick} className="group relative grid w-full grid-cols-[minmax(0,9.5rem)_1fr] items-center gap-3 rounded-lg py-1.5 text-left hover:bg-ink/4 disabled:cursor-default">
            <span className="truncate pl-2" title={r.name}>{r.name}</span>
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

const MissingRates = ({ r }: { r: CostReport }) => r.missingRates.length > 0 && (
  <p className="flex flex-wrap items-center gap-x-2 text-warn"><TriangleAlert size={16} />Costs in {r.missingRates.join(', ')} are not in the total because no exchange rate is set.<a href="#/settings" className="underline underline-offset-3">Set rates</a></p>
)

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
  const openIssue = (i: Issue) => (i.recordId ? () => edit(i.recordId!) : i.appId ? () => go(`apps/${slug(i.appId)}${i.title.includes(' in ') ? '/variables' : ''}`) : undefined)

  if (!d.apps.length)
    return (
      <Page title="Welcome" sub="Three ways to get your apps in here. You can mix them.">
        <div className="grid gap-5 md:grid-cols-3">
          {[
            { t: 'Let an AI tool do it', b: 'Connect Claude Code, Cursor or any other MCP tool, then ask it to scan your projects folder.', a: <Button look="primary" onClick={() => go('connect')}>Connect AI</Button> },
            { t: 'Use the command line', b: 'The same scanner works without AI. It shows what it found first and saves only when you say so.', a: <Button onClick={() => go('connect')}>Get the command</Button> },
            { t: 'Add an app by hand', b: 'Give it a name, then paste its .env file. Each key is linked to the service it belongs to.', a: <Button onClick={() => create('app', {}, (id) => go(`apps/${id}`))}>Add app</Button> },
          ].map((x) => <Card key={x.t}><h2 className="text-[1.1rem] font-semibold">{x.t}</h2><p className="mt-1.5 mb-4 text-ink2">{x.b}</p>{x.a}</Card>)}
        </div>
      </Page>
    )

  return (
    <Page title="Overview">
      <div className="grid gap-5 lg:grid-cols-[5fr_7fr]">
        <Card className="flex flex-col justify-center">
          <p className="text-ink2">You spend each month</p>
          <p className="mt-1 text-[3rem] leading-none font-semibold tracking-[-0.03em]">{money(cents(r.monthly), r.currency)}</p>
          <p className="mt-2.5 text-ink2">{money(cents(r.yearly), r.currency)} a year across {d.apps.filter((a) => a.status !== 'archived').length} apps, {d.services.length} services and {d.domains.length} domains.</p>
          <div className="mt-2"><MissingRates r={r} /></div>
        </Card>
        <Card title="Cost by app" action={<Button look="quiet" small onClick={() => go('costs')}>All costs</Button>}>
          {r.byApp.length ? <Bars currency={r.currency} rows={r.byApp.slice(0, 6).map((x) => ({ key: x.id ?? 'none', name: x.name, value: x.monthly, onClick: x.id ? () => go(`apps/${slug(x.id!)}`) : () => go('services') }))} /> : <p className="pb-2 text-ink2">No costs saved yet. Open a service and add what you pay for it.</p>}
        </Card>
      </div>
      <div className="grid items-start gap-5 lg:grid-cols-[7fr_5fr]">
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
    ? r.byApp.map((x) => ({ key: x.id ?? 'none', name: x.name, value: x.monthly, onClick: x.id ? () => go(`apps/${d.apps.find((a) => a.id === x.id)?.slug}`) : undefined }))
    : by === 'category'
      ? [...cats].sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ key: k, name: CATEGORY_LABEL[k as Category], value: v }))
      : r.lines.map((l) => ({ key: l.id, name: l.name, value: l.monthly ?? 0, onClick: () => edit(l.id) }))
  const once = r.lines.filter((l) => l.cost.interval === 'once')
  const EVERY = { month: 'Monthly', year: 'Yearly', usage: 'Estimated usage', once: 'One-off' }
  return (
    <Page title="Costs" sub="A service used by several apps is split evenly between them. Yearly prices count as a twelfth each month.">
      {r.lines.length === 0 ? <Card><Empty title="No costs yet" action={<Button look="primary" onClick={() => go('services')}>Open services</Button>}>Add a price to a service or a domain and it is counted here.</Empty></Card> : (
        <>
          <div className="grid gap-5 lg:grid-cols-[4fr_8fr]">
            <Card className="flex flex-col justify-center">
              <p className="text-ink2">Each month</p><p className="mt-1 text-[2.6rem] leading-none font-semibold tracking-[-0.03em]">{money(cents(r.monthly), r.currency)}</p>
              <p className="mt-5 text-ink2">Each year</p><p className="mt-1 text-[1.5rem] leading-none font-semibold">{money(cents(r.yearly), r.currency)}</p>
              {once.length > 0 && <p className="mt-5 text-ink2">One-off payments are listed below but not counted here.</p>}
            </Card>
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
