import { ArrowUpRight, Ban, Check, FileUp, FlaskConical, KeyRound, Plug, Plus, RotateCcw, WandSparkles } from 'lucide-react'
import { useRef, useState } from 'react'
import { newId } from '../../../shared/crypto.ts'
import { liveRows } from '../../../shared/live.ts'
import { safeUrl, type App, type Data, type Environment, type PhoneOs, type Rec, type Service } from '../../../shared/model.ts'
import { environmentsOf, variables } from '../../../shared/lookup.ts'
import { allNeeds, appNeeds, keysToGet, NEED_GROUPS, SIGNING_KEYS, STORES, type AppNeeds, type Need, type NeedGroup } from '../../../shared/needs.ts'
import { setVariables } from '../../../shared/ops.ts'
import { keyPage, PROVIDER, providerForKey } from '../../../shared/providers.ts'
import { create, edit } from '../editor.tsx'
import { appColor, AppIcon, brandVar, ProviderIcon } from '../icons.tsx'
import { act, go, toast, useData } from '../store.ts'
import { FirstSteps } from '../first.tsx'
import { ago, Button, Card, CodeBlock, CopyButton, cx, Dialog, Empty, Ext, Field, IconButton, Input, Page, PasswordInput, Select, Tag, Textarea } from '../ui.tsx'
import { plural } from '../../../shared/text.ts'

/** One socket for each thing an app needs: filled when it is there, open when it is missing. */
function Sockets({ needs, onOver, big }: { needs: Need[]; onOver?: (n: Need | null) => void; big?: boolean }) {
  return (
    <span aria-hidden className={cx('flex flex-wrap items-center', big ? 'gap-2' : 'gap-1.5')}>
      {[...needs].sort((a, b) => Number(b.ok) - Number(a.ok)).map((n, i) => (
        <span key={n.id} title={onOver ? undefined : `${n.title}: ${n.text}`} onPointerEnter={() => onOver?.(n)} onPointerLeave={() => onOver?.(null)} className={cx('appear grid place-items-center rounded-full transition-[scale] duration-150 hover:scale-120', big ? 'size-5' : 'size-4', n.ok ? 'bg-(--brand)' : 'outline-2 -outline-offset-2 outline-warn')} style={{ animationDelay: `${i * 18}ms` }}>
          {n.ok && <span className={cx('rounded-full bg-white/85', big ? 'size-1.5' : 'size-[5px]')} />}
        </span>
      ))}
    </span>
  )
}

// ------------------------------------------------------------------ every app

export function NeedsPage() {
  const d = useData()
  const [fill, setFill] = useState<{ app: Rec<App>; keys: string[] } | null>(null)
  const list = allNeeds(d)
  const get = keysToGet(list)
  const logins = d.services.filter((s) => !s.account && list.some((n) => n.missing.some((m) => m.recordId === s.id && (m.group === 'accounts' || m.id.endsWith(':account')))))
  const unread = list.filter((n) => !n.scan)
  const loose = liveRows(d).filter((r) => !r.app && !r.ignored)
  const missing = list.reduce((n, x) => n + x.missing.length, 0)
  if (!list.length) return <Page title="Needs"><Card><Empty title="No apps yet" action={<FirstSteps />}>What each app needs to run shows up here, once it has been scanned.</Empty></Card></Page>
  return (
    <Page title="Needs" sub={missing ? `${plural(missing, 'thing')} your apps need ${missing === 1 ? 'is' : 'are'} missing: keys, logins, signing files and know-how.` : 'Everything your apps need is saved.'}>
      <Board list={list} />
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 xl:grid-cols-[repeat(2,minmax(0,1fr))]">
        <Card title="Keys to get" flush>
          {get.length ? <ul>{get.map((g) => (
            <li key={g.provider ?? ''} className="border-b border-line px-5 py-3 last:border-0">
              <div className="flex items-center gap-3">
                {g.provider ? <ProviderIcon id={g.provider} size={30} /> : <span className="grid size-[30px] place-items-center rounded-lg bg-ink/6 text-ink2"><KeyRound size={16} /></span>}
                <p className="min-w-0 flex-1 truncate font-semibold">{g.provider ? PROVIDER.get(g.provider)!.name : 'Your own secrets'}</p>
                {safeUrl(g.url) && <Ext href={g.url} className="inline-flex h-10 items-center gap-1 font-medium whitespace-nowrap">Get keys<ArrowUpRight size={15} /></Ext>}
              </div>
              <ul className="mt-1 pl-[42px]">{g.keys.map(({ need, app }) => (
                <li key={app.id + need.id} className="flex flex-wrap items-center gap-x-3 py-0.5">
                  <span className="min-w-0 flex-1 basis-44 truncate font-mono text-[0.88rem]" title={need.title}>{need.title}</span>
                  <span className="text-[0.92rem] text-ink2">{need.missingIn?.length ? `${app.name}, ${need.missingIn.map((e) => e.name).join(' and ')}` : app.name}{need.onHost && <>, <a href={`#/apps/${app.slug}/variables`} className="font-medium text-ink underline decoration-ink/25 underline-offset-3 hover:decoration-ink">on {need.onHost}</a></>}</span>
                  <Button small look="quiet" className="ml-auto" onClick={() => setFill({ app, keys: list.find((x) => x.app.id === app.id)!.missing.filter((n) => n.group === 'keys').map((n) => n.title) })} aria-label={`Add ${need.title} to ${app.name}`}>Add</Button>
                </li>
              ))}</ul>
            </li>
          ))}</ul> : <p className="px-5 pb-4 text-ink2">{list.some((n) => n.scan) ? 'Every key the code asks for is saved.' : 'Nobody has read the code yet, so missing keys are not known.'}</p>}
        </Card>
        <div className="space-y-5">
          <Card title="Logins nobody wrote down" flush>
            {logins.length ? <ul>{logins.map((s) => <LoginRow key={s.id} s={s} d={d} />)}</ul> : <p className="px-5 pb-4 text-ink2">You know which login every service uses.</p>}
          </Card>
          {(unread.length > 0 || loose.length > 0) && (
            <Card title="Not looked at yet">
              {loose.length > 0 && <div className="mb-4 flex flex-wrap items-center gap-3"><Plug size={18} className="text-ink2" /><p className="min-w-0 flex-1 basis-52">{plural(loose.length, 'project')} in your accounts {loose.length === 1 ? 'belongs' : 'belong'} to no app.</p><Button small onClick={() => go('accounts')}>Sort them</Button></div>}
              {unread.length > 0 && <ReadCode apps={unread.map((n) => n.app)} />}
            </Card>
          )}
        </div>
      </div>
      {fill && <FillKeys app={fill.app} d={d} keys={fill.keys} onClose={() => setFill(null)} />}
    </Page>
  )
}

function Board({ list }: { list: AppNeeds[] }) {
  const [over, setOver] = useState<string | null>(null)
  const needs = list.reduce((n, x) => n + x.needs.length, 0)
  const ready = list.reduce((n, x) => n + x.ready, 0)
  return (
    <section data-theme="dark" aria-label="What is in place" className="board dots min-w-0 rounded-3xl px-5 pt-6 pb-4 sm:px-7">
      <header className="mb-3 flex min-h-12 flex-wrap items-baseline justify-between gap-x-6 gap-y-1"><h2 className="font-display text-[1.35rem] font-semibold tracking-[-0.015em]">{ready} of {needs} in place</h2><p className="min-w-0 text-ink2">{over ?? 'An open socket is something missing'}</p></header>
      <ul>{[...list].sort((a, b) => b.missing.length - a.missing.length).map(({ app, needs, missing, scan }) => (
        <li key={app.id} className="brand border-t border-line first:border-0" style={brandVar(appColor(app))}>
          <a href={`#/apps/${app.slug}/needs`} className="relative grid min-h-13 grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1.5 py-2.5 sm:grid-cols-[11rem_1fr_auto]">
            <span className="flex min-w-0 items-center gap-2.5 font-medium"><AppIcon app={app} size={28} /><span className="truncate">{app.name}</span></span>
            <span className="max-sm:col-span-2 max-sm:row-start-2"><Sockets needs={needs} onOver={(n) => setOver(n ? `${app.name}, ${n.title}: ${n.text}` : null)} /></span>
            <span className="text-right text-ink2 tabular-nums">{scan ? '' : 'Code not read, '}{missing.length ? `${missing.length} missing` : 'complete'}{missing.length > 0 && <span className="sr-only">: {missing.map((m) => m.title).join(', ')}</span>}</span>
          </a>
        </li>
      ))}</ul>
    </section>
  )
}

function LoginRow({ s, d }: { s: Rec<Service>; d: Data }) {
  const [v, setV] = useState('')
  const known = [...new Set(d.services.map((x) => x.account).filter((x): x is string => !!x))]
  return (
    <li className="border-b border-line px-5 py-3 last:border-0">
      <form className="flex flex-wrap items-center gap-3" onSubmit={(e) => (e.preventDefault(), v.trim() && void act((x) => x.patch<Service>(s.id, { account: v.trim() }), `Login for ${s.name} saved`))}>
        <ProviderIcon id={s.provider} size={30} />
        <span className="min-w-0 flex-1 basis-32"><span className="block truncate font-semibold">{s.name}</span><span className="block truncate text-[0.9rem] text-ink2">{d.apps.filter((a) => s.appIds.includes(a.id)).map((a) => a.name).join(', ')}</span></span>
        <span className="flex flex-1 basis-60 gap-2"><Input aria-label={`Login for ${s.name}`} value={v} onChange={(e) => setV(e.target.value)} list={`logins-${s.id}`} placeholder="Email or user name" autoComplete="off" /><datalist id={`logins-${s.id}`}>{known.map((x) => <option key={x} value={x} />)}</datalist><Button type="submit" disabled={!v.trim()}>Save</Button></span>
      </form>
    </li>
  )
}

function ReadCode({ apps }: { apps: Rec<App>[] }) {
  const folder = apps.length === 1 ? apps[0]!.localPath : undefined
  return (
    <div className="space-y-3">
      <p>{apps.length === 1 ? `Nobody has read the code of ${apps[0]!.name} yet` : `Nobody has read the code of ${apps.length} apps yet: ${apps.slice(0, 4).map((a) => a.name).join(', ')}${apps.length > 4 ? ' and more' : ''}`}, so some needs are unknown. Ask your AI tool:</p>
      <CodeBlock wrap code={folder ? `Scan ${folder} with Vibehangar and save it. Then tell me what the app still needs.` : 'Find the projects on this computer that Vibehangar does not know, scan them and save them. Then tell me what each one still needs.'} />
      <p>Or run it yourself. Only names are shown, and everything is encrypted before it is saved.</p>
      <CodeBlock wrap code={`node ~/.vibehangar/cli.mjs scan ${folder ?? '~/your/projects'} --save`} />
    </div>
  )
}

// ------------------------------------------------------------------ one app

export function NeedsTab({ app, d }: { app: Rec<App>; d: Data }) {
  const r = appNeeds(d, app)
  const [fill, setFill] = useState<string[] | null>(null)
  const keys = r.missing.filter((n) => n.group === 'keys').map((n) => n.title)
  const phones = (['android', 'ios'] as const).filter((os) => r.phones[os])
  const groups = (Object.keys(NEED_GROUPS) as NeedGroup[]).filter((g) => g !== 'phones').map((g) => [g, r.needs.filter((n) => n.group === g).sort((a, b) => Number(a.ok) - Number(b.ok))] as const).filter(([, l]) => l.length)
  const act1 = (n: Need) => <NeedAction n={n} app={app} onFill={setFill} />
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="min-w-0 space-y-5">
        <section className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded-2xl bg-surface p-5 shadow-card">
          <p className="font-display text-[2rem] leading-none font-semibold tracking-[-0.03em]">{r.ready} of {r.needs.length}<span className="ml-2 font-sans text-base font-normal tracking-normal text-ink2">in place</span></p>
          <span className="min-w-0 flex-1 basis-60"><Sockets big needs={r.needs} /></span>
          {keys.length > 0 && <Button look="primary" icon={KeyRound} onClick={() => setFill(keys)}>Add {plural(keys.length, 'missing key')}</Button>}
        </section>
        {phones.length > 0 && <div className="grid grid-cols-[minmax(0,1fr)] gap-5 md:grid-cols-[repeat(auto-fit,minmax(300px,1fr))]">{phones.map((os) => <PhoneCard key={os} os={os} r={r} d={d} action={act1} />)}</div>}
        {groups.map(([g, list]) => <Card key={g} title={NEED_GROUPS[g]} flush><ul>{list.map((n) => <NeedRow key={n.id} n={n} action={act1(n)} />)}</ul></Card>)}
      </div>
      <div className="min-w-0 space-y-5">
        <Card title="On a new computer">
          {r.scan ? (
            <div className="space-y-4">
              {r.scan.tools.length > 0 && <List title="Tools" items={r.scan.tools} />}
              {r.scan.local.length > 0 && <List title="Runs next to it" items={r.scan.local} />}
              {r.scan.commands.length > 0 && <dl className="space-y-2">{r.scan.commands.map((c) => <div key={c.name}><dt className="text-[0.87rem] text-ink3">{c.name}</dt><dd className="flex items-start gap-1"><code className="min-w-0 flex-1 py-1 font-mono text-[0.87rem] [overflow-wrap:anywhere]">{c.run}</code><span className="-my-1"><CopyButton text={c.run} label={`Copy ${c.name.toLowerCase()} command`} /></span></dd></div>)}</dl>}
              <p className="text-[0.9rem] text-ink2">Read from the code {ago(r.scan.at)}. To check a computer, run <code className="font-mono text-[0.94em]">check {app.slug}</code> with the command line tool.</p>
            </div>
          ) : <ReadCode apps={[app]} />}
        </Card>
        {!!r.scan?.optional.length && <Card title="Optional settings"><p className="mb-2 text-[0.92rem] text-ink2">The code has a default for these, or only uses them for extras.</p><p className="font-mono text-[0.84rem] leading-relaxed [overflow-wrap:anywhere]">{r.scan.optional.join(', ')}</p></Card>}
        {r.skipped.length > 0 && (
          <Card title="Does not apply" flush><ul>{r.skipped.map((n) => (
            <li key={n.id} className="flex items-center gap-2 py-0.5 pr-3 pl-5"><span className="min-w-0 flex-1 truncate text-ink2" title={n.title}>{n.title}</span><IconButton icon={RotateCcw} label={`${n.title} applies after all`} onClick={() => void act((v) => v.patch<App>(app.id, { notNeeded: app.notNeeded?.filter((x) => x !== n.id) }))} /></li>
          ))}</ul></Card>
        )}
      </div>
      {fill && <FillKeys app={app} d={d} keys={fill} onClose={() => setFill(null)} />}
    </div>
  )
}
const List = ({ title, items }: { title: string; items: { name: string; version?: string; from: string }[] }) => (
  <div><p className="mb-1.5 text-[0.87rem] text-ink3">{title}</p><p className="flex flex-wrap gap-1.5">{items.map((t) => <span key={t.name} title={`From ${t.from}`}><Tag>{t.name}{t.version ? ` ${t.version}` : ''}</Tag></span>)}</p></div>
)

const Mark = ({ ok }: { ok: boolean }) => ok
  ? <span role="img" aria-label="In place" className="grid size-6 shrink-0 place-items-center rounded-full bg-good-soft text-good"><Check size={14} strokeWidth={3} /></span>
  : <span role="img" aria-label="Missing" className="size-6 shrink-0 rounded-full outline-2 -outline-offset-2 outline-warn" />

function NeedRow({ n, action }: { n: Need; action: React.ReactNode }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line py-2.5 pr-3 pl-5 last:border-0">
      <Mark ok={n.ok} />
      {n.provider && <ProviderIcon id={n.provider} size={24} />}
      <div className="min-w-0 flex-1 basis-52"><p className={cx('[overflow-wrap:anywhere]', n.group === 'keys' ? 'font-mono text-[0.9rem]' : 'font-medium')}>{n.title}</p><p className="text-[0.92rem] text-ink2 [overflow-wrap:anywhere]">{n.text}</p></div>
      {!n.ok && <div className="ml-auto flex items-center gap-1">{action}</div>}
    </li>
  )
}

/** The one thing that closes this gap, and a way to say it does not apply. */
function NeedAction({ n, app, onFill }: { n: Need; app: Rec<App>; onFill: (keys: string[]) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const os = n.group === 'phones' ? (n.id.split(':')[0] as PhoneOs) : undefined
  const part = os && n.id.split(':')[1]
  const upload = async (f?: File) => {
    if (!f) return
    if (f.size > 25 * 1048576) return toast(`${f.name} is larger than 25 MB.`, true)
    const purpose = os === 'android' ? 'Android signing key' : os === 'ios' ? 'Apple signing file' : n.title
    await act(async (v) => v.uploadFile({ appId: app.id, name: f.name, purpose, path: n.id.startsWith('file:') ? n.id.slice(5) : undefined, mime: f.type || undefined }, new Uint8Array(await f.arrayBuffer())), `${f.name} encrypted and saved`)
  }
  const button = (label: string, run: () => void, icon?: typeof Plus) => <Button small icon={icon} aria-label={`${label}: ${n.title}`} onClick={run}>{label}</Button>
  const skip = <IconButton icon={Ban} label={`${n.title} does not apply`} onClick={() => void act((v) => v.patch<App>(app.id, { notNeeded: [...new Set([...(app.notNeeded ?? []), n.id])] }), 'Marked as not needed')} />
  const service = () => create('service', { provider: n.provider, name: PROVIDER.get(n.provider!)?.name, category: PROVIDER.get(n.provider!)?.category, dashboardUrl: PROVIDER.get(n.provider!)?.dashboard, appIds: [app.id] })
  let main: React.ReactNode
  if (n.group === 'keys') main = <>{n.onHost ? button(`Take it from ${n.onHost}`, () => go(`apps/${app.slug}/variables`), Plug) : safeUrl(n.url) && <Ext href={n.url} className="inline-flex h-10 items-center gap-1 px-2 font-medium whitespace-nowrap">Get it<ArrowUpRight size={15} /></Ext>}{button('Add', () => onFill([n.title]))}</>
  else if (part === 'passwords') main = button('Add', () => onFill(SIGNING_KEYS))
  else if (n.group === 'files' || part === 'key') main = <>{button('Upload', () => input.current?.click(), FileUp)}<input ref={input} type="file" hidden aria-label={`File for ${n.title}`} onChange={(e) => (void upload(e.target.files?.[0]), (e.target.value = ''))} /></>
  else if (n.group === 'accounts' || part === 'account') main = button('Add login', () => (n.recordId ? edit(n.recordId) : service()))
  else if (n.id === 'address' && !n.recordId) main = button('Add', () => create('environment', { appId: app.id, name: 'production', type: 'production' }))
  else main = button('Add', () => edit(n.recordId ?? app.id))
  return <>{main}{skip}</>
}

function PhoneCard({ os, r, d, action }: { os: PhoneOs; r: AppNeeds; d: Data; action: (n: Need) => React.ReactNode }) {
  const s = STORES[os]
  const phone = r.phones[os]!
  const needs = r.needs.filter((n) => n.id.startsWith(`${os}:`))
  const page = s.page(phone)
  const service = d.services.find((x) => x.provider === s.provider && x.appIds.includes(r.app.id))
  const channel = d.environments.find((e) => e.appId === r.app.id && e.name.toLowerCase() === s.testing.toLowerCase())
  return (
    <section aria-label={s.os} className="flex min-w-0 flex-col rounded-2xl bg-surface shadow-card">
      <header className="flex items-center gap-3.5 px-5 pt-5 pb-3">
        <ProviderIcon id={s.provider} size={44} />
        <div className="min-w-0 flex-1"><h2 className="font-display text-[1.25rem] leading-tight font-semibold tracking-[-0.01em]">{s.os}</h2><p className="text-ink2">{phone.version ? `Version ${phone.version}${phone.build ? `, build ${phone.build}` : ''}` : 'Version not known'}</p></div>
      </header>
      <ul className="flex-1">{needs.map((n) => <NeedRow key={n.id} n={{ ...n, provider: undefined }} action={action(n)} />)}</ul>
      <footer className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line px-5 py-2">
        <Ext href={os === 'android' ? 'https://play.google.com/console' : 'https://appstoreconnect.apple.com/apps'} className="inline-flex h-10 items-center gap-1">{os === 'android' ? 'Play Console' : 'App Store Connect'}<ArrowUpRight size={15} /></Ext>
        {page && <Ext href={page} className="inline-flex h-10 items-center gap-1">Store page<ArrowUpRight size={15} /></Ext>}
        <span className="flex-1" />
        {channel ? <Button small look="quiet" icon={FlaskConical} onClick={() => edit(channel.id)}>{s.testing}</Button> : <Button small look="quiet" icon={Plus} onClick={() => create('environment', { appId: r.app.id, name: s.testing, type: 'staging', hostId: service?.id })}>{s.testing}</Button>}
      </footer>
    </section>
  )
}

// ------------------------------------------------------------------ fill in several keys at once

const LONG = /PRIVATE|CERT|SERVICE_ACCOUNT|CREDENTIALS|_JSON|_PEM/
function FillKeys({ app, d, keys, onClose }: { app: Rec<App>; d: Data; keys: string[]; onClose: () => void }) {
  const envs = environmentsOf(d, app.id)
  const open = (id: string) => {
    const have = new Set(variables(d, id).map((s) => s.key))
    return keys.filter((k) => !have.has(k))
  }
  const [target, setTarget] = useState(() => envs.map((e) => ({ id: e.id, n: open(e.id).length })).sort((a, b) => b.n - a.n)[0]?.id ?? 'new:production')
  const [values, setValues] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const list = target.startsWith('new:') ? keys : open(target)
  const pairs = list.filter((k) => values[k]?.trim()).map((k) => ({ key: k, value: values[k]!.trim() }))
  const set = (k: string, v: string) => setValues((x) => ({ ...x, [k]: v }))
  const random = () => Array.from(crypto.getRandomValues(new Uint8Array(40)), (b) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'[b & 63]).join('')
  const save = async () => {
    setBusy(true)
    let kept: string[] = []
    const ok = await act(async (v) => {
      const type = target.slice(4) as 'production' | 'local'
      const id = target.startsWith('new:') ? await v.create({ kind: 'environment', appId: app.id, name: type, type, envFile: type === 'local' ? '.env' : undefined }) : target
      // They were missing when this was opened. One that is there now came from another device, and stays.
      kept = (await setVariables(v, v.get<Environment>(id)!, pairs, { newId, keep: () => true })).kept
    })
    setBusy(false)
    if (!ok) return
    toast(kept.length ? `${kept.join(', ')} ${kept.length === 1 ? 'was' : 'were'} saved somewhere else in the meantime and ${kept.length === 1 ? 'stays' : 'stay'} as ${kept.length === 1 ? 'it is' : 'they are'}.` : `${plural(pairs.length, 'key')} encrypted and saved`, kept.length > 0)
    onClose()
  }
  return (
    <Dialog kind="modal" className="wide" open typed={() => pairs.length > 0} onClose={onClose} title={`Missing keys of ${app.name}`} footer={<><p className="flex-1 text-ink2 max-sm:hidden">Leave empty what you do not have yet.</p><Button look="quiet" onClick={onClose}>Cancel</Button><Button look="primary" busy={busy} disabled={!pairs.length} onClick={() => void save()}>{pairs.length ? `Save ${plural(pairs.length, 'key')}` : 'Save keys'}</Button></>}>
      <div className="space-y-4">
        <Field label="Save them in"><Select value={target} onChange={(e) => setTarget(e.target.value)}>
          {envs.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          {(['production', 'local'] as const).filter((t) => !envs.some((e) => e.type === t)).map((t) => <option key={t} value={`new:${t}`}>New environment: {t}</option>)}
        </Select></Field>
        {list.length ? list.map((k) => {
          const p = providerForKey(k)
          const url = safeUrl(keyPage(p))
          const box = { value: values[k] ?? '', autoComplete: 'off', spellCheck: false, className: 'font-mono text-[0.9rem]' }
          return (
            <div key={k} className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-x-2">
              <Field label={k}>{LONG.test(k) ? <Textarea rows={3} {...box} onChange={(e) => set(k, e.target.value)} /> : <PasswordInput {...box} onChange={(e) => set(k, e.target.value)} />}</Field>
              {p && url ? <Ext href={url} className="inline-flex h-10 items-center gap-1 px-2 whitespace-nowrap">{p.name}<ArrowUpRight size={15} /></Ext> : /SECRET|TOKEN|PASSWORD|KEY/.test(k) ? <IconButton icon={WandSparkles} label={`Create a random value for ${k}`} onClick={() => set(k, random())} /> : <span />}
            </div>
          )
        }) : <p className="text-ink2">This environment already has all of them.</p>}
      </div>
    </Dialog>
  )
}
