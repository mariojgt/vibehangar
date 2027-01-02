import { Check as CheckIcon, CircleAlert, Info, Minus, TriangleAlert } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { TYPE_NAME, typesOf } from '../../../shared/apptypes.ts'
import { NO_RELEASES } from '../../../shared/connectors.ts'
import { sayDate } from '../../../shared/calendar.ts'
import type { TokenInfo } from '../../../shared/api.ts'
import { miniGraph } from '../../../shared/graph.ts'
import { APP_STATUSES, APP_TYPES, type AppStatus, type Data } from '../../../shared/model.ts'
import { backupIssue, checklist, CHECKS, costReport, datesBetween, dayOf, findIssues, money, type Check, type Issue } from '../../../shared/report.ts'
import { Calendar, openDate } from '../calendar.tsx'
import { Canvas } from '../canvas.tsx'
import { create, edit } from '../editor.tsx'
import { MoneyFlowChart } from '../flow.tsx'
import { AppIcon, ProviderIcon, TypeIcon } from '../icons.tsx'
import { appsWithLive, ConnectPrompt, Lanes, StateCard, WALL } from '../live.tsx'
import { ActivityGrid, addDays, isChange, isTool, loadCounts, loadLog, showDay, useLastBackup, useLive } from '../log.tsx'
import { getVault, go, useData } from '../store.ts'
import { Button, Card, cx, onPhone, Page } from '../ui.tsx'
import { TaskRows } from './app.tsx'
import { momentsOf } from '../../../shared/timeline.ts'
import { Timeline } from '../timeline.tsx'
import { VisitorsCard } from './visitors.tsx'
import { MissingRates, YearChart } from './money.tsx'
import { plural } from '../../../shared/text.ts'

const cents = (n: number) => Math.round(n * 100) / 100

export function DashboardPage() {
  const d = useData()
  const counts = useLive(loadCounts)
  const log = useLive(loadLog)
  const tokens = useLive(() => getVault().api.json<TokenInfo[]>('GET', '/tokens')) ?? []
  const open = d.tasks.filter((t) => !t.done).sort((a, b) => Number(b.priority === 'high') - Number(a.priority === 'high') || (a.due ?? '9999').localeCompare(b.due ?? '9999'))
  const r = costReport(d)
  const wall = appsWithLive(d).slice(0, 5)
  if (!d.apps.length) return <Welcome />
  return (
    <Page title="Dashboard" sub={showDay(dayOf(Date.now()), { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}>
      <Hero d={d} />
      <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-4"><AppsTile d={d} /><KeysTile d={d} /><ChangesTile counts={counts ?? []} /><NextTile d={d} tokens={tokens} /></div>
      {d.connections.some((c) => !NO_RELEASES.has(c.provider)) ? <><Lanes d={d} />{wall.length > 0 && <div className={WALL}>{wall.map(({ app, x }) => <StateCard key={app.id} app={app} x={x} />)}</div>}</> : <ConnectPrompt />}
      <VisitorsCard d={d} />
      <div className="grid gap-5 lg:grid-cols-[7fr_5fr]">
        {r.lines.some((l) => l.monthly! > 0) ? <MoneyFlowChart d={d} /> : <Card title="Where the money goes"><p className="text-ink2">No costs saved yet. Open a service and add what you pay for it.</p></Card>}
        <div className="flex min-w-0 flex-col gap-5">
          <Attention d={d} />
          <Card title="Open tasks" flush className="flex-1">{open.length ? <TaskRows list={open.slice(0, 4)} apps={new Map(d.apps.map((a) => [a.id, a.name]))} /> : <p className="px-5 pb-4 text-ink2">Nothing to do.</p>}</Card>
        </div>
      </div>
      <div className="grid gap-5 lg:grid-cols-[7fr_5fr]">
        <Calendar d={d} tokens={tokens} />
        <section aria-label="Latest" className="relative min-h-[420px] min-w-0 overflow-hidden rounded-2xl bg-surface shadow-card">
          <div className="absolute inset-0 flex flex-col">
            <header className="flex min-h-13 items-center justify-between gap-3 pt-2 pr-3 pl-5"><h2 className="font-display text-[1.15rem] font-semibold tracking-[-0.005em]">Latest</h2><Button look="quiet" small onClick={() => go('activity')}>See all</Button></header>
            <div tabIndex={0} role="region" aria-label="Latest entries" className="min-h-0 flex-1 overflow-y-auto pb-3">{log && <Timeline compact moments={momentsOf(d, log.slice(0, 60), (id) => getVault().get(id), { releases: true, since: log.slice(0, 60).at(-1)?.at })} />}</div>
          </div>
        </section>
      </div>
      <div className="grid gap-5 lg:grid-cols-[7fr_5fr]">
        <Checklist d={d} />
        <Card title="Activity">{counts && <ActivityGrid counts={counts} />}</Card>
      </div>
      <Card title="The next 12 months" action={<Button look="quiet" small onClick={() => go('costs')}>All costs</Button>}><YearChart d={d} /></Card>
    </Page>
  )
}

function Welcome() {
  const scan = { t: 'Scan a folder', b: 'Choose the folder that has your projects in it. This page finds them, with their .env files and services, and asks before it saves.', a: (look?: 'primary') => <Button look={look} onClick={() => go('scan')}>Scan a folder</Button> }
  const accounts = { t: 'Connect GitHub, Vercel or another host', b: 'Pick the projects that are yours from a list. Each one comes with its code, its address and its releases.', a: (look?: 'primary') => <Button look={look} onClick={() => go('accounts')}>Connect an account</Button> }
  return (
    <Page title="Welcome" sub="Four ways to get your apps in here. You can mix them.">
      <div className="grid gap-5 md:grid-cols-2">
        {[
          // The projects are on a computer. On a phone the accounts are what works.
          ...(onPhone() ? [accounts, scan] : [scan, accounts]),
          { t: 'Use an AI tool or the terminal', b: 'Connect Claude Code, Cursor or any other MCP tool, and ask it to scan your projects folder. The same scanner also works in a terminal, without AI.', a: () => <div className="flex flex-wrap gap-2"><Button onClick={() => go('connect')}>Connect AI</Button><Button onClick={() => go('connect/cli')}>Get the command</Button></div> },
          { t: 'Add an app by hand', b: 'Give it a name, then paste its .env file. Each key is linked to the service it belongs to.', a: () => <Button onClick={() => create('app', {}, (id) => go(`apps/${id}`))}>Add app</Button> },
        ].map((x, i) => <Card key={x.t}><h2 className="font-display text-[1.35rem] leading-tight font-semibold tracking-[-0.015em]">{x.t}</h2><p className="mt-1.5 mb-4 text-ink2">{x.b}</p>{x.a(i ? undefined : 'primary')}</Card>)}
      </div>
    </Page>
  )
}

function Hero({ d }: { d: Data }) {
  const r = costReport(d)
  const graph = useMemo(() => miniGraph(d, innerWidth < 640 ? 70 : innerWidth < 1280 ? 200 : 400), [d])
  const colors = useMemo(() => new Map(d.apps.map((a) => [a.id, a.color])), [d])
  return (
    <section data-theme="dark" className="board relative grid overflow-hidden rounded-3xl lg:grid-cols-[minmax(310px,4fr)_8fr]">
      <div className="relative z-10 flex flex-col justify-center px-7 pt-8 pb-2 lg:py-10 lg:pr-0 lg:pl-9">
        <p className="text-[1.05rem] text-ink2">You spend each month</p>
        <p className="mt-1 font-display text-[clamp(3.2rem,5.4vw,4.9rem)] leading-none font-semibold tracking-[-0.045em]">{money(cents(r.monthly), r.currency)}</p>
        <p className="mt-4 max-w-[34ch] text-ink2">{money(cents(r.yearly), r.currency)} a year across {plural(d.apps.filter((a) => a.status !== 'archived').length, 'app')}, {plural(d.services.length, 'service')} and {plural(d.domains.length, 'domain')}.</p>
        <div className="mt-2"><MissingRates list={r.missingRates} /></div>
        <div className="mt-4"><Button onClick={() => go('map')}>Open the full map</Button></div>
      </div>
      <Canvas bare graph={graph} appColors={colors} height="h-[380px] lg:h-[450px]" onOpen={(n) => (n.type === 'app' ? go(`apps/${d.apps.find((a) => a.id === n.id)?.slug}`) : edit(n.id))} />
    </section>
  )
}

// ------------------------------------------------------------------ number tiles

function Tile({ title, value, text, children, onClick }: { title: string; value: ReactNode; text: ReactNode; children: ReactNode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex min-w-0 flex-col rounded-2xl bg-surface p-5 text-left shadow-card transition-shadow hover:shadow-card-hover">
      <span className="text-ink2">{title}</span>
      <span className="mt-0.5 font-display text-[2.5rem] leading-[1.1] font-semibold tracking-[-0.035em]">{value}</span>
      <span className="mt-1 mb-4 line-clamp-2 text-[0.95rem] text-ink2">{text}</span>
      <span className="mt-auto flex h-8 w-full items-end">{children}</span>
    </button>
  )
}
const STATUS_SHADE: Record<AppStatus, string> = { live: 'bg-good', building: 'bg-busy', paused: 'bg-ink/25', idea: 'bg-ink/12', archived: '' }
function AppsTile({ d }: { d: Data }) {
  const active = d.apps.filter((a) => a.status !== 'archived')
  const by = (['live', 'building', 'paused', 'idea'] as const satisfies readonly (typeof APP_STATUSES)[number][]).map((s) => ({ s, n: active.filter((a) => a.status === s).length })).filter((x) => x.n)
  const types = APP_TYPES.map((t) => ({ t, n: active.filter((a) => typesOf(a).includes(t)).length })).filter((x) => x.n)
  return (
    <Tile title="Apps" value={active.length} text={by.map((x) => `${x.n} ${x.s}`).join(', ')} onClick={() => go('apps')}>
      <span className="flex w-full flex-col gap-2.5">
      <span className="flex gap-3.5 text-[0.95rem] text-ink2 tabular-nums">{types.map(({ t, n }) => <span key={t} title={`${n} ${TYPE_NAME[t]}`} className="inline-flex items-center gap-1.5"><TypeIcon type={t} />{n}<span className="sr-only"> {TYPE_NAME[t]}</span></span>)}</span>
      <span className="flex h-2.5 w-full gap-0.5">{by.map((x) => <span key={x.s} className={cx('rounded-full', STATUS_SHADE[x.s])} style={{ flex: x.n }} />)}</span>
      </span>
    </Tile>
  )
}
function KeysTile({ d }: { d: Data }) {
  const used = new Map<string, number>()
  for (const s of d.secrets) if (s.serviceId) used.set(s.serviceId, (used.get(s.serviceId) ?? 0) + 1)
  const services = [...used].sort((a, b) => b[1] - a[1]).flatMap(([id]) => d.services.find((s) => s.id === id) ?? [])
  return (
    <Tile title="Keys and values" value={d.secrets.length} text={`In ${plural(new Set(d.secrets.map((s) => s.environmentId)).size, 'environment')}, plus ${plural(d.files.length, 'key file')}`} onClick={() => go('services')}>
      <span className="flex gap-1.5">{services.slice(0, 7).map((s) => <span key={s.id} title={s.name}><ProviderIcon id={s.provider} size={26} /></span>)}</span>
    </Tile>
  )
}
function ChangesTile({ counts }: { counts: { at: number; actor: string; action: string; n: number }[] }) {
  const today = dayOf(Date.now())
  const from = addDays(today, -29)
  const mine = counts.filter((c) => isChange(c.action) && dayOf(c.at) >= from)
  const days = Array.from({ length: 30 }, (_, i) => mine.reduce((n, c) => n + (dayOf(c.at) === addDays(from, i) ? c.n : 0), 0))
  const total = days.reduce((a, b) => a + b, 0)
  const tools = mine.reduce((n, c) => n + (isTool(c.actor) ? c.n : 0), 0)
  // The first import is often far bigger than any other day, so very tall bars are cut.
  const top = Math.max(1, [...days].sort((a, b) => b - a)[2] ?? 1)
  return (
    <Tile title="Changes in 30 days" value={total.toLocaleString('en')} text={total ? `${Math.round((tools / total) * 100)}% made by your AI tools` : 'Nothing changed yet'} onClick={() => go('activity')}>
      <span aria-hidden className="flex h-full w-full items-end gap-[2px]">{days.map((n, i) => <span key={i} title={`${showDay(addDays(from, i))}: ${n}`} className={cx('flex-1 rounded-t-[2px]', n ? 'bg-mark' : 'bg-track')} style={{ height: n ? `${Math.min(100, Math.max(12, (n / top) * 100))}%` : 2 }} />)}</span>
    </Tile>
  )
}
function NextTile({ d, tokens }: { d: Data; tokens: TokenInfo[] }) {
  const today = dayOf(Date.now())
  const events = datesBetween(d, today, addDays(today, 365), tokens)
  const next = events[0]
  const days = next ? Math.round((Date.parse(next.date) - Date.parse(today)) / 86400000) : 0
  return (
    <Tile title="Next date" value={next ? (days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : `${days} days`) : 'None'} text={next ? `${showDay(next.date)}: ${sayDate(next)}` : 'Add renewal dates to services and domains'} onClick={() => (next ? openDate(next) : go('services'))}>
      <span aria-hidden className="grid w-full grid-cols-[repeat(21,minmax(0,1fr))] gap-[3px]">{Array.from({ length: 21 }, (_, i) => addDays(today, i)).map((day) => {
        const e = events.filter((x) => x.date === day)
        return <span key={day} title={e.length ? `${showDay(day)}: ${e.map((x) => x.title).join(', ')}` : showDay(day)} className={cx('h-5 rounded-[3px]', e.some((x) => x.urgent) ? 'bg-warn' : e.length ? 'bg-accent' : 'bg-track')} />
      })}</span>
    </Tile>
  )
}

// ------------------------------------------------------------------ attention and checklist

const LEVEL = { critical: { Icon: CircleAlert, tone: 'text-danger', name: 'Urgent' }, warning: { Icon: TriangleAlert, tone: 'text-warn', name: 'Warning' }, info: { Icon: Info, tone: 'text-ink3', name: 'Note' } }
function Attention({ d }: { d: Data }) {
  const [all, setAll] = useState(false)
  const backup = backupIssue(d, useLastBackup())
  const found = findIssues(d)
  const urgent = found.filter((i) => i.level === 'critical').length
  const issues = backup ? found.toSpliced(urgent, 0, backup) : found
  const slug = (id?: string) => d.apps.find((a) => a.id === id)?.slug
  const click = (i: Issue) => (i.link ? () => go(i.link!) : i.recordId ? () => edit(i.recordId!) : i.appId ? () => go(`apps/${slug(i.appId)}${i.title.includes(' in ') ? '/variables' : ''}`) : undefined)
  return (
    <Card title="Needs attention" flush>
      {issues.length ? (
        <>
          <ul>{(all ? issues : issues.slice(0, 5)).map((i, n) => {
            const { Icon, tone, name } = LEVEL[i.level]
            return (
              <li key={n}><button type="button" disabled={!click(i)} onClick={click(i)} className="flex w-full gap-3 px-5 py-2.5 text-left transition-colors enabled:hover:bg-ink/4 disabled:cursor-default">
                <Icon size={18} className={`mt-[3px] shrink-0 ${tone}`} aria-label={name} /><span className="min-w-0"><span className="block font-medium">{i.title}</span><span className="block text-[0.92rem] text-ink2">{i.detail}</span></span>
              </button></li>
            )
          })}</ul>
          {issues.length > 5 && <Button look="quiet" small className="mt-1 ml-3" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${issues.length}`}</Button>}
        </>
      ) : <p className="px-5 pb-4 text-ink2">All good. Expiring domains, missing production keys and unused paid services show up here.</p>}
    </Card>
  )
}

const STATE = {
  done: { Icon: CheckIcon, look: 'bg-soft text-accent-ink' },
  problem: { Icon: TriangleAlert, look: 'bg-warn-soft text-warn' },
  missing: { Icon: Minus, look: 'bg-ink/5 text-ink3' },
}
const TAB: Record<Check, string> = { code: '', live: '/setup', domain: '/domains', keys: '/needs', setup: '/setup', prices: '/services' }
function Checklist({ d }: { d: Data }) {
  const rows = checklist(d)
  const names = Object.entries(CHECKS) as [Check, string][]
  return (
    <Card title="What is written down" flush className="relative overflow-x-auto" action={<Button look="quiet" small onClick={() => go('needs')}>See what is missing</Button>}>
      <table className="w-full min-w-[560px]">
        <thead><tr className="text-[0.9rem] text-ink2"><th className="py-2 pl-5 text-left font-medium">App</th>{names.map(([k, name]) => <th key={k} className="px-1 py-2 font-medium">{name}</th>)}<th className="py-2 pr-5 text-right font-medium">Done</th></tr></thead>
        <tbody>{rows.map(({ app, checks, done }) => (
          <tr key={app.id} className="border-t border-line">
            <th scope="row" className="py-1.5 pl-5 text-left font-medium"><a href={`#/apps/${app.slug}`} className="flex items-center gap-2.5 underline-offset-3 hover:underline"><AppIcon app={app} size={26} />{app.name}</a></th>
            {names.map(([k, name]) => {
              const { Icon, look } = STATE[checks[k].state]
              return <td key={k} className="px-1 py-1.5"><button type="button" title={checks[k].text} aria-label={`${app.name}, ${name}: ${checks[k].text}`} onClick={() => (k === 'code' ? edit(app.id) : go(`apps/${app.slug}${TAB[k]}`))} className={cx('mx-auto grid h-9 w-full max-w-[72px] place-items-center rounded-lg transition-[scale] active:scale-[0.96]', look)}><Icon size={17} strokeWidth={2.4} /></button></td>
            })}
            <td className="py-1.5 pr-5 text-right text-ink2">{done} of {names.length}</td>
          </tr>
        ))}</tbody>
      </table>
    </Card>
  )
}
