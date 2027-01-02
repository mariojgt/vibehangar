import { ArrowUpRight, Bot, Boxes, CircleHelp, Code, Copy, FileKey, FileText, FolderGit2, Globe, KeyRound, ListChecks, Plug, Wrench, type LucideIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { EDITORS, openLink } from '../../shared/editors.ts'
import { byType, find, findable, findNew, FOUND, type Found, type FoundKind } from '../../shared/find.ts'
import { findHelp } from '../../shared/help.ts'
import { anchor } from '../../shared/legal.ts'
import { safeUrl, type Data } from '../../shared/model.ts'
import { renderDotenv } from '../../shared/ops.ts'
import { create, edit } from './editor.tsx'
import { AppIcon, ProviderIcon } from './icons.tsx'
import { act, editor, go, useData } from './store.ts'
import { copy, cx, Dialog, LITERAL } from './ui.tsx'

export type PageLink = [path: string, label: string, icon: LucideIcon]

const MAC = /Mac|iPhone|iPad/.test(navigator.userAgent)
const Key = ({ children }: { children: ReactNode }) => <kbd className="rounded bg-ink/8 px-1.5 py-0.5 font-sans text-[0.8rem] text-ink">{children}</kbd>

/** Something to do with a result without leaving the search. */
interface Action { icon: LucideIcon; label: string; text: string; href?: string; run?: () => unknown }
interface Hit { id: string; title: string; sub: string; kind: string; mono?: boolean; icon: ReactNode; open: () => void; link?: string; actions?: Action[] }
const KIND_ICON: Record<FoundKind, LucideIcon> = { app: Boxes, service: Wrench, env: FileText, key: KeyRound, file: FileKey, domain: Globe, repo: FolderGit2, account: Plug, task: ListChecks, tool: Bot }
const Glyph = ({ icon: Icon }: { icon: LucideIcon }) => <span className="grid size-[30px] shrink-0 place-items-center rounded-lg bg-ink/6 text-ink2"><Icon size={17} /></span>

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

export function SearchBox({ open, onClose, pages }: { open: boolean; onClose: () => void; pages: PageLink[] }) {
  return <Dialog kind="modal" className="palette" open={open} onClose={onClose} title="Find anything">{open && <SearchPanel onClose={onClose} pages={pages} />}</Dialog>
}
function SearchPanel({ onClose, pages: menu }: { onClose: () => void; pages: PageLink[] }) {
  const d = useData()
  const [q, setQ] = useState('')
  const [at, setAt] = useState(0)
  const list = useRef<HTMLUListElement>(null)
  const all = useMemo(() => findable(d), [d])
  const hits = useMemo((): Hit[] => {
    const tabs: Partial<Record<FoundKind, string>> = { env: 'variables', key: 'variables', file: 'files', tool: 'setup' }
    const show = (f: Found): Hit => {
      const app = f.apps[0]
      const tab = tabs[f.kind]
      return {
        actions: actionsFor(f, d), id: `${f.kind}-${f.id}-${f.title}`, title: f.title, sub: f.where, kind: FOUND[f.kind], mono: f.kind === 'key', link: f.kind === 'service' || f.kind === 'domain' ? safeUrl(f.url) : undefined,
        icon: f.kind === 'app' ? <AppIcon app={app!} size={30} /> : f.provider ? <ProviderIcon id={f.provider} size={30} /> : <Glyph icon={KIND_ICON[f.kind]} />,
        open: () => (f.kind === 'tool' && !app ? go('tools') : f.kind === 'app' ? go(`apps/${app!.slug}`) : tab ? go(`apps/${app!.slug}/${tab}`) : f.kind === 'repo' ? void window.open(safeUrl(f.url), '_blank', 'noopener,noreferrer') : f.kind === 'account' ? go('accounts') : f.kind === 'service' ? go(`services/${f.id}`) : edit(f.id)),
      }
    }
    const pages = menu.filter(([, label]) => label.toLowerCase().includes(q.trim().toLowerCase())).map(([path, label, Icon]): Hit => ({ id: `page-${path}`, title: label, sub: 'Page', kind: 'Page', icon: <Glyph icon={Icon} />, open: () => go(path) }))
    if (!q.trim()) return [...all.filter((f) => f.kind === 'app').map(show), ...pages]
    const add = findNew(q, d).map((p): Hit => ({ id: `new-${p.id}`, title: `Add ${p.name}`, sub: 'Not in your vault yet', kind: 'New service', icon: <ProviderIcon id={p.id} size={30} />, link: p.dashboard, open: () => create('service', { provider: p.id, name: p.name, category: p.category, dashboardUrl: p.dashboard }) }))
    const help = findHelp(q).slice(0, 4).map((h): Hit => ({ id: `help-${h.title}`, title: h.title, sub: h.text, kind: 'Help', icon: <Glyph icon={CircleHelp} />, open: () => go(`help/${anchor(h.title)}`) }))
    return [...find(all, q, 40).map(show), ...pages, ...add, ...help]
  }, [all, q, d, menu])
  const pick = (h?: Hit) => h && (onClose(), h.open())
  const first = hits[at]?.actions?.[0]
  const run = (a: Action) => {
    onClose()
    if (a.href) location.assign(a.href)
    else void a.run?.()
  }
  useEffect(() => {
    // Braces matter: newer browsers return a promise here, which React would call as a cleanup.
    void list.current?.children[at]?.scrollIntoView({ block: 'nearest' })
  }, [at])
  return (
    <>
      <input
        {...LITERAL}
        autoFocus
        aria-label="Find a key, login, file, domain, service or app"
        placeholder="Where is my…  key, login, file, domain, app"
        value={q}
        onChange={(e) => (setQ(e.target.value), setAt(0))}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') (e.preventDefault(), setAt(Math.min(at + 1, hits.length - 1)))
          else if (e.key === 'ArrowUp') (e.preventDefault(), setAt(Math.max(at - 1, 0)))
          // Without preventDefault the same key press would submit the form that opens.
          else if (e.key === 'Enter') (e.preventDefault(), first && (e.metaKey || e.ctrlKey) ? run(first) : pick(hits[at]))
        }}
        className="h-11 w-full rounded-lg bg-sunken px-3.5 shadow-card outline-accent-ink focus:outline-2"
      />
      <ul ref={list} className="-mx-2 mt-2 h-[340px] overflow-y-auto">
        {hits.map((h, i) => (
          <li key={h.id} onPointerMove={() => setAt(i)} className={cx('flex items-center rounded-lg pr-1.5', i === at && 'bg-ink/6')}>
            <button type="button" onClick={() => pick(h)} className="flex h-[3.25rem] min-w-0 flex-1 items-center gap-3 rounded-lg px-2 text-left">
              {h.icon}
              <span className="min-w-0 flex-1"><span className={cx('block truncate leading-snug', h.mono ? 'font-mono text-[0.92rem]' : 'font-medium')}>{h.title}</span><span className="block truncate text-[0.87rem] leading-snug text-ink2">{h.sub}</span></span>
              {h.kind !== h.sub && !(i === at && h.actions?.length) && <span className="hidden shrink-0 text-[0.85rem] text-ink3 sm:block">{h.kind}</span>}
            </button>
            {/* Where there is a pointer, only the row that it is on shows them. A small phone has no room to say which is which. */}
            {h.actions?.map((a) => (
              <button key={a.label} type="button" aria-label={a.label} title={a.label} onClick={() => run(a)} className={cx('h-10 shrink-0 items-center gap-1.5 rounded-lg px-2 text-[0.87rem] font-medium text-ink2 transition-colors hover:bg-ink/8 hover:text-ink', i === at ? 'flex' : 'hidden [@media(hover:none)]:flex', h.actions!.length > 1 && 'max-sm:hidden')}>
                <a.icon size={16} /><span className="max-w-28 truncate max-sm:sr-only">{a.text}</span>
              </button>
            ))}
            {h.link && <a href={h.link} target="_blank" rel="noreferrer noopener" aria-label={`Open ${h.title.replace(/^Add /, '')} in a new tab`} title="Open in a new tab" className="grid size-10 shrink-0 place-items-center rounded-lg text-ink3 transition-colors hover:bg-ink/8 hover:text-ink"><ArrowUpRight size={17} /></a>}
          </li>
        ))}
        {!hits.length && <li className="px-2 py-8 text-center text-ink2">{all.length ? `Nothing matches "${q}".` : 'Nothing saved yet.'}</li>}
      </ul>
      <p className="-mx-5 mt-2 -mb-2 flex gap-5 border-t border-line px-5 pt-3 text-[0.87rem] text-ink2 [@media(hover:none)]:hidden">
        <span><Key>↵</Key> Open</span>
        {first && <span className="truncate"><Key>{MAC ? '⌘' : 'Ctrl'}</Key> <Key>↵</Key> {first.label}</span>}
      </p>
    </>
  )
}
