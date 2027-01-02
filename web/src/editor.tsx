import { CalendarSearch, Plus, Trash2, X } from 'lucide-react'
import { useState, useSyncExternalStore, type ReactNode } from 'react'
import {
  APP_STATUSES, APP_TYPES, CATEGORIES, CATEGORY_LABEL, ENV_TYPES, repoUrl, safeUrl, type App, type AppType, type Cost, type Data, type Domain, type Entity, type Environment, type Interval,
  type Kind, type Phone, type PhoneOs, type Phones, type Service, type Task,
} from '../../shared/model.ts'
import { categoriesOf, guessTypes, hasCategory, readCategories, TYPE_NAME, typesOf } from '../../shared/apptypes.ts'
import { newId } from '../../shared/crypto.ts'
import { Conflict, saveChanges, saveNew } from '../../shared/forms.ts'
import { deleteRecord, uniqueSlug } from '../../shared/ops.ts'
import { readAmount } from '../../shared/report.ts'
import { PROVIDER, PROVIDERS } from '../../shared/providers.ts'
import { boughtName, canLookUp, lookUp, withRegistry } from '../../shared/registry.ts'
import { CURRENCIES } from './gate.tsx'
import { History } from './history.tsx'
import { pictureOf, saveIcon } from '../../shared/icon.ts'
import { IconField } from './app-icon.tsx'
import { APP_COLORS, appColor, AppIcon, ProviderIcon, TypeIcon } from './icons.tsx'
import { ProviderInput } from './picker.tsx'
import { replaceKey } from './replace.tsx'
import { act, getVault, go, message, toast, useData } from './store.ts'
import { Button, ConfirmButton, cx, Dialog, Field, IconButton, Input, LITERAL, Select, Textarea, Toggle, useBusy } from './ui.tsx'

export type Editable = App | Environment | Service | Domain | Task
type Target = { id?: string; draft: Editable; after?: (id: string) => void }

let target: Target | null = null
const subs = new Set<() => void>()
/** Whether something was typed in the form that is open. */
let typed = false
const set = (t: Target | null) => {
  target = t
  typed = false
  for (const f of subs) f()
}

const BLANK: { [K in Editable['kind']]: () => Editable } = {
  app: () => ({ kind: 'app', name: '', slug: '', status: 'building', stack: [], repos: [] }),
  environment: () => ({ kind: 'environment', appId: '', name: '', type: 'production' }),
  service: () => ({ kind: 'service', name: '', provider: '', category: 'other', appIds: [], cost: null }),
  domain: () => ({ kind: 'domain', name: '', appIds: [], cost: null, autoRenew: true }),
  task: () => ({ kind: 'task', appId: '', title: '', done: false, priority: 'normal', createdAt: Date.now() }),
}
/** Locking also closes the form. */
export const closeEditor = (): void => set(null)
export const create = <K extends Editable['kind']>(kind: K, defaults: Partial<Extract<Editable, { kind: K }>> = {}, after?: (id: string) => void): void =>
  set({ draft: { ...BLANK[kind](), ...defaults } as Editable, after })
export const edit = (id: string): void => {
  const r = getVault().get<Entity>(id)
  if (r?.kind === 'connection' || r?.kind === 'live') return go('accounts')
  if (r?.kind === 'computer') return go('tools')
  if (r?.kind === 'secret') return replaceKey(id)
  if (r?.kind === 'file') return go(`apps/${getVault().get<App>(r.appId)?.slug}/files`)
  if (r && r.kind !== 'settings') set({ id, draft: structuredClone(r) as Editable })
}

const KIND: Record<Editable['kind'], string> = { app: 'app', environment: 'environment', service: 'service', domain: 'domain', task: 'task' }

export function Editor() {
  const t = useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => target)
  return (
    <Dialog kind="sheet" open={!!t} typed={() => typed} onClose={() => set(null)} title={t ? `${t.id ? 'Edit' : 'Add'} ${KIND[t.draft.kind]}` : ''}>
      {t && <EditorForm key={t.id ?? 'new'} target={t} />}
    </Dialog>
  )
}

function EditorForm({ target: t }: { target: Target }) {
  const [draft, setDraft] = useState(t.draft)
  const [error, setError] = useState<string | null>(null)
  const [accept, setAccept] = useState<string[]>([])
  /** The icon that was chosen in this form. Nothing when it was left alone. */
  const [icon, setIcon] = useState<string>()
  const [busy, run] = useBusy()
  const [id] = useState(() => t.id ?? newId())
  const data = useData()
  const patch = (f: object) => ((typed = true), setDraft((d) => ({ ...d, ...f }) as Editable))

  const save = async () => {
    const r = finish(draft, t.draft, data, t.id)
    if (typeof r === 'string') return setError(r)
    setError(null)
    let clash: Conflict | undefined
    const ok = await act(async (v) => {
      if (!t.id) await saveNew(v, id, r)
      else await saveChanges(v, id, t.draft, r, { accept }).catch((e: unknown) => {
        if (!(e instanceof Conflict)) throw e
        clash = e
      })
      if (!clash && icon !== undefined) await saveIcon(v, id, icon)
    })
    if (clash) return (setAccept([...accept, ...clash.fields]), setError(clash.message))
    if (!ok) return
    toast(t.id ? 'Saved' : 'Added')
    set(null)
    // The address of an app's page has its name in it.
    if (t.id && t.draft.kind === 'app' && r.kind === 'app' && r.slug !== t.draft.slug) {
      const [page, slug, ...rest] = location.hash.replace(/^#\/?/, '').split('/')
      if (page === 'apps' && slug === t.draft.slug) location.replace(`#/${[page, r.slug, ...rest].join('/')}`)
    }
    t.after?.(id)
  }
  const remove = async () => {
    if (await act((v) => deleteRecord(v, t.id!), 'Moved to trash')) {
      set(null)
      if (draft.kind === 'app') go('apps')
    }
  }

  return (
    <form onSubmit={(e) => (e.preventDefault(), void run(save))} className="space-y-4">
      {draft.kind === 'app' && <AppFields d={draft} patch={patch} picture={icon ?? pictureOf(data, t.id) ?? ''} setPicture={(x) => ((typed = true), setIcon(x))} />}
      {draft.kind === 'environment' && <EnvironmentFields d={draft} patch={patch} data={data} />}
      {draft.kind === 'service' && <ServiceFields d={draft} patch={patch} data={data} isNew={!t.id} />}
      {draft.kind === 'domain' && <DomainFields d={draft} patch={patch} data={data} />}
      {draft.kind === 'task' && <TaskFields d={draft} patch={patch} data={data} />}
      {t.id && <History id={t.id} onRestored={() => set(null)} />}
      {error && <p role="alert" className="text-danger">{error}</p>}
      <div className="sticky -bottom-5 -mx-5 -mb-5 flex items-center gap-2 border-t border-line bg-surface px-5 py-3.5">
        {t.id && <ConfirmButton label={`Delete ${KIND[draft.kind]}`} question={DELETE_NOTE[draft.kind]} onConfirm={() => void remove()} icon={Trash2} />}
        <span className="flex-1" />
        <Button look="quiet" onClick={() => set(null)}>Cancel</Button>
        <Button type="submit" look="primary" busy={busy}>{t.id ? 'Save' : `Add ${KIND[draft.kind]}`}</Button>
      </div>
    </form>
  )
}
const DELETE_NOTE: Record<Editable['kind'], string> = {
  app: 'This also deletes its environments, variables, files and tasks. Services and domains stay. You can restore it from the trash under Activity.',
  environment: 'This also deletes its variables. You can restore them from the trash under Activity.',
  service: 'Variables linked to it stay, without the link. You can restore it from the trash under Activity.',
  domain: 'You can restore it from the trash under Activity.',
  task: 'You can restore it from the trash under Activity.',
}

/** Checks and tidies a draft. Returns an error message when it cannot be saved. */
function finish(d: Editable, before: Editable, data: Data, id?: string): Editable | string {
  if ('cost' in d && d.cost && Number.isNaN(d.cost.amount)) return 'The price is not a number. Write it like 12.50.'
  if (d.kind === 'task') return d.title.trim() ? (d.appId ? { ...d, title: d.title.trim() } : 'Choose an app.') : 'Write what needs doing.'
  const name = d.name.trim()
  if (!name && !(d.kind === 'service' && d.provider)) return 'Give it a name.'
  if (d.kind === 'app') {
    const links = d.links?.filter((l) => l.url.trim())
    if (links?.some((l) => !safeUrl(l.url))) return 'One of the links is not a valid web address.'
    const phones = Object.fromEntries(Object.entries(d.phones ?? {}).map(([os, p]) => [os, Object.fromEntries(Object.entries(p).filter(([, v]) => v))]).filter(([, p]) => Object.keys(p!).length)) as Phones
    const copies = d.copies?.map((c) => ({ ...c, path: c.path.trim() })).filter((c) => c.path)
    return { ...d, ...(d.copies && { copies, localPath: copies!.toSorted((a, b) => b.seen - a.seen)[0]?.path }), name, slug: id && before.kind === 'app' && before.name === name ? d.slug : uniqueSlug(data, name, id), links, phones: Object.keys(phones).length ? phones : undefined, repos: d.repos?.filter((r) => r.url.trim()).map((r) => ({ ...r, url: repoUrl(r.url) })) }
  }
  if (d.kind === 'environment') {
    if (data.environments.some((e) => e.appId === d.appId && e.id !== id && e.name.toLowerCase() === name.toLowerCase())) return 'This app already has an environment with that name.'
    return { ...d, name }
  }
  if (d.kind === 'domain') {
    const host = name.toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')
    if (!/^[^\s.]+(\.[^\s.]+)+$/.test(host)) return 'That does not look like a domain, e.g. example.com.'
    return { ...d, name: host }
  }
  return { ...d, name: name || PROVIDER.get(d.provider)?.name || d.provider, provider: d.provider || name }
}

// ------------------------------------------------------------------ fields

type P<T> = { d: T; patch: (f: Partial<T>) => void }
const Row = ({ children }: { children: ReactNode }) => <div className="grid gap-4 sm:grid-cols-2">{children}</div>
const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <fieldset className="space-y-4 border-t border-line pt-4"><legend className="float-left mb-3 w-full font-semibold">{title}</legend><div className="clear-both space-y-4">{children}</div></fieldset>
)
const label = (s: string) => s[0]!.toUpperCase() + s.slice(1)

function AppFields({ d, patch, picture, setPicture }: P<App> & { picture: string; setPicture: (picture: string) => void }) {
  const phone = (os: PhoneOs, f: Phone) => patch({ phones: { ...d.phones, [os]: { ...d.phones?.[os], ...f } } })
  const [stack, setStack] = useState(d.stack?.join(', ') ?? '')
  return (
    <>
      <Field label="Name"><Input value={d.name} onChange={(e) => patch({ name: e.target.value })} autoFocus required /></Field>
      <IconField app={d} picture={picture} onChange={setPicture} />
      <div role="radiogroup" aria-label="Color" className="flex gap-1">
        {APP_COLORS.map((c) => (
          <button key={c} type="button" role="radio" aria-checked={appColor(d) === c} aria-label={c} onClick={() => patch({ color: c })} className="grid size-9 place-items-center rounded-full">
            <span className={cx('size-6 rounded-full transition-shadow', appColor(d) === c && 'ring-2 ring-ink ring-offset-2 ring-offset-surface')} style={{ background: c }} />
          </button>
        ))}
      </div>
      <Row>
        <Field label="Status"><Select value={d.status} onChange={(e) => patch({ status: e.target.value as App['status'] })}>{APP_STATUSES.map((s) => <option key={s} value={s}>{label(s)}</option>)}</Select></Field>
        <Field label="Stack" hint="Separate with commas"><Input value={stack} onChange={(e) => (setStack(e.target.value), patch({ stack: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) }))} placeholder="Next.js, Tailwind" /></Field>
      </Row>
      <TypeField d={d} patch={patch} />
      <CategoryField d={d} patch={patch} />
      <Field label="What it does"><Input value={d.description ?? ''} onChange={(e) => patch({ description: e.target.value })} /></Field>
      <Section title="Where it lives">
        <Rows label="Repositories" add="Add repository" items={d.repos ?? []} blank={{ url: '' }} onChange={(repos) => patch({ repos })} render={(r, up) => <Input aria-label="Repository address" value={r.url} onChange={(e) => up({ url: e.target.value })} placeholder="https://github.com/you/app" />} />
        {d.copies?.map((c) => (
          <Field key={c.computer} label={`Folder on ${c.computer}`} hint="Empty it when the project is no longer on that computer."><Input value={c.path} onChange={(e) => patch({ copies: d.copies!.map((x) => (x === c ? { ...c, path: e.target.value } : x)) })} className="font-mono text-[0.9rem]" /></Field>
        ))}
        {!d.copies?.length && <Field label="Folder on your computer" hint="AI tools use this to recognise the project."><Input value={d.localPath ?? ''} onChange={(e) => patch({ localPath: e.target.value.trim() || undefined })} className="font-mono text-[0.9rem]" placeholder="/Users/you/code/app" /></Field>}
        <Rows label="Links" add="Add link" items={d.links ?? []} blank={{ label: '', url: '' }} onChange={(links) => patch({ links })} render={(l, up) => (
          <div className="grid grid-cols-[2fr_3fr] gap-2"><Input aria-label="Link name" value={l.label} onChange={(e) => up({ ...l, label: e.target.value })} placeholder="Design file" /><Input aria-label="Link address" value={l.url} onChange={(e) => up({ ...l, url: e.target.value })} placeholder="https://" /></div>
        )} />
      </Section>
      <Section title="Android and iPhone">
        <Row>
          <Field label="Android package name"><Input value={d.phones?.android?.id ?? ''} onChange={(e) => phone('android', { id: e.target.value.trim() })} className="font-mono text-[0.9rem]" placeholder="com.you.app" /></Field>
          <Field label="iPhone bundle ID"><Input value={d.phones?.ios?.id ?? ''} onChange={(e) => phone('ios', { id: e.target.value.trim() })} className="font-mono text-[0.9rem]" placeholder="com.you.app" /></Field>
        </Row>
        <Field label="App Store number" hint="The digits after “id” in the address of the store page."><Input value={d.phones?.ios?.appleId ?? ''} onChange={(e) => phone('ios', { appleId: e.target.value.replace(/\D/g, '') })} inputMode="numeric" /></Field>
      </Section>
      <Section title="Know-how">
        <Field label="How to set it up" hint="Markdown. Write it for someone starting on a new machine."><Textarea {...LITERAL} value={d.setup ?? ''} onChange={(e) => patch({ setup: e.target.value })} rows={8} className="font-mono text-[0.87rem]" /></Field>
        <Field label="Notes"><Textarea value={d.notes ?? ''} onChange={(e) => patch({ notes: e.target.value })} rows={4} /></Field>
      </Section>
    </>
  )
}

function TypeField({ d, patch }: P<App>) {
  const now = typesOf(d)
  const toggle = (t: AppType) => {
    const next = APP_TYPES.filter((x) => (x === t) !== now.includes(x))
    // The same as what the code says needs no saving, so that it follows the code.
    patch({ types: next.length && next.join() !== guessTypes(d).join() ? next : undefined })
  }
  return (
    <div role="group" aria-label="What it is">
      <p className="mb-1.5 font-medium">What it is</p>
      <div className="flex flex-wrap gap-1.5">{APP_TYPES.map((t) => <Choice key={t} on={now.includes(t)} onClick={() => toggle(t)}><TypeIcon type={t} />{TYPE_NAME[t]}</Choice>)}</div>
      <p className="mt-1.5 text-[0.9rem] text-ink2">{d.types?.length ? 'You chose this.' : 'Vibehangar takes this from the code. Change it if it is wrong.'}</p>
    </div>
  )
}
const Choice = ({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) => (
  <button type="button" aria-pressed={on} onClick={onClick} className={cx('inline-flex h-10 items-center gap-2 rounded-lg px-3 text-[0.94rem] font-medium shadow-card transition-[background-color,color]', on ? 'bg-ink text-bg' : 'bg-surface text-ink2 hover:text-ink')}>{children}</button>
)
function CategoryField({ d, patch }: P<App>) {
  const all = categoriesOf(useData().apps)
  const [text, setText] = useState(d.labels?.join(', ') ?? '')
  const write = (t: string) => (setText(t), patch({ labels: readCategories(t) }))
  const rest = all.filter((c) => !hasCategory(d, c.name)).slice(0, 12)
  return (
    <div>
      <Field label="Categories" hint="Your own, such as Work or Side projects. Separate with commas."><Input value={text} onChange={(e) => write(e.target.value)} /></Field>
      {rest.length > 0 && <div role="group" aria-label="Categories that you use" className="mt-2 flex flex-wrap gap-1.5">{rest.map((c) => <Choice key={c.name} on={false} onClick={() => write([...readCategories(text), c.name].join(', '))}><Plus size={15} />{c.name}</Choice>)}</div>}
    </div>
  )
}

function Rows<T>({ label: text, add, items, blank, onChange, render }: { label: string; add: string; items: T[]; blank: T; onChange: (v: T[]) => void; render: (v: T, up: (v: T) => void) => ReactNode }) {
  return (
    <div role="group" aria-label={text}>
      <p className="mb-1.5 text-[0.9rem] font-medium">{text}</p>
      <div className="space-y-2">
        {items.map((it, i) => (
          <div key={i} className="flex items-center gap-1">
            <div className="min-w-0 flex-1">{render(it, (v) => onChange(items.map((x, j) => (j === i ? v : x))))}</div>
            <IconButton icon={X} label="Remove" onClick={() => onChange(items.filter((_, j) => j !== i))} />
          </div>
        ))}
        <Button look="quiet" small icon={Plus} onClick={() => onChange([...items, blank])}>{add}</Button>
      </div>
    </div>
  )
}

function EnvironmentFields({ d, patch, data }: P<Environment> & { data: Data }) {
  const hosts = data.services.filter((s) => s.appIds.includes(d.appId) || s.category === 'hosting')
  return (
    <>
      <Row>
        <Field label="Name"><Input value={d.name} onChange={(e) => patch({ name: e.target.value })} autoFocus required placeholder="production" /></Field>
        <Field label="Type"><Select value={d.type} onChange={(e) => patch({ type: e.target.value as Environment['type'] })}>{ENV_TYPES.map((s) => <option key={s} value={s}>{label(s)}</option>)}</Select></Field>
      </Row>
      <Field label="Address"><Input value={d.url ?? ''} onChange={(e) => patch({ url: e.target.value })} placeholder="https://" /></Field>
      <Row>
        <Field label="Runs on"><Select value={d.hostId ?? ''} onChange={(e) => patch({ hostId: e.target.value || undefined })}><option value="">Not set</option>{hosts.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
        <Field label="Region"><Input value={d.region ?? ''} onChange={(e) => patch({ region: e.target.value })} placeholder="eu-west-1" /></Field>
      </Row>
      <Field label=".env file" hint="Path inside the app folder, used when AI tools write the file."><Input value={d.envFile ?? ''} onChange={(e) => patch({ envFile: e.target.value })} className="font-mono text-[0.9rem]" placeholder=".env.production" /></Field>
      <Field label="How to deploy" hint="Markdown"><Textarea {...LITERAL} value={d.deploy ?? ''} onChange={(e) => patch({ deploy: e.target.value })} rows={4} className="font-mono text-[0.87rem]" /></Field>
      <Field label="Notes"><Textarea value={d.notes ?? ''} onChange={(e) => patch({ notes: e.target.value })} rows={3} /></Field>
    </>
  )
}

function CostFields({ cost, onChange, currency, yearly }: { cost?: Cost | null; onChange: (c: Cost | null) => void; currency: string; yearly?: boolean }) {
  const [c, setC] = useState<Cost>(cost ?? { amount: 0, currency, interval: yearly ? 'year' : 'month' })
  const [amount, setAmount] = useState(cost ? String(cost.amount) : '')
  const change = (text: string, o = c) => {
    setAmount(text)
    setC(o)
    onChange(text.trim() ? { ...o, amount: readAmount(text) ?? NaN } : null)
  }
  const LABEL: Record<Interval, string> = { month: 'per month', year: 'per year', usage: 'per month, estimated usage', once: 'once' }
  return (
    <Field label="Price" hint={c.interval === 'usage' ? 'Your best guess for a normal month.' : 'Write 0 if it is free. Leave it empty if you do not know yet.'}>
      <div className="grid grid-cols-[1fr_6.25rem_1.3fr] gap-2">
        <Input inputMode="decimal" aria-label="Amount" value={amount} onChange={(e) => /^[\d.,'’\s]*$/.test(e.target.value) && change(e.target.value)} onBlur={() => {
          // Shows how 1,299.00 or 9,50 was understood.
          const n = readAmount(amount)
          if (n !== null) setAmount(/[.]\d$/.test(String(n)) ? n.toFixed(2) : String(n))
        }} />
        <Select aria-label="Currency" value={c.currency} onChange={(e) => change(amount, { ...c, currency: e.target.value })}>{[...new Set([currency, c.currency, ...CURRENCIES])].map((x) => <option key={x}>{x}</option>)}</Select>
        <Select aria-label="How often" value={c.interval} onChange={(e) => change(amount, { ...c, interval: e.target.value as Interval })}>{(Object.keys(LABEL) as Interval[]).map((i) => <option key={i} value={i}>{LABEL[i]}</option>)}</Select>
      </div>
    </Field>
  )
}

function AppPicker({ data, value, onChange }: { data: Data; value: string[]; onChange: (v: string[]) => void }) {
  if (!data.apps.length) return null
  return (
    <div role="group" aria-label="Used by">
      <p className="mb-1.5 text-[0.9rem] font-medium">Used by</p>
      <div className="flex flex-wrap gap-1.5">
        {data.apps.map((a) => {
          const on = value.includes(a.id)
          return (
            <button key={a.id} type="button" aria-pressed={on} onClick={() => onChange(on ? value.filter((x) => x !== a.id) : [...value, a.id])} className={cx('flex h-9 items-center gap-2 rounded-lg pr-3 pl-1.5 font-medium transition-[background-color,box-shadow,color]', on ? 'bg-soft text-ink shadow-[0_0_0_1.5px_var(--c-accent-ink)]' : 'text-ink2 shadow-card hover:text-ink')}>
              <AppIcon app={a} size={22} />{a.name}
            </button>
          )
        })}
      </div>
    </div>
  )
}

function ServiceFields({ d, patch, data, isNew }: P<Service> & { data: Data; isNew: boolean }) {
  const [provider, setProvider] = useState(PROVIDER.get(d.provider)?.name ?? d.provider)
  const accounts = [...new Set([...data.services, ...data.domains].map((s) => s.account).filter(Boolean))]
  return (
    <>
      <div className="flex items-end gap-3">
        <ProviderIcon id={d.provider || undefined} size={40} />
        <Field label="Provider" className="flex-1">
          <ProviderInput value={provider} autoFocus={isNew && !d.provider} onChange={(name, p) => {
            setProvider(name)
            patch(p ? { provider: p.id, category: p.category, dashboardUrl: d.dashboardUrl && !PROVIDERS.some((x) => x.dashboard === d.dashboardUrl) ? d.dashboardUrl : p.dashboard } : { provider: name })
          }} />
        </Field>
      </div>
      <Row>
        <Field label="Name" hint="If you have more than one"><Input value={d.name} onChange={(e) => patch({ name: e.target.value })} placeholder={provider || 'Same as provider'} /></Field>
        <Field label="Category"><Select value={d.category} onChange={(e) => patch({ category: e.target.value as Service['category'] })}>{CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}</Select></Field>
      </Row>
      <Field label="What it is used for"><Input value={d.purpose ?? ''} onChange={(e) => patch({ purpose: e.target.value })} placeholder="Subscriptions and invoices" /></Field>
      <AppPicker data={data} value={d.appIds} onChange={(appIds) => patch({ appIds })} />
      <Section title="Account">
        <Row>
          <Field label="Login" hint="Which email or account owns it. No passwords here."><Input list="accounts" value={d.account ?? ''} onChange={(e) => patch({ account: e.target.value })} /><datalist id="accounts">{accounts.map((a) => <option key={a} value={a} />)}</datalist></Field>
          <Field label="Dashboard"><Input value={d.dashboardUrl ?? ''} onChange={(e) => patch({ dashboardUrl: e.target.value })} placeholder="https://" /></Field>
        </Row>
      </Section>
      <Section title="Cost">
        <CostFields cost={d.cost} onChange={(cost) => patch({ cost })} currency={data.settings.currency} />
        <Row>
          <Field label="Plan"><Input value={d.plan ?? ''} onChange={(e) => patch({ plan: e.target.value })} placeholder="Pro" /></Field>
          <Field label="Renews on"><Input type="date" value={d.renewsOn ?? ''} onChange={(e) => patch({ renewsOn: e.target.value || undefined })} /></Field>
        </Row>
      </Section>
      <Section title="Know-how">
        <Field label="How to set it up" hint="Markdown"><Textarea {...LITERAL} value={d.setup ?? ''} onChange={(e) => patch({ setup: e.target.value })} rows={4} /></Field>
        <Field label="Notes"><Textarea value={d.notes ?? ''} onChange={(e) => patch({ notes: e.target.value })} rows={3} /></Field>
      </Section>
    </>
  )
}

function AskRegistry({ d, patch }: P<Domain>) {
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<{ name: string; text: string; bad?: boolean } | null>(null)
  const name = boughtName(d.name)
  if (!canLookUp(name)) return null
  const ask = async () => {
    setBusy(true)
    try {
      const r = await lookUp(name)
      const { expiresOn, registrar, dnsProvider } = withRegistry(d, r)
      patch({ expiresOn, registrar, dnsProvider })
      setSaid({ name, text: r.warning ?? `${name} ends on ${new Date(r.expiresOn).toLocaleDateString(undefined, { dateStyle: 'long', timeZone: 'UTC' })}.`, bad: !!r.warning })
    } catch (e) {
      setSaid({ name, text: message(e), bad: true })
    }
    setBusy(false)
  }
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <Button type="button" small icon={CalendarSearch} busy={busy} onClick={() => void ask()}>Look up the date</Button>
      <p role="status" className={cx('min-w-0 flex-1 basis-56 text-[0.9rem]', said?.name === name && said.bad ? 'text-danger' : 'text-ink2')}>{said?.name === name ? said.text : `Asks the registry of .${name.split('.').pop()}, which then knows that somebody asked about ${name}.`}</p>
    </div>
  )
}

function DomainFields({ d, patch, data }: P<Domain> & { data: Data }) {
  const envs = data.environments.filter((e) => d.appIds.includes(e.appId))
  const appName = new Map(data.apps.map((a) => [a.id, a.name]))
  return (
    <>
      <Field label="Domain"><Input value={d.name} onChange={(e) => patch({ name: e.target.value })} autoFocus required placeholder="example.com" /></Field>
      <AppPicker data={data} value={d.appIds} onChange={(appIds) => patch({ appIds })} />
      {envs.length > 0 && <Field label="Points to"><Select value={d.environmentId ?? ''} onChange={(e) => patch({ environmentId: e.target.value || undefined })}><option value="">Production</option>{envs.map((e) => <option key={e.id} value={e.id}>{appName.get(e.appId)}: {e.name}</option>)}</Select></Field>}
      <Row>
        <Field label="Registrar" hint="Where you bought it"><Input value={d.registrar ?? ''} onChange={(e) => patch({ registrar: e.target.value })} placeholder="Namecheap" /></Field>
        <Field label="DNS" hint="Where the records are"><Input value={d.dnsProvider ?? ''} onChange={(e) => patch({ dnsProvider: e.target.value })} placeholder="Cloudflare" /></Field>
      </Row>
      <Row>
        <Field label="Login"><Input value={d.account ?? ''} onChange={(e) => patch({ account: e.target.value })} /></Field>
        <Field label="Expires on"><Input type="date" value={d.expiresOn ?? ''} onChange={(e) => patch({ expiresOn: e.target.value || undefined })} /></Field>
      </Row>
      <AskRegistry d={d} patch={patch} />
      <Toggle checked={!!d.autoRenew} onChange={(autoRenew) => patch({ autoRenew })} label="Renews automatically" />
      <CostFields cost={d.cost} onChange={(cost) => patch({ cost })} currency={data.settings.currency} yearly />
      <Field label="Notes"><Textarea value={d.notes ?? ''} onChange={(e) => patch({ notes: e.target.value })} rows={3} /></Field>
    </>
  )
}

function TaskFields({ d, patch, data }: P<Task> & { data: Data }) {
  return (
    <>
      <Field label="What needs doing"><Input value={d.title} onChange={(e) => patch({ title: e.target.value })} autoFocus required /></Field>
      <Field label="App"><Select value={d.appId} onChange={(e) => patch({ appId: e.target.value })}><option value="">Choose</option>{data.apps.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select></Field>
      <Row>
        <Field label="Priority"><Select value={d.priority ?? 'normal'} onChange={(e) => patch({ priority: e.target.value as Task['priority'] })}><option value="high">High</option><option value="normal">Normal</option><option value="low">Low</option></Select></Field>
        <Field label="Due"><Input type="date" value={d.due ?? ''} onChange={(e) => patch({ due: e.target.value || undefined })} /></Field>
      </Row>
      <Field label="Notes"><Textarea value={d.notes ?? ''} onChange={(e) => patch({ notes: e.target.value })} rows={4} /></Field>
      <Toggle checked={d.done} onChange={(done) => patch({ done })} label="Done" />
    </>
  )
}
export type { Kind }
