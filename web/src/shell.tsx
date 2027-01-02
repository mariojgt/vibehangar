import { Activity, Bot, Boxes, CircleHelp, CreditCard, FolderSearch, Globe, KeyRound, LayoutDashboard, ListChecks, Lock, Menu, Plug, Rocket, Search, Settings, ShieldCheck, Sparkles, Waypoints, Wrench, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AiSwitch } from './ai.tsx'
import { closeEditor, Editor } from './editor.tsx'
import { AppIcon } from './icons.tsx'
import { AccountsPage } from './pages/accounts.tsx'
import { ActivityPage, SettingsPage } from './pages/admin.tsx'
import { AppPage } from './pages/app.tsx'
import { ConnectComputer, ConnectPage } from './pages/connect.tsx'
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
import { act, computer, go, lock, opened, redraw, seen, toast, useData, useRoute, useVaultOrNull } from './store.ts'
import { olderText } from '../../shared/text.ts'
import { HELP } from '../../shared/help.ts'
import { PRIVACY, TERMS } from '../../shared/legal.ts'
import type { App, Data, Rec } from '../../shared/model.ts'
import { overview } from '../../shared/overview.ts'
import { lastWorked, type Area } from '../../shared/report.ts'
import { closeReplace, Replace } from './replace.tsx'
import { SearchBox, type PageLink } from './search.tsx'
import { Help, Legal, NewTerms } from './terms.tsx'
import { Button, Crash, cx, Page } from './ui.tsx'

/** What somebody has, what wants to be looked after, and what is connected. */
const GROUPS: { title?: string; pages: PageLink[] }[] = [
  { pages: [['', 'Dashboard', LayoutDashboard], ['apps', 'Apps', Boxes], ['keys', 'Keys', KeyRound], ['services', 'Services', Wrench], ['costs', 'Costs', CreditCard], ['map', 'Map', Waypoints]] },
  { title: 'Look after', pages: [['needs', 'Checklist', ListChecks], ['releases', 'Releases', Rocket], ['security', 'Security', ShieldCheck], ['domains', 'Domains', Globe], ['activity', 'Activity', Activity]] },
  { title: 'Connections', pages: [['accounts', 'Accounts', Plug], ['tools', 'AI tools', Sparkles], ['connect', 'Connect AI', Bot]] },
]
const FOOT: PageLink[] = [['settings', 'Settings', Settings], ['help', 'Help', CircleHelp]]
/** Not in the menu, but the search finds it. */
const SCAN: PageLink = ['scan', 'Scan a folder', FolderSearch]
const PAGES = [...GROUPS.flatMap((g) => g.pages), ...FOOT, SCAN]
/** At the bottom of a phone, where a thumb is. */
const THUMB = ['', 'apps', 'keys', 'costs'].map((path) => PAGES.find((x) => x[0] === path)!)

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

/** A recovery key is shown once. When the page closed or locked itself at that moment, nobody has it. */
function RecoveryUnsaved() {
  const v = useVaultOrNull()
  if (!v?.data.settings.recoveryUnsaved) return null
  return (
    <div role="region" aria-label="Recovery key" className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-warn-soft px-5 py-2.5 md:px-8">
      <p className="min-w-0 flex-1 basis-60">Nobody confirmed that your recovery key is saved. Without it, a forgotten password locks you out for good.</p>
      <Button small onClick={() => go('settings')}>Open Settings</Button>
    </div>
  )
}

/** Everything behind the lock. It is a file of its own, so that the sign-in page does not have to wait for it. */
export default function Shell() {
  useData()
  const asking = computer.get()
  return asking ? <ConnectComputer asking={asking} /> : <Hangar />
}

/** What a page of the menu says about itself, so that somebody knows where to look without opening all of them. */
const WATCHED: Record<string, Area> = { releases: 'releases', security: 'security', domains: 'domains' }

const FEW = 8
/** All of them when there are few. Otherwise the ones that were opened last, in the order of their names, so that none moves away under the pointer. */
function appsAtHand(d: Data, ids: string[]): Rec<App>[] {
  const apps = d.apps.filter((a) => a.status !== 'archived')
  if (apps.length <= FEW) return apps
  const rank = (a: Rec<App>) => (ids.includes(a.id) ? ids.indexOf(a.id) : ids.length)
  return [...apps].sort((a, b) => rank(a) - rank(b) || (lastWorked(b) ?? 0) - (lastWorked(a) ?? 0)).slice(0, FEW - 2).sort((a, b) => a.name.localeCompare(b.name))
}

function Hangar() {
  const d = useData()
  const route = useRoute()
  const [menu, setMenu] = useState(false)
  const [search, setSearch] = useState(false)
  const aside = useRef<HTMLElement>(null)
  useAutoRefresh()
  useEffect(() => () => (closeEditor(), closeReplace()), [])
  const page = route[0] ?? ''
  const open = page === 'apps' && route[1] ? d.apps.find((a) => a.slug === route[1] || a.id === route[1]) : undefined
  useEffect(() => open && opened.add(open.id), [open?.id])
  useEffect(() => setMenu(false), [route])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest?.('input, textarea, select, [contenteditable]')
      if ((e.key === '/' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k')) {
        e.preventDefault()
        // Not over a form: opening what was found would throw the form away.
        if (!document.querySelector('dialog[open]:not(.palette)')) setSearch((s) => !s)
      }
      if (e.key === 'Escape') setMenu(false)
    }
    // Only a phone has the menu on top of the page.
    const wide = () => innerWidth >= 768 && setMenu(false)
    addEventListener('keydown', key)
    addEventListener('resize', wide)
    return () => (removeEventListener('keydown', key), removeEventListener('resize', wide))
  }, [])
  // On a low screen the page that is open can be further down in the menu.
  useEffect(() => void aside.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' }), [page, menu])

  const row = (on: boolean) => cx('relative flex h-11 shrink-0 items-center gap-3 rounded-lg px-3 transition-colors md:h-8', on ? 'bg-surface text-ink md:before:absolute md:before:inset-y-1.5 md:before:-left-3 md:before:w-[3px] md:before:rounded-r-full md:before:bg-accent' : 'text-ink2 hover:bg-ink/6 hover:text-ink')
  const { lamps } = useMemo(() => overview(d), [d])
  const item = ([path, label, Icon]: PageLink) => {
    const lamp = lamps.find((l) => l.area === WATCHED[path] && l.n)
    return (
      <a key={path} href={`#/${path}`} aria-current={page === path ? 'page' : undefined} className={cx(row(page === path), 'font-medium')}>
        <Icon size={18} strokeWidth={page === path ? 2.25 : 1.9} className={cx('shrink-0', page === path && 'text-accent-ink')} />{label}
        {lamp && <span title={lamp.text} className={cx('ml-auto grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-[0.8rem] font-semibold tabular-nums', lamp.light === 'urgent' ? 'bg-danger text-bg' : 'bg-warn-soft text-warn')}><span aria-hidden>{lamp.n}</span><span className="sr-only">, {lamp.text}</span></span>}
      </a>
    )
  }
  const all = d.apps.filter((a) => a.status !== 'archived')
  const title = 'flex h-8 shrink-0 items-end px-3 pb-1 text-[0.84rem] text-ink3'
  const grid = 'max-md:grid max-md:grid-cols-2 max-md:gap-x-2'
  return (
    <div className="flex h-dvh flex-col md:flex-row">
      <header data-theme="dark" className="rail flex h-14 shrink-0 items-center gap-3 px-4 md:hidden">
        <a href="#/" aria-label="Vibehangar" className="-m-1.5 shrink-0 p-1.5"><img src="./mark.svg" alt="" width={32} height={32} /></a>
        <SearchField onClick={() => setSearch(true)} className="h-10 flex-1" />
      </header>
      <aside ref={aside} data-theme="dark" className={cx('rail shrink-0 flex-col md:flex md:w-[236px]', 'max-md:fixed max-md:inset-x-0 max-md:top-14 max-md:bottom-[calc(3.5rem+1px)] max-md:z-20', menu ? 'flex' : 'hidden')}>
        <div className="hidden px-3 pt-5 pb-3 md:block"><div className="mb-4 px-2"><Brand /></div><SearchField onClick={() => setSearch(true)} className="h-11 w-full" /></div>
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pt-1 pb-6 [mask-image:linear-gradient(to_bottom,#000_calc(100%-1.5rem),transparent)]">
          <nav aria-label="Main">
            {GROUPS.map((g) => (
              <div key={g.title ?? ''} role="group" aria-label={g.title} className={cx('flex flex-col gap-px', grid)}>
                {g.title && <p aria-hidden className={cx(title, 'col-span-2')}>{g.title}</p>}
                {g.pages.map(item)}
              </div>
            ))}
          </nav>
          {all.length > 0 && (
            <nav aria-label="Your apps" className={cx('flex flex-col gap-px', grid)}>
              <p aria-hidden className={cx(title, 'col-span-2')}>{all.length > FEW ? 'Recent apps' : 'Your apps'}</p>
              {appsAtHand(d, opened.get()).map((a) => (
                <a key={a.id} href={`#/apps/${a.slug}`} aria-current={open === a ? 'page' : undefined} className={cx(row(open === a), 'gap-2.5! px-2.5! text-[0.95rem]')}>
                  <AppIcon app={a} size={22} /><span className="truncate">{a.name}</span>
                </a>
              ))}
              {all.length > FEW && <a href="#/apps" className={cx(row(false), 'px-2.5! text-[0.95rem]')}>All {all.length} apps</a>}
            </nav>
          )}
        </div>
        <div className="border-t border-line px-3 pt-2 pb-3">
          <AiSwitch />
          <div className="flex gap-1">{FOOT.map(([path, label, Icon]) => <a key={path} href={`#/${path}`} aria-current={page === path ? 'page' : undefined} className={cx(SMALL, page === path ? 'bg-surface text-ink' : 'text-ink2 hover:bg-ink/6 hover:text-ink')}><Icon size={16} className={page === path ? 'text-accent-ink' : ''} />{label}</a>)}
            <button type="button" onClick={() => lock()} className={cx(SMALL, 'text-ink2 hover:bg-ink/6 hover:text-ink')}><Lock size={16} />Lock</button>
          </div>
        </div>
      </aside>
      <main key={route.slice(0, 2).join('/')} inert={menu} className="relative min-h-0 min-w-0 flex-1 overflow-y-auto"><Older /><Damaged />{route[0] !== 'settings' && <RecoveryUnsaved />}<NewTerms /><Crash page={route.join('/')}>{view(route)}</Crash></main>
      <nav aria-label="Shortcuts" data-theme="dark" className="rail grid shrink-0 grid-cols-5 border-t border-line px-1 md:hidden">
        {THUMB.map(([path, label, Icon]) => <a key={path} href={`#/${path}`} aria-current={!menu && page === path ? 'page' : undefined} className={cx(KEY, !menu && page === path ? 'text-ink' : 'text-ink2')}><Icon size={21} className={!menu && page === path ? 'text-accent-ink' : ''} />{path ? label : 'Home'}</a>)}
        <button type="button" aria-expanded={menu} onClick={() => setMenu(!menu)} className={cx(KEY, menu ? 'text-ink' : 'text-ink2')}>{menu ? <X size={21} className="text-accent-ink" /> : <Menu size={21} />}Menu</button>
      </nav>
      <Editor />
      <Replace />
      <SearchBox open={search} onClose={() => setSearch(false)} pages={PAGES} />
    </div>
  )
}
const SMALL = 'flex h-10 flex-1 items-center justify-center gap-1.5 rounded-lg px-1 text-[0.9rem] font-medium transition-colors md:h-9'
const KEY = 'flex h-14 flex-col items-center justify-center gap-0.5 rounded-lg text-[0.8rem] font-medium transition-colors'
const Brand = () => <a href="#/" className="block w-fit"><img src="./logo-on-dark.svg" alt="Vibehangar" width={168} height={29} /></a>

/** Looks like a field and opens the search, which has room for what is found. */
const SearchField = ({ onClick, className }: { onClick: () => void; className?: string }) => (
  <button type="button" onClick={onClick} className={cx('flex items-center gap-2.5 rounded-xl bg-surface px-3 text-left text-ink shadow-[inset_0_0_0_1px_var(--c-line)] transition-[box-shadow,scale] hover:shadow-[inset_0_0_0_1px_var(--c-ink3)] active:scale-[0.98]', className)}>
    <Search size={17} strokeWidth={2.3} className="shrink-0 text-accent-ink" /><span className="truncate">Find anything</span>
    <kbd aria-hidden className="ml-auto rounded-md bg-ink/8 px-1.5 py-0.5 font-sans text-[0.8rem] text-ink2 [@media(hover:none)]:hidden">{/Mac|iP/.test(navigator.platform) ? '⌘K' : 'Ctrl K'}</kbd>
  </button>
)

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
    case 'help': return <Page title={HELP.title} sub={HELP.lead}><Help at={r[1]} /></Page>
    case 'terms': return <Page title={TERMS.title}><Legal doc={TERMS} /></Page>
    case 'privacy': return <Page title={PRIVACY.title}><Legal doc={PRIVACY} /></Page>
    default: return <DashboardPage />
  }
}
