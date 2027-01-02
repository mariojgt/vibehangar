import { FileKey, FolderOpen, FolderSearch, KeyRound, ShieldAlert } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { isStarter } from '../../../shared/icon.ts'
import { appFor, saveScan, type Place, type Scan } from '../../../shared/import.ts'
import type { App, Data, Rec } from '../../../shared/model.ts'
import { PROVIDER } from '../../../shared/providers.ts'
import { relate } from '../../../shared/related.ts'
import { plural } from '../../../shared/text.ts'
import { shrink } from '../app-icon.tsx'
import { AppIcon, ProviderIcon, Stack } from '../icons.tsx'
import { canPick, dropped, fromFiles, pick, type Chosen } from '../scan/folder.ts'
import type { Found, Progress } from '../scan/index.ts'
import { act, go, message, stillHere, toast, useData } from '../store.ts'
import { Button, Card, cx, Empty, Field, Input, onPhone, Page, Tag } from '../ui.tsx'

const scanner = () => import('../scan/index.ts')

interface Result extends Found {
  /** The name of the folder that was chosen. */
  root: string
  /** The browser kept files like .env to itself. */
  noHidden: boolean
}

/** Finds the projects in a folder of this computer. The page reads them by itself, so this needs no AI tool and no terminal. */
export function ScanPage() {
  const [progress, setProgress] = useState<Progress | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const stop = useRef<AbortController>(null)
  useEffect(() => () => stop.current?.abort(), [])

  const start = async (chosen?: Chosen) => {
    if (!chosen) return
    const mine = (stop.current = new AbortController())
    setResult(null)
    setProgress({ read: 0, done: 0 })
    try {
      const { scan, hidden } = await scanner()
      const found = await scan(chosen, (p) => (stillHere(), setProgress(p)), mine.signal)
      setResult({ ...found, root: chosen.name, noHidden: !hidden() })
    } catch (e) {
      if (!mine.signal.aborted) toast(message(e), true)
    }
    if (stop.current === mine) setProgress(null)
  }
  return (
    <Page title="Scan a folder" sub="Finds every project in a folder of this computer, with its .env files, services, domains and setup steps.">
      {progress ? <Reading p={progress} onStop={() => stop.current?.abort()} />
        : result?.scans.length ? <Results key={result.scans[0]!.dir} result={result} again={() => setResult(null)} />
          : <Choose onChoose={(c) => void start(c)} empty={result?.root} />}
    </Page>
  )
}

function Choose({ onChoose, empty }: { onChoose: (c?: Chosen) => void; empty?: string }) {
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const drag = (on: boolean) => (e: DragEvent) => (e.preventDefault(), setOver(on))
  const drop = (e: DragEvent) => {
    e.preventDefault()
    setOver(false)
    const chosen = dropped(e.dataTransfer.items)
    if (chosen) onChoose(chosen)
    else toast('That is not a folder.', true)
  }
  // A phone has no projects on it, and some would offer the photos instead.
  if (onPhone())
    return <Card><Empty title="Open this page on your computer" action={<Button onClick={() => go('apps')}>Back to your apps</Button>}>It reads the folder that has your projects in it, and that is not on this device. What it finds there shows up here too.</Empty></Card>
  const choose = () => (canPick() ? void pick().then(onChoose, (e: unknown) => toast(message(e), true)) : input.current!.click())
  return (
    <>
      <div onDragOver={drag(true)} onDragLeave={drag(false)} onDrop={drop} className={cx('rounded-2xl border-2 border-dashed bg-surface px-6 py-14 text-center transition-colors', over ? 'border-accent bg-accent/8' : 'border-ink/20')}>
        <FolderSearch size={40} strokeWidth={1.5} className="mx-auto text-ink3" aria-hidden />
        <h2 className="mt-4 font-display text-[1.5rem] leading-tight font-semibold tracking-[-0.015em]">{empty ? `No projects in ${empty}` : 'Where do you keep your projects?'}</h2>
        <p className="mx-auto mt-1.5 max-w-[52ch] text-ink2">{empty ? 'A project is a folder with a repository, a package file or a .env file in it. Choose another folder.' : 'Choose the folder that has your projects in it, or drop it here. One project works too.'}</p>
        <div className="mt-5"><Button look="primary" icon={FolderOpen} onClick={choose}>Choose folder</Button></div>
        <input ref={(x) => { input.current = x; x?.setAttribute('webkitdirectory', '') }} type="file" aria-label="Folder" tabIndex={-1} className="sr-only" onChange={(e) => (onChoose(fromFiles(e.target.files ?? [])), (e.target.value = ''))} />
      </div>
      <div className="grid gap-5 md:grid-cols-3">
        {[
          ['Your files stay here', 'This page reads them in your browser. Nothing is sent while it does.'],
          ['You decide what is saved', 'First you see what was found, by name. Values are never shown.'],
          ['Encrypted before it leaves', 'What you save is locked with your key in this browser, like everything else.'],
        ].map(([t, b]) => <Card key={t}><h3 className="font-semibold">{t}</h3><p className="mt-0.5 text-ink2">{b}</p></Card>)}
      </div>
    </>
  )
}

function Reading({ p, onStop }: { p: Progress; onStop: () => void }) {
  return (
    <Card>
      <div role="status" className="flex flex-wrap items-center justify-between gap-4 py-3">
        <div className="min-w-0 flex-1 basis-72">
          <p className="font-display text-[1.25rem] font-semibold">{p.of ? `Reading ${p.name}` : 'Looking for projects'}</p>
          <p className="text-ink2 tabular-nums">{p.of ? `Project ${p.done + 1} of ${p.of}, ` : ''}{plural(p.read, 'file or folder', 'files and folders')} read</p>
        </div>
        <Button onClick={onStop}>Stop</Button>
      </div>
      <progress className="sr-only" value={p.done} max={p.of ?? 1} aria-label="Projects read" />
      <div aria-hidden className="h-1.5 overflow-hidden rounded-full bg-ink/8"><div className="h-full origin-left rounded-full bg-accent transition-transform duration-300" style={{ transform: `scaleX(${p.of ? p.done / p.of : 0.02})` }} /></div>
    </Card>
  )
}

/** Two folders called "api" cannot be told apart in a list, so those are named after the folder they are in, too. */
function named(scans: Scan[]): Scan[] {
  const count = new Map<string, number>()
  for (const s of scans) count.set(s.name.toLowerCase(), (count.get(s.name.toLowerCase()) ?? 0) + 1)
  return [...scans].sort((a, b) => a.name.localeCompare(b.name) || a.dir.localeCompare(b.dir)).map((s) => {
    const parent = s.dir.split('/').at(-2)
    return count.get(s.name.toLowerCase())! > 1 && parent ? { ...s, name: `${parent}/${s.name}` } : s
  })
}

/** A page cannot see where a folder is. An app that was scanned with the command line before, from this folder, tells. */
function guessPlace(d: Data, scans: Scan[]): { computer: string; root: string } | undefined {
  for (const s of scans)
    for (const c of (s.repo && d.apps.find((a) => a.repos?.some((r) => r.url === s.repo))?.copies) || [])
      if (c.path.endsWith(s.dir)) return { computer: c.computer, root: c.path.slice(0, -s.dir.length) + `/${s.dir.split('/')[1]}` }
  return undefined
}

function Results({ result, again }: { result: Result; again: () => void }) {
  const d = useData()
  const scans = useMemo(() => named(result.scans), [result])
  const [chosen, setChosen] = useState(() => new Set(scans.map((s) => s.dir)))
  const [guess] = useState(() => guessPlace(d, scans))
  const [computer, setComputer] = useState(guess?.computer ?? '')
  const [root, setRoot] = useState(guess?.root ?? '')
  const [files, setFiles] = useState(true)
  const [saving, setSaving] = useState<string | null>(null)
  const [saved, setSaved] = useState(new Map<string, { appId: string; log: string[] }>())

  const placeOf = (s: Scan, there: (path: string) => boolean): Place | undefined => {
    const top = root.trim().replace(/[\\/]+$/, '')
    if (!computer.trim() || !top) return undefined
    const back = top.includes('\\')
    const rest = s.dir.split('/').slice(2)
    const path = [top, ...rest].join(back ? '\\' : '/')
    const inRoot = (p: string) => p === top || p.startsWith(top + (back ? '\\' : '/'))
    return { computer: computer.trim(), path, is: (x) => x.replace(/[\\/]+$/, '') === path, exists: (p) => !inRoot(p) || there(`/${result.root}${p.slice(top.length).replaceAll('\\', '/')}`) }
  }
  // Which app each project is, if there is one already.
  const apps = new Map<string, Rec<App> | undefined>()
  const taken = new Set<string>()
  for (const s of scans) {
    const done = saved.get(s.dir)
    const app = done ? d.apps.find((a) => a.id === done.appId) : appFor(d, s, placeOf(s, () => true), taken)
    if (app) taken.add(app.id)
    apps.set(s.dir, app)
  }
  const todo = scans.filter((s) => chosen.has(s.dir) && !saved.has(s.dir))
  const keyFiles = todo.reduce((n, s) => n + s.files.length, 0)
  const leaks = scans.reduce((n, s) => n + (s.needs.leaks?.length ?? 0), 0)

  const odd = scans.filter((s) => s.unseen.includes('repo'))
  const past = scans.some((s) => s.unseen.includes('history'))

  const save = async () => {
    const { contentIn, exists } = await scanner()
    const used = new Set([...saved.values()].map((x) => x.appId))
    const read = new Map(scans.flatMap((s) => (saved.has(s.dir) ? [[saved.get(s.dir)!.appId, s] as const] : [])))
    for (const s of todo) {
      setSaving(s.name)
      stillHere()
      const ok = await act(async (v) => {
        const done = await saveScan(v, s, { place: placeOf(s, exists), readFile: files ? contentIn(s) : undefined, readIcon: (path) => contentIn(s)(path).then(async (x) => ((await isStarter(x)) ? undefined : shrink(new Blob([x])))).catch(() => undefined), taken: used })
        used.add(done.appId)
        read.set(done.appId, s)
        setSaved((x) => new Map(x).set(s.dir, done))
      })
      if (!ok) break
    }
    await act((v) => relate(v, read))
    setSaving(null)
  }
  const flip = (dir: string) => setChosen((x) => (x.has(dir) ? new Set([...x].filter((y) => y !== dir)) : new Set([...x, dir])))
  const computers = [...new Set([...d.computers.map((c) => c.name), ...d.apps.flatMap((a) => a.copies?.map((c) => c.computer) ?? [])])]
  return (
    <>
      {result.noHidden && <Note title="This browser leaves out files that begin with a dot">So .env files were not read. Use Chrome or Edge for this, or the <a href="#/connect/cli" className="font-medium underline underline-offset-3">command line</a>.</Note>}
      {result.failed.length > 0 && <Note title={`${plural(result.failed.length, 'project')} could not be read`}>{result.failed.join(', ')}</Note>}
      {odd.length > 0 && <Note title={`Git could not be read in ${plural(odd.length, 'project')}`}>Keys in the repository of {odd.map((s) => s.name).join(', ')} may be missing here. The <a href="#/connect/cli" className="font-medium underline underline-offset-3">command line</a> finds them.</Note>}
      {saved.size > 0 && !todo.length && !saving ? (
        <Card><Empty title={`${plural(saved.size, 'app')} saved`} action={<><Button look="primary" onClick={() => go('apps')}>See your apps</Button>{leaks > 0 && <Button onClick={() => go('security')}>Keys that others may see</Button>}<Button onClick={() => go('needs')}>What is still missing</Button><Button onClick={again}>Scan another folder</Button></>}>Scan again whenever something has changed. What you typed in yourself stays.</Empty></Card>
      ) : (
        <Card>
          <div className="grid gap-x-6 gap-y-4 md:grid-cols-2">
            <Field label="Name of this computer"><Input value={computer} onChange={(e) => setComputer(e.target.value)} list="computers" placeholder="MacBook" autoComplete="off" /></Field>
            <Field label={`Where the folder “${result.root}” is`}><Input value={root} onChange={(e) => setRoot(e.target.value)} placeholder={`/Users/you/${result.root}`} autoComplete="off" spellCheck={false} className="font-mono text-[0.9rem]" /></Field>
            <datalist id="computers">{computers.map((x) => <option key={x} value={x} />)}</datalist>
          </div>
          <p className="mt-2 text-[0.92rem] text-ink2">Optional. A web page cannot see this by itself, and it is how you later find out where each project is.</p>
          <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-line pt-4">
            <Button look="primary" busy={!!saving} disabled={!todo.length} onClick={() => void save()}>{saving ? `Saving ${saving}` : `Save ${plural(todo.length, 'app')}`}</Button>
            {keyFiles > 0 && <label className="flex min-h-10 cursor-pointer items-center gap-2.5"><input type="checkbox" checked={files} onChange={(e) => setFiles(e.target.checked)} className="size-[18px] accent-(--c-accent)" />Also save {plural(keyFiles, 'signing key or similar file', 'signing keys and similar files')}</label>}
          </div>
        </Card>
      )}
      <Card title={plural(scans.length, 'project')} action={<Button look="quiet" small disabled={!!saving} onClick={() => setChosen(chosen.size === scans.length ? new Set() : new Set(scans.map((s) => s.dir)))}>{chosen.size === scans.length ? 'Choose none' : 'Choose all'}</Button>} flush>
        <ul aria-label="Projects">{scans.map((s) => <Row key={s.dir} s={s} app={apps.get(s.dir)} log={saved.get(s.dir)?.log} on={chosen.has(s.dir)} busy={!!saving} onFlip={() => flip(s.dir)} />)}</ul>
        {past && <p className="border-t border-line px-5 py-3.5 text-[0.92rem] text-ink2">A page cannot look into older versions of your files, where a key may still be. <code className="font-mono text-ink">vibehangar scan</code> does.</p>}
      </Card>
    </>
  )
}
const Note = ({ title, children }: { title: string; children: ReactNode }) => <div role="alert" className="rounded-2xl bg-warn-soft px-5 py-4"><p className="font-semibold">{title}</p><p className="text-ink2">{children}</p></div>

function Row({ s, app, log, on, busy, onFlip }: { s: Scan; app?: Rec<App>; log?: string[]; on: boolean; busy: boolean; onFlip: () => void }) {
  const keys = new Set(s.envs.flatMap((e) => e.pairs.map((p) => p.key))).size
  const leaks = s.needs.leaks?.length ?? 0
  const services = s.providers.filter((id) => PROVIDER.has(id))
  return (
    <li className="border-b border-line last:border-0">
      <label className={cx('flex items-start gap-4 px-5 py-4', !log && !busy && 'cursor-pointer hover:bg-ink/3')}>
        <input type="checkbox" aria-label={s.name} checked={on || !!log} disabled={!!log || busy} onChange={onFlip} className="mt-2.5 size-[18px] shrink-0 accent-(--c-accent)" />
        <AppIcon app={app ?? { name: s.name }} size={38} />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1"><span className="font-semibold">{s.name}</span>{log ? <Tag tone="good">Saved</Tag> : app ? <Tag>Updates {app.name}</Tag> : <Tag tone="good">New</Tag>}</span>
          <span className="block truncate font-mono text-[0.85rem] text-ink3">{s.dir.slice(1)}</span>
          {s.stack.length > 0 && <span className="mt-2 block"><Stack names={s.stack} max={6} /></span>}
          <span className="mt-2.5 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[0.92rem] text-ink2">
            <span className="inline-flex items-center gap-1.5"><KeyRound size={15} aria-hidden />{s.envs.length ? `${plural(keys, 'variable')} in ${s.envs.length === 1 ? s.envs[0]!.file : `${s.envs.length} files`}` : 'No .env file'}</span>
            {s.files.length > 0 && <span className="inline-flex items-center gap-1.5"><FileKey size={15} aria-hidden />{plural(s.files.length, 'key file')}</span>}
            {leaks > 0 && <span className="inline-flex items-center gap-1.5 font-medium text-danger"><ShieldAlert size={15} aria-hidden />{plural(leaks, 'place')} where others may see a key</span>}
            {services.length > 0 && <span className="inline-flex items-center gap-1.5" title={services.map((id) => PROVIDER.get(id)!.name).join(', ')}>{services.slice(0, 8).map((id) => <ProviderIcon key={id} id={id} size={22} />)}{services.length > 8 && <span>+{services.length - 8}</span>}<span className="sr-only">{services.map((id) => PROVIDER.get(id)!.name).join(', ')}</span></span>}
          </span>
          {log && <span className="mt-2 block text-[0.9rem] text-ink2">{log.join('. ')}.</span>}
        </span>
      </label>
    </li>
  )
}
