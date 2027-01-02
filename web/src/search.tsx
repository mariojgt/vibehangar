import { ArrowUpRight, Bot, Boxes, CircleHelp, Code, Copy, FileKey, FileText, FolderGit2, Globe, KeyRound, ListChecks, Lock, Moon, Plug, Plus, Search, Sun, Wrench, X, type LucideIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { EDITORS, openLink } from '../../shared/editors.ts'
import { byType, find, findable, findNew, FOUND, marks, type Found, type FoundKind } from '../../shared/find.ts'
import { findHelp } from '../../shared/help.ts'
import { anchor } from '../../shared/legal.ts'
import { safeUrl, type Data } from '../../shared/model.ts'
import { renderDotenv } from '../../shared/ops.ts'
import { lastWorked } from '../../shared/report.ts'
import { create, edit } from './editor.tsx'
import { AppIcon, ProviderIcon } from './icons.tsx'
import { act, editor, go, lock, opened, theme, useData } from './store.ts'
import { Button, copy, cx, Dialog, IconButton, LITERAL } from './ui.tsx'

export type PageLink = [path: string, label: string, icon: LucideIcon]

const MAC = /Mac|iPhone|iPad/.test(navigator.userAgent)
const Key = ({ children }: { children: ReactNode }) => <kbd className="rounded bg-ink/8 px-1.5 py-0.5 font-sans text-[0.8rem] text-ink">{children}</kbd>

/** Something to do with a result without leaving the search. */
interface Action { icon: LucideIcon; label: string; text: string; href?: string; run?: () => unknown }
interface Hit { id: string; title: string; sub: string; kind: string; mono?: boolean; icon: ReactNode; open: () => void; link?: string; actions?: Action[] }
const KIND_ICON: Record<FoundKind, LucideIcon> = { app: Boxes, service: Wrench, env: FileText, key: KeyRound, file: FileKey, domain: Globe, repo: FolderGit2, account: Plug, task: ListChecks, tool: Bot }
const Glyph = ({ icon: Icon }: { icon: LucideIcon }) => <span className="grid size-[32px] shrink-0 place-items-center rounded-lg bg-ink/6 text-ink2"><Icon size={17} /></span>

/** What can be done right here: copying a value from the environment it is asked for, and opening the folder of an app. */
function actionsFor(f: Found, d: Data): Action[] {
  const app = f.apps[0]
  const env = (id: string) => d.environments.find((e) => e.id === id)
  if (f.kind === 'key' && app)
    return d.secrets.filter((s) => s.appId === app.id && s.key === f.title && s.hasSecret).flatMap((s) => {
      const e = env(s.environmentId)
      return e ? [{ e, icon: Copy, text: e.name, label: `Copy ${s.key} from ${e.name}`, run: () => act(async (v) => copy((await v.readSecrets([s.id])).get(s.id) ?? '', `${s.key} from ${e.name} copied`)) }] : []
    }).sort((a, b) => byType(a.e, b.e)).slice(0, 3)
  const e = f.kind === 'env' ? env(f.id) : undefined
  if (e && app) return [{ icon: Copy, text: 'Copy', label: `Copy ${f.title}, ${e.name}`, run: () => act(async (v) => copy(await renderDotenv(v, app, e), `${f.title} copied`)) }]
  const mine = editor.get()
  const href = f.kind === 'app' && mine && f.path ? openLink(mine, f.path) : undefined
  return href ? [{ icon: Code, text: EDITORS[mine!], label: `Open ${f.title} in ${EDITORS[mine!]}`, href }] : []
}

/** Things that are looked for in the same place. */
type Shelf = 'app' | 'key' | 'service' | 'file' | 'domain' | 'repo' | 'tool' | 'account' | 'task' | 'page' | 'help'
const SHELVES: [Shelf, string][] = [['app', 'Apps'], ['key', 'Keys'], ['service', 'Services'], ['file', 'Files'], ['domain', 'Domains'], ['repo', 'Code'], ['tool', 'AI tools'], ['account', 'Accounts'], ['task', 'Tasks'], ['page', 'Pages'], ['help', 'Help']]
interface Entry { shelf: Shelf; hit: () => Hit }

/** What else a page is called. */
const ALSO: Record<string, string> = {
  '': 'home start overview', apps: 'projects', keys: 'env secrets passwords tokens login files', services: 'providers logins tools', costs: 'money price prices pay bill bills spending income stripe subscriptions', map: 'graph diagram connections', needs: 'missing to do needs', releases: 'deploys builds pipelines',
  security: 'leaks alerts vulnerable', domains: 'dns addresses expire', activity: 'history log changes who', accounts: 'connect github vercel stripe', tools: 'mcp servers skills agents', connect: 'mcp claude cursor codex command line', settings: 'theme password backup export import currency devices recovery', help: 'question how', scan: 'import add projects find',
}
const startsAll = (text: string, q: string) => {
  const has = text.toLowerCase().split(/\s+/)
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => has.some((x) => x.startsWith(w)))
}

const TABS: Partial<Record<FoundKind, string>> = { env: 'variables', key: 'variables', file: 'files', tool: 'setup' }
function hitOf(f: Found, d: Data): Hit {
  const app = f.apps[0]
  const tab = TABS[f.kind]
  return {
    actions: actionsFor(f, d), id: `${f.kind}-${f.id}-${f.title}`, title: f.title, sub: f.where, kind: FOUND[f.kind], mono: f.kind === 'key', link: f.kind === 'service' || f.kind === 'domain' ? safeUrl(f.url) : undefined,
    icon: f.kind === 'app' ? <AppIcon app={app!} size={32} /> : f.provider ? <ProviderIcon id={f.provider} size={32} /> : <Glyph icon={KIND_ICON[f.kind]} />,
    open: () => (f.kind === 'tool' && !app ? go('tools') : f.kind === 'app' ? go(`apps/${app!.slug}`) : tab ? go(`apps/${app!.slug}/${tab}`) : f.kind === 'repo' ? void window.open(safeUrl(f.url), '_blank', 'noopener,noreferrer') : f.kind === 'account' ? go('accounts') : f.kind === 'service' ? go(`services/${f.id}`) : edit(f.id)),
  }
}

/** Small things that need no page. */
const todo = (): { words: string; hit: Hit }[] => {
  const dark = document.documentElement.dataset.theme === 'dark'
  const one = (id: string, title: string, sub: string, icon: LucideIcon, words: string, open: () => void) => ({ words: `${title} ${words}`, hit: { id: `do-${id}`, title, sub, kind: 'Action', icon: <Glyph icon={icon} />, open } })
  return [
    one('app', 'Add an app', 'By hand. A scan does it for all of them', Plus, 'new create project', () => create('app')),
    one('service', 'Add a service', 'With its login, plan and price', Plus, 'new create provider login cost price', () => create('service')),
    one('domain', 'Add a domain', 'And hear before it runs out', Plus, 'new create address', () => create('domain')),
    one('theme', dark ? 'Use the light theme' : 'Use the dark theme', 'Settings has more', dark ? Sun : Moon, 'dark light mode colors appearance', () => theme.set(dark ? 'light' : 'dark')),
    one('lock', 'Lock the vault', 'Your password opens it again', Lock, 'sign log out close leave', () => lock()),
  ]
}

const LIMIT = 50
/** What was picked here, until the page closes. Only which it was, never what was typed. */
let picked: string[] = []
const made = new WeakMap<Data, Found[]>()
const everything = (d: Data) => made.get(d) ?? made.set(d, findable(d)).get(d)!

export function SearchBox({ open, onClose, pages }: { open: boolean; onClose: () => void; pages: PageLink[] }) {
  return <Dialog kind="modal" className="palette" open={open} onClose={onClose} title="Find anything">{open && <SearchPanel onClose={onClose} pages={pages} />}</Dialog>
}

const Marked = ({ text, q }: { text: string; q: string }) => marks(text, q).map((m, i) => (m.hit ? <mark key={i} className="rounded-[3px] bg-accent/30 text-ink">{m.text}</mark> : m.text))

function SearchPanel({ onClose, pages: menu }: { onClose: () => void; pages: PageLink[] }) {
  const d = useData()
  const [q, setQ] = useState('')
  const [at, setAt] = useState(0)
  const [shelf, setShelf] = useState<Shelf | null>(null)
  const [limit, setLimit] = useState(LIMIT)
  const box = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const all = everything(d)
  const asked = q.trim()
  /** Everything that fits, the best first. Only what is shown is made into a row. */
  const entries = useMemo((): Entry[] => {
    const shelfOf = (k: FoundKind): Shelf => (k === 'env' ? 'file' : k)
    const found = (asked ? find(all, asked, Infinity) : all).map((f): Entry => ({ shelf: shelfOf(f.kind), hit: () => hitOf(f, d) }))
    const pages = menu.filter(([path, label]) => !asked || startsAll(`${label} ${ALSO[path] ?? ''}`, asked)).map(([path, label, Icon]) => ({ exact: label.toLowerCase() === asked.toLowerCase(), shelf: 'page' as const, hit: (): Hit => ({ id: `page-${path}`, title: label, sub: 'Page', kind: 'Page', icon: <Glyph icon={Icon} />, open: () => go(path) }) }))
    const things = todo().filter((x) => !asked || startsAll(x.words, asked)).map((x): Entry => ({ shelf: 'page', hit: () => x.hit }))
    if (!asked) return [...found, ...pages, ...things]
    const add = findNew(asked, d).map((p): Entry => ({ shelf: 'service', hit: () => ({ id: `new-${p.id}`, title: `Add ${p.name}`, sub: 'Not in your vault yet', kind: 'New service', icon: <ProviderIcon id={p.id} size={32} />, link: p.dashboard, open: () => create('service', { provider: p.id, name: p.name, category: p.category, dashboardUrl: p.dashboard }) }) }))
    const help = findHelp(asked).slice(0, 6).map((h): Entry => ({ shelf: 'help', hit: () => ({ id: `help-${h.title}`, title: h.title, sub: h.text, kind: 'Help', icon: <Glyph icon={CircleHelp} />, open: () => go(`help/${anchor(h.title)}`) }) }))
    return [...pages.filter((p) => p.exact), ...found, ...pages.filter((p) => !p.exact), ...things, ...add, ...help]
  }, [all, asked, d, menu])
  const counts = useMemo(() => entries.reduce((m, e) => m.set(e.shelf, (m.get(e.shelf) ?? 0) + 1), new Map<Shelf, number>()), [entries])
  const fits = shelf ? entries.filter((e) => e.shelf === shelf) : entries
  const sections = useMemo((): { title?: string; hits: Hit[] }[] => {
    if (asked || shelf) return [{ hits: fits.slice(0, limit).map((e) => e.hit()) }]
    const recent = picked.flatMap((id) => all.find((f) => `${f.kind}-${f.id}-${f.title}` === id) ?? [])
    const ids = opened.get()
    const apps = all.filter((f) => f.kind === 'app' && !recent.includes(f))
    const last = ids.flatMap((id) => apps.find((f) => f.id === id) ?? [])
    const mine = last.length + recent.length ? last : apps.toSorted((a, b) => (lastWorked(b.apps[0]!) ?? 0) - (lastWorked(a.apps[0]!) ?? 0))
    return [
      { title: last.length + recent.length ? 'Opened last' : 'Your apps', hits: [...recent, ...mine].slice(0, 5).map((f) => hitOf(f, d)) },
      { title: 'Do something', hits: todo().map((x) => x.hit) },
      { title: 'Go to', hits: entries.filter((e) => e.shelf === 'page').map((e) => e.hit()).filter((h) => h.kind === 'Page') },
    ].filter((s) => s.hits.length)
  }, [asked, shelf, entries, limit, d])
  const hits = sections.flatMap((s) => s.hits)
  const current = hits[at]
  const pick = (h?: Hit) => {
    if (!h) return
    if (!/^(page|do|new|help)-/.test(h.id)) picked = [h.id, ...picked.filter((x) => x !== h.id)].slice(0, 5)
    onClose()
    h.open()
  }
  const first = current?.actions?.[0]
  const run = (a: Action) => {
    onClose()
    if (a.href) location.assign(a.href)
    else void a.run?.()
  }
  const show = (v: Shelf | null) => (setShelf(v), setAt(0), setLimit(LIMIT), input.current?.focus({ preventScroll: true }))
  const ask = (text: string) => (setQ(text), setShelf(null), setAt(0), setLimit(LIMIT))
  useEffect(() => {
    // Braces matter: newer browsers return a promise here, which React would call as a cleanup.
    if (at) void box.current?.querySelector(`[data-at="${at}"]`)?.scrollIntoView({ block: 'nearest' })
    else box.current?.scrollTo(0, 0)
  }, [at, asked, shelf])
  const service = d.services.find((s) => d.secrets.some((x) => x.serviceId === s.id))
  const env = all.find((f) => f.kind === 'env')
  const login = d.services.find((s) => s.account)?.account
  const tries = [service && `${service.name} key`, env?.title, login].flatMap((x) => x ?? [])
  const chips = SHELVES.filter(([id]) => counts.get(id) || id === shelf)
  let n = -1
  return (
    <>
      <div className="flex items-center gap-2 border-b border-line py-2 pr-2 pl-5">
        <Search aria-hidden size={20} strokeWidth={2.2} className="shrink-0 text-accent-ink" />
        <input
          ref={input}
          {...LITERAL}
          autoFocus
          aria-label="Find a key, login, file, domain, service or app"
          placeholder="Where is my…"
          enterKeyHint="go"
          value={q}
          onChange={(e) => (setQ(e.target.value), setAt(0), setLimit(LIMIT))}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') (e.preventDefault(), setAt(Math.min(at + 1, hits.length - 1)))
            else if (e.key === 'ArrowUp') (e.preventDefault(), setAt(Math.max(at - 1, 0)))
            // Without preventDefault the same key press would submit the form that opens.
            else if (e.key === 'Enter') (e.preventDefault(), first && (e.metaKey || e.ctrlKey) ? run(first) : pick(current))
          }}
          className="h-12 min-w-0 flex-1 bg-transparent text-[1.15rem] outline-none placeholder:text-ink3"
        />
        {q && <Button look="quiet" small onClick={() => (ask(''), input.current?.focus())}>Clear</Button>}
        <IconButton icon={X} label="Close" onClick={onClose} />
      </div>
      {chips.length > 1 && (
        <div role="group" aria-label="Show only" className="flex shrink-0 gap-1.5 overflow-x-auto border-b border-line px-4 py-2.5">
          {[[null, 'All'] as const, ...chips].map(([id, label]) => (
            <button key={label} type="button" aria-pressed={shelf === id} onClick={() => show(id)} className={cx('flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-[0.93rem] font-medium whitespace-nowrap transition-colors', shelf === id ? 'bg-ink text-surface' : 'bg-ink/5 text-ink2 hover:bg-ink/10 hover:text-ink')}>
              {label}{id && <span className="font-normal tabular-nums">{counts.get(id) ?? 0}</span>}
            </button>
          ))}
        </div>
      )}
      <p role="status" className="sr-only">{asked || shelf ? `${fits.length} found.` : ''} {current?.title}</p>
      <div ref={box} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-2 max-sm:pb-[40dvh]">
        {!asked && !shelf && tries.length > 0 && <p className="flex flex-wrap items-center gap-x-2 gap-y-1 px-2 pt-1 pb-2 text-ink2">Try {tries.map((t) => <button key={t} type="button" onClick={() => (ask(t), input.current?.focus())} className="min-h-7 max-w-full truncate rounded-md px-1.5 max-sm:nth-3:hidden text-ink underline decoration-ink/30 underline-offset-3 transition-colors hover:bg-ink/6">{t}</button>)}</p>}
        {sections.map((s, i) => (
          <section key={s.title ?? i} aria-label={s.title}>
            {s.title && <h3 className="px-2 pt-3 pb-1 text-[0.92rem] text-ink2">{s.title}</h3>}
            <ul>{s.hits.map((h) => {
              const i = ++n
              const on = i === at
              const many = (h.actions?.length ?? 0) > 1
              return (
                // A finger that scrolls is not pointing at anything.
                <li key={h.id} data-at={i} onPointerMove={(e) => e.pointerType === 'mouse' && setAt(i)} className={cx('flex flex-wrap items-center rounded-xl pr-1.5', on && 'bg-ink/6')}>
                  <button type="button" onClick={() => pick(h)} className="flex min-h-14 min-w-0 flex-1 items-center gap-3.5 rounded-xl px-2 py-1 text-left">
                    {h.icon}
                    <span className="min-w-0 flex-1"><span className={cx('block truncate leading-snug', h.mono ? 'font-mono text-[0.95rem]' : 'font-medium')}><Marked text={h.title} q={asked} /></span><span className="block truncate text-[0.92rem] leading-snug text-ink2"><Marked text={h.sub} q={asked} /></span></span>
                    {!shelf && h.kind !== h.sub && !(on && h.actions?.length) && <span className="hidden shrink-0 text-[0.9rem] text-ink2 sm:block">{h.kind}</span>}
                  </button>
                  {/* Where there is a pointer, only the row that it is on shows them. A small phone has room below the best answer. */}
                  {!!h.actions?.length && (
                    <span className={cx('items-center gap-1', on ? 'flex' : 'hidden', many ? 'max-sm:basis-full max-sm:pb-2 max-sm:pl-12' : '[@media(hover:none)]:flex')}>{h.actions.map((a) => (
                      <button key={a.label} type="button" aria-label={a.label} title={a.label} onClick={() => run(a)} className={cx('flex h-10 min-w-10 shrink-0 items-center justify-center gap-1.5 rounded-lg px-2 text-[0.92rem] font-medium text-ink2 transition-colors hover:bg-ink/8 hover:text-ink', many && 'max-sm:bg-ink/6')}>
                        <a.icon size={16} /><span className={cx('max-w-28 truncate', !many && 'max-sm:sr-only')}>{a.text}</span>
                      </button>
                    ))}</span>
                  )}
                  {h.link && <a href={h.link} target="_blank" rel="noreferrer noopener" aria-label={`Open ${h.title.replace(/^Add /, '')} in a new tab`} title="Open in a new tab" className="grid size-10 shrink-0 place-items-center rounded-lg text-ink3 transition-colors hover:bg-ink/8 hover:text-ink"><ArrowUpRight size={17} /></a>}
                </li>
              )
            })}</ul>
          </section>
        ))}
        {(asked || shelf) && fits.length > hits.length && <Button look="quiet" className="mt-1 ml-1" onClick={() => setLimit(limit + LIMIT)}>Show {Math.min(LIMIT, fits.length - hits.length)} more of {fits.length}</Button>}
        {!hits.length && (
          <div className="px-4 py-12 text-center">
            <p className="font-display text-[1.25rem] font-semibold tracking-[-0.01em]">{all.length || asked ? <>Nothing {shelf ? `in ${SHELVES.find(([id]) => id === shelf)![1]} ` : ''}matches “{asked}”</> : 'Nothing is saved yet'}</p>
            {shelf && entries.length > 0 ? <Button className="mt-3" onClick={() => show(null)}>Show {entries.length} in other places</Button> : <p className="mx-auto mt-1 max-w-[44ch] text-ink2">Try the name of an app, a service, a login or a file. One word is often enough.</p>}
            {!shelf && asked && <div className="mt-4 flex flex-wrap justify-center gap-2"><Button icon={Plus} onClick={() => (onClose(), create('service', { name: asked }))}>Add it as a service</Button><Button icon={CircleHelp} onClick={() => (onClose(), go('help'))}>Open Help</Button></div>}
          </div>
        )}
      </div>
      <p className="flex shrink-0 gap-5 border-t border-line px-5 py-2.5 text-[0.9rem] text-ink2 [@media(hover:none)]:hidden">
        <span><Key>↑</Key> <Key>↓</Key> Move</span>
        <span><Key>↵</Key> Open</span>
        {first && <span className="truncate"><Key>{MAC ? '⌘' : 'Ctrl'}</Key> <Key>↵</Key> {first.label}</span>}
        <span className="ml-auto"><Key>Esc</Key> Close</span>
      </p>
    </>
  )
}
