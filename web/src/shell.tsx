import { Activity, ArrowUpRight, Bot, Boxes, CreditCard, FileKey, FileText, FolderGit2, FolderSearch, Globe, KeyRound, LayoutDashboard, ListChecks, Lock, Menu, Plug, Rocket, Search, Settings, ShieldCheck, Sparkles, Waypoints, Wrench, X, type LucideIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AiSwitch } from './ai.tsx'
import { closeEditor, create, edit, Editor } from './editor.tsx'
import { AppIcon, ProviderIcon } from './icons.tsx'
import { AccountsPage } from './pages/accounts.tsx'
import { ActivityPage, ConnectPage, SettingsPage } from './pages/admin.tsx'
import { AppPage } from './pages/app.tsx'
import { AppsPage, DomainsPage, MapPage, ServicesPage } from './pages/lists.tsx'
import { DashboardPage } from './pages/dashboard.tsx'
import { KeysPage } from './pages/keys.tsx'
import { CostsPage } from './pages/money.tsx'
import { NeedsPage } from './pages/needs.tsx'
import { ReleasesPage } from './pages/releases.tsx'
import { ScanPage } from './pages/scan.tsx'
import { SecurityPage } from './pages/security.tsx'
import { ServicePage } from './pages/service.tsx'
import { ToolsPage } from './pages/tools.tsx'
import { useAutoRefresh } from './refresh.ts'
import { act, go, lock, redraw, seen, toast, useData, useRoute, useVaultOrNull } from './store.ts'
import { find, findable, findNew, FOUND, type Found, type FoundKind } from '../../shared/find.ts'
import { olderText } from '../../shared/text.ts'
import { PRIVACY, TERMS } from '../../shared/legal.ts'
import { safeUrl } from '../../shared/model.ts'
import { Legal, NewTerms } from './terms.tsx'
import { Button, cx, Dialog, IconButton, Page } from './ui.tsx'

const NAV: [path: string, label: string, icon: LucideIcon][] = [
  ['', 'Dashboard', LayoutDashboard], ['apps', 'Apps', Boxes], ['keys', 'Keys', KeyRound], ['needs', 'Needs', ListChecks], ['releases', 'Releases', Rocket], ['costs', 'Costs', CreditCard], ['security', 'Security', ShieldCheck], ['map', 'Map', Waypoints], ['services', 'Services', Wrench], ['tools', 'AI tools', Sparkles], ['domains', 'Domains', Globe],
]
const NAV2: typeof NAV = [['accounts', 'Accounts', Plug], ['connect', 'Connect AI', Bot], ['activity', 'Activity', Activity], ['settings', 'Settings', Settings]]
/** Not in the menu, but the search finds it. */
const SCAN: (typeof NAV)[number] = ['scan', 'Scan a folder', FolderSearch]

/** Shown while something in the vault does not open, which only a program that saves nonsense can cause. */
function Damaged() {
  const v = useVaultOrNull()
  const n = v?.unreadable.size
  const [busy, setBusy] = useState(false)
  if (!n) return null
  const repair = async () => {
    setBusy(true)
    await act(async (x) => {
      const { restored, removed } = await x.repair()
      toast([restored && `${restored} brought back`, removed && `${removed} removed`].filter(Boolean).join(', ') || 'Nothing left to repair')
    })
    setBusy(false)
  }
  return (
    <div role="region" aria-label="Damaged items" className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-warn-soft px-5 py-2.5 md:px-8">
      <p className="min-w-0 flex-1 basis-60">{n === 1 ? 'One item was' : `${n} items were`} saved in a way that cannot be opened. <a href="#/activity" className="font-medium underline decoration-ink/30 underline-offset-3 hover:decoration-ink">Activity</a> shows who did it. Repair brings back the last version that works, and removes what never worked.</p>
      <Button small busy={busy} onClick={() => void repair()}>Repair</Button>
    </div>
  )
}

/** Shown when the server gives this browser something older than it did before. */
function Older() {
  const v = useVaultOrNull()
  if (!v?.isOlder) return null
  const accept = () => {
    v.acceptOlder()
    seen.clear()
    void seen.save(v)
    redraw()
  }
  return (
    <div role="alert" className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-warn-soft px-5 py-2.5 md:px-8">
      <p className="min-w-0 flex-1 basis-60">{olderText(v, 'this browser')}</p>
      <Button small onClick={accept}>This is expected</Button>
    </div>
  )
}

/** Everything behind the lock. It is a file of its own, so that the sign-in page does not have to wait for it. */
export default function Shell() {
  const d = useData()
  const route = useRoute()
  const [menu, setMenu] = useState(false)
  const [search, setSearch] = useState(false)
  useAutoRefresh()
  useEffect(() => closeEditor, [])
  const page = route[0] ?? ''
  useEffect(() => setMenu(false), [route])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        // Not over a form: opening what was found would throw the form away.
        if (!document.querySelector('dialog[open]:not(.palette)')) setSearch((s) => !s)
      }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [])

  const item = ([path, label, Icon]: (typeof NAV)[number]) => (
    <a key={path} href={`#/${path}`} aria-current={page === path ? 'page' : undefined} className={cx('flex h-10 shrink-0 items-center gap-3 rounded-lg px-3 font-medium transition-colors md:h-9', page === path ? 'bg-surface text-ink' : 'text-ink2 hover:bg-ink/5 hover:text-ink')}>
      <Icon size={18} strokeWidth={page === path ? 2.25 : 1.9} className={page === path ? 'text-accent-ink' : ''} />{label}
    </a>
  )
  const apps = d.apps.filter((a) => a.status !== 'archived')
  return (
    <div className="flex h-dvh flex-col md:flex-row">
      <header data-theme="dark" className="rail flex h-14 shrink-0 items-center justify-between px-4 md:hidden">
        <Brand />
        <div className="flex gap-1"><IconButton icon={Search} label="Search" size={18} onClick={() => setSearch(true)} /><IconButton icon={menu ? X : Menu} label="Menu" size={20} onClick={() => setMenu(!menu)} /></div>
      </header>
      <aside data-theme="dark" className={cx('rail w-full shrink-0 flex-col gap-0.5 p-3 overflow-y-auto max-md:max-h-[calc(100dvh-3.5rem)] md:flex md:w-[236px]', menu ? 'flex' : 'hidden')}>
        <div className="mb-3 hidden px-2 pt-2 md:block"><Brand /></div>
        <button type="button" onClick={() => setSearch(true)} className="mb-3 hidden h-10 items-center gap-2.5 shrink-0 rounded-lg bg-surface px-3 text-ink2 transition-colors hover:text-ink md:flex"><Search size={16} />Find anything<kbd className="ml-auto font-sans text-[0.82rem]">{/Mac|iP/.test(navigator.platform) ? '⌘K' : 'Ctrl K'}</kbd></button>
        <nav aria-label="Main" className="contents">
          {NAV.map(item)}
          <div className="my-2 border-t border-line" />
          {NAV2.map(item)}
        </nav>
        <nav aria-label="Your apps" className="mt-2 hidden mb-2 min-h-28 flex-1 overflow-y-auto border-t border-line pt-3 md:block">
          {apps.map((a) => (
            <a key={a.id} href={`#/apps/${a.slug}`} aria-current={page === 'apps' && (route[1] === a.slug || route[1] === a.id) ? 'page' : undefined} className={cx('flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-[0.95rem] transition-colors', page === 'apps' && (route[1] === a.slug || route[1] === a.id) ? 'bg-surface text-ink' : 'text-ink2 hover:bg-ink/5 hover:text-ink')}>
              <AppIcon app={a} size={22} /><span className="truncate">{a.name}</span>
            </a>
          ))}
        </nav>
        <AiSwitch />
        <button type="button" onClick={lock} className="flex h-10 shrink-0 items-center gap-3 rounded-lg px-3 font-medium text-ink2 transition-colors hover:bg-ink/5 hover:text-ink"><Lock size={18} strokeWidth={1.9} />Lock</button>
      </aside>
      <main key={route.slice(0, 2).join('/')} className="relative min-h-0 min-w-0 flex-1 overflow-y-auto"><Older /><Damaged /><NewTerms />{view(route)}</main>
      <Editor />
      <SearchBox open={search} onClose={() => setSearch(false)} />
    </div>
  )
}
const Brand = () => <a href="#/" className="block w-fit"><img src="./logo-on-dark.svg" alt="Vibehangar" width={168} height={29} /></a>

function view(r: string[]): ReactNode {
  switch (r[0]) {
    case 'apps': return r[1] ? <AppPage slug={r[1]} tab={r[2]} /> : <AppsPage />
    case 'keys': return <KeysPage />
    case 'scan': return <ScanPage />
    case 'needs': return <NeedsPage />
    case 'map': return <MapPage />
    case 'services': return r[1] ? <ServicePage id={r[1]} /> : <ServicesPage />
    case 'tools': return <ToolsPage />
    case 'domains': return <DomainsPage />
    case 'costs': return <CostsPage />
    case 'releases': return <ReleasesPage />
    case 'security': return <SecurityPage />
    case 'accounts': return <AccountsPage />
    case 'connect': return <ConnectPage key={r[1]} cli={r[1] === 'cli'} />
    case 'activity': return <ActivityPage />
    case 'settings': return <SettingsPage />
    case 'terms': return <Page title={TERMS.title}><Legal doc={TERMS} /></Page>
    case 'privacy': return <Page title={PRIVACY.title}><Legal doc={PRIVACY} /></Page>
    default: return <DashboardPage />
  }
}

interface Hit { id: string; title: string; sub: string; kind: string; mono?: boolean; icon: ReactNode; open: () => void; link?: string }
const KIND_ICON: Record<FoundKind, LucideIcon> = { app: Boxes, service: Wrench, env: FileText, key: KeyRound, file: FileKey, domain: Globe, repo: FolderGit2, account: Plug, task: ListChecks, tool: Bot }
const Glyph = ({ icon: Icon }: { icon: LucideIcon }) => <span className="grid size-[30px] shrink-0 place-items-center rounded-lg bg-ink/6 text-ink2"><Icon size={17} /></span>

function SearchBox({ open, onClose }: { open: boolean; onClose: () => void }) {
  return <Dialog kind="modal" className="palette" open={open} onClose={onClose} title="Find anything">{open && <SearchPanel onClose={onClose} />}</Dialog>
}
function SearchPanel({ onClose }: { onClose: () => void }) {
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
        id: `${f.kind}-${f.id}-${f.title}`, title: f.title, sub: f.where, kind: FOUND[f.kind], mono: f.kind === 'key', link: f.kind === 'service' || f.kind === 'domain' ? safeUrl(f.url) : undefined,
        icon: f.kind === 'app' ? <AppIcon app={app!} size={30} /> : f.provider ? <ProviderIcon id={f.provider} size={30} /> : <Glyph icon={KIND_ICON[f.kind]} />,
        open: () => (f.kind === 'tool' && !app ? go('tools') : f.kind === 'app' ? go(`apps/${app!.slug}`) : tab ? go(`apps/${app!.slug}/${tab}`) : f.kind === 'repo' ? void window.open(safeUrl(f.url), '_blank', 'noopener,noreferrer') : f.kind === 'account' ? go('accounts') : f.kind === 'service' ? go(`services/${f.id}`) : edit(f.id)),
      }
    }
    const pages = [...NAV, ...NAV2, SCAN].filter(([, label]) => label.toLowerCase().includes(q.trim().toLowerCase())).map(([path, label, Icon]): Hit => ({ id: `page-${path}`, title: label, sub: 'Page', kind: 'Page', icon: <Glyph icon={Icon} />, open: () => go(path) }))
    if (!q.trim()) return [...all.filter((f) => f.kind === 'app').map(show), ...pages]
    const add = findNew(q, d).map((p): Hit => ({ id: `new-${p.id}`, title: `Add ${p.name}`, sub: 'Not in your vault yet', kind: 'New service', icon: <ProviderIcon id={p.id} size={30} />, link: p.dashboard, open: () => create('service', { provider: p.id, name: p.name, category: p.category, dashboardUrl: p.dashboard }) }))
    return [...find(all, q, 40).map(show), ...pages, ...add]
  }, [all, q, d])
  const pick = (h?: Hit) => h && (onClose(), h.open())
  useEffect(() => {
    // Braces matter: newer browsers return a promise here, which React would call as a cleanup.
    void list.current?.children[at]?.scrollIntoView({ block: 'nearest' })
  }, [at])
  return (
    <>
      <input
        autoFocus
        aria-label="Find a key, login, file, domain, service or app"
        placeholder="Where is my…  key, login, file, domain, app"
        value={q}
        onChange={(e) => (setQ(e.target.value), setAt(0))}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') (e.preventDefault(), setAt(Math.min(at + 1, hits.length - 1)))
          else if (e.key === 'ArrowUp') (e.preventDefault(), setAt(Math.max(at - 1, 0)))
          // Without preventDefault the same key press would submit the form that opens.
          else if (e.key === 'Enter') (e.preventDefault(), pick(hits[at]))
        }}
        className="h-11 w-full rounded-lg bg-sunken px-3.5 shadow-card outline-accent-ink focus:outline-2"
      />
      <ul ref={list} className="-mx-2 mt-2 h-[340px] overflow-y-auto">
        {hits.map((h, i) => (
          <li key={h.id} onPointerMove={() => setAt(i)} className={cx('flex items-center rounded-lg pr-1.5', i === at && 'bg-ink/6')}>
            <button type="button" onClick={() => pick(h)} className="flex h-[3.25rem] min-w-0 flex-1 items-center gap-3 rounded-lg px-2 text-left">
              {h.icon}
              <span className="min-w-0 flex-1"><span className={cx('block truncate leading-snug', h.mono ? 'font-mono text-[0.92rem]' : 'font-medium')}>{h.title}</span><span className="block truncate text-[0.87rem] leading-snug text-ink2">{h.sub}</span></span>
              {h.kind !== h.sub && <span className="hidden shrink-0 text-[0.85rem] text-ink3 sm:block">{h.kind}</span>}
            </button>
            {h.link && <a href={h.link} target="_blank" rel="noreferrer noopener" aria-label={`Open ${h.title.replace(/^Add /, '')} in a new tab`} title="Open in a new tab" className="grid size-10 shrink-0 place-items-center rounded-lg text-ink3 transition-colors hover:bg-ink/8 hover:text-ink"><ArrowUpRight size={17} /></a>}
          </li>
        ))}
        {!hits.length && <li className="px-2 py-8 text-center text-ink2">{all.length ? `Nothing matches "${q}".` : 'Nothing saved yet.'}</li>}
      </ul>
    </>
  )
}
