import { Activity, Bot, Boxes, CreditCard, Globe, KeyRound, LayoutDashboard, ListChecks, Lock, Menu, Plug, Rocket, Search, Settings, ShieldCheck, Waypoints, Wrench, X, type LucideIcon } from 'lucide-react'
import { Component, StrictMode, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { AiSwitch } from './ai.tsx'
import { edit, Editor } from './editor.tsx'
import { Gate } from './gate.tsx'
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
import { SecurityPage } from './pages/security.tsx'
import { useAutoRefresh } from './refresh.ts'
import { go, lock, theme, useData, useRoute, useVaultOrNull } from './store.ts'
import './styles.css'
import { PRIVACY, TERMS } from '../../shared/legal.ts'
import { Legal, NewTerms } from './terms.tsx'
import { Button, cx, Dialog, IconButton, Page, Toasts } from './ui.tsx'

const NAV: [path: string, label: string, icon: LucideIcon][] = [
  ['', 'Dashboard', LayoutDashboard], ['apps', 'Apps', Boxes], ['keys', 'Keys', KeyRound], ['needs', 'Needs', ListChecks], ['releases', 'Releases', Rocket], ['costs', 'Costs', CreditCard], ['security', 'Security', ShieldCheck], ['map', 'Map', Waypoints], ['services', 'Services', Wrench], ['domains', 'Domains', Globe],
]
const NAV2: typeof NAV = [['accounts', 'Accounts', Plug], ['connect', 'Connect AI', Bot], ['activity', 'Activity', Activity], ['settings', 'Settings', Settings]]

function Shell() {
  const d = useData()
  const route = useRoute()
  const [menu, setMenu] = useState(false)
  const [search, setSearch] = useState(false)
  useAutoRefresh()
  const page = route[0] ?? ''
  useEffect(() => setMenu(false), [route])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setSearch((s) => !s)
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
      <aside data-theme="dark" className={cx('rail w-full shrink-0 flex-col gap-0.5 p-3 max-md:max-h-[calc(100dvh-3.5rem)] max-md:overflow-y-auto md:flex md:w-[236px]', menu ? 'flex' : 'hidden')}>
        <div className="mb-3 hidden px-2 pt-2 md:block"><Brand /></div>
        <button type="button" onClick={() => setSearch(true)} className="mb-3 hidden h-10 items-center gap-2.5 shrink-0 rounded-lg bg-surface px-3 text-ink2 transition-colors hover:text-ink md:flex"><Search size={16} />Search<kbd className="ml-auto font-sans text-[0.82rem]">{/Mac|iP/.test(navigator.platform) ? '⌘K' : 'Ctrl K'}</kbd></button>
        <nav aria-label="Main" className="contents">
          {NAV.map(item)}
          <div className="my-2 border-t border-line" />
          {NAV2.map(item)}
        </nav>
        <nav aria-label="Your apps" className="mt-2 hidden min-h-0 flex-1 overflow-y-auto border-t border-line pt-3 md:block">
          {apps.map((a) => (
            <a key={a.id} href={`#/apps/${a.slug}`} aria-current={page === 'apps' && (route[1] === a.slug || route[1] === a.id) ? 'page' : undefined} className={cx('flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-[0.95rem] transition-colors', page === 'apps' && (route[1] === a.slug || route[1] === a.id) ? 'bg-surface text-ink' : 'text-ink2 hover:bg-ink/5 hover:text-ink')}>
              <AppIcon app={a} size={22} /><span className="truncate">{a.name}</span>
            </a>
          ))}
        </nav>
        <AiSwitch />
        <button type="button" onClick={lock} className="flex h-10 shrink-0 items-center gap-3 rounded-lg px-3 font-medium text-ink2 transition-colors hover:bg-ink/5 hover:text-ink"><Lock size={18} strokeWidth={1.9} />Lock</button>
      </aside>
      <main key={route.slice(0, 2).join('/')} className="min-h-0 min-w-0 flex-1 overflow-y-auto"><NewTerms />{view(route)}</main>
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
    case 'needs': return <NeedsPage />
    case 'map': return <MapPage />
    case 'services': return <ServicesPage />
    case 'domains': return <DomainsPage />
    case 'costs': return <CostsPage />
    case 'releases': return <ReleasesPage />
    case 'security': return <SecurityPage />
    case 'accounts': return <AccountsPage />
    case 'connect': return <ConnectPage />
    case 'activity': return <ActivityPage />
    case 'settings': return <SettingsPage />
    case 'terms': return <Page title={TERMS.title}><Legal doc={TERMS} /></Page>
    case 'privacy': return <Page title={PRIVACY.title}><Legal doc={PRIVACY} /></Page>
    default: return <DashboardPage />
  }
}

interface Hit { id: string; title: string; sub: string; icon: ReactNode; open: () => void }
function SearchBox({ open, onClose }: { open: boolean; onClose: () => void }) {
  return <Dialog kind="modal" className="palette" open={open} onClose={onClose} title="Search">{open && <SearchPanel onClose={onClose} />}</Dialog>
}
function SearchPanel({ onClose }: { onClose: () => void }) {
  const d = useData()
  const [q, setQ] = useState('')
  const [at, setAt] = useState(0)
  const list = useRef<HTMLUListElement>(null)
  const all = useMemo((): (Hit & { text: string })[] => {
    const app = new Map(d.apps.map((a) => [a.id, a]))
    const env = new Map(d.environments.map((e) => [e.id, e]))
    const blank = <span className="size-[26px]" />
    const rows = [
      ...d.apps.map((a) => ({ id: a.id, title: a.name, sub: a.description ?? 'App', icon: <AppIcon app={a} size={26} />, open: () => go(`apps/${a.slug}`) })),
      ...d.services.map((s) => ({ id: s.id, title: s.name, sub: [s.account, s.appIds.map((x) => app.get(x)?.name).join(', ')].filter(Boolean).join(', ') || 'Service', icon: <ProviderIcon id={s.provider} size={26} />, open: () => edit(s.id) })),
      ...d.domains.map((x) => ({ id: x.id, title: x.name, sub: 'Domain', icon: blank, open: () => edit(x.id) })),
      ...d.secrets.map((s) => ({ id: s.id, title: s.key, sub: `Variable in ${app.get(s.appId)?.name}, ${env.get(s.environmentId)?.name}`, icon: blank, open: () => go(`apps/${app.get(s.appId)?.slug}/variables`) })),
      ...d.files.map((f) => ({ id: f.id, title: f.name, sub: `File in ${app.get(f.appId)?.name}`, icon: blank, open: () => go(`apps/${app.get(f.appId)?.slug}/files`) })),
      ...d.tasks.filter((t) => !t.done).map((t) => ({ id: t.id, title: t.title, sub: `Task in ${app.get(t.appId)?.name}`, icon: blank, open: () => edit(t.id) })),
      ...[...NAV, ...NAV2].map(([path, label, Icon]) => ({ id: `page-${path}`, title: label, sub: 'Page', icon: <span className="grid size-[26px] place-items-center text-ink2"><Icon size={18} /></span>, open: () => go(path) })),
    ]
    return rows.map((r) => ({ ...r, text: `${r.title} ${r.sub}`.toLowerCase() }))
  }, [d])
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  const hits = all.filter((h) => words.every((w) => h.text.includes(w))).slice(0, 30)
  const pick = (h?: Hit) => h && (onClose(), h.open())
  useEffect(() => {
    // Braces matter: newer browsers return a promise here, which React would call as a cleanup.
    void list.current?.children[at]?.scrollIntoView({ block: 'nearest' })
  }, [at])
  return (
    <>
      <input
        autoFocus
        aria-label="Search apps, services, domains and variable names"
        placeholder="App, service, login, domain or variable name"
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
          <li key={h.id}><button type="button" onPointerMove={() => setAt(i)} onClick={() => pick(h)} className={cx('flex h-12 w-full items-center gap-3 rounded-lg px-2 text-left', i === at && 'bg-ink/6')}>{h.icon}<span className="min-w-0"><span className="block truncate leading-tight font-medium">{h.title}</span><span className="block truncate text-[0.87rem] leading-tight text-ink2">{h.sub}</span></span></button></li>
        ))}
        {!hits.length && <li className="px-2 py-8 text-center text-ink2">{all.length ? `Nothing matches "${q}".` : 'Nothing saved yet.'}</li>}
      </ul>
    </>
  )
}

function Root() {
  const vault = useVaultOrNull()
  return <>{vault ? <Shell /> : <Gate />}<Toasts /></>
}

class Crash extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  override render() {
    if (!this.state.error) return this.props.children
    return (
      <main className="mx-auto max-w-[460px] px-5 pt-[20vh]">
        <h1 className="font-display text-[2.2rem] leading-[1.1] font-semibold tracking-[-0.025em]">This page stopped working</h1>
        <p className="mt-2 mb-5 text-ink2">Your data is safe on the server. Reload and unlock again to continue. The browser reported: {this.state.error.message}</p>
        <Button look="primary" onClick={() => location.reload()}>Reload</Button>
      </main>
    )
  }
}

theme.apply()
createRoot(document.getElementById('root')!).render(<StrictMode><Crash><Root /></Crash></StrictMode>)
