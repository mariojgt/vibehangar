import { ArrowRight, Copy, ExternalLink, FileKey, FolderGit2, Globe, Link2, Plus, Server, UserRound, type LucideIcon } from 'lucide-react'
import { useMemo, type ReactNode } from 'react'
import { sayDate } from '../../../shared/calendar.ts'
import { balance, costs, groupCosts } from '../../../shared/costs.ts'
import { byType } from '../../../shared/find.ts'
import { appGraph } from '../../../shared/graph.ts'
import { environmentsOf, variables } from '../../../shared/lookup.ts'
import { safeUrl, type App, type Data, type Rec } from '../../../shared/model.ts'
import { renderDotenv } from '../../../shared/ops.ts'
import { overview } from '../../../shared/overview.ts'
import { datesBetween, dayOf, daysUntil } from '../../../shared/report.ts'
import { plural } from '../../../shared/text.ts'
import { DATE_TYPE, openDate } from '../calendar.tsx'
import { Canvas } from '../canvas.tsx'
import { create, edit } from '../editor.tsx'
import { appColor } from '../icons.tsx'
import { sayPaying } from '../income.tsx'
import { IssueList, LAMP } from '../issues.tsx'
import { MoneyRows, say } from '../ledger.tsx'
import { addDays, showDay } from '../log.tsx'
import { act, go } from '../store.ts'
import { Button, Card, copy, cx, IconButton } from '../ui.tsx'
import { CostIcon, sayPrice } from './money.tsx'
import { TaskRows } from './app.tsx'

type Props = { app: Rec<App>; d: Data }

function Place({ icon: Icon, title, text, to, children }: { icon: LucideIcon; title: string; text?: ReactNode; to?: string; children?: ReactNode }) {
  const inside = <><Icon aria-hidden size={19} className="shrink-0 text-ink2" /><span className="min-w-0 flex-1"><span className="block truncate font-medium">{title}</span>{text && <span className="block truncate text-[0.92rem] text-ink2">{text}</span>}</span></>
  return (
    <li className="flex items-center border-t border-line pr-3 first:border-0">
      {to ? <a href={to} className="flex min-h-14 min-w-0 flex-1 items-center gap-3.5 py-1.5 pl-5 underline-offset-3 hover:underline">{inside}</a> : <span className="flex min-h-14 min-w-0 flex-1 items-center gap-3.5 py-1.5 pl-5">{inside}</span>}
      {children}
    </li>
  )
}
const Out = ({ href, name }: { href?: string; name: string }) => (safeUrl(href) ? <a href={safeUrl(href)} target="_blank" rel="noreferrer noopener" aria-label={`Open ${name} in a new tab`} title="Open in a new tab" className="grid size-10 shrink-0 place-items-center rounded-lg text-ink3 transition-colors hover:bg-ink/8 hover:text-ink"><ExternalLink size={17} /></a> : null)

/** Where it runs, where the code and the keys are, and which login opens what. */
function Places({ app, d }: Props) {
  const envs = [...environmentsOf(d, app.id)].sort((a, b) => byType(b, a))
  const domains = d.domains.filter((x) => x.appIds.includes(app.id))
  const files = d.files.filter((f) => f.appId === app.id)
  const logins = new Map<string, string[]>()
  for (const s of d.services) if (s.account && s.appIds.includes(app.id)) logins.set(s.account, [...(logins.get(s.account) ?? []), s.name])
  const empty = !envs.length && !app.repos?.length && !domains.length && !files.length && !logins.size
  return (
    <Card title="Where everything is" flush action={empty ? undefined : <Button look="quiet" small onClick={() => create('environment', { appId: app.id })}>Add environment</Button>}>
      {empty ? (
        <div className="px-5 pb-5"><p className="mb-3 max-w-[52ch] text-ink2">Nothing is known about this app yet. A scan of its folder fills in most of it.</p><div className="flex flex-wrap gap-2"><Button look="primary" onClick={() => go('scan')}>Scan a folder</Button><Button icon={Plus} onClick={() => create('environment', { appId: app.id })}>Add environment</Button></div></div>
      ) : (
        <ul>
          {envs.map((e) => {
            const n = variables(d, e.id).length
            const host = d.services.find((s) => s.id === e.hostId)?.name
            return (
              <Place key={e.id} icon={Server} title={`${e.name.replace(/^./, (c) => c.toUpperCase())}${e.url ? `, ${e.url.replace(/^https?:\/\//, '')}` : ''}`} text={[host && `Runs on ${host}`, n ? `${plural(n, 'key')} in ${e.envFile ?? '.env'}` : 'No keys yet'].filter(Boolean).join(', ')} to={`#/apps/${app.slug}/variables`}>
                {n > 0 && <IconButton icon={Copy} label={`Copy ${e.envFile ?? '.env'} of ${e.name}`} onClick={() => void act(async (v) => copy(await renderDotenv(v, app, e), `${e.envFile ?? '.env'} of ${e.name} copied`))} />}
                <Out href={e.url} name={e.name} />
              </Place>
            )
          })}
          {app.repos?.map((r) => <Place key={r.url} icon={FolderGit2} title={r.url.replace(/^https?:\/\/(www\.)?/, '')} text={r.label || 'Code'}><Out href={r.url} name="the code" /></Place>)}
          {domains.map((x) => {
            const days = daysUntil(x.expiresOn)
            return <Place key={x.id} icon={Globe} title={x.name} text={<span className={cx(days !== null && days < 30 && !x.autoRenew && 'text-warn')}>{[x.registrar && `Bought at ${x.registrar}`, x.expiresOn && `${x.autoRenew ? 'renews' : 'runs out'} ${showDay(x.expiresOn.slice(0, 10), { month: 'short', day: 'numeric', year: 'numeric' })}`].filter(Boolean).join(', ') || 'Domain'}</span>} to={`#/apps/${app.slug}/domains`}><Out href={`https://${x.name}`} name={x.name} /></Place>
          })}
          {files.length > 0 && <Place icon={FileKey} title={files.length === 1 ? files[0]!.name : plural(files.length, 'key file')} text={files.length === 1 ? files[0]!.purpose : files.map((f) => f.name).join(', ')} to={`#/apps/${app.slug}/files`} />}
          {[...logins].slice(0, 4).map(([login, names]) => <Place key={login} icon={UserRound} title={login} text={`Login for ${names.join(', ')}`} to={`#/apps/${app.slug}/services`}><IconButton icon={Copy} label={`Copy login ${login}`} onClick={() => void copy(login, 'Login copied')} /></Place>)}
        </ul>
      )}
    </Card>
  )
}

/** What this app costs, in parts that add up to the number in its header. */
function Money({ app, d }: Props) {
  const c = costs(d)
  const mine = groupCosts(d, c, 'app').find((g) => g.key === app.id)
  const earns = balance(d)?.apps.find((x) => x.app.id === app.id)
  const out = mine?.cents ?? 0
  const sum = (name: string, cents: number, text?: string, tone?: string) => <div className="flex items-baseline justify-between gap-4"><dt>{name}{text && <span className="ml-2 text-[0.92rem] text-ink2">{text}</span>}</dt><dd className={cx('font-semibold', tone)}>{say(cents, c.currency, true)}</dd></div>
  return (
    <Card title="Money" id="money" action={<Button look="quiet" small onClick={() => go('costs')}>All costs</Button>}>
      {!mine && !earns ? <><p className="mb-3 text-ink2">Nothing that this app uses has a price yet.</p><Button onClick={() => go(`apps/${app.slug}/services`)}>Open its services</Button></> : (
        <>
          {mine && <div className="-mx-2"><MoneyRows currency={c.currency} rows={mine.items.map(({ row, cents }) => ({ key: row.id, name: row.name, cents, icon: <CostIcon row={row} size={24} />, side: <span className="text-[0.9rem] text-ink2 @max-md:hidden">{row.parts.length > 1 ? `of ${say(row.cents, c.currency)}` : row.cost.interval === 'year' ? sayPrice(row.cost) : ''}</span>, to: () => (row.type === 'domain' ? edit(row.id) : go(`services/${row.id}`)) }))} /></div>}
          <dl className="mt-3 space-y-1 border-t border-line pt-3 tabular-nums">
            {earns && sum('Comes in', earns.in, sayPaying(earns.income))}
            {sum(earns ? 'Goes out' : 'Each month', out)}
            {earns && sum(earns.left < 0 ? 'Missing' : 'Left', earns.left, undefined, earns.left < 0 ? 'text-danger' : 'text-good')}
          </dl>
        </>
      )}
    </Card>
  )
}

function Next({ app, d }: Props) {
  const ids = useMemo(() => new Set([...[...d.services, ...d.domains].filter((x) => x.appIds.includes(app.id)).map((x) => x.id), ...[...d.secrets, ...d.files, ...d.tasks].filter((x) => x.appId === app.id).map((x) => x.id)]), [d, app.id])
  const today = dayOf(Date.now())
  const seen = new Set<string>()
  const next = datesBetween(d, today, addDays(today, 365)).filter((e) => e.type !== 'task' && ids.has(e.id!) && !seen.has(e.id!) && seen.add(e.id!)).slice(0, 4)
  const open = d.tasks.filter((t) => t.appId === app.id && !t.done).sort((a, b) => Number(b.priority === 'high') - Number(a.priority === 'high') || (a.due ?? '9999').localeCompare(b.due ?? '9999'))
  return (
    <Card title="Coming up" flush action={<Button look="quiet" small onClick={() => create('task', { appId: app.id })}>Add task</Button>}>
      {open.length > 0 && <TaskRows list={open.slice(0, 4)} />}
      {open.length > 4 && <a href={`#/apps/${app.slug}/tasks`} className="flex min-h-10 items-center px-5 text-ink2 underline-offset-3 hover:underline">All {open.length} tasks</a>}
      {next.length > 0 && <ul className={cx(open.length > 0 && 'border-t border-line')}>{next.map((e) => {
        const { icon: Icon, tone } = DATE_TYPE[e.type]
        return <li key={e.id}><button type="button" onClick={() => openDate(e)} className="flex min-h-11 w-full items-center gap-3 px-5 py-1.5 text-left transition-colors hover:bg-ink/4"><Icon aria-hidden size={18} className={cx('shrink-0', e.urgent ? 'text-warn' : tone)} /><span className="min-w-0 flex-1 truncate">{sayDate(e)}</span><span className={cx('shrink-0 text-[0.92rem]', e.urgent ? 'text-warn' : 'text-ink2')}>{showDay(e.date)}</span></button></li>
      })}</ul>}
      {!open.length && !next.length && <p className="px-5 pb-4 text-ink2">No tasks, payments or renewals are planned.</p>}
    </Card>
  )
}

/** The first page of an app: is it all right, where is everything, what does it cost and what comes next. */
export function OverviewTab({ app, d }: Props) {
  const issues = useMemo(() => overview(d).issues.filter((i) => i.appId === app.id), [d, app.id])
  const graph = useMemo(() => appGraph(d, app), [d, app])
  const colors = useMemo(() => new Map(d.apps.map((a) => [`app:${a.id}`, appColor(a)])), [d])
  // The same number as in the list of apps. Notes are below it, and ask for nothing.
  const n = issues.filter((i) => i.level !== 'info').length
  const Good = LAMP.good.Icon
  const rows = Math.max(...['service', 'environment', 'domain'].map((t) => graph.nodes.filter((x) => x.type === t).length))
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
      <div className="min-w-0 space-y-5">
        <Card title={n ? `${plural(n, 'thing')} to look at` : 'Nothing needs you here'} flush action={<Button look="quiet" small onClick={() => go(`apps/${app.slug}/needs`)}>Checklist</Button>}>
          {issues.length ? <div className="sm:px-1"><IssueList d={d} list={issues} name={app.name} short /></div> : <p className="flex items-center gap-3 px-5 pb-4 text-ink2"><Good aria-hidden size={18} className="text-good" />No broken release, missing key, leak or domain that runs out.</p>}
        </Card>
        <Places app={app} d={d} />
      </div>
      <div className="min-w-0 space-y-5">
        <Money app={app} d={d} />
        <Next app={app} d={d} />
      </div>
      {graph.edges.length > 0 && (
        <section data-theme="dark" aria-label="How it is connected" className="board relative overflow-hidden rounded-3xl max-sm:hidden lg:col-span-2">
          <header className="relative z-10 flex items-center justify-between gap-4 px-6 pt-5"><h2 className="font-display text-[1.35rem] font-semibold tracking-[-0.015em]">How it is connected</h2><a href={`#/apps/${app.slug}/map`} className="flex min-h-8 items-center gap-1.5 font-medium text-accent-ink underline-offset-3 hover:underline"><Link2 aria-hidden size={16} />Open the map<ArrowRight aria-hidden size={15} /></a></header>
          <Canvas bare graph={graph} appColors={colors} height={rows > 5 ? 'h-[620px]' : rows > 3 ? 'h-[460px]' : 'h-[320px]'} onOpen={(n) => (n.type === 'files' ? go(`apps/${app.slug}/files`) : n.type === 'app' && n.recordId !== app.id ? go(`apps/${d.apps.find((a) => a.id === n.recordId)?.slug}`) : edit(n.recordId ?? app.id))} />
        </section>
      )}
    </div>
  )
}
