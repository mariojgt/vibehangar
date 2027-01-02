import { ArrowDown, ArrowUpRight, CalendarSearch, FolderSearch, GitCommitHorizontal, LayoutGrid, ListFilter, Plus, Rows3, Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import { categoriesOf, hasCategory, TYPE_NAME, typesOf } from '../../../shared/apptypes.ts'
import { balance, costs, groupCosts } from '../../../shared/costs.ts'
import { findApps } from '../../../shared/find.ts'
import { portfolioGraph, toMermaid } from '../../../shared/graph.ts'
import { APP_STATUSES, APP_TYPES, CATEGORIES, CATEGORY_LABEL, safeUrl, type App, type AppStatus, type AppType, type Data, type Domain, type Rec, type Service } from '../../../shared/model.ts'
import { overview, type Light } from '../../../shared/overview.ts'
import { otherHost, PROVIDER } from '../../../shared/providers.ts'
import { askable, lookedUp, lookUpAll, type LookedUp } from '../../../shared/registry.ts'
import { daysUntil, lastWorked, money, since } from '../../../shared/report.ts'
import { Canvas } from '../canvas.tsx'
import { create, edit } from '../editor.tsx'
import { Stack, appColor, AppIcon, brandVar, ProviderIcon, TypeIcon, Types } from '../icons.tsx'
import { LAMP } from '../issues.tsx'
import { say } from '../ledger.tsx'
import { Guesses, WorksWith } from '../related.tsx'
import { act, go, toast, useData } from '../store.ts'
import { FirstSteps } from '../first.tsx'
import { Breaks, Button, Card, copy, cx, Empty, Input, LITERAL, Page, Segmented, Select, Tag } from '../ui.tsx'
import { plural } from '../../../shared/text.ts'

const STATUS: Record<AppStatus, { label: string; tone: 'plain' | 'good' | 'warn' }> = {
  idea: { label: 'Idea', tone: 'plain' }, building: { label: 'Building', tone: 'warn' }, live: { label: 'Live', tone: 'good' }, paused: { label: 'Paused', tone: 'plain' }, archived: { label: 'Archived', tone: 'plain' },
}
export const StatusTag = ({ status }: { status: AppStatus }) => <Tag tone={STATUS[status]?.tone}>{STATUS[status]?.label ?? status}</Tag>
export const INTERVAL = { month: 'a month', year: 'a year', usage: 'a month, estimated', once: 'once' }

const AppIcons = ({ ids, d, except }: { ids: string[]; d: Data; except?: string }) => {
  const apps = d.apps.filter((a) => ids.includes(a.id) && a.id !== except)
  return (
    <span className="flex items-center gap-1" title={apps.map((a) => a.name).join(', ')}>
      {apps.slice(0, 5).map((a) => <AppIcon key={a.id} app={a} size={24} />)}
      {apps.length > 5 && <span className="pl-1 text-[0.87rem] text-ink2">+{apps.length - 5}</span>}
      <span className="sr-only">{apps.map((a) => a.name).join(', ')}</span>
    </span>
  )
}

const SORTS = { name: 'By name', worked: 'Last worked on', todo: 'Most to look at', cost: 'Highest cost', left: 'Leaves most' }
type Sort = keyof typeof SORTS
type View = 'cards' | 'list'
const remembered = <T extends string>(key: string, among: readonly T[]): T | undefined => among.find((x) => x === localStorage.getItem(key))
/** Cards are nice to look at. From this many on, a line for each is quicker to read. */
const MANY = 12

/** What was chosen last, for when somebody looks at one app and comes back. */
const shown: { q: string; status: AppStatus | 'all'; type: AppType | 'all'; category: string } = { q: '', status: 'all', type: 'all', category: '' }

const siteOf = (d: Data, a: Rec<App>) => d.domains.find((x) => x.appIds.includes(a.id))?.name ?? d.environments.find((e) => e.appId === a.id && e.type === 'production')?.url?.replace(/^https?:\/\//, '')

/** What both views say about an app, worked out once. */
interface Line { app: Rec<App>; site?: string; services: Rec<Service>[]; out: number; in?: number; n: number; light: Light; worked?: number }
function linesOf(d: Data): Map<string, Line> {
  const lights = new Map(overview(d).apps.map((x) => [x.app.id, x]))
  const out = new Map(groupCosts(d, costs(d), 'app').map((g) => [g.key, g.cents]))
  const income = new Map(balance(d)?.apps.map((x) => [x.app.id, x.in]))
  return new Map(d.apps.map((a) => [a.id, { app: a, site: siteOf(d, a), services: d.services.filter((s) => s.appIds.includes(a.id)), out: out.get(a.id) ?? 0, in: income.get(a.id), n: lights.get(a.id)?.n ?? 0, light: lights.get(a.id)?.light ?? 'good', worked: lastWorked(a) }]))
}
const ToDo = ({ x, short }: { x: Line; short?: boolean }) => {
  const { Icon, tone } = LAMP[x.light]
  return x.n ? <span className={cx('inline-flex items-center gap-1.5 whitespace-nowrap', tone)}><Icon size={15} aria-label={x.light === 'urgent' ? 'Urgent' : 'Warning'} />{x.n}{!short && ' to look at'}</span> : <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-ink2"><Icon size={15} aria-hidden className="text-good" />{short ? <span className="sr-only">Nothing to do</span> : 'All good'}</span>
}

function AppCard({ d, x, currency }: { d: Data; x: Line; currency: string }) {
  const { app: a, services } = x
  return (
    <li className="brand" style={brandVar(appColor(a))}>
      <a href={`#/apps/${a.slug}`} className="tint flex h-full flex-col rounded-2xl p-5 shadow-card transition-shadow hover:shadow-card-hover">
        <span className="flex items-center gap-3.5">
          <AppIcon app={a} size={48} />
          <span className="min-w-0 flex-1"><span className="line-clamp-2 font-display text-[1.25rem] leading-tight font-semibold tracking-[-0.02em]">{a.name}</span><span className="block truncate text-[0.92rem] text-ink2">{x.site ?? 'No address yet'}</span></span>
          <span className="self-start"><StatusTag status={a.status} /></span>
        </span>
        <span className="mt-3.5 line-clamp-2 text-ink2">{a.description || 'No description yet'}</span>
        <Types app={a} className="mt-3" />
        <WorksWith d={d} app={a} />
        <span className="mt-3 mb-5 block">{!!a.stack?.length && <Stack names={a.stack} max={4} />}</span>
        <span className="mt-auto flex items-center gap-4">
          <span className="relative flex flex-1 items-center gap-2.5" title={services.map((s) => s.name).join(', ')}>
            {services.length > 0 && <span className="absolute inset-x-0 top-1/2 h-[2.5px] -translate-y-1/2 rounded-full bg-(--brand)" />}
            {services.slice(0, 4).map((s) => <span key={s.id} className="relative"><ProviderIcon id={s.provider} size={28} /></span>)}
            {services.length > 4 && <span className="relative grid h-7 place-items-center rounded-lg bg-surface px-1.5 text-[0.85rem] font-medium text-ink2 shadow-card">+{services.length - 4}</span>}
            {!services.length && <span className="text-[0.92rem] text-ink3">No services yet</span>}
          </span>
          <span className="text-right leading-tight font-medium tabular-nums">{x.in !== undefined && <span className="block text-good">{say(x.in, currency)}<span className="font-normal text-ink2"> in</span></span>}{x.out ? <>{say(x.out, currency)}<span className="font-normal text-ink2">{x.in === undefined ? '/mo' : ' out'}</span></> : <span className="font-normal text-ink3">No costs</span>}</span>
        </span>
        <span className="mt-3.5 flex items-center justify-between gap-3 border-t border-ink/8 pt-3 text-[0.9rem] text-ink2"><ToDo x={x} />{x.worked && <span className="flex items-center gap-2 truncate"><GitCommitHorizontal size={15} className="shrink-0" />{since(x.worked)}</span>}</span>
      </a>
    </li>
  )
}

const COLUMNS = 'grid-cols-[minmax(0,1fr)_auto] lg:grid-cols-[minmax(0,2.2fr)_5.4rem_minmax(0,1.5fr)_5rem_8.6rem_6rem]'
const WITH_INCOME = 'grid-cols-[minmax(0,1fr)_auto] lg:grid-cols-[minmax(0,2.2fr)_5.4rem_minmax(0,1.3fr)_4rem_8.2rem_5.6rem_5.6rem_5.6rem]'
/** One line for each app, in columns that can be sorted. */
function AppLines({ d, list, sort, onSort, income, currency }: { d: Data; list: Line[]; sort: Sort; onSort: (s: Sort) => void; income: boolean; currency: string }) {
  const row = cx('grid items-center gap-x-4 px-4 sm:px-5', income ? WITH_INCOME : COLUMNS)
  const head = (s: Sort, text: string, end?: boolean) => <button type="button" aria-pressed={sort === s} title={SORTS[s]} onClick={() => onSort(s)} className={cx('-mx-1.5 flex min-h-8 items-center gap-1 rounded-md px-1.5 transition-colors hover:text-ink', end && 'justify-end', sort === s ? 'font-semibold text-ink' : 'text-ink2')}>{text}{sort === s && <ArrowDown aria-hidden size={14} className={cx('shrink-0', s === 'name' && 'rotate-180')} />}</button>
  // A small screen has no line above the list that says what the number is.
  const unit = (text: string) => <span className="block text-[0.9rem] font-normal text-ink2 lg:hidden">{text}</span>
  return (
    <div className="overflow-hidden rounded-2xl bg-surface shadow-card">
      <div role="group" aria-label="Sort by" className={cx(row, 'border-b border-line py-1.5 text-[0.92rem] max-lg:hidden')}>{head('name', 'App')}<span className="text-ink2">Status</span><span className="text-ink2">Uses</span>{head('todo', 'To do')}{head('worked', 'Last commit')}{income && <span className="text-right text-ink2">Comes in</span>}{head('cost', income ? 'Goes out' : 'A month', true)}{income && head('left', 'Left', true)}</div>
      <ul>{list.map((x) => {
        const { app: a, services } = x
        const left = (x.in ?? 0) - x.out
        return (
          <li key={a.id} className="brand border-line not-first:border-t" style={brandVar(appColor(a))}>
            <a href={`#/apps/${a.slug}`} className={cx(row, 'min-h-15 py-2 transition-colors hover:bg-ink/4')}>
              <span className="flex min-w-0 items-center gap-3"><AppIcon app={a} size={34} /><span className="min-w-0"><span className="flex items-center gap-2"><span className="truncate font-semibold">{a.name}</span><Types app={a} short className="shrink-0 text-ink2" /></span><span className="block truncate text-[0.9rem] text-ink2"><span className="lg:hidden">{STATUS[a.status].label}, {x.n ? `${x.n} to look at` : 'all good'}</span><span className="max-lg:hidden">{x.site ?? 'No address yet'}</span></span></span></span>
              <span className="max-lg:hidden"><StatusTag status={a.status} /></span>
              <span className="flex min-w-0 items-center gap-1.5 max-lg:hidden" title={services.map((s) => s.name).join(', ')}>{services.slice(0, 5).map((s) => <ProviderIcon key={s.id} id={s.provider} size={22} />)}{services.length > 5 && <span className="text-[0.88rem] text-ink2">+{services.length - 5}</span>}{!services.length && <span className="text-ink3">Nothing yet</span>}</span>
              <span className="max-lg:hidden"><ToDo x={x} short /></span>
              <span className="truncate text-ink2 max-lg:hidden">{x.worked ? since(x.worked) : <span className="text-ink3">Not known</span>}</span>
              {income && <span className="text-right tabular-nums max-lg:hidden">{x.in === undefined ? <span className="text-ink3"><span aria-hidden>–</span><span className="sr-only">Nothing</span></span> : say(x.in, currency, true)}</span>}
              <span className={cx('text-right tabular-nums', income && 'max-lg:hidden')}>{x.out ? <>{say(x.out, currency, true)}{!income && unit('a month')}</> : <span className="text-ink3">Free</span>}</span>
              {income && <span className={cx('text-right font-medium tabular-nums', left < 0 && 'text-danger')}>{say(left, currency, true)}{unit('left')}</span>}
            </a>
          </li>
        )
      })}</ul>
    </div>
  )
}

export function AppsPage() {
  const d = useData()
  const [{ q, status: filter, type, category }, set] = useState({ ...shown })
  const choose = (x: Partial<typeof shown>) => set({ ...Object.assign(shown, x) })
  const [sort, setSort] = useState<Sort>(() => remembered('sort-apps', Object.keys(SORTS) as Sort[]) ?? 'name')
  const [view, setView] = useState<View>(() => remembered('view-apps', ['cards', 'list']) ?? (d.apps.length > MANY ? 'list' : 'cards'))
  const order = (s: Sort) => (setSort(s), localStorage.setItem('sort-apps', s))
  const lines = useMemo(() => linesOf(d), [d])
  const found = useMemo(() => findApps(d, q), [d, q])
  const income = balance(d) !== undefined
  const [more, setMore] = useState(false)
  const active = [filter !== 'all', type !== 'all', category !== ''].filter(Boolean).length
  const currency = d.settings.currency
  const inStatus = found.filter((a) => (filter === 'all' ? a.status !== 'archived' : a.status === filter))
  const types = APP_TYPES.filter((t) => t === type || d.apps.some((a) => typesOf(a).includes(t)))
  const categories = categoriesOf(d.apps)
  const chosen = categories.find((c) => c.name.toLowerCase() === category.toLowerCase())?.name ?? ''
  // Each filter counts what would be left with the other ones as they are.
  const fits = (t: AppType | 'all', c: string) => inStatus.filter((a) => (t === 'all' || typesOf(a).includes(t)) && (!c || hasCategory(a, c)))
  const list = fits(type, chosen).map((a) => lines.get(a.id)!)
  const by: Record<Sort, (x: Line) => number> = { name: () => 0, worked: (x) => x.worked ?? 0, todo: (x) => (x.light === 'urgent' ? 1000 : 0) + x.n, cost: (x) => x.out, left: (x) => (x.in ?? 0) - x.out }
  // What was typed is answered with the best hit first, until somebody wants another order.
  if (sort !== 'name') list.sort((a, b) => by[sort](b) - by[sort](a))
  else if (!q.trim()) list.sort((a, b) => a.app.name.localeCompare(b.app.name))
  const sum = (f: (x: Line) => number) => list.reduce((n, x) => n + f(x), 0)
  const [comes, goes] = [sum((x) => x.in ?? 0), sum((x) => x.out)]
  const count = (s: AppStatus | 'all') => found.filter((a) => (s === 'all' ? a.status !== 'archived' : a.status === s)).length
  const add = () => create('app', {}, (id) => go(`apps/${id}`))
  return (
    <Page title="Apps" actions={d.apps.length > 0 && <><Button icon={FolderSearch} onClick={() => go('scan')}>Scan a folder</Button><Button look="primary" icon={Plus} onClick={add}>Add app</Button></>}>
      {d.apps.length === 0 ? (
        <Card><Empty bay title="No apps yet" action={<FirstSteps />}>Choose the folder that has your projects in it, pick them from GitHub or Vercel, or add one by hand.</Empty></Card>
      ) : (
        <>
          <div className="space-y-3">
            {d.apps.length > 1 && (
              <div className="flex flex-wrap items-center gap-3 max-sm:gap-2">
                <div className="relative min-w-0 flex-1 basis-64"><Search aria-hidden size={18} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-ink3" /><Input type="search" {...LITERAL} aria-label="Find an app" placeholder="Name, site or service" value={q} onChange={(e) => choose({ q: e.target.value })} className="h-11 pl-10.5" /></div>
                <Button icon={ListFilter} aria-expanded={more} onClick={() => setMore(!more)} className="h-11! sm:hidden">Filters{active > 0 && ` (${active})`}</Button>
                <div className="w-44 max-sm:w-0 max-sm:flex-1"><Select aria-label="Sort" value={sort} onChange={(e) => order(e.target.value as Sort)} className="h-11">{(Object.keys(SORTS) as Sort[]).filter((k) => income || k !== 'left').map((k) => <option key={k} value={k}>{SORTS[k]}</option>)}</Select></div>
                <Segmented label="Show as" value={view} onChange={(v) => (setView(v), localStorage.setItem('view-apps', v))} options={[{ value: 'cards', label: 'Cards', icon: <LayoutGrid size={15} /> }, { value: 'list', label: 'List', icon: <Rows3 size={15} /> }]} />
              </div>
            )}
            {/* A phone would see nothing but filters. */}
            <div className={cx('flex flex-wrap items-center gap-3', d.apps.length === 1 && list.length === 1 && active === 0 ? 'hidden' : !more && d.apps.length > 1 && 'max-sm:hidden')}>
              <Segmented label="Status" value={filter} onChange={(status) => choose({ status })} options={[{ value: 'all', label: 'All', count: count('all') }, ...APP_STATUSES.filter((s) => s === filter || d.apps.some((a) => a.status === s)).map((s) => ({ value: s, label: STATUS[s].label, count: count(s) }))]} />
              {types.length > 1 && <Segmented label="Type" value={type} onChange={(t) => choose({ type: t })} options={[{ value: 'all' as const, label: 'Every type' }, ...types.map((t) => ({ value: t, label: TYPE_NAME[t], count: fits(t, chosen).length, icon: <TypeIcon type={t} size={16} />, short: true }))]} />}
              {categories.length > 0 && <div className="w-48"><Select aria-label="Category" value={chosen} onChange={(e) => choose({ category: e.target.value })} className={cx('h-9 py-0 text-[0.93rem]', chosen && 'font-semibold')}><option value="">Every category</option>{categories.map((c) => <option key={c.name} value={c.name}>{c.name} ({fits(type, c.name).length})</option>)}</Select></div>}
            </div>
          </div>
          <Guesses d={d} />
          {list.length ? (
            <div>
              <p role="status" className="mb-2.5 text-ink2">{list.length === count('all') && filter === 'all' && !q ? plural(list.length, 'app') : `${list.length} of ${plural(d.apps.length, 'app')}`}{comes > 0 ? `. ${say(comes, currency)} comes in and ${say(goes, currency)} goes out each month` : goes > 0 && `, ${say(goes, currency)} a month`}</p>
              {view === 'list' ? <AppLines d={d} list={list} sort={sort} onSort={order} income={income} currency={currency} /> : <ul className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2 xl:grid-cols-3">{list.map((x) => <AppCard key={x.app.id} d={d} x={x} currency={currency} />)}</ul>}
            </div>
          ) : <Card><Empty title="No app fits these filters" action={<Button onClick={() => choose({ q: '', status: 'all', type: 'all', category: '' })}>Show all apps</Button>}>{q.trim() && `Nothing has “${q.trim()}” in its name, its addresses or its services.`}</Empty></Card>}
        </>
      )}
    </Page>
  )
}
export function MapPage() {
  const d = useData()
  const graph = useMemo(() => portfolioGraph(d), [d])
  const colors = useMemo(() => new Map(d.apps.map((a) => [a.id, a.color])), [d])
  return (
    <Page title="Map" sub="Services on the right are shared by several apps, the ones on the left belong to one. Point at a box to see what depends on it." actions={graph.nodes.length > 0 && <Button onClick={() => void copy(toMermaid(graph), 'Diagram copied as Mermaid')}>Copy as Mermaid</Button>}>
      {graph.nodes.length ? <Canvas graph={graph} height="h-[78vh]" appColors={colors} onOpen={(n) => (n.type === 'app' ? go(`apps/${d.apps.find((a) => a.id === n.id)?.slug}`) : d.services.some((s) => s.id === n.id) ? go(`services/${n.id}`) : edit(n.id))} /> : <Card><Empty bay title="Nothing to draw yet" action={<FirstSteps />}>The map draws itself as soon as there are apps with services.</Empty></Card>}
    </Page>
  )
}

export function ServiceRows({ list, d, hideApp }: { list: Rec<Service>[]; d: Data; hideApp?: string }) {
  return (
    <ul>{list.map((s) => {
      const url = safeUrl(s.dashboardUrl)
      const other = otherHost(s.dashboardUrl, s.provider)
      const provider = PROVIDER.get(s.provider)?.name
      const line = [s.purpose || (provider !== s.name ? provider : '') || CATEGORY_LABEL[s.category], s.account].filter(Boolean).join(', ')
      return (
        <li key={s.id} className="flex items-center border-b border-line pr-3 transition-colors last:border-0 hover:bg-ink/4">
          <a href={`#/services/${s.id}`} className="grid min-w-0 flex-1 grid-cols-[auto_1fr_auto] items-center gap-x-4 py-3 pl-5 text-left md:grid-cols-[auto_minmax(0,5fr)_minmax(0,2fr)_minmax(0,3fr)]">
            <ProviderIcon id={s.provider} size={34} />
            <span className="min-w-0"><span className="block [overflow-wrap:anywhere] md:truncate font-semibold">{s.name}</span><span className="block [overflow-wrap:anywhere] md:truncate text-[0.9rem] text-ink2"><Breaks>{line}</Breaks></span></span>
            <span className="hidden md:block">{s.appIds.length ? <AppIcons ids={s.appIds} d={d} except={hideApp} /> : <Tag tone="warn">Not used</Tag>}</span>
            <span className="text-right tabular-nums">{s.cost?.amount ? <>{money(s.cost.amount, s.cost.currency)} <span className="text-ink2 max-md:block max-md:max-w-24 max-md:text-[0.85rem]">{INTERVAL[s.cost.interval]}</span></> : <span className="text-ink3">{s.cost ? 'Free' : 'No price'}</span>}</span>
          </a>
          {url ? <a href={url} target="_blank" rel="noreferrer noopener" aria-label={`Open ${s.name} dashboard${other ? ` at ${other}` : ''}`} title={`Open ${other ?? 'dashboard'}`} className="ml-3 grid size-9 place-items-center rounded-lg text-ink3 transition-colors hover:bg-ink/8 hover:text-ink"><ArrowUpRight size={18} /></a> : <span className="ml-3 size-9" />}
        </li>
      )
    })}</ul>
  )
}

export function ServicesPage() {
  const d = useData()
  const [by, setBy] = useState<'category' | 'account'>('category')
  const groups = by === 'category'
    ? CATEGORIES.map((c) => ({ name: CATEGORY_LABEL[c], list: d.services.filter((s) => s.category === c) }))
    : [...new Set(d.services.map((s) => s.account ?? ''))].sort((a, b) => (a ? (b ? a.localeCompare(b) : -1) : 1)).map((a) => ({ name: a || 'No login saved', list: d.services.filter((s) => (s.account ?? '') === a) }))
  return (
    <Page title="Services" actions={<>
      {d.services.length > 0 && <Segmented label="Group by" value={by} onChange={setBy} options={[{ value: 'category', label: 'By type' }, { value: 'account', label: 'By login' }]} />}
      <Button look="primary" icon={Plus} onClick={() => create('service')}>Add service</Button>
    </>}>
      {d.services.length ? groups.filter((g) => g.list.length).map((g) => (
        <section key={g.name}><h2 className="mb-2.5 flex items-baseline gap-2 font-display text-[1.15rem] font-semibold">{g.name}<span className="font-normal text-ink3">{g.list.length}</span></h2><Card flush><ServiceRows list={g.list} d={d} /></Card></section>
      )) : <Card><Empty bay title="No services yet" action={d.apps.length ? undefined : <FirstSteps />}>Everything your apps pay for or sign in to: hosting, databases, email, payments, AI.</Empty></Card>}
    </Page>
  )
}

export function DomainRows({ list, d }: { list: Rec<Domain>[]; d: Data }) {
  return (
    <ul>{list.map((x) => {
      const days = daysUntil(x.expiresOn)
      const soon = days !== null && days <= 45 && !x.autoRenew
      return (
        <li key={x.id} className="border-b border-line last:border-0">
          <button type="button" onClick={() => edit(x.id)} className="grid w-full grid-cols-[1fr_auto] items-center gap-x-4 px-5 py-3 text-left transition-colors hover:bg-ink/4 md:grid-cols-[minmax(0,5fr)_minmax(0,2fr)_minmax(0,4fr)_minmax(0,2fr)]">
            <span className="min-w-0"><span className="block [overflow-wrap:anywhere] md:truncate font-semibold">{x.name}</span><span className="block [overflow-wrap:anywhere] md:truncate text-[0.9rem] text-ink2">{[x.registrar && `Bought at ${x.registrar}`, x.dnsProvider && `DNS at ${x.dnsProvider}`].filter(Boolean).join(', ') || 'Registrar not saved'}</span></span>
            <span className="hidden md:block"><AppIcons ids={x.appIds} d={d} /></span>
            <span className={cx('flex items-center justify-end gap-2 md:justify-start', !x.expiresOn && 'text-ink3')}>{x.expiresOn ? <>{soon ? <Tag tone={days < 15 ? 'bad' : 'warn'}>{days < 0 ? 'Expired' : days ? `${plural(days, 'day')} left` : 'Today'}</Tag> : <span className="text-ink2 tabular-nums max-md:text-right">{x.autoRenew ? 'Renews' : 'Expires'} <span className="whitespace-nowrap max-md:block">{x.expiresOn}</span></span>}</> : 'No expiry date'}</span>
            <span className="hidden text-right tabular-nums md:block">{x.cost?.amount ? <>{money(x.cost.amount, x.cost.currency)} <span className="text-ink2">{INTERVAL[x.cost.interval]}</span></> : x.cost ? <span className="text-ink3">Free</span> : ''}</span>
          </button>
        </li>
      )
    })}</ul>
  )
}
export function DomainsPage() {
  const d = useData()
  const list = [...d.domains].sort((a, b) => (a.expiresOn ?? '9999').localeCompare(b.expiresOn ?? '9999'))
  const [busy, setBusy] = useState(false)
  const [found, setFound] = useState<LookedUp | null>(null)
  const ask = async () => {
    setBusy(true)
    await act(async (v) => {
      const r = await lookUpAll(v, v.data.domains)
      setFound(r)
      toast(lookedUp(r))
    })
    setBusy(false)
  }
  return (
    <Page title="Domains" sub={askable(d).length > 0 && 'The registry of a domain knows when it ends. Looking it up tells the registry that somebody asked about that domain.'}
      actions={<>{askable(d).length > 0 && <Button icon={CalendarSearch} busy={busy} onClick={() => void ask()}>Look up the dates</Button>}<Button look="primary" icon={Plus} onClick={() => create('domain')}>Add domain</Button></>}>
      {found && found.warnings.length + found.failed.length > 0 && (
        <Card title="Worth a look">
          <ul className="space-y-1.5">
            {found.warnings.map((w) => <li key={w} className="font-medium text-danger">{w}</li>)}
            {found.failed.map((f) => <li key={f.name} className="text-ink2">{f.why.includes(f.name) ? f.why : `${f.name}: ${f.why}`}</li>)}
          </ul>
        </Card>
      )}
      <Card flush>{list.length ? <DomainRows list={list} d={d} /> : <Empty bay title="No domains yet">Add each domain with where you bought it and when it expires, and it shows up on the overview in time.</Empty>}</Card>
    </Page>
  )
}
