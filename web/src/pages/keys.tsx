import { ArrowUpRight, Copy, Download, Eye, EyeOff, Search } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { formatDotenv } from '../../../shared/dotenv.ts'
import { byType, wordsOf } from '../../../shared/find.ts'
import { isDead } from '../../../shared/alive.ts'
import { safeUrl, type App, type Data, type Environment, type Rec, type Secret } from '../../../shared/model.ts'
import { variables } from '../../../shared/lookup.ts'
import { readVariables, renderDotenv } from '../../../shared/ops.ts'
import { otherHost, PROVIDER } from '../../../shared/providers.ts'
import { AppIcon, ProviderIcon } from '../icons.tsx'
import { edit } from '../editor.tsx'
import { ReplaceButton } from '../replace.tsx'
import { act, getVault, go, message, toast, useData } from '../store.ts'
import { FirstSteps } from '../first.tsx'
import { Button, Card, copy, cx, download, Empty, IconButton, LITERAL, onPhone, Page, Segmented, Select, Tag, useShown } from '../ui.tsx'

type Kind = 'all' | 'env' | 'files' | 'keys' | 'logins'
const FIRST = 40

/** One key of one app, with the environments it is saved in. */
export interface KeyRow {
  id: string
  key: string
  app: Rec<App>
  service?: string
  note?: string
  in: { env: Rec<Environment>; secret: Rec<Secret> }[]
}
export function keyRows(d: Data, app: Map<string, Rec<App>>): KeyRow[] {
  const env = new Map(d.environments.map((e) => [e.id, e]))
  const service = new Map(d.services.map((s) => [s.id, s]))
  const rows = new Map<string, KeyRow>()
  for (const s of d.secrets) {
    const a = app.get(s.appId)
    const e = env.get(s.environmentId)
    if (!a || !e) continue
    const id = `${a.id}/${s.key}`
    const row = rows.get(id) ?? { id, key: s.key, app: a, in: [] }
    row.in.push({ env: e, secret: s })
    row.service ??= s.serviceId && service.get(s.serviceId)?.provider
    row.note ??= s.note
    rows.set(id, row)
  }
  for (const r of rows.values()) r.in.sort((a, b) => byType(a.env, b.env))
  return [...rows.values()].sort((a, b) => a.key.localeCompare(b.key) || a.app.name.localeCompare(b.app.name))
}

export const Row = ({ icon, title, mono, sub, children }: { icon: ReactNode; title: string; mono?: boolean; sub: ReactNode; children: ReactNode }) => (
  <li className="flex min-h-[3.75rem] flex-wrap items-center gap-x-3 gap-y-1 border-b border-line py-2 pr-3 pl-5 last:border-0">
    {icon}
    <div className="min-w-[9rem] flex-1">
      <p className={cx('[overflow-wrap:anywhere]', mono ? 'font-mono text-[0.9rem]' : 'font-medium')}>{title}</p>
      <p className="text-[0.88rem] [overflow-wrap:anywhere] text-ink2">{sub}</p>
    </div>
    <div className="flex flex-wrap items-center gap-1">{children}</div>
  </li>
)

/** Keys with their environments: copy one, or show them all for two minutes. */
export function KeyRows({ rows, withApp = true }: { rows: KeyRow[]; withApp?: boolean }) {
  const [open, setOpen] = useShown()
  const copyValue = (s: Rec<Secret>, where: string) => void act(async (v) => copy((await v.readSecrets([s.id])).get(s.id) ?? '', `${s.key} from ${where} copied`))
  const toggle = async (r: KeyRow) => {
    if (r.in.some((x) => open.has(x.secret.id))) return setOpen(new Map([...open].filter(([id]) => !r.in.some((x) => x.secret.id === id))))
    try {
      const got = await getVault().readSecrets(r.in.filter((x) => x.secret.hasSecret).map((x) => x.secret.id))
      setOpen((m) => new Map([...m, ...r.in.map((x) => [x.secret.id, got.get(x.secret.id) ?? ''] as const)]))
    } catch (e) {
      toast(message(e), true)
    }
  }

  return (
    <ul>{rows.map((r) => {
      const shown = r.in.some((x) => open.has(x.secret.id))
      return (
        <Row key={r.id} icon={r.service ? <ProviderIcon id={r.service} size={30} /> : <AppIcon app={r.app} size={30} />} title={r.key} mono sub={<>
          {[withApp && r.app.name, r.note].filter(Boolean).join(', ')}
          {r.in.filter((x) => isDead(x.secret)).map((x) => <span key={`${x.secret.id}dead`} className="mt-1 block"><Tag tone="bad">{x.env.name}: no longer works</Tag></span>)}
          {shown && <span className="mt-1.5 mb-1 block space-y-1">{r.in.map((x) => <span key={x.secret.id} className="block text-ink"><span className="text-ink2">{x.env.name}: </span><code className="font-mono text-[0.94em] break-all whitespace-pre-wrap">{open.get(x.secret.id) || 'Empty'}</code></span>)}</span>}
        </>}>
          {r.in.map((x) => x.secret.hasSecret
            ? <Button key={x.secret.id} small look="quiet" icon={Copy} aria-label={`Copy ${r.key} of ${r.app.name}, ${x.env.name}`} onClick={() => copyValue(x.secret, x.env.name)}>{x.env.name}</Button>
            : <span key={x.secret.id} className="px-2.5 text-[0.9rem] text-ink3">{x.env.name} is empty</span>)}
          <ReplaceButton id={(r.in.find((x) => x.env.type === 'production') ?? r.in[0]!).secret.id} name={`${r.key} of ${r.app.name}`} />
          <IconButton icon={shown ? EyeOff : Eye} label={`${shown ? 'Hide' : 'Show'} ${r.key} of ${r.app.name}`} onClick={() => void toggle(r)} />
        </Row>
      )
    })}</ul>
  )
}

export function KeysPage() {
  const d = useData()
  const [q, setQ] = useState('')
  const [kind, setKind] = useState<Kind>('all')
  const [appId, setAppId] = useState('')
  const [every, setEvery] = useState(false)

  const all = useMemo(() => {
    const app = new Map(d.apps.map((a) => [a.id, a]))
    const has = (...t: (string | undefined)[]) => t.filter(Boolean).join(' ').toLowerCase()
    return {
      env: d.environments.flatMap((e) => {
        const a = app.get(e.appId)
        const n = variables(d, e.id).length
        return a && n ? [{ e, a, n, text: has('.env', e.envFile, e.name, a.name) }] : []
      }).sort((x, y) => x.a.name.localeCompare(y.a.name) || byType(x.e, y.e)),
      files: d.files.flatMap((f) => {
        const a = app.get(f.appId)
        return a ? [{ f, a, text: has('signing key file', f.name, f.purpose, f.path, f.notes, a.name) }] : []
      }),
      keys: keyRows(d, app).map((r) => ({ r, text: has(r.key, r.app.name, r.note, r.service && PROVIDER.get(r.service)?.name, ...r.in.map((x) => x.env.name)) })),
      logins: d.services.filter((s) => s.account).map((s) => {
        const apps = s.appIds.flatMap((x) => app.get(x) ?? [])
        return { s, apps, text: has('login account', s.name, s.account, PROVIDER.get(s.provider)?.name, ...apps.map((a) => a.name)) }
      }),
    }
  }, [d])

  const words = wordsOf(q)
  const fits = (x: { text: string }) => words.every((w) => x.text.includes(w))
  const env = all.env.filter((x) => fits(x) && (!appId || x.a.id === appId))
  const files = all.files.filter((x) => fits(x) && (!appId || x.a.id === appId))
  const keys = all.keys.filter((x) => fits(x) && (!appId || x.r.app.id === appId))
  const logins = all.logins.filter((x) => fits(x) && (!appId || x.apps.some((a) => a.id === appId)))
  const total = env.length + files.length + keys.length + logins.length
  const show = (k: Kind, n: number) => n > 0 && (kind === 'all' || kind === k)
  const shownKeys = every || kind === 'keys' ? keys : keys.slice(0, FIRST)

  const nothing = !d.secrets.length && !d.files.length && !all.logins.length
  return (
    <Page title="Keys" sub="Every .env file, key, signing file and login of all your apps. Values stay hidden until you ask for them.">
      {nothing ? (
        <Card><Empty bay title="No keys yet" action={<FirstSteps />}>Scan the folder that has your projects in it, or add an app and paste its .env file.</Empty></Card>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            <label className="relative min-w-[15rem] flex-1">
              <Search size={18} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-ink3" aria-hidden />
              <input type="search" {...LITERAL} autoFocus={!onPhone()} aria-label="Find a key, file or login" placeholder="Find a key, file, login or app" value={q} onChange={(e) => setQ(e.target.value)} className="h-11 w-full rounded-lg bg-surface pr-3.5 pl-11 shadow-card outline-accent-ink focus:outline-2" />
            </label>
            <div className="w-full sm:w-56"><Select aria-label="App" value={appId} onChange={(e) => setAppId(e.target.value)} className="h-11"><option value="">All apps</option>{d.apps.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select></div>
          </div>
          <Segmented label="Show" value={kind} onChange={setKind} options={[
            { value: 'all', label: 'All', count: total }, { value: 'env', label: '.env files', count: env.length }, { value: 'files', label: 'Signing keys and files', count: files.length },
            { value: 'keys', label: 'Keys', count: keys.length }, { value: 'logins', label: 'Logins', count: logins.length },
          ]} />

          {show('env', env.length) && <Card title=".env files" flush><ul>{env.map(({ e, a, n }) => (
            <Row key={e.id} icon={<AppIcon app={a} size={30} />} title={`${a.name}, ${e.name}`} sub={<><code className="font-mono text-[0.94em]">{e.envFile ?? '.env'}</code>, {n} {n === 1 ? 'variable' : 'variables'}</>}>
              <Button small look="quiet" icon={Copy} aria-label={`Copy .env of ${a.name}, ${e.name}`} onClick={() => void act(async (v) => copy(formatDotenv(await readVariables(v, e.id)), 'Copied as .env'))}>Copy</Button>
              <Button small look="quiet" icon={Download} aria-label={`Download .env of ${a.name}, ${e.name}`} onClick={() => void act(async (v) => download(e.envFile?.split('/').pop() ?? '.env', await renderDotenv(v, a, e), 'text/plain'))}>Download</Button>
              <IconButton icon={ArrowUpRight} label={`Open variables of ${a.name}`} onClick={() => go(`apps/${a.slug}/variables`)} />
            </Row>
          ))}</ul></Card>}

          {show('files', files.length) && <Card title="Signing keys and files" flush><ul>{files.map(({ f, a }) => (
            <Row key={f.id} icon={<AppIcon app={a} size={30} />} title={f.name} sub={[f.purpose, a.name, f.path].filter(Boolean).join(', ')}>
              <Button small look="quiet" icon={Download} aria-label={`Download ${f.name} of ${a.name}`} onClick={() => void act(async (v) => download(f.name, await v.downloadFile(f.id)))}>Download</Button>
              <IconButton icon={ArrowUpRight} label={`Open files of ${a.name}`} onClick={() => go(`apps/${a.slug}/files`)} />
            </Row>
          ))}</ul></Card>}

          {show('logins', logins.length) && <Card title="Logins" flush><ul>{logins.map(({ s, apps }) => (
            <Row key={s.id} icon={<ProviderIcon id={s.provider} size={30} />} title={s.name} sub={[s.account, apps.map((a) => a.name).join(', ')].filter(Boolean).join(', used by ')}>
              <Button small look="quiet" icon={Copy} aria-label={`Copy login of ${s.name}`} onClick={() => void copy(s.account!, 'Login copied')}>Copy</Button>
              {safeUrl(s.dashboardUrl) && <a href={safeUrl(s.dashboardUrl)} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[0.9rem] font-medium text-ink2 transition-colors hover:bg-ink/6 hover:text-ink">Sign in{otherHost(s.dashboardUrl, s.provider) && <span className="min-w-0 [overflow-wrap:anywhere]">at {otherHost(s.dashboardUrl, s.provider)}</span>}<span className="sr-only"> to {s.name}</span><ArrowUpRight size={15} /></a>}
              <Button small look="quiet" aria-label={`Edit ${s.name}`} onClick={() => edit(s.id)}>Edit</Button>
            </Row>
          ))}</ul></Card>}

          {show('keys', keys.length) && <Card title="Keys" flush>
            <KeyRows rows={shownKeys.map((x) => x.r)} />
            {shownKeys.length < keys.length && <div className="border-t border-line px-3 py-2"><Button look="quiet" small onClick={() => setEvery(true)}>Show all {keys.length} keys</Button></div>}
          </Card>}

          {!(kind === 'all' ? total : { env, files, keys, logins }[kind].length) && <Card><Empty title={q ? `Nothing matches "${q}"` : 'Nothing here yet'}>{q ? 'Try part of the name, such as stripe or keystore.' : 'Choose another type or app.'}</Empty></Card>}
        </>
      )}
    </Page>
  )
}
