import { useState } from 'react'
import { appLive, liveAlerts, liveEvents, type LiveRow } from '../../../shared/live.ts'
import { LEVELS, type App, type Data, type Rec } from '../../../shared/model.ts'
import { CONNECTOR_NAME, NO_RELEASES } from '../../../shared/connectors.ts'
import { ProviderIcon } from '../icons.tsx'
import { appsWithLive, ConnectPrompt, EventList, Lanes, RefreshButton, RunMark, StateCard, WALL } from '../live.tsx'
import { useBusy } from '../refresh.ts'
import { go, useData } from '../store.ts'
import { ago, Button, Card, cx, Empty, Ext, Page, Segmented } from '../ui.tsx'
import { AlertRows } from './security.tsx'

type Show = 'all' | 'deploy' | 'push' | 'error'
const SHOW: { value: Show; label: string }[] = [{ value: 'all', label: 'Everything' }, { value: 'deploy', label: 'Releases' }, { value: 'push', label: 'Builds' }, { value: 'error', label: 'Errors' }]

export function ReleasesPage() {
  const d = useData()
  const busy = useBusy()
  const [show, setShow] = useState<Show>('all')
  const [n, setN] = useState(30)
  const events = liveEvents(d).filter((e) => show === 'all' || e.type === show)
  const wall = appsWithLive(d)
  const read = Math.min(...d.live.filter((l) => l.at && d.connections.find((c) => c.id === l.connectionId)?.provider !== 'aws').map((l) => l.at))
  if (!d.connections.some((c) => !NO_RELEASES.has(c.provider))) return <Page title="Releases"><ConnectPrompt /></Page>
  return (
    <Page title="Releases" sub={`What your accounts reported about releases, builds and errors. ${busy.size ? 'Reading them now.' : Number.isFinite(read) ? `Read ${ago(read)}.` : ''}`} actions={<RefreshButton d={d} />}>
      <Lanes d={d} />
      {wall.length > 0 ? <div className={WALL}>{wall.map(({ app, x }) => <StateCard key={app.id} app={app} x={x} />)}</div>
        : <Card><Empty title="No project belongs to an app yet" action={<Button look="primary" onClick={() => go('accounts')}>Choose apps</Button>}>Say which project belongs to which app, or add them as new apps.</Empty></Card>}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2"><h2 className="font-display text-[1.35rem] font-semibold tracking-[-0.015em]">Latest events</h2><Segmented label="Show" value={show} onChange={(v) => (setShow(v), setN(30))} options={SHOW} /></div>
      <Card flush>{events.length ? <div className="pb-3"><EventList events={events.slice(0, n)} /></div> : <Empty title="Nothing here">{show === 'all' ? 'Your accounts reported no releases, builds or errors.' : 'Try another filter.'}</Empty>}</Card>
      {events.length > n && <div className="text-center"><Button onClick={() => setN(n + 60)}>Show older</Button></div>}
    </Page>
  )
}

/** The same for one app, on its own page. */
export function ReleasesTab({ app, d }: { app: Rec<App>; d: Data }) {
  const x = appLive(d, app.id)
  const events = liveEvents(d).filter((e) => e.row.app?.id === app.id)
  const alerts = liveAlerts(d).filter((a) => a.row.app?.id === app.id)
  if (!d.connections.some((c) => !NO_RELEASES.has(c.provider))) return <ConnectPrompt />
  if (!x.rows.length) return <Card><Empty title="No project belongs to this app" action={<Button look="primary" onClick={() => go('accounts')}>Choose a project</Button>}>Projects from your accounts are matched by repository, address or name. You can also choose one yourself.</Empty></Card>
  return (
    <div className="rise space-y-5">
      <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">{x.rows.map((r) => <ProjectCard key={r.key} r={r} />)}</div>
      <div className={cx('grid items-start gap-5', alerts.length > 0 && 'lg:grid-cols-[7fr_5fr]')}>
        <Card title="Latest events" flush>{events.length ? <EventList hideApp events={events.slice(0, 40)} /> : <p className="px-5 pb-4 text-ink2">Nothing was reported yet.</p>}</Card>
        {alerts.length > 0 && <Card title="Security alerts" flush><AlertRows list={alerts} compact /></Card>}
      </div>
    </div>
  )
}
function ProjectCard({ r }: { r: LiveRow }) {
  const facts: [string, string | number | undefined][] = [
    ['Open pull requests', r.pulls], ['Open issues', r.issues], ['Security alerts', r.alerts && LEVELS.reduce((n, l) => n + r.alerts![l], 0)], ['Open errors', r.errors?.open], ['Times seen in 14 days', r.errors?.events],
    [`Requests in ${r.traffic?.days} days`, r.traffic?.requests.toLocaleString('en')], ['Requests that failed', r.traffic?.failed.toLocaleString('en')],
  ]
  return (
    <section className="flex min-w-0 flex-col rounded-2xl bg-surface p-5 shadow-card">
      <div className="flex items-center gap-3"><ProviderIcon id={r.provider} size={38} /><div className="min-w-0"><h2 className="truncate font-semibold"><Ext href={r.adminUrl}>{r.name}</Ext></h2><p className="truncate text-[0.92rem] text-ink2">{CONNECTOR_NAME[r.provider]}{r.stack ? `, ${r.stack}` : ''}</p></div></div>
      {([['deploy', r.deploy], ['check', r.check]] as const).map(([k, run]) => run && (
        <p key={k} className="mt-4 flex gap-2.5"><span className="pt-0.5"><RunMark state={run.state} /></span><span className="min-w-0"><span className="block truncate"><Ext href={run.url}>{run.title ?? (k === 'deploy' ? 'Latest release' : 'Latest build')}</Ext></span><span className="block text-[0.92rem] text-ink2">{k === 'deploy' ? 'Release' : 'Build'} {ago(run.at)}{run.branch ? ` from ${run.branch}` : ''}</span></span></p>
      ))}
      <dl className="mt-4 space-y-1">{facts.map(([name, v]) => v !== undefined && <div key={name} className="flex justify-between gap-4"><dt className="text-ink2">{name}</dt><dd className="font-medium tabular-nums">{v}</dd></div>)}</dl>
    </section>
  )
}
