import { EyeOff, Globe, KeyRound, Pencil, Plus, RefreshCw, RotateCcw, Trash2, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { BY_PROGRAM, CONNECTOR_NAME } from '../../../shared/connectors.ts'
import { newId } from '../../../shared/crypto.ts'
import { appsIn, connectedAs, foundDomains, importProjects, linkProject, liveRows, logins, saveDomains, type LiveRow } from '../../../shared/live.ts'
import { LINK_PROVIDERS, type App, type Connection, type Data, type LinkProvider, type Rec } from '../../../shared/model.ts'
import { deleteRecord } from '../../../shared/ops.ts'
import { ConnectDialog, GUIDE } from '../connect.tsx'
import { create, edit } from '../editor.tsx'
import { AppIcon, ProviderIcon } from '../icons.tsx'
import { showDay } from '../log.tsx'
import { refreshNow, useBusy } from '../refresh.ts'
import { act, go, useData } from '../store.ts'
import { CLI, getProgram } from './connect.tsx'
import { ago, Button, Card, CodeBlock, ConfirmButton, cx, Empty, Ext, IconButton, Input, Page, Segmented, Select, Tag } from '../ui.tsx'
import { plural } from '../../../shared/text.ts'

export function AccountsPage() {
  const d = useData()
  const [form, setForm] = useState<{ provider: LinkProvider; existing?: Rec<Connection> } | null>(null)
  const at = (c: Connection) => LINK_PROVIDERS.indexOf(c.provider)
  const connections = d.connections.toSorted((a, b) => at(a) - at(b) || a.name.localeCompare(b.name))
  const count = (p: LinkProvider) => connections.filter((c) => c.provider === p).length
  return (
    <Page title="Accounts" sub="Connect the services you use, and Vibehangar reads releases, builds, alerts, errors, visitors and real costs from them. It never changes anything there. Several accounts of the same service are fine.">
      {connections.length > 0 && <div className="grid gap-5 lg:grid-cols-2">{connections.map((c) => <AccountCard key={c.id} c={c} d={d} onToken={() => setForm({ provider: c.provider, existing: c })} />)}</div>}
      {d.live.some((l) => l.projects.length) && <Projects d={d} />}
      <Domains d={d} />
      <section data-theme="dark" aria-label="Connect an account" className="board dots rounded-3xl px-5 py-6 sm:px-7">
        <h2 className="font-display text-[1.35rem] font-semibold tracking-[-0.015em]">{d.connections.length ? 'Connect another account' : 'Connect your first account'}</h2>
        <ul className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{LINK_PROVIDERS.map((p) => (
          <li key={p}><button type="button" onClick={() => setForm({ provider: p })} className="flex h-full w-full items-start gap-4 rounded-2xl bg-surface p-4 text-left shadow-card transition-[box-shadow,scale] duration-150 hover:shadow-card-hover active:scale-[0.98]"><ProviderIcon id={p} size={44} /><span><span className="block font-semibold">{CONNECTOR_NAME[p]}{count(p) > 0 && <span className="block text-[0.9rem] font-normal text-accent">{count(p)} connected, add another</span>}</span><span className="block text-[0.92rem] text-ink2">{GUIDE[p].gives}</span></span></button></li>
        ))}</ul>
      </section>
      <Logins d={d} />
      <ConnectDialog provider={form?.provider ?? null} existing={form?.existing} onClose={() => setForm(null)} />
    </Page>
  )
}

function AccountCard({ c, d, onToken }: { c: Rec<Connection>; d: Data; onToken: () => void }) {
  const busy = useBusy().has(c.id)
  const l = d.live.find((x) => x.connectionId === c.id)
  const service = d.services.find((s) => s.id === c.serviceId)
  const apps = appsIn(d, c.id)
  const program = BY_PROGRAM.has(c.provider)
  const twin = l && connectedAs(d, c.provider, l.account, c.id)
  const [name, setName] = useState<string | null>(null)
  const rename = async () => {
    const next = name?.trim()
    const { id, rev: _r, updatedAt: _u, hasSecret: _h, ...rest } = c
    if (!next || next === c.name || (await act((v) => v.commit([{ id, put: { ...rest, name: next } }]), 'Renamed'))) setName(null)
  }
  const paused = l?.projects.filter((p) => p.paused).length
  const facts = [l?.projects.length && (l.money ? l.projects.length > 1 && plural(l.projects.length - 1, 'product') : plural(l.projects.length, 'project')), paused && `${paused} paused`, l?.costs.length && `${l.money ? 'payments' : 'costs'} of ${plural(l.costs.length, 'month')}`, l?.alerts.length && plural(l.alerts.length, 'security alert')].filter(Boolean)
  return (
    <section aria-label={c.name} className="flex min-w-0 flex-col rounded-2xl bg-surface shadow-card">
      <div className="flex items-center gap-3.5 px-5 pt-5">
        <ProviderIcon id={c.provider} size={44} />
        {name !== null ? (
          <form className="flex min-w-0 flex-1 gap-2" onSubmit={(e) => (e.preventDefault(), void rename())}><Input aria-label={`Name of ${c.name}`} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setName(null)} maxLength={80} autoFocus /><Button type="submit">Save</Button></form>
        ) : <div className="min-w-0 flex-1"><h2 className="truncate font-display text-[1.2rem] leading-tight font-semibold tracking-[-0.01em]">{c.name}</h2><p className="truncate text-ink2">{[l?.account, l?.plan && `${l.plan} plan`].filter(Boolean).join(', ') || (l?.at ? CONNECTOR_NAME[c.provider] : 'Not read yet')}</p></div>}
        {l?.error ? <Tag tone="bad">Not working</Tag> : program && !l?.at ? <Tag tone="warn">Waiting</Tag> : <Tag tone="good">Connected</Tag>}
      </div>
      <div className="space-y-2 px-5 pt-4 pb-3">
        {l?.error && <p role="alert" className="flex gap-2 text-danger"><TriangleAlert size={17} className="mt-[3px] shrink-0" aria-hidden />{l.error}</p>}
        <p className="text-ink2">{busy ? 'Reading it now.' : l?.at ? `Read ${ago(l.at)}${facts.length ? `: ${facts.join(', ')}` : ''}.` : program ? 'Nothing was read with this token so far.' : 'Nothing was read so far.'}</p>
        {twin && <p className="text-[0.92rem] text-ink2">This is the same account as {twin.name}, so you can disconnect one of them.</p>}
        {program && (!l?.at || l.error) && (
          <div><p className="mb-2 text-[0.92rem] text-ink2">{CONNECTOR_NAME[c.provider]} does not answer web pages, so your computer asks it. That happens by itself when an AI tool uses Vibehangar, or right now with this command, which also gets the newest program. <a href="#/connect" className="font-medium text-ink underline decoration-ink/25 underline-offset-3 hover:decoration-accent">Set up the program</a> first if you have not yet.</p><CodeBlock wrap code={`${getProgram()} && ${CLI} sync ${c.provider} --now`} /></div>
        )}
        {l?.notes.map((n) => <p key={n} className="text-[0.92rem] text-ink2">{n}</p>)}
        {c.provider === 'aws' && <p className="text-[0.92rem] text-ink2">AWS charges $0.01 for each look at the costs, so they are read once a day.</p>}
        {apps.length > 0 && <AppsHere apps={apps} />}
        {service && <p className="text-[0.92rem] text-ink2">Paid through <button type="button" onClick={() => edit(service.id)} className="font-medium text-ink underline decoration-ink/25 underline-offset-3 hover:decoration-accent">{service.name}</button></p>}
      </div>
      <div className="mt-auto flex flex-wrap items-center gap-1 border-t border-line px-3 py-2.5">
        {!program && <Button look="quiet" small icon={RefreshCw} busy={busy} onClick={() => void refreshNow([c.id])}>Refresh</Button>}
        <Button look="quiet" small icon={KeyRound} onClick={onToken}>{c.provider === 'google-analytics' ? 'Replace key' : 'Replace token'}</Button>
        <Button look="quiet" small icon={Pencil} onClick={() => setName(c.name)}>Rename</Button>
        <span className="flex-1" />
        <ConfirmButton label="Disconnect" small icon={Trash2} question={`Vibehangar forgets the token and what it read from ${c.name}. Your apps, services and prices stay. Also delete the token at ${CONNECTOR_NAME[c.provider]} if you no longer need it.`} onConfirm={() => void act((v) => deleteRecord(v, c.id), 'Disconnected')} />
      </div>
    </section>
  )
}

function AppsHere({ apps }: { apps: Rec<App>[] }) {
  return <ul aria-label="Apps in this account" className="flex flex-wrap gap-x-3 gap-y-1.5 pt-0.5">{apps.map((a) => <li key={a.id}><a href={`#/apps/${a.slug}`} className="inline-flex min-h-7 items-center gap-1.5 font-medium hover:underline"><AppIcon app={a} size={22} />{a.name}</a></li>)}</ul>
}

/** What is written down about accounts that are not connected, so that nobody has to try three logins to find a database. */
function Logins({ d }: { d: Data }) {
  const list = logins(d)
  return (
    <Card title="Your other logins" flush action={<Button small icon={Plus} onClick={() => create('service')}>Add a login</Button>}>
      <p className="max-w-[80ch] px-5 pb-3 text-ink2">Accounts that are written down here but not connected. If you have several at one service, such as free ones, you see which apps are in which.</p>
      {list.map((g) => (
        <section key={g.provider} aria-label={g.name} className="grid gap-x-5 border-t border-line px-5 py-3 md:grid-cols-[14rem_minmax(0,1fr)]">
          <div className="flex items-center gap-3 self-start py-1.5"><ProviderIcon id={g.provider} size={32} /><div className="min-w-0"><h3 className="truncate font-semibold">{g.name}</h3>{g.list.length > 1 && <p className="text-[0.9rem] text-ink2">{g.list.length} accounts</p>}</div></div>
          <ul>{g.list.map((s) => {
            const apps = d.apps.filter((a) => s.appIds.includes(a.id))
            return (
              <li key={s.id} className="grid items-center gap-x-4 gap-y-1 border-t border-line py-1.5 first:border-0 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
                <button type="button" onClick={() => edit(s.id)} className="min-h-9 min-w-0 text-left hover:underline"><span className="block font-medium [overflow-wrap:anywhere]">{s.account ?? 'Login not written down'}</span><span className="block text-[0.9rem] text-ink2">{[s.name !== g.name && s.name, s.plan && `${s.plan} plan`].filter(Boolean).join(', ')}</span></button>
                <div className="min-w-0">{apps.length ? <AppsHere apps={apps} /> : <span className="text-[0.92rem] text-ink2">No app uses it</span>}</div>
              </li>
            )
          })}</ul>
        </section>
      ))}
    </Card>
  )
}

function Projects({ d }: { d: Data }) {
  const rows = liveRows(d)
  const several = (r: LiveRow) => d.connections.filter((c) => c.provider === r.provider).length > 1
  const open = rows.filter((r) => !r.app && !r.ignored)
  const [show, setShow] = useState<'open' | 'linked' | 'hidden'>(open.length ? 'open' : 'linked')
  const [busy, setBusy] = useState(false)
  const lists = { open, linked: rows.filter((r) => r.app), hidden: rows.filter((r) => r.ignored) }
  const list = lists[show].toSorted((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
  // Copies of other people's projects are rarely apps of your own.
  const mine = open.filter((r) => !r.fork && !r.part)
  const add = async (items: LiveRow[]) => {
    setBusy(true)
    await act((v) => importProjects(v, newId, items), items.length > 1 ? 'Projects added' : 'App added')
    setBusy(false)
  }
  return (
    <Card title="Projects found" flush action={show === 'open' && mine.length > 1 && <Button small icon={Plus} busy={busy} onClick={() => void add(mine)}>Add all {mine.length} as apps</Button>}>
      <div className="px-5 pt-1 pb-3"><Segmented label="Projects" value={show} onChange={setShow} options={[{ value: 'open', label: 'Without an app', count: open.length }, { value: 'linked', label: 'In an app', count: lists.linked.length }, { value: 'hidden', label: 'Hidden', count: lists.hidden.length }]} /></div>
      {list.length ? <ul>{list.map((r) => (
        <li key={r.key} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line px-5 py-2.5">
          <ProviderIcon id={r.provider} size={32} />
          <div className="min-w-0 flex-1 basis-52"><p className="flex items-center gap-2"><Ext href={r.adminUrl ?? r.url} className="truncate font-semibold">{r.name}</Ext>{r.fork && <Tag>Fork</Tag>}{r.paused && <Tag tone="warn">Paused</Tag>}</p><p className="truncate text-[0.92rem] text-ink2">{[several(r) && r.connection.name, r.url?.replace(/^https?:\/\//, '') || r.description || (several(r) ? r.stack : [CONNECTOR_NAME[r.provider], r.stack].filter(Boolean).join(', '))].filter(Boolean).join(', ')}</p></div>
          {r.updatedAt && <span className="text-[0.92rem] text-ink2 max-lg:hidden">{ago(r.updatedAt)}</span>}
          {r.ignored ? <Button small look="quiet" icon={RotateCcw} onClick={() => void act((v) => linkProject(v, newId, r, undefined), 'Shown again')}>Show again</Button> : (
            <div className="flex min-w-0 items-center gap-1.5 max-sm:w-full">
              <div className="w-44 min-w-0 max-sm:flex-1"><Select aria-label={`App for ${r.name}`} value={r.app?.id ?? ''} onChange={(e) => void act((v) => linkProject(v, newId, r, e.target.value), 'Saved')}><option value="" disabled>Choose an app</option>{d.apps.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select></div>
              {!r.app && !r.part && <Button icon={Plus} disabled={busy} onClick={() => void add([r])}>Add as app</Button>}
              <IconButton icon={EyeOff} label={`Hide ${r.name}`} onClick={() => void act((v) => linkProject(v, newId, r, null), 'Hidden')} />
            </div>
          )}
        </li>
      ))}</ul> : <div className="border-t border-line"><Empty title={show === 'open' ? 'Every project has its app' : 'Nothing here'}>{show === 'hidden' ? 'Hide a project that is not one of your apps, and it stays out of every list.' : undefined}</Empty></div>}
    </Card>
  )
}

function Domains({ d }: { d: Data }) {
  const list = foundDomains(d)
  if (!list.length) return null
  return (
    <Card title="Domains found" flush action={<Button small onClick={() => void act((v) => saveDomains(v, list), 'Domains saved').then((ok) => ok && go('domains'))}>Save {list.length === 1 ? 'it' : `all ${list.length}`}</Button>}>
      <ul>{list.map((x) => (
        <li key={x.name} className="flex items-center gap-3.5 border-t border-line px-5 py-2.5 first:border-0"><span className="grid size-8 shrink-0 place-items-center rounded-lg bg-soft text-accent-ink"><Globe size={17} aria-hidden /></span><div className={cx('min-w-0 flex-1')}><p className="truncate font-semibold">{x.name}</p><p className="truncate text-[0.92rem] text-ink2">{[`At ${CONNECTOR_NAME[x.provider]}`, x.expiresOn && `${x.autoRenew ? 'renews' : 'expires'} ${showDay(x.expiresOn, { month: 'long', day: 'numeric', year: 'numeric' })}`, x.saved && 'saved here without this date'].filter(Boolean).join(', ')}</p></div></li>
      ))}</ul>
    </Card>
  )
}
