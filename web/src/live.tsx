import { Bug, CircleCheck, CircleSlash, CircleX, GitPullRequest, LoaderCircle, Plug, RefreshCw, ShieldAlert, type LucideIcon } from 'lucide-react'
import { useMemo, useState } from 'react'
import { CONNECTOR_NAME } from '../../shared/connectors.ts'
import { appLive, liveEvents, type AppLive, type LiveRow } from '../../shared/live.ts'
import { LINK_PROVIDERS, safeUrl, type App, type Data, type LiveEvent, type Rec, type RunState } from '../../shared/model.ts'
import { appColor, AppIcon, brandVar, ProviderIcon, Types } from './icons.tsx'
import { dayOf } from '../../shared/report.ts'
import { addDays, showDay } from './log.tsx'
import { readable, refreshNow, useBusy } from './refresh.ts'
import { go } from './store.ts'
import { ago, Button, cx } from './ui.tsx'
import { plural } from '../../shared/text.ts'

/** Everything that shows releases, builds and errors read from connected accounts. */

export type Event = ReturnType<typeof liveEvents>[number]
const RUN: Record<RunState | 'unknown', { Icon: LucideIcon; tone: string; deploy: string; check: string }> = {
  ok: { Icon: CircleCheck, tone: 'text-good', deploy: 'Released', check: 'Build passing' },
  failed: { Icon: CircleX, tone: 'text-danger', deploy: 'Release failed', check: 'Build broken' },
  running: { Icon: LoaderCircle, tone: 'text-busy', deploy: 'Releasing', check: 'Build running' },
  stopped: { Icon: CircleSlash, tone: 'text-ink3', deploy: 'Stopped', check: 'Build stopped' },
  unknown: { Icon: CircleSlash, tone: 'text-ink3', deploy: 'No releases yet', check: 'No builds' },
}
export function RunMark({ state, size = 18 }: { state: RunState | 'unknown'; size?: number }) {
  const { Icon, tone } = RUN[state]
  return <Icon aria-hidden size={size} strokeWidth={2.2} className={cx('shrink-0', tone, state === 'running' && 'animate-spin [animation-duration:2.4s]')} />
}
/** What happened, in words: "Released", "Build broken", "58 times". */
export const wordFor = (e: LiveEvent): string =>
  e.type === 'error' ? (e.count ? `${e.count} ${e.count === 1 ? 'time' : 'times'}` : 'Error') : e.type === 'push' ? (e.state ? RUN[e.state].check : 'Pushed') : e.preview ? (e.state === 'ok' ? 'Preview ready' : e.state === 'failed' ? 'Preview failed' : RUN[e.state ?? 'unknown'].deploy) : RUN[e.state ?? 'unknown'].deploy

export const AppState = ({ x }: { x: AppLive }) => {
  // The one that decided the state: a failure first, then whatever is still running, then the release.
  const release = x.deploy?.deploy?.state
  const text = release && (release === x.state || !x.check) ? RUN[release].deploy : x.check?.check ? RUN[x.check.check.state].check : 'No releases yet'
  return <span className={cx('inline-flex items-center gap-1.5 font-medium whitespace-nowrap', RUN[x.state].tone)}><RunMark state={x.state} size={17} />{text}</span>
}

/** One app on the status wall. */
export function StateCard({ app, x }: { app: Rec<App>; x: AppLive }) {
  const run = x.deploy?.deploy ?? x.check?.check
  const facts: [LucideIcon, number, string, string][] = [
    [GitPullRequest, x.pulls, 'open pull request', 'text-ink2'],
    [Bug, x.errors, 'open error', 'text-warn'],
    [ShieldAlert, x.alerts, 'security alert', x.urgentAlerts ? 'text-danger' : 'text-warn'],
  ]
  return (
    <a href={`#/apps/${app.slug}/releases`} style={brandVar(appColor(app))} className="brand relative flex min-w-0 flex-col overflow-hidden rounded-2xl bg-surface p-5 shadow-card transition-shadow hover:shadow-card-hover">
      <span aria-hidden className={cx('absolute inset-x-0 top-0 h-1', x.state === 'failed' ? 'bg-danger' : 'bg-(--brand)')} />
      <span className="flex items-center gap-3">
        <AppIcon app={app} size={40} />
        <span className="min-w-0 flex-1"><span className="block truncate font-display text-[1.08rem] leading-tight font-semibold tracking-[-0.015em]">{app.name}</span><AppState x={x} /></span>
        <Types app={app} short className="self-start" />
      </span>
      <span className="mt-4 mb-4 min-w-0">
        <span className="line-clamp-1">{run?.title ?? 'No release or build was reported yet'}</span>
        <span className="block truncate text-[0.92rem] text-ink2">{[run && ago(run.at), run?.branch].filter(Boolean).join(', ') || 'Connected'}</span>
      </span>
      <span className="mt-auto flex flex-wrap gap-x-4 gap-y-1 text-[0.95rem] tabular-nums">{facts.map(([Icon, n, name, tone]) => <span key={name} title={plural(n, name)} className={cx('inline-flex items-center gap-1.5', n ? tone : 'text-ink3')}><Icon size={16} aria-hidden />{n}<span className="sr-only">{name}{n === 1 ? '' : 's'}</span></span>)}</span>
    </a>
  )
}
/** Fills the row, whatever the number of cards. */
export const WALL = 'grid gap-5 sm:grid-cols-2 xl:grid-cols-[repeat(auto-fit,minmax(205px,1fr))]'
export const appsWithLive = (d: Data) => d.apps.filter((a) => a.status !== 'archived').map((app) => ({ app, x: appLive(d, app.id) })).filter(({ x }) => x.rows.length)
  .sort((a, b) => Number(b.x.state === 'failed') - Number(a.x.state === 'failed') || b.x.lastAt - a.x.lastAt)

/** Events under a heading for each day, each one linking to the provider. */
export function EventList({ events, hideApp }: { events: Event[]; hideApp?: boolean }) {
  const days = new Map<string, Event[]>()
  for (const e of events) days.set(dayOf(e.at), [...(days.get(dayOf(e.at)) ?? []), e])
  const today = dayOf(Date.now())
  return [...days].map(([day, list]) => (
    <section key={day} className="@container">
      <h3 className="px-5 pt-3 pb-1 text-[0.9rem] font-medium text-ink2">{day === today ? 'Today' : day === addDays(today, -1) ? 'Yesterday' : showDay(day, { weekday: 'long', month: 'long', day: 'numeric' })}</h3>
      <ul>{list.map((e) => {
        const url = safeUrl(e.url)
        const bad = e.state === 'failed'
        const body = (
          <>
            {e.row.app && !hideApp ? <AppIcon app={e.row.app} size={30} /> : <ProviderIcon id={e.row.provider} size={30} />}
            <span className="min-w-0 flex-1"><span className="block truncate font-medium">{e.title}</span><span className="block truncate text-[0.92rem] text-ink2">{[hideApp ? undefined : (e.row.app?.name ?? e.row.name), CONNECTOR_NAME[e.row.provider], e.branch].filter(Boolean).join(', ')}</span></span>
            <span className={cx('flex shrink-0 items-center gap-1.5 text-[0.92rem]', bad ? (e.type === 'error' ? 'text-warn' : 'text-danger') : 'text-ink2')}>{e.type === 'error' ? <Bug size={16} aria-hidden /> : e.state && <RunMark state={e.state} size={16} />}<span className="@max-md:sr-only">{wordFor(e)}</span></span>
            <time dateTime={new Date(e.at).toISOString()} title={new Date(e.at).toLocaleString()} className="w-13 @md:w-16 shrink-0 text-right text-[0.9rem] text-ink2 tabular-nums">{new Date(e.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</time>
          </>
        )
        const look = 'flex min-h-12 items-center gap-3 px-5 py-1.5'
        return <li key={`${e.row.key} ${e.type} ${e.at} ${e.url ?? e.title}`}>{url ? <a href={url} target="_blank" rel="noreferrer noopener" className={cx(look, 'transition-colors hover:bg-ink/4')}>{body}</a> : <div className={look}>{body}</div>}</li>
      })}</ul>
    </section>
  ))
}

const DAYS = 14
interface Mark { state: 'failed' | 'error' | 'running' | 'ok'; n: number; text: string }
/** Two weeks as a patch board: every app is a cable, and what happened is plugged into it. */
export function Lanes({ d }: { d: Data }) {
  const [over, setOver] = useState<string | null>(null)
  const columns = innerWidth < 640 ? 7 : innerWidth < 1280 ? 14 : 28
  const { lanes, last, total } = useMemo(() => {
    const first = new Date(`${addDays(dayOf(Date.now()), -(DAYS - 1))}T00:00`).getTime()
    const step = (DAYS * 86400000) / columns
    const by = new Map<string, { row: LiveRow; cells: (Event[] | undefined)[]; last: number }>()
    let total = 0
    for (const e of liveEvents(d)) {
      const at = Math.floor((e.at - first) / step)
      if (at < 0 || at >= columns) continue
      const key = e.row.app?.id ?? e.row.key
      const lane = by.get(key) ?? { row: e.row, cells: [], last: e.at }
      ;(lane.cells[at] ??= []).push(e)
      by.set(key, lane)
      total++
    }
    const describe = (list: Event[]): Mark => {
      const releases = list.filter((e) => e.type === 'deploy')
      const builds = list.filter((e) => e.type === 'push')
      const errors = list.filter((e) => e.type === 'error')
      const failed = [...releases, ...builds].filter((e) => e.state === 'failed')
      const parts = [releases.length && plural(releases.length, 'release'), builds.length && plural(builds.length, 'build'), errors.length && plural(errors.length, 'error'), failed.length && `${failed.length} failed`].filter(Boolean).join(', ')
      return { n: list.length, state: failed.length ? 'failed' : errors.length ? 'error' : list.some((e) => e.state === 'running') ? 'running' : 'ok', text: `${showDay(dayOf(list[0]!.at), { weekday: 'short', month: 'short', day: 'numeric' })}: ${parts}${list.length === 1 ? `. ${list[0]!.title}` : ''}` }
    }
    const lanes = [...by.values()].sort((a, b) => b.last - a.last).slice(0, 9).map((l) => ({ row: l.row, marks: Array.from({ length: columns }, (_, i) => (l.cells[i] ? describe(l.cells[i]) : null)) }))
    return { lanes, last: dayOf(Date.now()), total }
  }, [d, columns])
  const look: Record<Mark['state'], string> = { ok: 'bg-good text-surface', failed: 'bg-danger text-surface', error: 'bg-warn text-surface', running: 'bg-surface text-ink outline-2 outline-busy' }
  const labels = columns === 7 ? 7 : 14
  const columnsOf = { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }
  return (
    <section data-theme="dark" aria-label="The last two weeks" className="board dots min-w-0 rounded-3xl px-5 pt-6 pb-5 sm:px-7">
      <header className="mb-4 flex min-h-8 flex-wrap items-baseline justify-between gap-x-6 gap-y-1"><h2 className="font-display text-[1.35rem] font-semibold tracking-[-0.015em]">The last two weeks</h2><p className="min-w-0 text-ink2">{over ?? `${plural(total, 'event')} in ${plural(lanes.length, 'project')}`}</p></header>
      {lanes.length ? lanes.map(({ row, marks }, l) => {
        const name = row.app?.name ?? row.name
        const to = () => go(row.app ? `apps/${row.app.slug}/releases` : 'accounts')
        return (
          <div key={row.app?.id ?? row.key} className="grid h-12 grid-cols-[2.5rem_1fr] items-center gap-2 sm:grid-cols-[11rem_1fr]">
            <button type="button" onClick={to} className="flex h-10 min-w-0 items-center gap-2.5 text-left font-medium">{row.app ? <AppIcon app={row.app} size={28} /> : <ProviderIcon id={row.provider} size={28} />}<span className="truncate max-sm:sr-only">{name}</span></button>
            <div className="brand relative grid h-full items-center" style={{ ...columnsOf, ...brandVar(row.app ? appColor(row.app) : '#868c90') }}>
              <span aria-hidden className="lane absolute inset-x-0 top-1/2 -mt-[1.5px] h-[3px] overflow-hidden rounded-full" style={{ animationDelay: `${l * 70}ms` }}><span className="spark absolute inset-0" style={{ animationDelay: `${-l * 1.3}s` }} /></span>
              {marks.map((m, i) => m && (
                <button key={i} type="button" style={{ gridColumn: i + 1, animationDelay: `${200 + i * 20}ms` }} aria-label={`${name}, ${m.text}`} onClick={to} onPointerEnter={() => setOver(`${name}, ${m.text}`)} onFocus={() => setOver(`${name}, ${m.text}`)} onPointerLeave={() => setOver(null)} onBlur={() => setOver(null)} className="appear relative row-start-1 grid h-8 min-w-6 place-items-center">
                  <span className={cx('grid h-6 min-w-6 place-items-center rounded-full text-[0.84rem] font-semibold tabular-nums ring-4 ring-bg transition-[scale] duration-150 hover:scale-110', look[m.state])}>{m.state === 'failed' ? <XMark /> : m.state === 'error' ? <Bug size={14} strokeWidth={2.4} /> : m.n > 1 ? m.n : ''}</span>
                </button>
              ))}
            </div>
          </div>
        )
      }) : <p className="py-6 text-ink2">Nothing was released, built or reported in this time.</p>}
      <div aria-hidden className="mt-1 grid grid-cols-[2.5rem_1fr] gap-2 sm:grid-cols-[11rem_1fr]"><span /><span className="grid text-center text-[0.84rem] text-ink2" style={{ gridTemplateColumns: `repeat(${labels}, minmax(0, 1fr))` }}>{Array.from({ length: labels }, (_, i) => addDays(last, -(DAYS - 1) + i * (DAYS / labels))).map((day, i) => <span key={day}>{i === labels - 1 ? 'Today' : Number(day.slice(8))}</span>)}</span></div>
      <ul className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-[0.92rem] text-ink2">{([['ok', 'Went well', ''], ['failed', 'Something failed', <XMark key="x" />], ['error', 'Errors seen', <Bug key="b" size={11} strokeWidth={2.4} />], ['running', 'In progress', '']] as const).map(([s, name, icon]) => <li key={s} className="flex items-center gap-2"><span aria-hidden className={cx('grid size-4 place-items-center rounded-full', look[s])}>{icon}</span>{name}</li>)}</ul>
    </section>
  )
}
const XMark = () => <svg aria-hidden width="10" height="10" viewBox="0 0 10 10" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M1.5 1.5l7 7M8.5 1.5l-7 7" /></svg>

/** Reads every account that reports releases. AWS only reports costs, and bills each look. */
export function RefreshButton({ d }: { d: Data }) {
  const busy = useBusy()
  const ids = readable(d)
  if (!ids.length) return null
  return <Button icon={RefreshCw} busy={busy.size > 0} onClick={() => void refreshNow(ids)}>Refresh</Button>
}

/** Shown where live data would be, until the first account is connected. */
export function ConnectPrompt() {
  return (
    <section data-theme="dark" className="board dots flex flex-wrap items-center gap-x-8 gap-y-5 rounded-3xl px-7 py-7">
      <div className="flex flex-wrap gap-y-1 -space-x-2">{LINK_PROVIDERS.map((p) => <span key={p} className="rounded-[14px] ring-4 ring-bg"><ProviderIcon id={p} size={44} /></span>)}</div>
      <div className="min-w-0 flex-1 basis-72"><h2 className="font-display text-[1.35rem] font-semibold tracking-[-0.015em]">See what is really going on</h2><p className="mt-0.5 max-w-[62ch] text-ink2">Connect GitHub, Vercel, Cloudflare, Supabase, Sentry, Google Analytics and others to see releases, broken builds, security alerts, errors, visitors and what each one really charged.</p></div>
      <Button look="primary" icon={Plug} onClick={() => go('accounts')}>Connect an account</Button>
    </section>
  )
}
