import { Check, ChevronDown, ClipboardPaste, Code, Columns3, Copy, Download, ExternalLink, Eye, EyeOff, FileUp, FolderGit2, FolderOpen, GitCommitHorizontal, Pencil, Plus, Search, ShieldAlert, Trash2, WandSparkles } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { newId } from '../../../shared/crypto.ts'
import { formatDotenv, VARIABLE_NAME } from '../../../shared/dotenv.ts'
import { EDITORS, openLink, type Editor } from '../../../shared/editors.ts'
import { appGraph, drawn, toMermaid, type GraphNode } from '../../../shared/graph.ts'
import { isDead } from '../../../shared/alive.ts'
import { CATEGORIES, CATEGORY_LABEL, type App, type Data, type Domain, type Environment, type FileEntry, type Rec, type Secret, type Service, type Task } from '../../../shared/model.ts'
import { environmentsOf, variables, variablesOf } from '../../../shared/lookup.ts'
import { Conflict, saveChanges, saveNew } from '../../../shared/forms.ts'
import { partFor, readPasted } from '../../../shared/paste.ts'
import { deleteRecord, readVariables, renderDotenv, setVariables } from '../../../shared/ops.ts'
import { providerOfServer, PROVIDERS, providerForKey } from '../../../shared/providers.ts'
import { appLive } from '../../../shared/live.ts'
import { appNeeds } from '../../../shared/needs.ts'
import { appMonthly, costReport, daysUntil, incomeReport, lastWorked, money, since } from '../../../shared/report.ts'
import { Canvas } from '../canvas.tsx'
import { create, edit } from '../editor.tsx'
import { History } from '../history.tsx'
import { Stack, appColor, AppIcon, brandVar, ProviderIcon, Types } from '../icons.tsx'
import { AppState } from '../live.tsx'
import { showDay } from '../log.tsx'
import { Markdown } from '../markdown.tsx'
import { AppLeaks } from '../leaks.tsx'
import { Guesses, Related } from '../related.tsx'
import { AppActivity } from '../timeline.tsx'
import { ActionsCards, HostCards } from '../host-keys.tsx'
import { act, editor, getVault, go, message, toast, useData } from '../store.ts'
import { Breaks, Button, Card, ConfirmButton, copy, CopyButton, cx, Dialog, download, Empty, Ext, Field, IconButton, Input, LastDay, LinkButton, LITERAL, Refused, Segmented, Select, Tag, Textarea, useBusy, useShown } from '../ui.tsx'
import { plural } from '../../../shared/text.ts'
import { DomainRows, ServiceRows, StatusTag } from './lists.tsx'
import { NeedsTab } from './needs.tsx'
import { ReleasesTab } from './releases.tsx'
import { Earns } from '../income.tsx'
import { VisitorsTab } from './visitors.tsx'

const TABS = { map: 'Map', needs: 'Needs', releases: 'Releases', visitors: 'Visitors', setup: 'Setup', variables: 'Variables', services: 'Services', domains: 'Domains', files: 'Files', tasks: 'Tasks', activity: 'Activity' }
type Tab = keyof typeof TABS

export function AppPage({ slug, tab = 'map' }: { slug: string; tab?: string }) {
  const d = useData()
  const app = d.apps.find((a) => a.slug === slug || a.id === slug)
  const current: Tab = tab in TABS ? (tab as Tab) : 'map'
  const tabs = useRef<HTMLElement>(null)
  // On a phone they do not fit next to each other, and the one that is open should be in view.
  useEffect(() => {
    const row = tabs.current
    const at = row?.querySelector('[aria-current]')?.getBoundingClientRect()
    if (row && at) row.scrollLeft += at.left + at.width / 2 - row.getBoundingClientRect().left - row.clientWidth / 2
  }, [current])
  if (!app) return <Empty title="This app does not exist" action={<Button onClick={() => go('apps')}>See all apps</Button>}>It may have been renamed or deleted.</Empty>

  const report = costReport(d)
  const counts: Partial<Record<Tab, number>> = {
    needs: appNeeds(d, app).missing.length,
    variables: new Set(variablesOf(d, app.id).map((s) => s.key)).size,
    services: d.services.filter((s) => s.appIds.includes(app.id)).length,
    domains: d.domains.filter((x) => x.appIds.includes(app.id)).length,
    files: d.files.filter((f) => f.appId === app.id).length,
    tasks: d.tasks.filter((t) => t.appId === app.id && !t.done).length,
  }
  const live = appLive(d, app.id)
  const earns = incomeReport(d)?.apps.find((x) => x.app.id === app.id && x.income.rows.length)?.income
  const site = d.environments.find((e) => e.appId === app.id && e.type === 'production' && e.url)?.url
  return (
    <div className="brand" style={brandVar(appColor(app))}>
    <div className="band">
    <div className="mx-auto max-w-[1380px] px-5 pt-8 sm:px-8">
      <header className="flex flex-wrap items-center gap-x-5 gap-y-4">
        <AppIcon app={app} size={68} />
        <div className="min-w-0 flex-1 basis-60">
          <h1 className="flex flex-wrap items-center gap-x-3 gap-y-1 font-display text-[2.4rem] leading-[1.05] font-semibold tracking-[-0.03em]">{app.name}<StatusTag status={app.status} /></h1>
          <p className="mt-1 text-ink2">{app.description || 'No description yet.'}</p>
          <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 empty:hidden">
            <Types app={app} />
            {!!app.stack?.length && <Stack names={app.stack} />}
            {!!app.labels?.length && <span className="flex flex-wrap gap-1.5">{app.labels.map((l) => <Tag key={l}>{l}</Tag>)}</span>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {live.rows.length > 0 && <a href={`#/apps/${app.slug}/releases`} className="mr-2 rounded-lg px-1 py-2 underline-offset-3 hover:underline"><AppState x={live} /></a>}
          {earns && <Earns x={earns} currency={report.currency} />}
          <p className="mr-2 text-right leading-tight"><span className="font-display text-[1.5rem] font-semibold tracking-[-0.02em] tabular-nums">{money(round(appMonthly(report, app.id)), report.currency)}</span><span className="text-ink2">{earns ? ' costs' : ' a month'}</span></p>
          {site && <LinkButton href={site} icon={ExternalLink}>Open site</LinkButton>}
          {app.repos?.[0] && <LinkButton href={app.repos[0].url} icon={FolderGit2}>Code</LinkButton>}
          <Button icon={Pencil} onClick={() => edit(app.id)}>Edit</Button>
        </div>
      </header>
      <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-1 text-[0.94rem] text-ink2 empty:mt-0"><Whereabouts app={app} /><Related d={d} app={app} /></div>
      <Guesses d={d} app={app} />
      <nav ref={tabs} aria-label="App sections" className="-mx-3 mt-4 flex gap-1 overflow-x-auto">
        {(Object.keys(TABS) as Tab[]).map((t) => (
          <a key={t} href={`#/apps/${app.slug}/${t}`} aria-current={t === current ? 'page' : undefined} className={cx('flex h-11 items-center gap-1.5 rounded-t-xl px-3.5 font-medium whitespace-nowrap transition-colors', t === current ? 'bg-bg text-ink' : 'text-ink2 hover:text-ink')}>
            {TABS[t]}{counts[t] ? <span className="text-ink3 tabular-nums">{counts[t]}</span> : null}
          </a>
        ))}
      </nav>
    </div>
    </div>
    <div className="mx-auto max-w-[1380px] px-5 pt-6 pb-16 sm:px-8">
      {current === 'map' && <MapTab app={app} d={d} />}
      {current === 'needs' && <NeedsTab app={app} d={d} />}
      {current === 'releases' && <ReleasesTab app={app} d={d} />}
      {current === 'visitors' && <VisitorsTab app={app} d={d} />}
      {current === 'setup' && <SetupTab app={app} d={d} />}
      {current === 'variables' && <VariablesTab app={app} d={d} />}
      {current === 'services' && <ServicesTab app={app} d={d} />}
      {current === 'domains' && <DomainsTab app={app} d={d} />}
      {current === 'files' && <FilesTab app={app} d={d} />}
      {current === 'tasks' && <TasksTab app={app} d={d} />}
      {current === 'activity' && <AppActivity key={app.id} app={app} />}
    </div>
    </div>
  )
}
type TabProps = { app: Rec<App>; d: Data }

/** The first answer to "where is it": the folder that was used last, and when that was. */
function Whereabouts({ app }: { app: Rec<App> }) {
  const copy1 = app.copies?.toSorted((a, b) => (b.worked ?? 0) - (a.worked ?? 0) || b.seen - a.seen)[0]
  const path = copy1?.path ?? app.localPath
  const worked = lastWorked(app)
  if (!path && !worked) return null
  return (
    <>
      {path && <button type="button" title="Copy the folder" onClick={() => void copy(path, 'Folder copied')} className="group flex min-h-8 min-w-0 items-center gap-2 text-left hover:text-ink"><FolderOpen size={16} className="shrink-0" /><span className="font-mono text-[0.9em] [overflow-wrap:anywhere]">{path}</span>{copy1 && <span>on {copy1.computer}</span>}</button>}
      {path && <OpenFolder path={path} computer={copy1?.computer} />}
      {worked && <span className="flex items-center gap-2" title={new Date(worked).toLocaleString('en', { dateStyle: 'long', timeStyle: 'short' })}><GitCommitHorizontal size={16} className="shrink-0" />Last commit {since(worked)}</span>}
    </>
  )
}

/** Opens the folder in a program on this computer. It asks which one the first time. */
function OpenFolder({ path, computer }: { path: string; computer?: string }) {
  const [open, setOpen] = useState(false)
  const links = (Object.keys(EDITORS) as Editor[]).flatMap((id) => openLink(id, path) ? [{ id, href: openLink(id, path)! }] : [])
  const mine = links.find((x) => x.id === editor.get())
  if (!links.length) return null
  return (
    // A phone has none of these folders.
    <span className="flex items-center max-sm:hidden">
      {mine && <a href={mine.href} className="flex min-h-8 items-center gap-2 hover:text-ink"><Code size={16} className="shrink-0" />Open in {EDITORS[mine.id]}</a>}
      {mine ? <IconButton icon={ChevronDown} label="Open with another program" onClick={() => setOpen(true)} /> : <button type="button" onClick={() => setOpen(true)} className="flex min-h-8 items-center gap-2 hover:text-ink"><Code size={16} className="shrink-0" />Open in…</button>}
      <Dialog kind="modal" open={open} onClose={() => setOpen(false)} title="Open the folder in">
        <ul className="-mx-2">{links.map((x) => (
          <li key={x.id}><a href={x.href} onClick={() => (editor.set(x.id), setOpen(false))} className="flex min-h-11 items-center justify-between rounded-lg px-2 font-medium text-ink hover:bg-ink/5">{EDITORS[x.id]}{x.id === mine?.id && <Check size={16} aria-label="Used last" />}</a></li>
        ))}</ul>
        <p className="mt-3 text-[0.92rem] text-ink2">This works on {computer ? `${computer}, the computer with this folder` : 'the computer with this folder'}, when the program is installed there. The next time one click is enough.</p>
      </Dialog>
    </span>
  )
}
const round = (n: number) => Math.round(n * 100) / 100

// ------------------------------------------------------------------ map

function MapTab({ app, d }: TabProps) {
  const graph = useMemo(() => appGraph(d, app), [d, app])
  const colors = useMemo(() => new Map(d.apps.map((a) => [`app:${a.id}`, appColor(a)])), [d])
  const open = (n: GraphNode) => {
    if (n.type === 'files') go(`apps/${app.slug}/files`)
    else if (n.type === 'app' && n.recordId !== app.id) go(`apps/${d.apps.find((a) => a.id === n.recordId)!.slug}/map`)
    else edit(n.recordId ?? app.id)
  }
  const connect = (from: GraphNode, to: GraphNode) => {
    const pair = [from, to]
    const env = pair.find((n) => n.type === 'environment')
    const domain = pair.find((n) => n.type === 'domain')
    const service = pair.find((n) => n.type === 'service')
    if (env && domain) return void act((v) => v.patch<Domain>(domain.id, { environmentId: env.id }), `${domain.title} points to ${env.title}`)
    if (env && service && d.services.find((s) => s.id === service.id)?.category === 'hosting') return void act((v) => v.patch<Environment>(env.id, { hostId: service.id }), `${env.title} runs on ${service.title}`)
    if (graph.edges.some((e) => e.from === from.id && e.to === to.id && !e.dashed)) return toast('These two are connected already.')
    void act((v) => v.patch<App>(app.id, { connections: [...drawn(app), { from: from.id, to: to.id }] }), 'Connected')
  }
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_264px]">
      <div className="min-w-0">
        <Canvas
          graph={graph}
          appColors={colors}
          height="h-[70vh] min-h-[440px] lg:h-[calc(100dvh-20rem)]"
          onOpen={open}
          onMove={(layout) => void act((v) => v.patch<App>(app.id, { layout }))}
          onConnect={connect}
          onDisconnect={(e) => void act((v) => v.patch<App>(app.id, { connections: drawn(app).filter((c) => c.from !== e.from || c.to !== e.to) }), 'Connection removed')}
        />
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <p className="flex-1 basis-64 text-[0.9rem] text-ink2">Click a box to edit it, drag to move it, or drag from the dot on its right edge to connect it.</p>
          {app.layout && <Button look="quiet" small onClick={() => void act((v) => v.patch<App>(app.id, { layout: undefined }), 'Layout tidied')}>Tidy layout</Button>}
          <Button look="quiet" small onClick={() => void copy(toMermaid(graph), 'Diagram copied as Mermaid')}>Copy as Mermaid</Button>
        </div>
      </div>
      <Palette app={app} d={d} />
    </div>
  )
}

function Palette({ app, d }: TabProps) {
  const [q, setQ] = useState('')
  const match = (s: string) => s.toLowerCase().includes(q.trim().toLowerCase())
  const yours = d.services.filter((s) => !s.appIds.includes(app.id) && match(`${s.name} ${s.provider}`))
  const catalog = PROVIDERS.filter((p) => match(`${p.name} ${p.id} ${CATEGORY_LABEL[p.category]}`))
  const row = 'flex h-10 w-full items-center gap-2.5 rounded-lg px-2 text-left font-medium transition-[background-color,scale] hover:bg-ink/6 active:scale-[0.98]'
  return (
    <aside className="flex max-h-[70vh] min-h-[440px] flex-col lg:max-h-[calc(100dvh-20rem)] rounded-2xl bg-surface shadow-card">
      <div className="p-3 pb-2">
        <h2 className="mb-2 px-1 font-semibold">Add to this app</h2>
        <div className="relative">
          <Search size={16} className="pointer-events-none absolute top-3 left-3 text-ink3" />
          <Input aria-label="Search services" placeholder="Search services" value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" />
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {!q && (
          <div className="mb-2 grid grid-cols-3 gap-1.5 px-1 pt-1">
            <Button small onClick={() => create('environment', { appId: app.id })}>Env</Button>
            <Button small onClick={() => create('domain', { appIds: [app.id] })}>Domain</Button>
            <Button small onClick={() => edit(app.id)}>Repo</Button>
          </div>
        )}
        {yours.length > 0 && <p className="px-2 pt-2 pb-1 text-[0.87rem] text-ink3">Already in your vault</p>}
        {yours.slice(0, q ? 20 : 5).map((s) => (
          <button key={s.id} type="button" className={row} onClick={() => void act((v) => v.patch<Service>(s.id, { appIds: [...s.appIds, app.id] }), `${s.name} linked`)}>
            <ProviderIcon id={s.provider} size={24} /><span className="min-w-0 flex-1 truncate">{s.name}</span><span className="text-[0.84rem] text-ink3">Link</span>
          </button>
        ))}
        {CATEGORIES.map((c) => {
          const of = catalog.filter((p) => p.category === c)
          return of.length > 0 && (
            <section key={c} aria-label={CATEGORY_LABEL[c]}>
              <h3 className="px-2 pt-3 pb-1 text-[0.87rem] text-ink3">{CATEGORY_LABEL[c]}</h3>
              {of.map((p) => (
                <button key={p.id} type="button" className={row} onClick={() => create('service', { provider: p.id, name: p.name, category: p.category, dashboardUrl: p.dashboard, appIds: [app.id] })}>
                  <ProviderIcon id={p.id} size={24} /><span className="truncate">{p.name}</span>
                </button>
              ))}
            </section>
          )
        })}
        <button type="button" className={row} onClick={() => create('service', { provider: q.trim(), name: q.trim(), appIds: [app.id] })}>
          <span className="grid size-6 place-items-center rounded-md bg-ink/8"><Plus size={15} /></span><span className="truncate">{q.trim() ? `Add "${q.trim()}"` : 'Something else'}</span>
        </button>
      </div>
    </aside>
  )
}

// ------------------------------------------------------------------ setup

function SetupTab({ app, d }: TabProps) {
  const envs = environmentsOf(d, app.id)
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="space-y-5">
        <Card title="How to set it up" action={<Button look="quiet" small icon={Pencil} onClick={() => edit(app.id)}>Edit</Button>}>
          {app.setup ? <Markdown text={app.setup} /> : <p className="text-ink2">Nothing written yet. Edit the app to add steps, or ask your AI tool: "write the setup steps for {app.name} in Vibehangar".</p>}
        </Card>
        {app.notes && <Card title="Notes"><Markdown text={app.notes} /></Card>}
        <AiCard app={app} />
      </div>
      <div className="space-y-5">
        <Card title="Where it lives">
          <dl className="space-y-3">
            {app.repos?.map((r) => <Fact key={r.url} name="Repository"><Ext href={r.url}>{r.url.replace(/^https?:\/\//, '')}</Ext></Fact>)}
            {(app.copies?.length ? app.copies : app.localPath ? [{ computer: '', path: app.localPath, worked: undefined, seen: 0 }] : []).map((c) => (
              <Fact key={c.computer} name={c.computer ? `Folder on ${c.computer}` : 'Folder'}>
                <span className="flex items-start gap-1"><code className="flex-1 font-mono text-[0.87rem]">{c.path}</code><span className="-my-1.5"><CopyButton text={c.path} label={c.computer ? `Copy folder on ${c.computer}` : 'Copy folder'} /></span></span>
                {!!c.seen && <span className="block text-[0.9rem] text-ink2">{c.worked ? `Last commit ${since(c.worked)}, scanned` : 'Scanned'} {since(c.seen)}</span>}
              </Fact>
            ))}
            {app.links?.map((l) => <Fact key={l.url} name={l.label || 'Link'}><Ext href={l.url}>{l.url.replace(/^https?:\/\//, '')}</Ext></Fact>)}
            {!app.repos?.length && !app.localPath && !app.copies?.length && <p className="text-ink2">No repository or folder saved.</p>}
          </dl>
        </Card>
        <Card title="Environments" flush action={<Button look="quiet" small icon={Plus} onClick={() => create('environment', { appId: app.id })}>Add</Button>}>
          {envs.length ? envs.map((e) => (
            <button key={e.id} type="button" onClick={() => edit(e.id)} className="block w-full px-5 py-2.5 text-left transition-colors hover:bg-ink/4">
              <span className="flex items-baseline justify-between gap-3"><span className="font-medium">{e.name}</span><span className="text-[0.87rem] text-ink2">{d.services.find((s) => s.id === e.hostId)?.name}</span></span>
              {e.url && <span className="block truncate text-[0.9rem] text-ink2">{e.url.replace(/^https?:\/\//, '')}</span>}
            </button>
          )) : <p className="px-5 pb-3 text-ink2">None yet.</p>}
        </Card>
        {envs.filter((e) => e.deploy).map((e) => <Card key={e.id} title={`Deploy ${e.name}`}><Markdown text={e.deploy!} /></Card>)}
      </div>
    </div>
  )
}

const SKILL_KINDS = { skill: 'Skills', agent: 'Agents', command: 'Commands' }
/** What AI tools find in the project. Only after a scan, since this is read from the project's files. */
function AiCard({ app }: { app: Rec<App> }) {
  const ai = app.needs?.ai
  if (!ai) return null
  const names = (list: string[]) => <span className="flex flex-wrap gap-1.5 pt-1">{list.map((x) => <code key={x} className="rounded-md bg-ink/5 px-2 py-0.5 font-mono text-[0.85rem] [overflow-wrap:anywhere]">{x}</code>)}</span>
  return (
    <Card title="AI setup">
      <div className="space-y-5">
        {ai.exposed.length > 0 && (
          <div role="note" className="flex gap-3 rounded-xl bg-danger-soft p-3.5">
            <ShieldAlert size={20} className="mt-0.5 shrink-0 text-danger" />
            <div className="min-w-0"><p className="font-medium">{ai.exposed.length === 1 ? 'A key is written out in this project' : `${ai.exposed.length} keys are written out in this project`}</p>
              <ul className="my-1">{ai.exposed.map((x) => <li key={x.file + x.what} className="[overflow-wrap:anywhere]"><code className="font-mono text-[0.9em]">{x.what}</code> in <code className="font-mono text-[0.9em]">{x.file}</code></li>)}</ul>
              <p className="text-ink2">Make a new key, save it under Variables, and let the file read it from a variable. In <code className="font-mono text-[0.9em]">.mcp.json</code> that is <code className="font-mono text-[0.9em]">{'${NAME}'}</code>, in Cursor <code className="font-mono text-[0.9em]">{'${env:NAME}'}</code>. If the file was committed, the old key is in the history too.</p>
            </div>
          </div>
        )}
        {ai.servers.length > 0 && (
          <div>
            <h3 className="mb-1.5 text-[0.87rem] text-ink3">MCP servers</h3>
            <ul className="space-y-2.5">{ai.servers.map((s) => (
              <li key={s.name} className="flex items-center gap-3">
                <ProviderIcon id={providerOfServer(s)?.id ?? s.name} size={30} />
                <span className="min-w-0 flex-1"><span className="block font-medium [overflow-wrap:anywhere]">{s.name}</span><span className="block text-[0.9rem] text-ink2 [overflow-wrap:anywhere]">{[s.runs, s.in.join(' and ')].filter(Boolean).join(', in ')}</span></span>
              </li>
            ))}</ul>
          </div>
        )}
        {ai.guides.length > 0 && <div><h3 className="text-[0.87rem] text-ink3">Instructions</h3>{names(ai.guides)}</div>}
        {(Object.keys(SKILL_KINDS) as (keyof typeof SKILL_KINDS)[]).map((k) => {
          const mine = ai.skills.filter((s) => s.type === k)
          return mine.length > 0 && <div key={k}><h3 className="text-[0.87rem] text-ink3">{SKILL_KINDS[k]}</h3>{names(mine.map((s) => s.name))}</div>
        })}
      </div>
    </Card>
  )
}
const Fact = ({ name, children }: { name: string; children: React.ReactNode }) => <div><dt className="text-[0.87rem] text-ink3">{name}</dt><dd className="[overflow-wrap:anywhere]">{children}</dd></div>

// ------------------------------------------------------------------ variables

function VariablesTab({ app, d }: TabProps) {
  const envs = environmentsOf(d, app.id)
  const [envId, setEnvId] = useState(envs[0]?.id)
  const [compare, setCompare] = useState(false)
  const [editing, setEditing] = useState<Rec<Secret> | 'new' | null>(null)
  const [pasting, setPasting] = useState(false)
  const [shown, setShown] = useShown()
  const env = envs.find((e) => e.id === envId) ?? envs[0]
  const vars = env ? variables(d, env.id) : []
  const services = new Map(d.services.map((s) => [s.id, s]))
  useEffect(() => setShown(new Map()), [env?.id, d])

  if (!env)
    return <div className="space-y-4"><AppLeaks app={app} d={d} /><HostCards app={app} d={d} /><Card><Empty title="Add an environment first" action={<><Button look="primary" icon={Plus} onClick={() => create('environment', { appId: app.id, name: 'production', type: 'production' })}>Add production</Button><Button onClick={() => create('environment', { appId: app.id, name: 'local', type: 'local', envFile: '.env' })}>Add local</Button></>}>Variables belong to an environment, such as local or production.</Empty></Card><ActionsCards app={app} d={d} /></div>

  const reveal = async (list: readonly Rec<Secret>[]) => {
    try {
      const got = await getVault().readSecrets(list.filter((s) => s.hasSecret).map((s) => s.id))
      setShown((m) => new Map([...m, ...list.map((s) => [s.id, got.get(s.id) ?? ''] as const)]))
    } catch (e) {
      toast(message(e), true)
    }
  }
  const hide = (id?: string) => setShown((m) => (id ? new Map([...m].filter(([k]) => k !== id)) : new Map()))
  const withValue = (s: Rec<Secret>) => act(async (v) => copy((await v.readSecrets([s.id])).get(s.id) ?? '', `${s.key} copied`))
  const all = vars.length > 0 && vars.every((s) => shown.has(s.id))

  return (
    <div className="space-y-4">
      <AppLeaks app={app} d={d} />
      <HostCards app={app} d={d} />
      <div className="flex flex-wrap items-center gap-2">
        {!compare && <Segmented label="Environment" value={env.id} onChange={setEnvId} options={envs.map((e) => ({ value: e.id, label: e.name, count: variables(d, e.id).length }))} />}
        {envs.length > 1 && <Button look="quiet" small icon={Columns3} onClick={() => setCompare(!compare)}>{compare ? 'Back to one environment' : 'Compare environments'}</Button>}
        <span className="flex-1" />
        {!compare && <>
          <Button icon={ClipboardPaste} onClick={() => setPasting(true)}>Paste</Button>
          <Button look="primary" icon={Plus} onClick={() => setEditing('new')}>Add variable</Button>
        </>}
      </div>

      {compare ? <Compare envs={envs} d={d} /> : (
        <Card flush>
          {vars.length ? (
            <>
              <div className="flex flex-wrap items-center gap-1 border-b border-line px-3 py-2">
                <p className="flex-1 pl-2 text-ink2">{env.envFile ? <>Goes in <code className="font-mono text-[0.9em]">{env.envFile}</code></> : `${vars.length} variables`}</p>
                <Button look="quiet" small icon={all ? EyeOff : Eye} onClick={() => (all ? hide() : void reveal(vars))}>{all ? 'Hide all' : 'Show all'}</Button>
                <Button look="quiet" small onClick={() => void act(async (v) => copy(formatDotenv(await readVariables(v, env.id)), 'Copied as .env'))}>Copy as .env</Button>
                <Button look="quiet" small icon={Download} onClick={() => void act(async (v) => download(env.envFile?.split('/').pop() ?? '.env', await renderDotenv(v, app, env), 'text/plain'))}>Download</Button>
              </div>
              <ul>
                {vars.map((s) => {
                  const svc = s.serviceId ? services.get(s.serviceId) : undefined
                  const value = shown.get(s.id)
                  return (
                    <li key={s.id} className="grid grid-cols-[1fr_auto] items-center gap-x-4 border-b border-line py-1.5 pr-3 pl-5 last:border-0 md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)_auto]">
                      <div className="flex min-w-0 items-center gap-2.5">
                        {svc ? <span title={svc.name}><ProviderIcon id={svc.provider} size={22} /></span> : <span className="size-[22px]" />}
                        <div className="min-w-0"><p className="font-mono text-[0.88rem] [overflow-wrap:anywhere] md:truncate" title={s.key}><Breaks>{s.key}</Breaks></p>{s.note && <p className="truncate text-[0.84rem] text-ink3" title={s.note}>{s.note}</p>}{isDead(s) ? <Refused s={s} /> : <Ending on={s.expiresOn} />}</div>
                      </div>
                      <div className="col-span-2 row-start-2 min-w-0 pl-8 md:col-span-1 md:row-start-auto md:pl-0">
                        {value !== undefined ? <code className="block max-h-32 overflow-y-auto font-mono text-[0.86rem] break-all whitespace-pre-wrap">{value || <span className="text-ink3">Empty</span>}</code> : <span className="font-mono tracking-[0.1em] text-ink3 select-none" aria-label={s.hasSecret ? 'Hidden' : undefined}>{s.hasSecret ? '••••••••••••' : <span className="font-sans tracking-normal">Empty</span>}</span>}
                      </div>
                      <div className="flex">
                        <IconButton icon={value !== undefined ? EyeOff : Eye} label={`${value !== undefined ? 'Hide' : 'Show'} ${s.key}`} onClick={() => (value !== undefined ? hide(s.id) : void reveal([s]))} />
                        <CopySecret name={s.key} onCopy={() => void withValue(s)} />
                        <IconButton icon={Pencil} label={`Edit ${s.key}`} onClick={() => setEditing(s)} />
                      </div>
                    </li>
                  )
                })}
              </ul>
            </>
          ) : <Empty title={`No variables in ${env.name}`} action={<Button icon={ClipboardPaste} onClick={() => setPasting(true)}>Paste</Button>}>Paste a whole .env file and each key is linked to its service. Or let your AI tool import it.</Empty>}
        </Card>
      )}
      <ActionsCards app={app} d={d} />
      <VariableDialog key={editing === 'new' ? `new-${env.id}` : (editing?.id ?? 'none')} target={editing} env={env} d={d} app={app} onClose={() => setEditing(null)} />
      <PasteDialog open={pasting} env={env} d={d} onClose={() => setPasting(false)} />
    </div>
  )
}
/** Only when it is close. The form always says it. */
function Ending({ on }: { on?: string }) {
  const days = daysUntil(on)
  if (days === null || days > 60) return null
  return <Tag tone={days < 8 ? 'bad' : days <= 30 ? 'warn' : 'plain'}>{days < 0 ? 'No longer works' : days ? `Works for ${plural(days, 'more day')}` : 'Last day today'}</Tag>
}
function CopySecret({ name, onCopy }: { name: string; onCopy: () => void }) {
  return <IconButton icon={Copy} size={15} label={`Copy value of ${name}`} onClick={onCopy} />
}

/** Which keys exist where. Missing ones are the usual reason a deploy breaks. */
function Compare({ envs, d }: { envs: readonly Rec<Environment>[]; d: Data }) {
  const has = new Map(envs.map((e) => [e.id, new Map(variables(d, e.id).map((s) => [s.key, s.hasSecret]))]))
  const keys = [...new Set(envs.flatMap((e) => [...has.get(e.id)!.keys()]))].sort()
  return (
    <Card flush className="relative overflow-x-auto">
      <table className="w-full text-left">
        <thead><tr className="border-b border-line">{['Variable', ...envs.map((e) => e.name)].map((h, i) => <th key={i} className="px-5 py-3 font-medium whitespace-nowrap text-ink2">{h}</th>)}</tr></thead>
        <tbody>
          {keys.map((k) => (
            <tr key={k} className="border-b border-line last:border-0">
              <td className="px-5 py-2.5 font-mono text-[0.88rem]">{k}</td>
              {envs.map((e) => <td key={e.id} className="px-5 py-2.5">{has.get(e.id)!.get(k) ? <span className="text-ink2">Set</span> : <Tag tone="warn">{has.get(e.id)!.has(k) ? 'Empty' : 'Missing'}</Tag>}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  )
}

function VariableDialog({ target, env, app, d, onClose }: { target: Rec<Secret> | 'new' | null; env: Rec<Environment>; app: Rec<App>; d: Data; onClose: () => void }) {
  const cur = target && target !== 'new' ? target : null
  const [key, setKey] = useState(cur?.key ?? '')
  // Nothing until it is shown or typed over, so that opening the form does not put a key on the screen.
  const [value, setValue] = useState<string | null>(cur?.hasSecret ? null : '')
  const [serviceId, setServiceId] = useState(cur?.serviceId ?? '')
  const [note, setNote] = useState(cur?.note ?? '')
  const [end, setEnd] = useState(cur?.expiresOn ?? '')
  /** The end date belongs to the old value. */
  const change = (s: string | null) => (setValue(s), end === cur?.expiresOn && setEnd(''))
  const [error, setError] = useState<string | null>(null)
  const [opened, setOpened] = useState<string | undefined>(cur?.hasSecret ? undefined : '')
  const [accept, setAccept] = useState<string[]>([])
  const [busy, run] = useBusy()
  const services = d.services.filter((s) => s.appIds.includes(app.id) || s.id === serviceId)
  const guess = !cur && !serviceId ? providerForKey(key) : undefined

  const show = () => void getVault().readSecrets([cur!.id]).then((m) => (setOpened(m.get(cur!.id) ?? ''), setValue(m.get(cur!.id) ?? '')), (e: unknown) => setError(message(e)))
  const hide = () => (setOpened(undefined), setValue(null))
  const looking = !!cur?.hasSecret && opened !== undefined && value === opened
  useEffect(() => {
    if (!looking) return
    const t = setTimeout(hide, 2 * 60000)
    return () => clearTimeout(t)
  }, [looking])
  const typed = () => end !== (cur?.expiresOn ?? '') || key !== (cur?.key ?? '') || note !== (cur?.note ?? '') || serviceId !== (cur?.serviceId ?? '') || (value !== null && value !== (opened ?? ''))

  const save = async () => {
    if (!VARIABLE_NAME.test(key)) return setError('Use letters, numbers and underscores for the name.')
    if (variables(d, env.id).some((s) => s.key === key && s.id !== cur?.id)) return setError(`${env.name} already has ${key}.`)
    setError(null)
    let clash: Conflict | undefined
    const ok = await act(async (v) => {
      if (!cur) {
        await v.sync()
        const there = variables(v.data, env.id).find((s) => s.key === key)
        if (there && (await v.readSecrets([there.id])).get(there.id) !== value) throw new Error(`${env.name} already has ${key}.`)
        await setVariables(v, env, [{ key, value: value ?? '', note: note || undefined }], { newId })
        const made = variables(v.data, env.id).find((s) => s.key === key)!
        if (serviceId || (end && !made.expiresOn)) await v.patch<Secret>(made.id, { serviceId: serviceId || made.serviceId, expiresOn: made.expiresOn ?? (end || undefined) })
      } else {
        await saveChanges(v, cur.id, cur, { ...cur, key, serviceId: serviceId || undefined, note: note || undefined, expiresOn: end || undefined }, { value: value === null ? undefined : { before: opened, after: value }, accept }).catch((e: unknown) => {
          if (!(e instanceof Conflict)) throw e
          clash = e
        })
      }
    })
    if (clash) return (setAccept([...accept, ...clash.fields]), setError(clash.message))
    if (!ok) return
    toast(cur ? 'Saved' : 'Added')
    onClose()
  }
  return (
    <Dialog kind="modal" open={!!target} typed={typed} onClose={onClose} title={cur ? 'Edit variable' : `Add variable to ${env.name}`} footer={<>
      {cur && <ConfirmButton label="Delete variable" question="You can restore it from the trash under Activity." onConfirm={() => void act((v) => deleteRecord(v, cur.id), 'Moved to trash').then(onClose)} icon={Trash2} />}
      <span className="flex-1" /><Button look="quiet" onClick={onClose}>Cancel</Button><Button look="primary" busy={busy} onClick={() => void run(save)}>{cur ? 'Save' : 'Add variable'}</Button>
    </>}>
      <div className="space-y-4">
        <Field label="Name"><Input value={key} onChange={(e) => setKey(e.target.value.trim())} autoFocus={!cur} className="font-mono text-[0.9rem]" placeholder="STRIPE_SECRET_KEY" /></Field>
        <Field label="Value">
          <Textarea {...LITERAL} value={value ?? ''} onChange={(e) => change(opened === undefined && !e.target.value ? null : e.target.value)} rows={3} className="font-mono text-[0.88rem] break-all" placeholder={value === null ? 'Hidden. Type here to replace it.' : undefined} />
        </Field>
        <div className="-mt-2 flex flex-wrap gap-1">
        {cur?.hasSecret && (value === null || looking) && <Button small look="quiet" icon={looking ? EyeOff : Eye} onClick={looking ? hide : show}>{looking ? 'Hide value' : 'Show value'}</Button>}
        <Button small look="quiet" icon={WandSparkles} onClick={() => change(Array.from(crypto.getRandomValues(new Uint8Array(40)), (b) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'[b & 63]).join(''))}>Create a random value</Button>
        </div>
        <Field label="Belongs to" hint={guess ? `Will be linked to ${guess.name}.` : undefined}><Select value={serviceId} onChange={(e) => setServiceId(e.target.value)}><option value="">{guess ? `${guess.name} (from the name)` : 'No service'}</option>{services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
        <Field label="Note"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Restricted key, read only" /></Field>
        <LastDay value={end} onChange={setEnd} from={value ?? ''} />
        {cur && <History id={cur.id} onRestored={onClose} />}
        {error && <p role="alert" className="text-danger">{error}</p>}
      </div>
    </Dialog>
  )
}

/** The start of a value, to see at a glance whether it was read right. */
function Short({ value }: { value: string }) {
  const lines = value.trimEnd().split('\n')
  return <span className="flex gap-2"><span className="truncate">{value ? lines[0]!.slice(0, 300) : 'is empty'}</span>{lines.length > 1 && <span className="shrink-0 font-sans">{lines.length} lines</span>}</span>
}

function PasteDialog({ open, env, d, onClose }: { open: boolean; env: Rec<Environment>; d: Data; onClose: () => void }) {
  const [text, setText] = useState('')
  const [name, setName] = useState<string | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const [busy, run] = useBusy()
  const found = useMemo(() => readPasted(text), [text])
  const write = (s: string) => (setText(s), setName(null), setPicked(null))
  useEffect(() => void (open || write('')), [open])
  const part = found.parts && (found.parts.find((p) => p.name === picked) ?? partFor(found.parts, env))
  const pairs = found.kind ? found.pairs.map((p) => ({ ...p, key: name ?? p.key })) : (part?.pairs ?? found.pairs)
  const twice = found.twice?.filter((k) => pairs.some((p) => p.key === k)) ?? []
  const saved = new Set(variables(d, env.id).map((s) => s.key))
  const fine = pairs.length > 0 && pairs.every((p) => VARIABLE_NAME.test(p.key))
  const save = async () => {
    let msg = ''
    if (await act(async (v) => {
      await v.sync()
      const r = await setVariables(v, env, pairs, { newId })
      msg = `${r.added.length} added, ${r.changed.length} changed`
    })) {
      toast(msg)
      onClose()
    }
  }
  return (
    <Dialog kind="modal" className="wide" open={open} typed={() => !!text.trim()} onClose={onClose} title={`Paste into ${env.name}`} footer={<><p className="flex-1 text-ink2">{pairs.length ? `${plural(pairs.length, 'variable')} found${found.as ? `, read as ${found.as}` : ''}` : ''}</p><Button look="quiet" onClick={onClose}>Cancel</Button><Button look="primary" disabled={!fine} busy={busy} onClick={() => void run(save)}>Save {pairs.length === 1 ? 'variable' : 'variables'}</Button></>}>
      <p className="mb-2 text-[0.95rem] text-ink2">A .env file, JSON, YAML, a table, the output of a host's tool, or just one key. You can also drop a file here.</p>
      <Textarea aria-label="Names and values" value={text} onChange={(e) => write(e.target.value)} rows={pairs.length || found.parts ? 7 : 11} autoFocus {...LITERAL} className="font-mono text-[0.87rem]" placeholder={'STRIPE_SECRET_KEY=sk_live_…\nDATABASE_URL=postgres://…'} onDrop={(e) => {
        const f = e.dataTransfer.files[0]
        if (f) (e.preventDefault(), void f.text().then(write))
      }} />
      {found.parts && (
        <Field label={`Which values are for ${env.name}?`} hint={part ? undefined : 'This text has different values for each of these.'} className="mt-4">
          <Select value={part?.name ?? ''} onChange={(e) => setPicked(e.target.value)}>{!part && <option value="">Choose…</option>}{found.parts.map((p) => <option key={p.name} value={p.name}>{p.name} ({p.pairs.length})</option>)}</Select>
        </Field>
      )}
      {found.kind ? (
        <Field label="Name" hint={`This looks like a ${found.kind}. Use the name that your code reads.`} className="mt-4"><Input value={pairs[0]!.key} onChange={(e) => setName(e.target.value.trim())} spellCheck={false} className="font-mono text-[0.9rem]" /></Field>
      ) : pairs.length > 0 ? (
        <ul aria-label="Found" tabIndex={0} className="mt-3 max-h-60 divide-y divide-line overflow-y-auto rounded-lg bg-sunken px-3 font-mono text-[0.84rem]">{pairs.map((p) => <li key={p.key} className="flex gap-4 py-1.5"><span className="w-2/5 shrink-0 [overflow-wrap:anywhere]"><Breaks>{p.key}</Breaks></span><span className={cx('min-w-0 flex-1', p.value ? 'text-ink2' : 'font-sans text-warn')}><Short value={p.value} /></span></li>)}</ul>
      ) : text.trim() && !found.parts && !found.unread ? <p role="status" className="mt-3">No names with values found. Write them as NAME=value, one on each line.</p> : null}
      {found.unread && <p role="status" className="mt-3 text-[0.95rem] text-warn">Not read: {found.unread.join(', ')}. {found.unread.length === 1 ? 'Its value is' : 'Their values are'} written in a way that Vibehangar does not know for sure, so add {found.unread.length === 1 ? 'it' : 'them'} by hand.</p>}
      {twice.length > 0 && <p role="status" className="mt-3 text-[0.95rem] text-warn">{twice.join(', ')}: more than one value is in this text, and the last one counts.</p>}
      {pairs.some((p) => saved.has(p.key)) && <p className="mt-3 text-[0.95rem] text-ink2">{pairs.length === 1 ? `${pairs[0]!.key} is` : `${plural(pairs.filter((p) => saved.has(p.key)).length, 'of them is', 'of them are')}`} saved already and will get the new value. The old one stays under Earlier versions.</p>}
    </Dialog>
  )
}

// ------------------------------------------------------------------ services, domains, files, tasks

function ServicesTab({ app, d }: TabProps) {
  const list = d.services.filter((s) => s.appIds.includes(app.id))
  return (
    <div className="space-y-4">
      <div className="flex justify-end"><Button look="primary" icon={Plus} onClick={() => create('service', { appIds: [app.id] })}>Add service</Button></div>
      <Card flush>{list.length ? <ServiceRows list={list} d={d} hideApp={app.id} /> : <Empty title="No services yet">Add what this app depends on: hosting, database, email, payments, AI.</Empty>}</Card>
    </div>
  )
}
function DomainsTab({ app, d }: TabProps) {
  const list = d.domains.filter((x) => x.appIds.includes(app.id))
  return (
    <div className="space-y-4">
      <div className="flex justify-end"><Button look="primary" icon={Plus} onClick={() => create('domain', { appIds: [app.id] })}>Add domain</Button></div>
      <Card flush>{list.length ? <DomainRows list={list} d={d} /> : <Empty title="No domains yet">Add the addresses people use to reach this app.</Empty>}</Card>
    </div>
  )
}

const size = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`)
function FilesTab({ app, d }: TabProps) {
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<Rec<FileEntry> | null>(null)
  const list = d.files.filter((f) => f.appId === app.id)
  const upload = async (files: File[]) => {
    setBusy(true)
    for (const f of files) {
      if (f.size > 25 * 1048576) toast(`${f.name} is larger than 25 MB.`, true)
      else await act(async (v) => v.uploadFile({ appId: app.id, name: f.name, mime: f.type || undefined }, new Uint8Array(await f.arrayBuffer())), `${f.name} encrypted and saved`)
    }
    setBusy(false)
  }
  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <input ref={input} type="file" multiple className="sr-only" tabIndex={-1} aria-label="Choose files" onChange={(e) => (void upload([...(e.target.files ?? [])]), (e.target.value = ''))} />
        <Button look="primary" icon={FileUp} busy={busy} onClick={() => input.current!.click()}>Add file</Button>
      </div>
      <div onDragOver={(e) => e.preventDefault()} onDrop={(e) => (e.preventDefault(), void upload([...e.dataTransfer.files]))}>
        <Card flush>
          {list.length ? (
            <ul>{list.map((f) => (
              <li key={f.id} className="flex items-center gap-3 border-b border-line py-2.5 pr-3 pl-5 last:border-0">
                <div className="min-w-0 flex-1"><p className="truncate font-medium">{f.name}</p><p className="truncate text-[0.88rem] text-ink2">{[f.purpose, size(f.size), f.path, f.expiresOn && `works until ${showDay(f.expiresOn, { day: 'numeric', month: 'short', year: 'numeric' })}`].filter(Boolean).join(', ')}</p><Ending on={f.expiresOn} /></div>
                <IconButton icon={Pencil} label={`Edit ${f.name}`} onClick={() => setEditing(f)} />
                <IconButton icon={Download} label={`Download ${f.name}`} onClick={() => void act(async (v) => download(f.name, await v.downloadFile(f.id)))} />
                <ConfirmButton label="Delete" small question={`${f.name} moves to the trash under Activity.`} onConfirm={() => void act((v) => deleteRecord(v, f.id), 'Moved to trash')} />
              </li>
            ))}</ul>
          ) : <Empty title="Keep signing keys here, not in a cloud drive">Drop an Android keystore, an Apple .p8 key, a certificate or a service account file. It is encrypted in this browser before it is stored.</Empty>}
        </Card>
      </div>
      {editing && <FileDialog key={editing.id} file={editing} onClose={() => setEditing(null)} />}
    </div>
  )
}
function FileDialog({ file, onClose }: { file: Rec<FileEntry>; onClose: () => void }) {
  const [draft, setDraft] = useState(file)
  const [accept, setAccept] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, run] = useBusy()
  const patch = (x: Partial<FileEntry>) => setDraft((f) => ({ ...f, ...x }))
  const save = async () => {
    setError(null)
    try {
      await saveChanges(getVault(), file.id, file, draft, { accept })
      toast('Saved')
      onClose()
    } catch (e) {
      if (e instanceof Conflict) setAccept([...accept, ...e.fields])
      setError(message(e))
    }
  }
  return (
    <Dialog kind="modal" open typed={() => (['purpose', 'path', 'notes', 'expiresOn'] as const).some((k) => (draft[k] ?? '') !== (file[k] ?? ''))} onClose={onClose} title={file.name} footer={<><span className="flex-1" /><Button look="quiet" onClick={onClose}>Cancel</Button><Button look="primary" busy={busy} onClick={() => void run(save)}>Save</Button></>}>
      <div className="space-y-4">
        <Field label="What it is for"><Input value={draft.purpose ?? ''} onChange={(e) => patch({ purpose: e.target.value || undefined })} placeholder="Play Store upload key" /></Field>
        <Field label="Place in the project" hint="Relative to the app's folder. Your AI tools and the command line write it there."><Input value={draft.path ?? ''} onChange={(e) => patch({ path: e.target.value.trim() || undefined })} className="font-mono text-[0.9rem]" placeholder="android/app/upload.jks" /></Field>
        <LastDay value={draft.expiresOn ?? ''} onChange={(x) => patch({ expiresOn: x || undefined })} />
        <Field label="Notes" hint="No passwords here. Save those as a variable."><Textarea rows={3} value={draft.notes ?? ''} onChange={(e) => patch({ notes: e.target.value || undefined })} /></Field>
        {error && <p role="alert" className="text-danger">{error}</p>}
      </div>
    </Dialog>
  )
}

function TasksTab({ app, d }: TabProps) {
  const [title, setTitle] = useState('')
  const [id, setId] = useState(newId)
  const [busy, run] = useBusy()
  const list = d.tasks.filter((t) => t.appId === app.id)
  const add = async () => {
    if (title.trim() && (await act((v) => saveNew(v, id, { kind: 'task', appId: app.id, title: title.trim(), done: false, createdAt: Date.now() })))) (setTitle(''), setId(newId()))
  }
  return (
    <Card flush>
      <form onSubmit={(e) => (e.preventDefault(), void run(add))} className="flex gap-2 border-b border-line p-3">
        <Input aria-label="New task" placeholder="Add a task and press Enter" value={title} onChange={(e) => setTitle(e.target.value)} />
        <Button type="submit" busy={busy} disabled={!title.trim()}>Add</Button>
      </form>
      {list.length ? <TaskRows list={list} /> : <Empty title="No tasks">Your AI tools can add and finish tasks here too.</Empty>}
    </Card>
  )
}
export function TaskRows({ list, apps }: { list: Rec<Task>[]; apps?: Map<string, string> }) {
  return (
    <ul>{list.map((t) => (
      <li key={t.id} className="flex items-center border-b border-line pr-5 pl-3 last:border-0">
        <label className="grid size-10 shrink-0 cursor-pointer place-items-center"><input type="checkbox" aria-label={`Done: ${t.title}`} checked={t.done} onChange={(e) => void act((v) => v.patch<Task>(t.id, { done: e.target.checked }))} className="size-[17px] accent-(--c-accent)" /></label>
        <button type="button" onClick={() => edit(t.id)} className="flex min-h-11 min-w-0 flex-1 items-center gap-3 py-2 text-left">
          <span className="min-w-0 flex-1"><span className={cx('block', t.done && 'text-ink3 line-through')}>{t.title}</span>{apps && <span className="block text-[0.9rem] text-ink2">{apps.get(t.appId)}</span>}</span>
          {t.priority === 'high' && !t.done && <Tag tone="warn">High</Tag>}
          {t.due && !t.done && <span className="text-[0.9rem] text-ink2 tabular-nums">{t.due}</span>}
        </button>
      </li>
    ))}</ul>
  )
}
