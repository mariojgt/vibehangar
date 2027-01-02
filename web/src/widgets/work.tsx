import { ArrowUpRight, Bot, Boxes, Check as CheckIcon, Globe, KeyRound, Minus, NotebookPen, Sparkles, TriangleAlert, Wrench, type LucideIcon } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { TYPE_NAME, typesOf } from '../../../shared/apptypes.ts'
import { nextDates, sayDate } from '../../../shared/calendar.ts'
import { NO_RELEASES } from '../../../shared/connectors.ts'
import { appCents } from '../../../shared/costs.ts'
import { miniGraph } from '../../../shared/graph.ts'
import { allVisits, appLive, liveEvents, liveRows } from '../../../shared/live.ts'
import { APP_STATUSES, APP_TYPES, type App, type AppStatus, type Data, type Rec } from '../../../shared/model.ts'
import { overview } from '../../../shared/overview.ts'
import { checklist, CHECKS, dayOf, daysUntil, keyReview, lastWorked, since, type Check, type DateEvent } from '../../../shared/report.ts'
import { plural } from '../../../shared/text.ts'
import { momentsOf, toolWork } from '../../../shared/timeline.ts'
import { toolList } from '../../../shared/tools.ts'
import { Calendar, DATE_TYPE, openDate } from '../calendar.tsx'
import { Canvas } from '../canvas.tsx'
import { create, edit } from '../editor.tsx'
import { AppIcon, ProviderIcon, TypeIcon } from '../icons.tsx'
import { IssueList, LAMP } from '../issues.tsx'
import { say } from '../ledger.tsx'
import { appsWithLive, AppState, EventList, Lanes, StateCard, WALL } from '../live.tsx'
import { ActivityGrid, addDays, isChange, isTool, showDay, useLastBackup } from '../log.tsx'
import { TaskRows } from '../pages/app.tsx'
import { VisitorsCard } from '../pages/visitors.tsx'
import { getVault, go } from '../store.ts'
import { Timeline } from '../timeline.tsx'
import { ago, Button, Card, cx } from '../ui.tsx'
import { Frame, Nothing, SeeAll, useFeeds, type WidgetProps } from './frame.tsx'

// ------------------------------------------------------------------ projects

function Tile({ icon: Icon, title, value, text, children, onClick, className }: { icon: LucideIcon; title: string; value: ReactNode; text: ReactNode; children?: ReactNode; onClick: () => void; className?: string }) {
  return (
    <button type="button" onClick={onClick} className={cx('group flex min-w-0 flex-col rounded-2xl bg-surface p-4 text-left shadow-card transition-[box-shadow,scale] hover:shadow-card-hover active:scale-[0.98] sm:p-5', className)}>
      <span className="flex w-full items-center gap-2 text-ink2"><Icon aria-hidden size={17} /><span className="truncate">{title}</span><ArrowUpRight aria-hidden size={16} className="ml-auto text-ink3 opacity-0 transition-opacity group-hover:opacity-100" /></span>
      <span className="mt-1 font-display text-[2.3rem] leading-[1.1] font-semibold tracking-[-0.035em]">{value}</span>
      <span className="mt-1 mb-3 line-clamp-2 text-[0.95rem] text-ink2">{text}</span>
      {children && <span className="mt-auto flex w-full items-end">{children}</span>}
    </button>
  )
}
const STATUS_SHADE: Record<AppStatus, string> = { live: 'bg-good', building: 'bg-busy', paused: 'bg-ink/25', idea: 'bg-ink/12', archived: '' }
/** Where the apps, keys, services, domains and AI tools are, and how many. */
export function InventoryWidget({ d }: WidgetProps) {
  const active = d.apps.filter((a) => a.status !== 'archived')
  const by = (['live', 'building', 'paused', 'idea'] as const satisfies readonly (typeof APP_STATUSES)[number][]).map((s) => ({ s, n: active.filter((a) => a.status === s).length })).filter((x) => x.n)
  const types = APP_TYPES.map((t) => ({ t, n: active.filter((a) => typesOf(a).includes(t)).length })).filter((x) => x.n)
  const used = [...d.services].sort((a, b) => b.appIds.length - a.appIds.length)
  const paid = d.services.filter((s) => s.cost?.amount).length
  const next = d.domains.flatMap((x) => { const n = daysUntil(x.expiresOn); return n !== null && n >= 0 ? [{ x, n }] : [] }).sort((a, b) => a.n - b.n)[0]
  const tools = useMemo(() => toolList(d), [d])
  const places = new Set(tools.flatMap((t) => t.places.map((p) => p.computer?.id ?? p.app?.id)))
  return (
    <div className="grid grid-cols-2 gap-3 sm:gap-5 lg:grid-cols-6">
      <Tile icon={Boxes} title="Apps" value={active.length} text={by.map((x) => `${x.n} ${x.s}`).join(', ')} onClick={() => go('apps')} className="col-span-2">
        <span className="flex w-full flex-col gap-2.5">
          <span className="flex flex-wrap gap-x-3.5 gap-y-1 text-[0.95rem] text-ink2 tabular-nums">{types.map(({ t, n }) => <span key={t} title={`${n} ${TYPE_NAME[t]}`} className="inline-flex items-center gap-1.5"><TypeIcon type={t} />{n}<span className="sr-only"> {TYPE_NAME[t]}</span></span>)}</span>
          <span className="flex h-2.5 w-full gap-0.5">{by.map((x) => <span key={x.s} className={cx('rounded-full', STATUS_SHADE[x.s])} style={{ flex: x.n }} />)}</span>
        </span>
      </Tile>
      <Tile icon={KeyRound} title="Keys" value={d.secrets.length} text={`In ${plural(new Set(d.secrets.map((s) => s.environmentId)).size, 'environment')}, and ${plural(d.files.length, 'key file')}`} onClick={() => go('keys')} />
      <Tile icon={Wrench} title="Services" value={d.services.length} text={`${paid} with a price`} onClick={() => go('services')}>{used.length > 0 && <span className="flex gap-1">{used.slice(0, 5).map((s) => <span key={s.id} title={s.name}><ProviderIcon id={s.provider} size={22} /></span>)}</span>}</Tile>
      <Tile icon={Globe} title="Domains" value={d.domains.length} text={next ? `${next.x.name} is next, ${next.n ? `in ${plural(next.n, 'day')}` : 'today'}` : d.domains.length ? 'No dates saved' : 'None saved yet'} onClick={() => go('domains')} />
      <Tile icon={Sparkles} title="AI tools" value={tools.length} text={tools.length ? `In ${plural(places.size, 'place')}` : 'Scan a computer to see them'} onClick={() => go('tools')} />
    </div>
  )
}

const workedOn = (app: Rec<App>) => { const t = lastWorked(app); return t ? `last worked on ${since(t)}` : undefined }
/** The ones that need somebody first, then the ones somebody worked on last. */
export function ProjectsWidget({ d, w }: WidgetProps) {
  const all = useMemo(() => overview(d).apps, [d])
  const rank = { urgent: 0, look: 1, good: 2 }
  const list = [...all].sort((a, b) => rank[a.light] - rank[b.light] || (lastWorked(b.app) ?? 0) - (lastWorked(a.app) ?? 0) || a.app.name.localeCompare(b.app.name))
  const cur = d.settings.currency
  return (
    <Frame d={d} w={w} title="Projects" action={<SeeAll to="apps">{list.length > 1 ? `All ${list.length} apps` : 'See all'}</SeeAll>}>
      <ul className="grid gap-3 @lg:grid-cols-2 @3xl:grid-cols-3">{list.slice(0, w.size === 'large' ? 9 : 6).map(({ app, light, text }) => {
        const { Icon, tone } = LAMP[light]
        const cents = appCents(d, app.id)
        return (
          <li key={app.id} className="grid min-w-0"><a href={`#/apps/${app.slug}`} className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 rounded-xl p-3 shadow-[inset_0_0_0_1px_var(--c-line)] transition-[background-color,box-shadow] hover:bg-ink/3 hover:shadow-[inset_0_0_0_1px_var(--c-ink3)]">
            <AppIcon app={app} size={38} />
            <span className="min-w-0"><span className="flex items-baseline justify-between gap-2"><span className="truncate font-semibold">{app.name}</span><span className="shrink-0 tabular-nums">{cents ? say(cents, cur) : ''}{cents ? <span className="sr-only"> each month</span> : null}</span></span>
              <span className={cx('flex items-center gap-1.5 text-[0.92rem]', light === 'good' ? 'text-ink2' : tone)}><Icon aria-hidden size={15} strokeWidth={2.4} className={cx('shrink-0', light === 'good' && 'text-good')} /><span className="truncate">{text}</span></span>
              <span className="block truncate text-[0.92rem] text-ink2 first-letter:uppercase">{[app.status, workedOn(app)].filter(Boolean).join(', ')}</span></span>
          </a></li>
        )
      })}</ul>
    </Frame>
  )
}

/** One app at a glance: is it all right, what it costs, and what was last. */
export function ProjectWidget({ d, w }: WidgetProps) {
  const app = d.apps.find((a) => a.id === w.app)!
  const o = overview(d).apps.find((x) => x.app.id === app.id)
  const live = appLive(d, app.id)
  const next = nextDates(d, { app: app.id }).list[0]
  const { Icon, tone } = LAMP[o?.light ?? 'off']
  const facts: [string, ReactNode][] = [
    ['Costs', `${say(appCents(d, app.id), d.settings.currency)} a month`],
    ['Releases', live.rows.length ? <span className="flex flex-wrap items-center gap-x-2"><AppState x={live} />{live.deploy?.deploy && <span className="text-ink2">{ago(live.deploy.deploy.at)}</span>}</span> : 'No account tells about it'],
    ['Next', next ? `${sayDate(next)}, ${showDay(next.date)}` : 'No date is saved'],
  ]
  return (
    <Frame d={d} w={w} title={app.name} action={<SeeAll to={`apps/${app.slug}`}>Open</SeeAll>}>
      <p className={cx('mb-2 flex items-start gap-2 font-medium', tone)}><Icon aria-hidden size={17} strokeWidth={2.4} className={cx('mt-[3px] shrink-0', o?.light === 'good' && 'text-good')} /><span className="line-clamp-2">{o?.text ?? 'In the archive'}</span></p>
      <dl className="mt-auto grid grid-cols-[5rem_minmax(0,1fr)] gap-y-0.5">{facts.map(([k, v]) => <div key={k} className="contents"><dt className="text-ink2">{k}</dt><dd className="truncate">{v}</dd></div>)}</dl>
    </Frame>
  )
}

export function TasksWidget({ d, w }: WidgetProps) {
  const open = d.tasks.filter((t) => !t.done && (!w.app || t.appId === w.app)).sort((a, b) => Number(b.priority === 'high') - Number(a.priority === 'high') || (a.due ?? '9999').localeCompare(b.due ?? '9999'))
  const app = d.apps.find((a) => a.id === w.app)
  const n = open.length > 3 ? 2 : 3
  return (
    <Frame d={d} w={w} title="Open tasks" flush action={<Button look="quiet" small onClick={() => create('task', app ? { appId: app.id } : {})}>Add task</Button>}>{open.length ? (
      <><TaskRows list={open.slice(0, n)} apps={app ? undefined : new Map(d.apps.map((a) => [a.id, a.name]))} />{open.length > n && <p className="px-5 pt-1.5 text-ink2">{app ? <a href={`#/apps/${app.slug}/tasks`} className="inline-flex min-h-6 items-center underline-offset-3 hover:underline">And {open.length - n} more</a> : `And ${open.length - n} more on the pages of your apps.`}</p>}</>
    ) : <Nothing flush>Nothing to do. What you or your AI tools write down for later shows up here.</Nothing>}</Frame>
  )
}

const STATE = {
  done: { Icon: CheckIcon, look: 'bg-soft text-accent-ink' },
  problem: { Icon: TriangleAlert, look: 'bg-warn-soft text-warn' },
  missing: { Icon: Minus, look: 'bg-ink/5 text-ink3' },
}
const TAB: Record<Check, string> = { code: '', live: '/setup', domain: '/domains', keys: '/needs', setup: '/setup', prices: '/services' }
export function ChecklistWidget({ d }: WidgetProps) {
  const [all, setAll] = useState(false)
  // With many apps the ones that miss the most come first.
  const list = useMemo(() => { const x = checklist(d); return x.length > 6 ? x.sort((a, b) => a.done - b.done) : x }, [d])
  const rows = all ? list : list.slice(0, 6)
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
      {list.length > 6 && <Button look="quiet" small className="mt-1 ml-3" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${list.length}`}</Button>}
    </Card>
  )
}

/** The busiest apps and services as cables on a board. */
export function MapWidget({ d, w }: WidgetProps) {
  const graph = useMemo(() => miniGraph(d, innerWidth < 640 ? 70 : innerWidth < 1280 ? 200 : 400), [d])
  const colors = useMemo(() => new Map(d.apps.map((a) => [a.id, a.color])), [d])
  if (!graph.edges.length) return <Frame d={d} w={w} title="How it is connected"><Nothing button="Open services" to="services">No app is linked to a service yet. Paste a .env file into an app, and its keys find their services.</Nothing></Frame>
  const shared = d.services.filter((s) => s.appIds.length > 1).length
  return (
    <section data-theme="dark" aria-label="How it is connected" className="board relative grid overflow-hidden rounded-3xl lg:grid-cols-[minmax(290px,4fr)_8fr]">
      <div className="relative z-10 flex flex-col justify-center px-5 pt-7 pb-2 sm:px-8 lg:py-10 lg:pr-0">
        <h2 className="font-display text-[1.6rem] leading-tight font-semibold tracking-[-0.02em]">How it is connected</h2>
        <p className="mt-2 max-w-[34ch] text-ink2">{shared ? `${shared} of your ${d.services.length} services ${shared === 1 ? 'is' : 'are'} used by more than one app. When one of them changes, look here first.` : 'Each of your services belongs to one app.'}</p>
        <div className="mt-4"><Button onClick={() => go('map')}>Open the full map</Button></div>
      </div>
      <Canvas bare graph={graph} appColors={colors} height="h-[380px] lg:h-[430px]" onOpen={(n) => (n.type === 'app' ? go(`apps/${d.apps.find((a) => a.id === n.id)?.slug}`) : edit(n.id))} />
    </section>
  )
}

// ------------------------------------------------------------------ releases

const tells = (d: Data) => d.connections.some((c) => !NO_RELEASES.has(c.provider))
const NoReleases = ({ flush }: { flush?: boolean }) => <Nothing flush={flush} button="Connect an account" to="accounts">Connect GitHub, Vercel or another host, and see here what was released and what broke.</Nothing>
export const LanesWidget = ({ d, w }: WidgetProps) => (tells(d) ? <Lanes d={d} /> : <Frame d={d} w={w} title="The last two weeks"><NoReleases /></Frame>)
export function WallWidget({ d, w }: WidgetProps) {
  const wall = useMemo(() => appsWithLive(d).slice(0, 5), [d])
  if (!wall.length) return <Frame d={d} w={w} title="State of releases"><NoReleases /></Frame>
  return <div className={cx(WALL, 'max-sm:-mx-5 max-sm:flex max-sm:snap-x max-sm:scroll-px-5 max-sm:gap-3 max-sm:overflow-x-auto max-sm:px-5 max-sm:py-1 max-sm:*:w-[78%] max-sm:*:shrink-0 max-sm:*:snap-start')}>{wall.map(({ app, x }) => <StateCard key={app.id} app={app} x={x} />)}</div>
}
export function LatestWidget({ d, w }: WidgetProps) {
  const list = useMemo(() => liveEvents(d).filter((e) => e.type === 'deploy' && !e.preview && (!w.app || e.row.app?.id === w.app)), [d, w.app])
  const slug = d.apps.find((a) => a.id === w.app)?.slug
  return <Frame d={d} w={w} title="Latest releases" flush action={list.length > 0 && <SeeAll to={slug ? `apps/${slug}/releases` : 'releases'} />}>{list.length ? <EventList hideApp={!!w.app} events={list.slice(0, 5)} /> : tells(d) ? <Nothing flush>{w.app ? 'No release of this app was reported yet.' : 'No release was reported yet.'}</Nothing> : <NoReleases flush />}</Frame>
}
/** A line with an app and one number. */
const AppLine = ({ app, to, children }: { app: Rec<App>; to: string; children: ReactNode }) => <li><a href={`#/apps/${app.slug}${to}`} className="grid min-h-11 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 px-5 transition-colors hover:bg-ink/4"><AppIcon app={app} size={26} /><span className="truncate font-medium">{app.name}</span><span className="text-right tabular-nums">{children}</span></a></li>
export function ErrorsWidget({ d, w }: WidgetProps) {
  const known = liveRows(d).some((r) => r.errors && (!w.app || r.app?.id === w.app))
  const list = d.apps.filter((a) => a.status !== 'archived' && (!w.app || a.id === w.app)).map((app) => ({ app, n: appLive(d, app.id).errors })).filter((x) => x.n).sort((a, b) => b.n - a.n)
  const total = list.reduce((n, x) => n + x.n, 0)
  return (
    <Frame d={d} w={w} title="Open errors" flush action={total > 0 && <span className="pr-2 font-semibold text-warn tabular-nums">{total}</span>}>{list.length ? <ul>{list.slice(0, 3).map(({ app, n }) => <AppLine key={app.id} app={app} to="/releases">{plural(n, 'error')}</AppLine>)}</ul>
      : known ? <p className="flex items-center gap-2.5 px-5 pb-3 text-ink2"><LAMP.good.Icon aria-hidden size={18} className="text-good" />No open error.</p> : <Nothing flush button="Connect an account" to="accounts">Connect Sentry, and see here which app has errors.</Nothing>}</Frame>
  )
}
export function VisitorsWidget({ d, w }: WidgetProps) {
  const visits = allVisits(d)
  const list = d.apps.flatMap((app) => { const x = visits.get(app.id); const n = x?.google?.people ?? x?.search?.clicks ?? x?.clarity?.visits; return x && n !== undefined && app.status !== 'archived' && (!w.app || w.app === app.id) ? [{ app, x, n }] : [] }).sort((a, b) => b.n - a.n)
  // With room for all of them, it is the same as it was on the dashboard. Without visitors it may still know of scripts that count some.
  const card = w.size !== 'small' && !w.app && VisitorsCard({ d })
  if (card) return card
  const word = ({ x, n }: (typeof list)[number]) => (x.google ? plural(n, 'person', 'people') : x.search ? plural(n, 'click') : plural(n, 'visit'))
  const days = w.app ? (list[0]?.x.google?.days ?? list[0]?.x.search?.days) : undefined
  const top = Math.max(1, ...(days ?? []))
  return (
    <Frame d={d} w={w} title="Visitors" flush>{!list.length ? <Nothing flush button="Connect an account" to="accounts">Connect Google Analytics, Search Console or Microsoft Clarity to see who comes.</Nothing> : days?.length ? (
      <div className="flex flex-1 flex-col px-5 pb-3">
        <p><span className="font-display text-[1.9rem] leading-tight font-semibold tracking-[-0.03em] tabular-nums">{list[0]!.n.toLocaleString('en')}</span><span className="ml-2 text-ink2">{word(list[0]!).replace(/^\S+ /, '')} in {(list[0]!.x.google ?? list[0]!.x.search)!.span} days</span></p>
        <a href={`#/apps/${list[0]!.app.slug}/visitors`} className="mt-auto flex h-16 items-end gap-[2px] rounded-md" aria-label={`See the visitors of ${list[0]!.app.name}`}>{days.map((n, i) => <span key={i} className={cx('min-w-0 flex-1 rounded-t-[2px]', n ? 'bg-series' : 'bg-track')} style={{ height: n ? `max(2px, ${(n / top) * 100}%)` : 2 }} />)}</a>
      </div>
    ) : <ul>{list.slice(0, 3).map((x) => <AppLine key={x.app.id} app={x.app} to="/visitors">{word(x)}</AppLine>)}</ul>}</Frame>
  )
}

// ------------------------------------------------------------------ security

export function AlertsWidget({ d, w }: WidgetProps) {
  const backup = useLastBackup()
  const o = useMemo(() => overview(d, backup), [d, backup])
  const list = o.issues.filter((i) => i.area === 'security' && (!w.app || i.appId === w.app))
  const lamp = o.lamps.find((l) => l.area === 'security')!
  const light = LAMP[lamp.light === 'off' ? 'off' : 'good']
  return <Frame d={d} w={w} title="Security" flush action={<SeeAll to="security">Open</SeeAll>}>{list.length ? <><IssueList d={d} list={list.slice(0, 5)} short />{list.length > 5 && <p className="px-5 pt-1 text-ink2">And {list.length - 5} more.</p>}</> : <p className="flex items-start gap-2.5 px-5 pb-3 text-ink2"><light.Icon aria-hidden size={18} className={cx('mt-[3px] shrink-0', lamp.light !== 'off' && 'text-good')} />{lamp.light === 'off' ? 'Nobody has looked yet. Scan your projects, or connect GitHub, to find keys in the open and packages with known holes.' : 'No leaked key and no vulnerable package that is known.'}</p>}</Frame>
}

function Dates({ list, lines }: { list: DateEvent[]; lines: number }) {
  return (
    <ul>{list.slice(0, lines).map((e) => {
      const { icon: Icon, tone } = DATE_TYPE[e.type]
      const days = daysUntil(e.date)!
      return (
        <li key={`${e.type} ${e.id ?? e.title}`}><button type="button" onClick={() => openDate(e)} className="flex min-h-12 w-full items-center gap-3 px-5 py-1 text-left transition-colors hover:bg-ink/4">
          <Icon aria-hidden size={18} className={cx('shrink-0', e.urgent ? 'text-warn' : tone)} />
          <span className="min-w-0 flex-1 truncate">{sayDate(e)}</span>
          <span className={cx('shrink-0 text-right text-[0.9rem] leading-snug', e.urgent ? 'text-warn' : 'text-ink2')}>{showDay(e.date)}<br />{days ? `in ${plural(days, 'day')}` : 'today'}</span>
        </button></li>
      )
    })}</ul>
  )
}
/** What stops working on a day: domains, keys, files and the access of AI tools. */
export function EndsWidget({ d, w }: WidgetProps) {
  const { tokens } = useFeeds()
  const { list } = useMemo(() => nextDates(d, { types: ['domain', 'key', 'access'], app: w.app, tokens: tokens ?? [] }), [d, w.app, tokens])
  return <Frame d={d} w={w} title="What runs out" flush>{list.length ? <Dates list={list} lines={7} /> : <Nothing flush button="Open domains" to="domains">Nothing ends in the next 12 months that has a date. Give domains and keys their last day, and you are told in time.</Nothing>}</Frame>
}
/** The next dates, also those of later months. Tasks have a list of their own. */
export function AheadWidget({ d, w }: WidgetProps) {
  const { tokens } = useFeeds()
  const { list } = useMemo(() => nextDates(d, { types: ['payment', 'domain', 'key', 'access'], app: w.app, tokens: tokens ?? [] }), [d, w.app, tokens])
  return <Frame d={d} w={w} title="Coming up" flush>{list.length ? <Dates list={list} lines={7} /> : <Nothing flush>Add renewal dates to services and domains, and they show up here.</Nothing>}</Frame>
}

export function OldWidget({ d, w }: WidgetProps) {
  const { old, shared } = useMemo(() => keyReview(d), [d])
  const fact = (n: number, one: string, text: string) => <div className="flex flex-col-reverse justify-end"><dt className="text-ink2">{plural(n, one).replace(/^\S+ /, '')} {text}</dt><dd className={cx('font-display text-[2.1rem] leading-tight font-semibold tracking-[-0.03em] tabular-nums', !n && 'text-ink3')}>{n}</dd></div>
  return <Frame d={d} w={w} title="Keys to replace" action={<SeeAll to="security">Open</SeeAll>}>{d.secrets.length ? <dl className="grid flex-1 grid-cols-2 content-center gap-x-6">{fact(old.length, 'key', old.length === 1 ? 'is older than half a year' : 'are older than half a year')}{fact(shared.length, 'key', shared.length === 1 ? 'is the same in several apps' : 'are the same in several apps')}</dl> : <Nothing button="Save keys" to="keys">No key is saved yet.</Nothing>}</Frame>
}

const MONTH = 30 * 86400000
export function ToolsWidget({ d, w }: WidgetProps) {
  const { counts } = useFeeds()
  const list = counts && toolWork(counts, Date.now() - MONTH)
  return (
    <Frame d={d} w={w} title="What AI tools did" flush action={<SeeAll to="activity" />}>{!list ? null : list.length ? (
      <ul>{list.slice(0, 3).map((x) => (
        <li key={x.name} className="grid min-h-11 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 px-5"><Bot aria-hidden size={18} className="text-accent-ink" /><span className="truncate font-medium">{x.name}</span><span className="text-right text-[0.92rem] leading-snug text-ink2 tabular-nums">{plural(x.changes, 'change')}<br />{plural(x.reads, 'key read')}</span></li>
      ))}</ul>
    ) : <Nothing flush button="Connect AI" to="connect">No AI tool changed anything or read a key in the last 30 days.</Nothing>}</Frame>
  )
}

// ------------------------------------------------------------------ days and notes

export function ChangedWidget({ d }: WidgetProps) {
  const { counts, log } = useFeeds()
  const today = dayOf(Date.now())
  const from = addDays(today, -29)
  const week = addDays(today, -6)
  const mine = (counts ?? []).filter((c) => isChange(c.action) && dayOf(c.at) >= from)
  const days = Array.from({ length: 30 }, (_, i) => mine.reduce((n, c) => n + (dayOf(c.at) === addDays(from, i) ? c.n : 0), 0))
  const now = mine.filter((c) => dayOf(c.at) >= week)
  const total = now.reduce((n, c) => n + c.n, 0)
  const tools = now.reduce((n, c) => n + (isTool(c.actor) ? c.n : 0), 0)
  const releases = useMemo(() => liveEvents(d).filter((e) => e.type === 'deploy' && e.state === 'ok' && !e.preview && dayOf(e.at) >= week).length, [d, week])
  // The first import is often far bigger than any other day, so very tall bars are cut.
  const top = Math.max(1, [...days].sort((a, b) => b - a)[2] ?? 1)
  return (
    <section aria-label="What changed" className="flex min-h-[400px] min-w-0 flex-col overflow-hidden rounded-2xl bg-surface shadow-card">
      <header className="flex min-h-13 items-center justify-between gap-3 pt-2 pr-3 pl-5"><h2 className="font-display text-[1.15rem] font-semibold tracking-[-0.005em]">What changed</h2><Button look="quiet" small onClick={() => go('activity')}>See all</Button></header>
      <div className="flex items-end justify-between gap-6 border-b border-line px-5 pt-1 pb-4">
        <p className="text-ink2"><strong className="font-semibold text-ink">{plural(total, 'change')}</strong>{d.connections.length > 0 && <> and <strong className="font-semibold text-ink">{plural(releases, 'release')}</strong></>}<br />in 7 days{total > 0 && tools > 0 && `, ${Math.round((tools / total) * 100)}% by your AI tools`}</p>
        <span aria-hidden className="flex h-9 w-[38%] max-w-40 items-end max-sm:hidden gap-[2px]">{days.map((n, i) => <span key={i} title={`${showDay(addDays(from, i))}: ${n}`} className={cx('flex-1 rounded-t-[2px]', n ? (i > 22 ? 'bg-mark' : 'bg-ink/30') : 'bg-track')} style={{ height: n ? `${Math.min(100, Math.max(12, (n / top) * 100))}%` : 2 }} />)}</span>
      </div>
      <div className="relative min-h-0 flex-1"><div tabIndex={0} role="region" aria-label="Latest entries" className="absolute inset-0 overflow-y-auto pt-1 pb-3">{log && <Timeline compact moments={momentsOf(d, log.slice(0, 60), (id) => getVault().get(id), { releases: true, since: log.slice(0, 60).at(-1)?.at })} />}</div></div>
    </section>
  )
}
export function ActivityWidget() {
  const { counts } = useFeeds()
  return <Card title="Activity">{counts && <ActivityGrid counts={counts} />}</Card>
}
export function CalendarWidget({ d }: WidgetProps) {
  const { tokens } = useFeeds()
  return <Calendar d={d} tokens={tokens ?? []} />
}
export const NoteWidget = ({ d, w, setUp }: WidgetProps) => (
  <Frame d={d} w={w} title="Note" action={w.text && <Button look="quiet" small onClick={setUp}>Edit</Button>}>{w.text ? <p className="[overflow-wrap:anywhere] whitespace-pre-wrap">{w.text}</p> : (
    <button type="button" onClick={setUp} className="flex flex-1 items-center justify-center gap-2.5 rounded-xl border border-dashed border-ink3/60 p-4 text-ink2 transition-colors hover:border-ink2 hover:text-ink"><NotebookPen aria-hidden size={18} />Write something down</button>
  )}</Frame>
)
