import { ArrowUpRight, CalendarSearch, FolderSearch, GitCommitHorizontal, Plus } from 'lucide-react'
import { useMemo, useState } from 'react'
import { categoriesOf, hasCategory, TYPE_NAME, typesOf } from '../../../shared/apptypes.ts'
import { portfolioGraph, toMermaid } from '../../../shared/graph.ts'
import { APP_STATUSES, APP_TYPES, CATEGORIES, CATEGORY_LABEL, safeUrl, type AppStatus, type AppType, type Data, type Domain, type Rec, type Service } from '../../../shared/model.ts'
import { otherHost, PROVIDER } from '../../../shared/providers.ts'
import { askable, lookedUp, lookUpAll, type LookedUp } from '../../../shared/registry.ts'
import { appMonthly, costReport, daysUntil, lastWorked, money, since } from '../../../shared/report.ts'
import { Canvas } from '../canvas.tsx'
import { create, edit } from '../editor.tsx'
import { Stack, appColor, AppIcon, brandVar, ProviderIcon, TypeIcon, Types } from '../icons.tsx'
import { Guesses, WorksWith } from '../related.tsx'
import { act, go, toast, useData } from '../store.ts'
import { FirstSteps } from '../first.tsx'
import { Breaks, Button, Card, copy, cx, Empty, Page, Segmented, Select, Tag } from '../ui.tsx'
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

const SORTS = { name: 'By name', worked: 'Last worked on', cost: 'Highest cost' }
type Sort = keyof typeof SORTS

/** What was chosen last, for when somebody looks at one app and comes back. */
const shown: { status: AppStatus | 'all'; type: AppType | 'all'; category: string } = { status: 'all', type: 'all', category: '' }

export function AppsPage() {
  const d = useData()
  const [{ status: filter, type, category }, set] = useState({ ...shown })
  const choose = (x: Partial<typeof shown>) => set({ ...Object.assign(shown, x) })
  const [sort, setSort] = useState<Sort>(() => (Object.hasOwn(SORTS, localStorage.getItem('sort-apps') ?? '') ? (localStorage.getItem('sort-apps') as Sort) : 'name'))
  const report = costReport(d)
  const inStatus = d.apps.filter((a) => (filter === 'all' ? a.status !== 'archived' : a.status === filter))
  const types = APP_TYPES.filter((t) => t === type || d.apps.some((a) => typesOf(a).includes(t)))
  const categories = categoriesOf(d.apps)
  const chosen = categories.find((c) => c.name.toLowerCase() === category.toLowerCase())?.name ?? ''
  // Each filter counts what would be left with the other one as it is.
  const fits = (t: AppType | 'all', c: string) => inStatus.filter((a) => (t === 'all' || typesOf(a).includes(t)) && (!c || hasCategory(a, c)))
  const list = fits(type, chosen)
  if (sort === 'worked') list.sort((a, b) => (lastWorked(b) ?? 0) - (lastWorked(a) ?? 0))
  if (sort === 'cost') list.sort((a, b) => appMonthly(report, b.id) - appMonthly(report, a.id))
  const add = () => create('app', {}, (id) => go(`apps/${id}`))
  return (
    <Page title="Apps" actions={d.apps.length > 0 && <><Button icon={FolderSearch} onClick={() => go('scan')}>Scan a folder</Button><Button look="primary" icon={Plus} onClick={add}>Add app</Button></>}>
      {d.apps.length === 0 ? (
        <Card><Empty title="No apps yet" action={<FirstSteps />}>Choose the folder that has your projects in it, pick them from GitHub or Vercel, or add one by hand.</Empty></Card>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
          <Segmented label="Status" value={filter} onChange={(status) => choose({ status })} options={[{ value: 'all', label: 'All', count: d.apps.filter((a) => a.status !== 'archived').length }, ...APP_STATUSES.map((s) => ({ value: s, label: STATUS[s].label, count: d.apps.filter((a) => a.status === s).length })).filter((o) => o.count)]} />
          {d.apps.length > 1 && <div className="w-44"><Select aria-label="Sort" value={sort} onChange={(e) => (setSort(e.target.value as Sort), localStorage.setItem('sort-apps', e.target.value))}>{Object.entries(SORTS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}</Select></div>}
          </div>
          {(types.length > 1 || categories.length > 0) && (
            <div className="-mt-2 flex flex-wrap gap-3">
              {types.length > 1 && <Segmented label="Type" value={type} onChange={(t) => choose({ type: t })} options={[{ value: 'all' as const, label: 'Every type' }, ...types.map((t) => ({ value: t, label: TYPE_NAME[t], count: fits(t, chosen).length, icon: <TypeIcon type={t} size={15} /> }))]} />}
              {categories.length > 0 && <Segmented label="Category" value={chosen} onChange={(c) => choose({ category: c })} options={[{ value: '', label: 'Every category' }, ...categories.map((c) => ({ value: c.name, label: c.name, count: fits(type, c.name).length }))]} />}
            </div>
          )}
          <Guesses d={d} />
          {!list.length && <Card><Empty title="No app fits these filters" action={<Button onClick={() => choose({ status: 'all', type: 'all', category: '' })}>Show all apps</Button>} /></Card>}
          <ul className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2 xl:grid-cols-3">{list.map((a) => {
            const services = d.services.filter((s) => s.appIds.includes(a.id))
            const site = d.domains.find((x) => x.appIds.includes(a.id))?.name ?? d.environments.find((e) => e.appId === a.id && e.type === 'production')?.url?.replace(/^https?:\/\//, '')
            const monthly = appMonthly(report, a.id)
            return (
              <li key={a.id} className="brand" style={brandVar(appColor(a))}>
                <a href={`#/apps/${a.slug}`} className="tint flex h-full flex-col rounded-2xl p-5 shadow-card transition-shadow hover:shadow-card-hover">
                  <span className="flex items-center gap-3.5">
                    <AppIcon app={a} size={48} />
                    <span className="min-w-0 flex-1"><span className="line-clamp-2 font-display text-[1.25rem] leading-tight font-semibold tracking-[-0.02em]">{a.name}</span><span className="block truncate text-[0.92rem] text-ink2">{site ?? 'No address yet'}</span></span>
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
                    <span className="text-right font-medium tabular-nums">{monthly ? <>{money(Math.round(monthly * 100) / 100, report.currency)}<span className="font-normal text-ink2">/mo</span></> : <span className="font-normal text-ink3">No costs</span>}</span>
                  </span>
                  {lastWorked(a) && <span className="mt-3.5 flex items-center gap-2 border-t border-ink/8 pt-3 text-[0.9rem] text-ink2"><GitCommitHorizontal size={15} />Last commit {since(lastWorked(a)!)}</span>}
                </a>
              </li>
            )
          })}</ul>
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
      {graph.nodes.length ? <Canvas graph={graph} height="h-[78vh]" appColors={colors} onOpen={(n) => (n.type === 'app' ? go(`apps/${d.apps.find((a) => a.id === n.id)?.slug}`) : d.services.some((s) => s.id === n.id) ? go(`services/${n.id}`) : edit(n.id))} /> : <Card><Empty title="Nothing to draw yet" action={<FirstSteps />}>The map draws itself as soon as there are apps with services.</Empty></Card>}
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
      )) : <Card><Empty title="No services yet">Everything your apps pay for or sign in to: hosting, databases, email, payments, AI.</Empty></Card>}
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
      <Card flush>{list.length ? <DomainRows list={list} d={d} /> : <Empty title="No domains yet">Add each domain with where you bought it and when it expires, and it shows up on the overview in time.</Empty>}</Card>
    </Page>
  )
}
