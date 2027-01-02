import { ArrowRight, ArrowUpRight, Boxes, Check as CheckIcon, CreditCard, FileKey, Globe, KeyRound, Lock, Minus, Sparkles, TriangleAlert, Wrench, type LucideIcon } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { TYPE_NAME, typesOf } from '../../../shared/apptypes.ts'
import { NO_RELEASES } from '../../../shared/connectors.ts'
import type { AuditCount, TokenInfo } from '../../../shared/api.ts'
import { balance, costs, groupCosts } from '../../../shared/costs.ts'
import { miniGraph } from '../../../shared/graph.ts'
import { liveEvents } from '../../../shared/live.ts'
import { APP_STATUSES, APP_TYPES, type AppStatus, type Data } from '../../../shared/model.ts'
import { AREAS, firstSteps, overview, type Light, type Overview } from '../../../shared/overview.ts'
import { checklist, CHECKS, datesBetween, dayOf, daysUntil, type Area, type Check } from '../../../shared/report.ts'
import { toolList } from '../../../shared/tools.ts'
import { sayDate } from '../../../shared/calendar.ts'
import { Calendar, DATE_TYPE, openDate } from '../calendar.tsx'
import { Canvas } from '../canvas.tsx'
import { create, edit } from '../editor.tsx'
import { AppIcon, ProviderIcon, TypeIcon } from '../icons.tsx'
import { IssueList, LAMP } from '../issues.tsx'
import { Ledger, MoneyRows, say } from '../ledger.tsx'
import { appsWithLive, ConnectPrompt, Lanes, StateCard, WALL } from '../live.tsx'
import { ActivityGrid, addDays, isChange, isTool, loadCounts, loadLog, showDay, useLastBackup, useLive } from '../log.tsx'
import { getVault, go, stepsHidden, useData } from '../store.ts'
import { Button, Card, cx, onPhone, Page, Segmented } from '../ui.tsx'
import { TaskRows } from './app.tsx'
import { momentsOf } from '../../../shared/timeline.ts'
import { Timeline } from '../timeline.tsx'
import { VisitorsCard } from './visitors.tsx'
import { MissingRates } from './money.tsx'
import { plural } from '../../../shared/text.ts'

/** From top to bottom: is everything all right, where is everything, what does it cost, what changed, and then the details. */
export function DashboardPage() {
  const d = useData()
  const counts = useLive(loadCounts)
  const tokens = useLive(() => getVault().api.json<TokenInfo[]>('GET', '/tokens'))
  const backup = useLastBackup()
  const o = useMemo(() => overview(d, backup), [d, backup])
  const open = d.tasks.filter((t) => !t.done).sort((a, b) => Number(b.priority === 'high') - Number(a.priority === 'high') || (a.due ?? '9999').localeCompare(b.due ?? '9999'))
  const wall = useMemo(() => appsWithLive(d).slice(0, 5), [d])
  if (!d.apps.length) return <Welcome />
  // In a new vault they are what matters. Later they are only what is left.
  const early = !d.secrets.length || !d.services.length
  const steps = <Steps d={d} ai={tokens?.some((t) => !t.scopes.backup)} backup={backup} />
  const two = 'grid gap-5 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]'
  return (
    <Page title="Dashboard" sub={showDay(dayOf(Date.now()), { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}>
      <Tower d={d} o={o} />
      {early && steps}
      <Inventory d={d} />
      <div className={two}><MoneyCard d={d} /><Changed d={d} counts={counts} /></div>
      {!early && steps}
      {d.connections.some((c) => !NO_RELEASES.has(c.provider)) ? <><Lanes d={d} />{wall.length > 0 && <div className={cx(WALL, 'max-sm:-mx-5 max-sm:flex max-sm:snap-x max-sm:scroll-px-5 max-sm:gap-3 max-sm:overflow-x-auto max-sm:px-5 max-sm:py-1 max-sm:*:w-[78%] max-sm:*:shrink-0 max-sm:*:snap-start')}>{wall.map(({ app, x }) => <StateCard key={app.id} app={app} x={x} />)}</div>}</> : <ConnectPrompt />}
      <Connections d={d} />
      <div className={two}>
        <Calendar d={d} tokens={tokens ?? []} />
        <div className="flex min-w-0 flex-col gap-5">
          <Card title="Open tasks" flush action={<Button look="quiet" small onClick={() => create('task', {})}>Add task</Button>}>{open.length ? <><TaskRows list={open.slice(0, 4)} apps={new Map(d.apps.map((a) => [a.id, a.name]))} />{open.length > 4 && <p className="px-5 pt-2.5 pb-1 text-ink2">And {open.length - 4} more on the pages of your apps.</p>}</> : <p className="px-5 pb-4 text-ink2">Nothing to do.</p>}</Card>
          <Ahead d={d} tokens={tokens ?? []} />
        </div>
      </div>
      <VisitorsCard d={d} />
      <div className={two}>
        <Checklist d={d} />
        <Card title="Activity">{counts && <ActivityGrid counts={counts} />}</Card>
      </div>
    </Page>
  )
}

/** What belongs to one app, drawn as what will be found. Says nothing that the text does not say. */
const PARTS: [LucideIcon, string][] = [[FileKey, '.env files'], [KeyRound, 'Keys and logins'], [Wrench, 'Services'], [Globe, 'Domains'], [CreditCard, 'Costs']]
function FoundArt() {
  return (
    <div aria-hidden className="relative mx-auto h-[300px] w-[400px] max-lg:hidden">
      <svg className="absolute inset-0 overflow-visible" width="400" height="300" fill="none" strokeLinecap="round">{PARTS.map(([, name], i) => <path key={name} d={`M112 ${134 + i * 8}C168 ${134 + i * 8} 152 ${30 + i * 60} 208 ${30 + i * 60}`} className="cable" style={{ animationDelay: `${200 + i * 90}ms` }} stroke="var(--c-accent)" strokeOpacity={0.9 - i * 0.12} strokeWidth={3} pathLength={1} />)}</svg>
      <img src="./mark.svg" alt="" width={112} height={112} className="absolute top-[94px] left-0 max-w-none" />
      {PARTS.map(([Icon, name], i) => <span key={name} className="appear absolute left-[208px] flex h-11 w-[184px] items-center gap-3 rounded-xl bg-surface px-3.5 font-medium shadow-[inset_0_0_0_1px_var(--c-line)]" style={{ top: 8 + i * 60, animationDelay: `${i * 90}ms` }}><Icon size={18} className="text-accent-ink" />{name}</span>)}
    </div>
  )
}

function Welcome() {
  const scan = { t: 'Scan a folder', b: 'Choose the folder that has your projects in it. This page finds them, with their .env files and services, and asks before it saves.', a: (look?: 'primary') => <Button look={look} onClick={() => go('scan')}>Scan a folder</Button> }
  const accounts = { t: 'Connect GitHub, Vercel or another host', b: 'Pick the projects that are yours from a list. Each one comes with its code, its address and its releases.', a: (look?: 'primary') => <Button look={look} onClick={() => go('accounts')}>Connect an account</Button> }
  // The projects are on a computer. On a phone the accounts are what works.
  const [best, next] = onPhone() ? [accounts, scan] : [scan, accounts]
  return (
    <Page title="Welcome" sub="Every app you build gets a place here, with its keys, its costs and what it still needs.">
      <section data-theme="dark" className="board dots grid items-center gap-8 overflow-hidden rounded-3xl px-5 py-8 sm:px-9 sm:py-10 lg:grid-cols-[minmax(0,1fr)_420px]">
        <div>
          <p className="text-ink2">Start here</p>
          <h2 className="mt-1 font-display text-[clamp(1.9rem,3.4vw,2.8rem)] leading-[1.06] font-semibold tracking-[-0.03em]">{best.t}</h2>
          <p className="mt-3 mb-6 max-w-[48ch] text-[1.07rem] text-ink2">{best.b}</p>
          {best.a('primary')}
          <p className="mt-7 flex items-start gap-2.5 text-ink2"><Lock aria-hidden size={17} className="mt-[3px] shrink-0 text-accent-ink" />Everything is encrypted in this browser before it is saved.</p>
        </div>
        <FoundArt />
      </section>
      <h2 className="mt-9 mb-3 font-display text-[1.35rem] font-semibold tracking-[-0.015em]">Other ways, and you can mix them</h2>
      <div className="grid gap-5 md:grid-cols-3">
        {[
          next,
          { t: 'Use an AI tool or the terminal', b: 'Connect Claude Code, Cursor or any other MCP tool, and ask it to scan your projects folder. The same scanner also works in a terminal, without AI.', a: () => <div className="flex flex-wrap gap-2"><Button onClick={() => go('connect')}>Connect AI</Button><Button onClick={() => go('connect/cli')}>Get the command</Button></div> },
          { t: 'Add an app by hand', b: 'Give it a name, then paste its .env file. Each key is linked to the service it belongs to.', a: () => <Button onClick={() => create('app', {}, (id) => go(`apps/${id}`))}>Add app</Button> },
        ].map((x) => <section key={x.t} className="flex min-w-0 flex-col rounded-2xl bg-surface p-5 shadow-card"><h3 className="font-display text-[1.15rem] leading-tight font-semibold tracking-[-0.005em]">{x.t}</h3><p className="mt-1.5 mb-4 text-ink2">{x.b}</p><div className="mt-auto">{x.a()}</div></section>)}
      </div>
    </Page>
  )
}

// ------------------------------------------------------------------ is everything all right

const FIRST = 4

/** What the tower sees: one lamp for each part, what needs somebody now, and every app with its own light. */
function Tower({ d, o }: { d: Data; o: Overview }) {
  const [area, setArea] = useState<Area | null>(null)
  const [all, setAll] = useState(false)
  const list = area ? o.issues.filter((i) => i.area === area) : o.issues
  const shown = all ? list : list.slice(0, FIRST)
  const lamp = o.lamps.find((l) => l.area === area)
  const light: Light = o.urgent ? 'urgent' : o.look ? 'look' : 'good'
  const many = o.apps.length > 8
  // Without keys, domains, prices and accounts nobody knows whether all is well.
  const dark = o.lamps.every((l) => l.light === 'off')
  return (
    <section data-theme="dark" aria-label="Is everything all right" className="board dots overflow-hidden rounded-3xl">
      <div className="grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="px-5 pt-7 pb-5 sm:px-8 sm:pt-8 lg:pr-4">
          <h2 className="font-display text-[clamp(1.9rem,3.2vw,2.7rem)] leading-[1.06] font-semibold tracking-[-0.03em]">{o.urgent ? `${plural(o.urgent, 'thing')} ${o.urgent === 1 ? 'needs' : 'need'} you now` : o.look ? 'Nothing is urgent' : dark ? 'Nothing to check yet' : 'Everything is all right'}</h2>
          <p className="mt-2.5 text-ink2">{o.look > 0 && `${o.urgent ? 'And ' : ''}${o.look} ${o.urgent ? 'more' : o.look === 1 ? 'thing' : 'things'} to look at when you have time. `}{dark ? 'Each lamp comes on when there is something for it. Watching' : 'Checked'} {[plural(o.apps.length, 'app'), d.secrets.length && plural(d.secrets.length, 'key'), d.domains.length && plural(d.domains.length, 'domain'), d.connections.length && plural(d.connections.length, 'account')].filter(Boolean).join(', ').replace(/, ([^,]*)$/, ' and $1')}.</p>
          <div role="group" aria-label="Show only one part" className="-mx-2 mt-5 grid grid-cols-2 gap-1">{o.lamps.map((l) => {
            const { Icon, look, tone } = LAMP[l.light]
            return (
              <button key={l.area} type="button" aria-pressed={area === l.area} onClick={() => (setArea(area === l.area ? null : l.area), setAll(false))} className={cx('flex min-h-13 min-w-0 items-center gap-3 rounded-xl px-2 py-1.5 text-left transition-[background-color,box-shadow]', area === l.area ? 'bg-surface shadow-[inset_0_0_0_1px_var(--c-line)]' : 'hover:bg-ink/6')}>
                <span aria-hidden className={cx('grid size-7 shrink-0 place-items-center rounded-full', look)}><Icon size={15} strokeWidth={2.6} /></span>
                <span className="min-w-0"><span className="block leading-tight font-semibold">{AREAS[l.area].name}</span><span className={cx('block truncate text-[0.9rem] leading-snug', tone)}>{l.text}</span></span>
              </button>
            )
          })}</div>
        </div>
        <div className="flex min-w-0 flex-col px-3 pb-4 sm:px-5 lg:py-5 lg:pl-3">
          <div className="flex min-h-full flex-col rounded-2xl bg-surface pt-1.5 pb-1.5">
            {lamp && <p className="flex items-center justify-between gap-3 px-4 pt-1.5 pb-1 font-semibold">{AREAS[lamp.area].name}<a href={`#/${AREAS[lamp.area].link}`} className="flex min-h-6 items-center gap-1 text-[0.92rem] font-medium text-accent-ink underline-offset-3 hover:underline">Open the page<ArrowRight size={15} /></a></p>}
            {shown.length ? (
              <IssueList d={d} list={shown} short={!all} />
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center gap-1 px-6 py-10 text-center">
                <span aria-hidden className={cx('mb-2 grid size-12 place-items-center rounded-full', LAMP[lamp?.light ?? light].look)}>{lamp?.light === 'off' ? <Minus size={24} /> : <CheckIcon size={24} strokeWidth={2.4} />}</span>
                <p className="font-semibold">{lamp?.light === 'off' ? lamp.text : lamp ? 'Nothing to do here' : 'Nothing needs you'}</p>
                <p className="max-w-[44ch] text-ink2">{lamp?.light === 'off' ? 'So nobody can tell whether it is all right.' : lamp ? `${lamp.text}.` : 'Broken releases, domains that run out, missing keys and money for nothing show up here.'}</p>
              </div>
            )}
            {list.length > FIRST && <button type="button" onClick={() => setAll(!all)} className="mx-2 mt-auto min-h-10 rounded-lg px-2 text-left font-medium text-ink2 transition-colors hover:bg-ink/5 hover:text-ink">{all ? 'Show fewer' : `Show all ${list.length}`}</button>}
          </div>
        </div>
      </div>
      <nav aria-label="Apps and their state" className="runway relative px-3 pt-4 pb-3 sm:px-6">
        <ul className={cx('flex flex-wrap', many ? 'gap-1' : 'gap-x-2 gap-y-1')}>{o.apps.map(({ app, light: l, text, n }) => {
          const { Icon, look } = LAMP[l]
          return (
            <li key={app.id}><a href={`#/apps/${app.slug}`} title={`${app.name}: ${text}`} className={cx('flex items-center rounded-xl transition-colors hover:bg-ink/6', many ? 'p-1.5' : 'min-h-11 gap-3 py-1 pr-3 pl-1.5')}>
              <span className="relative"><AppIcon app={app} size={30} />{l !== 'good' && <span aria-hidden className={cx('absolute -right-1.5 -bottom-1 grid size-4 place-items-center rounded-full ring-2 ring-bg', look)}><Icon size={10} strokeWidth={3} /></span>}</span>
              <span className={many ? 'sr-only' : 'font-medium'}>{app.name}<span className="sr-only">: {n ? `${n} to look at${l === 'urgent' ? ', urgent' : ''}` : 'nothing to do'}</span></span>
            </a></li>
          )
        })}</ul>
      </nav>
    </section>
  )
}

/** How far somebody is with a new vault. Goes away when all is done, or when they have seen enough of it. */
function Steps({ d, ai, backup }: { d: Data; ai?: boolean; backup?: number | null }) {
  const [hidden, setHidden] = useState(stepsHidden.get)
  if (hidden || ai === undefined || backup === undefined) return null
  const list = firstSteps(d, { ai, backup: !!backup })
  const done = list.filter((s) => s.done).length
  if (done === list.length) return null
  return (
    <Card title={`Set up: ${done} of ${list.length} done`} action={<Button look="quiet" small onClick={() => (stepsHidden.set(), setHidden(true))}>Hide</Button>}>
      <div aria-hidden className="mb-4 flex gap-1">{list.map((s) => <span key={s.id} className={cx('h-1.5 flex-1 rounded-full', s.done ? 'bg-accent' : 'bg-track')} />)}</div>
      <ul className="grid gap-x-6 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">{list.map((s) => (
        <li key={s.id}>{s.done
          ? <p className="flex min-h-11 items-center gap-3 px-2 text-ink2"><span className="grid size-6 shrink-0 place-items-center rounded-full bg-soft text-accent-ink"><CheckIcon size={14} strokeWidth={3} aria-label="Done" /></span>{s.title}</p>
          : <a href={`#/${s.link}`} className="group flex min-h-11 items-start gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-ink/4"><span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full border border-ink3 text-ink2 transition-colors group-hover:border-transparent group-hover:bg-accent group-hover:text-on-accent"><ArrowRight size={13} strokeWidth={2.6} /></span><span><span className="block font-medium">{s.title}</span><span className="block text-[0.92rem] text-ink2">{s.text}</span></span></a>}</li>
      ))}</ul>
    </Card>
  )
}

// ------------------------------------------------------------------ where everything is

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
function Inventory({ d }: { d: Data }) {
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

// ------------------------------------------------------------------ money, and what changed

const TOP = 6
/** What is paid and for what. The rows and the rest add up to the number on top. */
function MoneyCard({ d }: { d: Data }) {
  const [by, setBy] = useState<'service' | 'app'>('service')
  const c = costs(d)
  const b = balance(d)
  const earns = new Map(b?.apps.map((x) => [x.app.id, x.in]))
  const groups = useMemo(() => groupCosts(d, c, by), [d, c, by])
  const today = dayOf(Date.now())
  const next = datesBetween(d, today, addDays(today, 365)).find((e) => (e.type === 'payment' || e.type === 'domain') && e.cost?.amount)
  if (!c.rows.length) return <Card title="What you pay" className="flex flex-col"><p className="mb-4 max-w-[52ch] text-ink2">Nothing has a price yet. Add what you pay to a service or a domain, and see here what each app costs you.</p><Button icon={CreditCard} onClick={() => go('services')}>Open services</Button><div className="mt-3"><MissingRates list={[...new Set(c.unknown.map((l) => l.cost.currency))]} /></div></Card>
  const top = groups.length > TOP + 1 ? groups.slice(0, TOP) : groups
  const rest = groups.slice(top.length)
  const app = (id: string) => d.apps.find((a) => a.id === id)
  const rows: Parameters<typeof MoneyRows>[0]['rows'] = top.map((g) => {
    const a = app(g.key)
    const row = g.items[0]!.row
    const used = by === 'service' ? d.apps.filter((x) => row.appIds.includes(x.id)) : []
    return {
      key: g.key, cents: g.cents, name: by === 'app' ? g.name || 'No app' : row.name,
      icon: by === 'app' ? (a ? <AppIcon app={a} size={24} /> : <span className="size-6 shrink-0 rounded-md border border-dashed border-ink3" />) : row.type === 'domain' ? <span className="grid size-6 shrink-0 place-items-center rounded-md bg-soft text-accent-ink"><Globe size={14} /></span> : <ProviderIcon id={row.provider} size={24} />,
      side: by === 'service' ? <span className="text-[0.9rem] text-ink2 max-sm:hidden">{used.length === 1 ? used[0]!.name : used.length ? plural(used.length, 'app') : 'No app'}</span> : <span className="text-[0.9rem] text-ink2 max-sm:hidden">{earns.has(g.key) ? `${say(earns.get(g.key)!, c.currency)} comes in` : plural(g.items.length, 'item')}</span>,
      to: () => (by === 'app' ? go(a ? `apps/${a.slug}/services` : 'costs') : row.type === 'domain' ? edit(row.id) : go(`services/${row.id}`)),
    }
  })
  if (rest.length) rows.push({ key: 'rest', cents: rest.reduce((n, g) => n + g.cents, 0), name: `${rest.length} more`, icon: <span className="grid size-6 shrink-0 place-items-center rounded-md bg-ink/6 text-[0.8rem] text-ink2">+</span>, rest: true, to: () => go('costs') })
  return (
    <Card title="Money" className="flex flex-col" action={<Segmented label="Put together by" value={by} onChange={setBy} options={[{ value: 'service', label: 'By service' }, { value: 'app', label: 'By app' }]} />}>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-x-8 gap-y-2">
        <Ledger income={b && { cents: b.in }} out={{ cents: c.total }} currency={c.currency} />
        <p className="text-ink2">{say(costs(d, 'year').total, c.currency)} {b ? 'goes out in a year' : 'a year'}{next && <><br />Next: {next.title}, {say(Math.round(next.cost!.amount * 100), next.cost!.currency)} on {showDay(next.date)}</>}</p>
      </div>
      <div className="-mx-2"><MoneyRows rows={rows} currency={c.currency} /></div>
      <MissingRates list={[...new Set(c.unknown.map((l) => l.cost.currency))]} />
      <div className="mt-3 flex items-center justify-between gap-4 border-t border-line pt-3"><Button look="quiet" small className="-ml-3" onClick={() => go('costs')}>See the full breakdown</Button><p className="tabular-nums"><span className="mr-3 text-ink2">Total</span><strong className="font-semibold">{say(c.total, c.currency, true)}</strong></p></div>
    </Card>
  )
}

function Changed({ d, counts }: { d: Data; counts: AuditCount[] | null }) {
  const log = useLive(loadLog)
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
    <section aria-label="What changed" className="flex min-h-[440px] min-w-0 flex-col overflow-hidden rounded-2xl bg-surface shadow-card">
      <header className="flex min-h-13 items-center justify-between gap-3 pt-2 pr-3 pl-5"><h2 className="font-display text-[1.15rem] font-semibold tracking-[-0.005em]">What changed</h2><Button look="quiet" small onClick={() => go('activity')}>See all</Button></header>
      <div className="flex items-end justify-between gap-6 border-b border-line px-5 pt-1 pb-4">
        <p className="text-ink2"><strong className="font-semibold text-ink">{plural(total, 'change')}</strong>{d.connections.length > 0 && <> and <strong className="font-semibold text-ink">{plural(releases, 'release')}</strong></>}<br />in 7 days{total > 0 && tools > 0 && `, ${Math.round((tools / total) * 100)}% by your AI tools`}</p>
        <span aria-hidden className="flex h-9 w-[38%] max-w-40 items-end max-sm:hidden gap-[2px]">{days.map((n, i) => <span key={i} title={`${showDay(addDays(from, i))}: ${n}`} className={cx('flex-1 rounded-t-[2px]', n ? (i > 22 ? 'bg-mark' : 'bg-ink/30') : 'bg-track')} style={{ height: n ? `${Math.min(100, Math.max(12, (n / top) * 100))}%` : 2 }} />)}</span>
      </div>
      <div className="relative min-h-0 flex-1"><div tabIndex={0} role="region" aria-label="Latest entries" className="absolute inset-0 overflow-y-auto pt-1 pb-3">{log && <Timeline compact moments={momentsOf(d, log.slice(0, 60), (id) => getVault().get(id), { releases: true, since: log.slice(0, 60).at(-1)?.at })} />}</div></div>
    </section>
  )
}

/** The next dates, also those of later months. Tasks have a list of their own. */
function Ahead({ d, tokens }: { d: Data; tokens: TokenInfo[] }) {
  const today = dayOf(Date.now())
  const list = datesBetween(d, today, addDays(today, 365), tokens).filter((e) => e.type !== 'task')
  // A service that is paid every month is there once.
  const seen = new Set<string>()
  const next = list.filter((e) => !seen.has(e.type + e.title) && seen.add(e.type + e.title)).slice(0, 5)
  return (
    <Card title="Coming up" flush className="flex-1">{next.length ? (
      <ul>{next.map((e) => {
        const { icon: Icon, tone } = DATE_TYPE[e.type]
        const days = daysUntil(e.date)!
        return (
          <li key={e.type + e.title}><button type="button" onClick={() => openDate(e)} className="flex min-h-12 w-full items-center gap-3 px-5 py-1.5 text-left transition-colors hover:bg-ink/4">
            <Icon aria-hidden size={18} className={cx('shrink-0', e.urgent ? 'text-warn' : tone)} />
            <span className="min-w-0 flex-1"><span className="block truncate">{sayDate(e)}</span></span>
            <span className={cx('shrink-0 text-right text-[0.9rem] leading-snug', e.urgent ? 'text-warn' : 'text-ink2')}>{showDay(e.date)}<br />{days ? `in ${plural(days, 'day')}` : 'today'}</span>
          </button></li>
        )
      })}</ul>
    ) : <p className="px-5 pb-4 text-ink2">Add renewal dates to services and domains, and they show up here.</p>}</Card>
  )
}

/** The busiest apps and services as cables on a board. */
function Connections({ d }: { d: Data }) {
  const graph = useMemo(() => miniGraph(d, innerWidth < 640 ? 70 : innerWidth < 1280 ? 200 : 400), [d])
  const colors = useMemo(() => new Map(d.apps.map((a) => [a.id, a.color])), [d])
  if (!graph.edges.length) return null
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

// ------------------------------------------------------------------ what is written down

const STATE = {
  done: { Icon: CheckIcon, look: 'bg-soft text-accent-ink' },
  problem: { Icon: TriangleAlert, look: 'bg-warn-soft text-warn' },
  missing: { Icon: Minus, look: 'bg-ink/5 text-ink3' },
}
const TAB: Record<Check, string> = { code: '', live: '/setup', domain: '/domains', keys: '/needs', setup: '/setup', prices: '/services' }
function Checklist({ d }: { d: Data }) {
  const [all, setAll] = useState(false)
  // With many apps the ones that miss the most come first.
  const list = useMemo(() => { const x = checklist(d); return x.length > 8 ? x.sort((a, b) => a.done - b.done) : x }, [d])
  const rows = all ? list : list.slice(0, 8)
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
      {list.length > 8 && <Button look="quiet" small className="mt-1 ml-3" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${list.length}`}</Button>}
    </Card>
  )
}
