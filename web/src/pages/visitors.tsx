import { useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { allVisits, change, type AppVisits } from '../../../shared/live.ts'
import { CONNECTOR_NAME, COUNTERS } from '../../../shared/connectors.ts'
import type { App, Data, LinkProvider, LiveVisits, Rec, Tag as PageTag } from '../../../shared/model.ts'
import { PROVIDER } from '../../../shared/providers.ts'
import { ago, Button, Card, CopyButton, cx, Empty, Ext, Tag } from '../ui.tsx'
import { ConnectDialog } from '../connect.tsx'
import { AppIcon, ProviderIcon } from '../icons.tsx'
import { addDays, showDay } from '../log.tsx'
import { go } from '../store.ts'
import { plural } from '../../../shared/text.ts'

/** How many people use each app, from the accounts that count them. */

const say = (n: number) => n.toLocaleString('en')
/** The account that knows about a script, when it can be connected. Search Console comes with Google Analytics. */
const countedBy = (provider: string): LinkProvider | undefined => (provider === 'google-search-console' ? 'google-analytics' : COUNTERS.has(provider as LinkProvider) ? (provider as LinkProvider) : undefined)

/** More or less than before. It is no judgment, so it has no color. */
export function Change({ now, before, span }: { now: number; before?: number; span: number }) {
  const by = change(now, before)
  return by === undefined ? null : <span title={`${say(before!)} in the ${span} days before`} className="text-ink2 tabular-nums">{by > 0 ? `${say(by)}% more than before` : by < 0 ? `${say(-by)}% less than before` : 'The same as before'}</span>
}

/** One column for each day. With a mouse, a finger or the arrow keys each day says its number. */
function DayColumns({ days, until, unit, label }: { days: number[]; until: string; unit: [one: string, many: string]; label: string }) {
  const [at, setAt] = useState<number | null>(null)
  const top = Math.max(1, ...days)
  const last = days.length - 1
  const date = (i: number) => showDay(addDays(until, i - last), { month: 'short', day: 'numeric' })
  const text = (i: number) => `${showDay(addDays(until, i - last), { weekday: 'long', month: 'long', day: 'numeric' })}: ${say(days[i]!)} ${unit[days[i] === 1 ? 0 : 1]}`
  const point = (e: PointerEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    setAt(Math.min(last, Math.max(0, Math.floor(((e.clientX - box.left) / box.width) * days.length))))
  }
  const key = (e: KeyboardEvent) => {
    const next = { ArrowLeft: (at ?? last + 1) - 1, ArrowRight: (at ?? last - 1) + 1, Home: 0, End: last }[e.key]
    if (next === undefined) return
    e.preventDefault()
    setAt(Math.min(last, Math.max(0, next)))
  }
  return (
    <div>
      <p aria-hidden className="h-6 truncate text-[0.95rem] text-ink2 tabular-nums">{at === null ? `Most on one day: ${say(Math.max(...days))}` : text(at)}</p>
      <div
        role="slider" tabIndex={0} aria-label={label} aria-valuemin={0} aria-valuemax={last} aria-valuenow={at ?? last} aria-valuetext={text(at ?? last)}
        onPointerMove={point} onPointerDown={point} onPointerLeave={() => setAt(null)} onKeyDown={key} onBlur={() => setAt(null)}
        className="mt-1 flex h-[150px] touch-pan-y items-stretch border-b border-line"
      >
        {days.map((n, i) => (
          <span key={i} className={cx('flex min-w-0 flex-1 items-end px-px', at === i && 'bg-ink/5')}>
            <span className={cx('w-full rounded-t-[4px]', at === i ? 'bg-ink' : 'bg-series')} style={{ height: n ? `max(2px, ${(n / top) * 100}%)` : 0 }} />
          </span>
        ))}
      </div>
      <p aria-hidden className="mt-2 flex justify-between text-[0.84rem] text-ink3"><span>{date(0)}</span><span>{date(Math.round(last / 2))}</span><span>{date(last)}</span></p>
    </div>
  )
}

const Figure = ({ name, value }: { name: string; value: ReactNode }) => <div><dt className="text-[0.92rem] text-ink2">{name}</dt><dd className="font-display text-[1.35rem] font-semibold tracking-[-0.015em] tabular-nums">{value}</dd></div>
function Counted({ title, href, now, before, span, children, figures }: { title: string; href?: string; now: number; before?: number; span: number; children: ReactNode; figures: [string, ReactNode][] }) {
  return (
    <section aria-label={title} className="flex min-w-0 flex-col rounded-2xl bg-surface p-5 shadow-card">
      <h2 className="font-display text-[1.15rem] font-semibold tracking-[-0.005em]"><Ext href={href}>{title}</Ext></h2>
      <p className="mt-2 mb-3 flex flex-wrap items-baseline gap-x-3"><span className="font-display text-[2.9rem] leading-none font-semibold tracking-[-0.04em] tabular-nums">{say(now)}</span><Change now={now} before={before} span={span} /></p>
      {children}
      <dl className="mt-auto flex flex-wrap gap-x-8 gap-y-3 pt-5">{figures.map(([name, value]) => <Figure key={name} name={name} value={value} />)}</dl>
    </section>
  )
}

const share = (n?: number) => (n === undefined ? undefined : `${n}%`)
function ClarityCard({ v, app, at }: { v: LiveVisits; app: Rec<App>; at?: number }) {
  const id = app.needs?.tags?.find((t) => t.provider === 'microsoft-clarity' && t.id)?.id
  const figures = ([['People', v.people !== undefined ? say(v.people) : undefined], ['Visits by programs', v.bots !== undefined ? say(v.bots) : undefined], ['With a script error', share(v.broken)], ['With angry clicks', share(v.rage)], ['With clicks that do nothing', share(v.dead)]] as const).filter(([, x]) => x !== undefined)
  return (
    <section aria-label="Microsoft Clarity" className="rounded-2xl bg-surface p-5 shadow-card">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2"><ProviderIcon id="microsoft-clarity" size={38} /><div className="min-w-0 flex-1 basis-52"><h2 className="font-display text-[1.15rem] font-semibold tracking-[-0.005em]">{say(v.visits ?? 0)} {v.visits === 1 ? 'visit' : 'visits'} in {v.span} days</h2><p className="text-[0.92rem] text-ink2">Microsoft Clarity only tells about the last {v.span} days{at ? `. Read ${ago(at)}` : ''}.</p></div>
        <Ext href={id ? `https://clarity.microsoft.com/projects/view/${encodeURIComponent(id)}/dashboard` : 'https://clarity.microsoft.com/projects'} className="font-medium">See the recordings</Ext></div>
      <dl className="mt-4 flex flex-wrap gap-x-8 gap-y-3">{figures.map(([name, value]) => <Figure key={name} name={name} value={value} />)}</dl>
    </section>
  )
}

export function VisitorsTab({ app, d }: { app: Rec<App>; d: Data }) {
  const [form, setForm] = useState<LinkProvider | null>(null)
  const x: AppVisits = allVisits(d).get(app.id) ?? { rows: [] }
  const tags = app.needs?.tags ?? []
  const { google, search, clarity } = x
  const has = (p: LinkProvider) => d.connections.some((c) => c.provider === p)
  const site = (f: 'visits' | 'search') => x.rows.find((r) => r.provider === 'google-analytics' && r[f])?.adminUrl
  const readAt = d.live.find((l) => x.rows.some((r) => r.provider === 'microsoft-clarity' && r.connection.id === l.connectionId))?.at
  return (
    <div className="rise space-y-5">
      {(google || search) && (
        <div className={cx('grid gap-5', google && search && 'lg:grid-cols-2')}>
          {google && <Counted title={`People in ${google.span} days`} href={site('visits')} now={google.people} before={google.before} span={google.span} figures={[['Visits', say(google.visits)], ['Pages seen', say(google.views)]]}><DayColumns days={google.days} until={google.until} unit={['person', 'people']} label="People on each day" /></Counted>}
          {search && <Counted title={`Clicks from Google Search in ${search.span} days`} href={site('search')} now={search.clicks} before={search.before} span={search.span} figures={[['Times shown', say(search.shown)], ...(search.place ? [['Average place', search.place] as [string, ReactNode]] : [])]}><DayColumns days={search.days} until={search.until} unit={['click', 'clicks']} label="Clicks from Google Search on each day" /></Counted>}
        </div>
      )}
      {clarity && <ClarityCard v={clarity} app={app} at={readAt} />}
      {!google && !search && !clarity && (
        <Card><Empty title={tags.some((t) => countedBy(t.provider)) ? 'The visitors of this app are counted already' : 'See how many people use this app'} action={<>
          <Button look={has('google-analytics') ? 'plain' : 'primary'} onClick={() => setForm('google-analytics')}>Connect Google</Button><Button onClick={() => setForm('microsoft-clarity')}>Connect Microsoft Clarity</Button>{(has('google-analytics') || has('microsoft-clarity')) && <Button look="quiet" onClick={() => go('accounts')}>Choose a project</Button>}</>}>
          Connect Google Analytics, Search Console or Microsoft Clarity, and the numbers appear here. They are matched by the id in your code, or by address.
        </Empty></Card>
      )}
      {tags.length > 0 && <PageTags tags={tags} x={x} onConnect={setForm} />}
      <ConnectDialog provider={form} onClose={() => setForm(null)} />
    </div>
  )
}

/** Scripts that a scan found in the code. */
function PageTags({ tags, x, onConnect }: { tags: PageTag[]; x: AppVisits; onConnect: (p: LinkProvider) => void }) {
  const known = (t: PageTag) => (t.provider === 'google-search-console' ? !!x.search : t.provider === 'microsoft-clarity' ? !!x.clarity : x.rows.some((r) => t.id && r.tags?.includes(t.id)))
  return (
    <Card title="Scripts in the pages" flush>
      <ul className="pb-2">{tags.map((t) => {
        const by = countedBy(t.provider)
        return (
          <li key={`${t.provider} ${t.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line px-5 py-2.5 first:border-0">
            <ProviderIcon id={t.provider} size={32} />
            <div className="min-w-0 flex-1 basis-52"><p className="font-semibold">{PROVIDER.get(t.provider)?.name ?? t.provider}</p><p className="truncate font-mono text-[0.85rem] text-ink2" title={t.from}>{t.from}</p></div>
            {t.id && <span className="flex items-center gap-1 font-mono text-[0.9rem]">{t.id}<CopyButton text={t.id} label={`Copy ${t.id}`} /></span>}
            {by && (known(t) ? <Tag tone="good">Connected</Tag> : <Button small aria-label={`Connect ${CONNECTOR_NAME[by]}`} onClick={() => onConnect(by)}>Connect</Button>)}
          </li>
        )
      })}</ul>
    </Card>
  )
}

/** On the dashboard: who has visitors, and how many. */
export function VisitorsCard({ d }: { d: Data }) {
  const all = allVisits(d)
  const rows = d.apps.filter((a) => a.status !== 'archived').flatMap((app) => {
    const x = all.get(app.id)
    return x && (x.google || x.search || x.clarity) ? [{ app, x }] : []
  }).sort((a, b) => (b.x.google?.people ?? 0) - (a.x.google?.people ?? 0) || (b.x.search?.clicks ?? 0) - (a.x.search?.clicks ?? 0) || (b.x.clarity?.visits ?? 0) - (a.x.clarity?.visits ?? 0))
  // Apps whose code has such a script, while nothing is connected that could tell its numbers.
  const waiting = d.apps.filter((a) => a.status !== 'archived' && !all.has(a.id) && a.needs?.tags?.some((t) => countedBy(t.provider) && !d.connections.some((c) => c.provider === countedBy(t.provider))))
  if (!rows.length && !waiting.length) return null
  const spark = (x: AppVisits) => x.google?.days ?? x.search?.days
  return (
    <Card title="Visitors" flush action={waiting.length > 0 ? <Button small onClick={() => go('accounts')}>Connect {rows.length ? 'more' : 'them'}</Button> : undefined}>
      {waiting.length > 0 && <p className="max-w-[80ch] px-5 pb-3 text-ink2">{rows.length ? `${plural(waiting.length, 'more app')} ${waiting.length === 1 ? 'has' : 'have'}` : `${plural(waiting.length, 'app')} of yours ${waiting.length === 1 ? 'has' : 'have'}`} a script that counts visitors: {waiting.slice(0, 5).map((a) => a.name).join(', ')}{waiting.length > 5 ? ` and ${waiting.length - 5} more` : ''}. Connect the account to see the numbers here.</p>}
      {rows.length > 0 && <ul className="pb-2">{rows.slice(0, 8).map(({ app, x }) => {
        const days = spark(x)
        const top = Math.max(1, ...(days ?? []))
        return (
          <li key={app.id} className="border-t border-line first:border-0"><a href={`#/apps/${app.slug}/visitors`} className="grid min-h-16 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-1 px-5 py-2.5 transition-colors hover:bg-ink/3 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1.5fr)_minmax(0,1.2fr)]">
            <span className="flex min-w-0 items-center gap-3"><AppIcon app={app} size={36} /><span className="truncate font-semibold">{app.name}</span></span>
            <span aria-hidden className="flex h-9 items-end gap-[2px] max-md:hidden">{days?.map((n, i) => <span key={i} className={cx('min-w-0 flex-1 rounded-t-[2px]', n ? 'bg-series' : 'bg-track')} style={{ height: n ? `max(2px, ${(n / top) * 100}%)` : 2 }} />)}</span>
            <span className="text-right leading-snug">
              {x.google ? <><span className="block"><strong className="font-display text-[1.2rem] font-semibold tabular-nums">{say(x.google.people)}</strong> {x.google.people === 1 ? 'person' : 'people'} in {x.google.span} days</span><span className="block text-[0.92rem]"><Change now={x.google.people} before={x.google.before} span={x.google.span} />{x.search && <span className="text-ink2">{change(x.google.people, x.google.before) === undefined ? '' : ', '}{say(x.search.clicks)} {x.search.clicks === 1 ? 'click' : 'clicks'} from Google</span>}</span></>
                : x.search ? <><span className="block"><strong className="font-display text-[1.2rem] font-semibold tabular-nums">{say(x.search.clicks)}</strong> {x.search.clicks === 1 ? 'click' : 'clicks'} from Google</span><span className="block text-[0.92rem] text-ink2">in {x.search.span} days</span></>
                  : <><span className="block"><strong className="font-display text-[1.2rem] font-semibold tabular-nums">{say(x.clarity!.visits ?? 0)}</strong> {x.clarity!.visits === 1 ? 'visit' : 'visits'} in {x.clarity!.span} days</span><span className="block text-[0.92rem] text-ink2">{x.clarity!.broken ? `${x.clarity!.broken}% with a script error` : 'Microsoft Clarity'}</span></>}
            </span>
          </a></li>
        )
      })}</ul>}
    </Card>
  )
}
