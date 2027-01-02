import { ArrowRight, Check as CheckIcon, CreditCard, FileKey, Globe, KeyRound, LayoutDashboard, Lock, Minus, Wrench, type LucideIcon } from 'lucide-react'
import { useMemo, useState } from 'react'
import { flushSync } from 'react-dom'
import { NO_RELEASES } from '../../../shared/connectors.ts'
import type { TokenInfo } from '../../../shared/api.ts'
import type { Data } from '../../../shared/model.ts'
import { AREAS, firstSteps, overview, type Light, type Overview } from '../../../shared/overview.ts'
import { dayOf, type Area } from '../../../shared/report.ts'
import { plural } from '../../../shared/text.ts'
import { Board } from '../board.tsx'
import { create } from '../editor.tsx'
import { AppIcon } from '../icons.tsx'
import { IssueList, LAMP } from '../issues.tsx'
import { ConnectPrompt } from '../live.tsx'
import { loadCounts, loadLog, showDay, useLastBackup, useLive } from '../log.tsx'
import { getVault, go, stepsHidden, useData } from '../store.ts'
import { Button, Card, cx, onPhone, Page } from '../ui.tsx'
import { FeedsContext } from '../widgets/frame.tsx'

/** First whether everything is all right, which stays where it is. Below that the widgets, as somebody arranged them. */
export function DashboardPage() {
  const d = useData()
  const counts = useLive(loadCounts)
  const log = useLive(loadLog)
  const tokens = useLive(() => getVault().api.json<TokenInfo[]>('GET', '/tokens'))
  const feeds = useMemo(() => ({ counts, log, tokens }), [counts, log, tokens])
  const backup = useLastBackup()
  const o = useMemo(() => overview(d, backup), [d, backup])
  const [arranging, setArranging] = useState(false)
  if (!d.apps.length) return <Welcome />
  // In a new vault they are what matters. Later they are only what is left.
  const early = !d.secrets.length || !d.services.length
  const steps = <Steps d={d} ai={tokens?.some((t) => !t.scopes.backup)} backup={backup} />
  return (
    <Page title="Dashboard" sub={showDay(dayOf(Date.now()), { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })} actions={!arranging && <Button id="customize" icon={LayoutDashboard} onClick={() => setArranging(true)}>Customize</Button>}>
      <Tower d={d} o={o} />
      {early && steps}
      <FeedsContext value={feeds}><Board d={d} arranging={arranging} onDone={() => { flushSync(() => setArranging(false)); document.getElementById('customize')?.focus({ preventScroll: true }) }} /></FeedsContext>
      {!d.connections.some((c) => !NO_RELEASES.has(c.provider)) && <ConnectPrompt />}
      {!early && steps}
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
