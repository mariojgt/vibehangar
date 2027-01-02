import { Archive, Bug, Download, FileCheck2, Fingerprint, KeyRound, LockKeyhole, LogIn, MonitorCheck, Pencil, Plug, Plus, Power, PowerOff, RefreshCw, RotateCcw, ShieldAlert, Smartphone, Trash2, type LucideIcon } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import type { AuditEntry } from '../../shared/api.ts'
import { CONNECTOR_NAME } from '../../shared/connectors.ts'
import { safeUrl, type App, type Entity, type Rec } from '../../shared/model.ts'
import { dayOf } from '../../shared/report.ts'
import { nameOf, plural } from '../../shared/text.ts'
import { byDay, momentsOf, type Moment, type MomentKind } from '../../shared/timeline.ts'
import { AppIcon, ProviderIcon } from './icons.tsx'
import { addDays, isTool, loadLog, loadTrash, showDay, useLive, useLoad } from './log.tsx'
import { RunMark, wordFor } from './live.tsx'
import { getVault, message, toast, useData } from './store.ts'
import { Button, Card, cx, Empty, Segmented, Select } from './ui.tsx'

const ACTIONS: Record<string, [text: string, icon: LucideIcon]> = {
  'vault.created': ['created the vault', LockKeyhole], login: ['signed in', LogIn], 'login.recovery': ['signed in with the recovery key', LogIn], 'login.passkey': ['signed in with a passkey', LogIn], 'login.failed': ['tried a wrong password', ShieldAlert], 'login.stopped': ['had the right password, but not the code', ShieldAlert], 'second.on': ['turned on the code from the phone', Smartphone], 'second.off': ['turned off the code from the phone', Smartphone],
  'record.created': ['added', Plus], 'record.updated': ['changed', Pencil], 'record.deleted': ['deleted', Trash2], 'record.restored': ['restored', RotateCcw], 'live.refreshed': ['refreshed', RefreshCw], 'secret.read': ['read the value of', KeyRound], 'file.read': ['downloaded', Download],
  'token.created': ['created a token', Plug], 'token.revoked': ['revoked a token', Plug], 'token.paused': ['turned off a token', PowerOff], 'token.resumed': ['turned on a token', Power], 'ai.on': ['turned on AI access', Power], 'ai.off': ['turned off AI access', PowerOff], 'password.changed': ['changed the password', LockKeyhole], 'browsers.known': ['let the password work only in known browsers', MonitorCheck], 'browsers.new': ['made all other browsers new again', MonitorCheck], 'browsers.all': ['let the password work in every browser', MonitorCheck],
  'terms.accepted': ['accepted the terms', FileCheck2], 'sessions.ended': ['locked all other devices', LockKeyhole], 'session.ended': ['signed out another browser', LockKeyhole], 'recovery.changed': ['replaced the recovery key', LockKeyhole], 'passkey.added': ['added a passkey', Fingerprint], 'passkey.removed': ['removed a passkey', Fingerprint], 'keys.changed': ['gave the vault new encryption keys', KeyRound],
  'backup.downloaded': ['downloaded a backup', Archive], 'backup.restored': ['restored a backup', Archive], 'history.cleared': ['emptied the trash and history', Trash2],
}

const dayTitle = (day: string) => {
  const today = dayOf(Date.now())
  const long = showDay(day, { weekday: 'long', month: 'long', day: 'numeric', ...(day.slice(0, 4) !== today.slice(0, 4) && { year: 'numeric' }) })
  return day === today ? `Today, ${long}` : day === addDays(today, -1) ? `Yesterday, ${long}` : long
}
const clock = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
const COUNTED: [MomentKind, string][] = [['change', 'change'], ['read', 'key read'], ['release', 'release']]
/** "12 changes, 3 key reads" */
const summary = (list: Moment[]): string =>
  COUNTED.flatMap(([kind, word]) => {
    const n = list.filter((m) => m.kind === kind && (!m.event || (m.event.type === 'deploy' && m.event.state === 'ok' && !m.event.preview))).reduce((sum, m) => sum + m.total, 0)
    return n ? [plural(n, word)] : []
  }).join(', ')

/** What it was done to. Many names fold away behind a button. */
function Names({ m, find }: { m: Moment; find: (id: string) => Entity | undefined }) {
  const [all, setAll] = useState(false)
  const names = m.recordIds.map((id) => nameOf(find(id)) ?? 'a deleted item')
  const shown = all || m.items <= 3 ? names : names.slice(0, 2)
  const rest = m.items - shown.length
  return (
    <>
      {' '}{shown.join(', ')}
      {rest > 0 && (all || names.length <= 2 ? ` and ${rest} more` : <> and <button type="button" onClick={() => setAll(true)} className="relative font-medium text-accent-ink underline underline-offset-3 after:absolute after:-inset-x-2 after:-inset-y-1">{rest} more</button></>)}
      {m.items === 1 && m.total > 1 && <span className="text-ink2">, {m.total} times</span>}
    </>
  )
}

/** A point on the line: the app it is about, with what was done in the corner, or only that. */
function Point({ m, hideApp }: { m: Moment; hideApp?: boolean }) {
  const failed = m.action === 'login.failed' || m.action === 'login.stopped'
  const Icon = (m.action && ACTIONS[m.action]?.[1]) || Pencil
  const tone = failed ? 'bg-danger-soft text-danger' : m.actor && isTool(m.actor) ? 'bg-soft text-accent-ink' : 'bg-sunken text-ink2'
  const big = m.app && !hideApp ? <AppIcon app={m.app} size={32} /> : m.event ? <ProviderIcon id={m.event.row.provider} size={32} /> : null
  if (!big) return <span aria-hidden className="relative grid size-8 place-items-center rounded-full bg-surface"><span className={cx('grid size-8 place-items-center rounded-full', tone)}><Icon size={15} /></span></span>
  const mark = m.event ? (m.event.type === 'error' ? <Bug size={13} className="text-warn" /> : <RunMark state={m.event.state ?? 'unknown'} size={15} />) : <Icon size={10} />
  return (
    <span aria-hidden className="relative block size-8 rounded-[10px] bg-surface">
      {big}
      <span className={cx('absolute -right-2 -bottom-2 rounded-full ring-2 ring-surface', 'grid size-[17px] place-items-center', m.event ? 'bg-surface' : tone)}>{mark}</span>
    </span>
  )
}

function What({ m, find, hideApp }: { m: Moment; find: (id: string) => Entity | undefined; hideApp?: boolean }) {
  const app = m.app && !hideApp ? <a key="app" href={`#/apps/${m.app.slug}`} className="inline-flex min-h-[26px] items-center hover:text-ink hover:underline hover:underline-offset-3">{m.app.name}</a> : null
  const line = (...parts: ReactNode[]) => {
    const list = parts.filter(Boolean)
    return list.length ? <p className="truncate text-[0.9rem] text-ink2">{list.flatMap((x, i) => (i ? [', ', x] : [x]))}</p> : null
  }
  if (m.event) {
    const e = m.event
    const url = safeUrl(e.url)
    const word = <strong className={cx('font-semibold', e.state === 'failed' ? (e.type === 'error' ? 'text-warn' : 'text-danger') : '')}>{e.type === 'error' ? 'Error' : wordFor(e)}</strong>
    return (
      <>
        <p className="[overflow-wrap:anywhere]">{word} {url ? <a href={url} target="_blank" rel="noreferrer noopener" className="hover:underline hover:underline-offset-3">{e.title}</a> : e.title}</p>
        {line(app ?? (m.app ? null : e.row.name), CONNECTOR_NAME[e.row.provider], e.branch, e.type === 'error' && e.count ? wordFor(e) : null)}
      </>
    )
  }
  const failed = m.action === 'login.failed' || m.action === 'login.stopped'
  return (
    <>
      <p className="[overflow-wrap:anywhere]"><strong className="font-semibold">{m.actor}</strong> <span className={failed ? 'text-danger' : ''}>{ACTIONS[m.action!]?.[0] ?? m.action}</span>{m.device && <span className="text-ink2">, {m.device}</span>}{!m.action!.startsWith('login') && m.recordIds.length > 0 && <Names m={m} find={find} />}</p>
      {line(m.recordIds.every((id) => id === m.app?.id) ? null : app, clock(m.from) !== clock(m.at) ? `from ${clock(m.from)}` : null)}
    </>
  )
}

/** One line through time, a heading for each day. `find` also names items that are in the trash. */
export function Timeline({ moments, find = (id) => getVault().get(id), hideApp, compact }: { moments: Moment[]; find?: (id: string) => Entity | undefined; hideApp?: boolean; compact?: boolean }) {
  return byDay(moments).map(({ day, moments: list }) => (
    <section key={day} className="group/day">
      <header className={cx('flex flex-wrap items-baseline justify-between gap-x-4 pt-4 pb-1.5', compact ? 'px-5' : 'px-5 sm:px-6')}>
        <h3 className="font-medium">{dayTitle(day)}</h3>
        {!compact && <p className="text-[0.9rem] text-ink2 tabular-nums">{summary(list)}</p>}
      </header>
      <ol>{list.map((m) => (
        <li key={m.key} className={cx('group relative grid items-start gap-x-4 py-2', compact ? 'grid-cols-[2rem_1fr_auto] px-5' : 'grid-cols-[2rem_1fr_auto] px-5 sm:grid-cols-[3.5rem_2rem_1fr] sm:px-6')}>
          <time dateTime={new Date(m.at).toISOString()} title={new Date(m.at).toLocaleString()} className={cx('pt-1 text-right text-[0.9rem] text-ink2 tabular-nums', compact ? 'order-3' : 'max-sm:order-3')}>{clock(m.at)}</time>
          <span className="relative self-stretch">
            <span aria-hidden className="absolute -inset-y-2 left-[15px] w-0.5 bg-ink/14 group-first:top-4 group-last:bottom-auto group-last:h-6" />
            <Point m={m} hideApp={hideApp} />
          </span>
          <div className="min-w-0 pt-1">
            <What m={m} find={find} hideApp={hideApp} />
          </div>
        </li>
      ))}</ol>
    </section>
  ))
}

type Who = 'all' | 'you' | 'tools'
type What = 'all' | MomentKind
/** The timeline with its filters: of everything, or of one app. */
export function ActivityLog({ gone, app }: { gone?: Map<string, Entity>; app?: Rec<App> }) {
  const d = useData()
  const [who, setWho] = useState<Who>('all')
  const [what, setWhat] = useState<What>('all')
  const [chosen, setChosen] = useState('')
  const latest = useLive(loadLog)
  const [older, setOlder] = useState<AuditEntry[]>([])
  const [end, setEnd] = useState(false)
  const only = app?.id ?? (chosen || undefined)
  const find = (id: string) => getVault().get(id) ?? gone?.get(id)
  const log = useMemo(() => [...(latest ?? []), ...older.filter((o) => !latest?.some((l) => l.id === o.id))], [latest, older])
  const further = !!latest && latest.length >= 200 && !end
  const moments = useMemo(() => {
    // Releases that are older than the part of the log that is here wait for the rest of it.
    const since = further && what !== 'release' ? log.at(-1)!.at : 0
    return momentsOf(d, log.filter((l) => who === 'all' || (who === 'tools') === isTool(l.actor)), find, { releases: who === 'all', since, only }).filter((m) => what === 'all' || m.kind === what)
  }, [d, log, gone, who, what, only, further])
  const more = async () => {
    const list = await loadLog(log.at(-1)!.id).catch((e: unknown) => (toast(message(e), true), null))
    if (!list) return
    setOlder([...older, ...list])
    setEnd(list.length < 200)
  }
  const kinds: { value: What; label: string }[] = [{ value: 'all', label: 'Everything' }, { value: 'change', label: 'Changes' }, { value: 'read', label: 'Key reads' }, { value: 'release', label: 'Releases and errors' }, ...(only ? [] : [{ value: 'access' as const, label: 'Sign-ins and settings' }])]
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Segmented label="Who" value={who} onChange={setWho} options={[{ value: 'all', label: 'Everyone' }, { value: 'you', label: 'You' }, { value: 'tools', label: 'AI tools' }]} />
        <Segmented label="What" value={what} onChange={setWhat} options={kinds} />
        {!app && d.apps.length > 1 && <div className="w-48"><Select aria-label="App" value={chosen} onChange={(e) => (setChosen(e.target.value), what === 'access' && setWhat('all'))}><option value="">Every app</option>{d.apps.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select></div>}
      </div>
      <Card flush>{moments.length ? <div className="pb-4"><Timeline moments={moments} find={find} hideApp={!!only} /></div> : latest && <Empty title="Nothing here">{further ? 'There may be something further back.' : log.length ? 'No entry matches these filters.' : undefined}</Empty>}</Card>
      {further && <div className="text-center"><Button onClick={() => void more()}>Show older</Button></div>}
    </>
  )
}

/** In the page of an app. What was deleted there belongs to its history too. */
export function AppActivity({ app }: { app: Rec<App> }) {
  const [trash] = useLoad(loadTrash)
  const gone = useMemo(() => new Map(trash?.map((t) => [t.recordId, t.data])), [trash])
  return <div className="space-y-5"><ActivityLog app={app} gone={gone} /></div>
}
