import { Bot, FileText, Monitor, Search, ShieldAlert, SquareTerminal, WandSparkles } from 'lucide-react'
import { useMemo, useState } from 'react'
import { CLIENTS } from '../../../shared/clients.ts'
import type { Computer, Rec } from '../../../shared/model.ts'
import { since } from '../../../shared/report.ts'
import { plural } from '../../../shared/text.ts'
import { placeName, TOOL, toolList, type Place, type Tool, type ToolKind, writtenOut } from '../../../shared/tools.ts'
import { AiIcon, AppIcon, ProviderIcon } from '../icons.tsx'
import { act, go, useData } from '../store.ts'
import { Button, Card, CodeBlock, ConfirmButton, cx, Empty, Input, Page, Segmented } from '../ui.tsx'

const ICON = { skill: WandSparkles, agent: Bot, command: SquareTerminal, server: FileText }
const SCAN = 'node ~/.vibehangar/cli.mjs computer --save'

function ToolIcon({ t }: { t: Tool }) {
  if (t.kind === 'server') return <ProviderIcon id={t.provider ?? t.name} size={34} />
  const Icon = ICON[t.kind]
  return <span className="grid size-[34px] shrink-0 place-items-center rounded-[10px] bg-ink/6 text-ink2"><Icon size={17} /></span>
}

/** A computer or an app that has the tool, and the file it is in there. */
function Where({ p }: { p: Place }) {
  const look = 'inline-flex min-h-8 items-center gap-1.5 rounded-lg bg-ink/5 py-1 pr-2.5 pl-1.5 text-[0.9rem] [overflow-wrap:anywhere]'
  const files = <span className="font-mono text-[0.82rem] text-ink2 [overflow-wrap:anywhere]">{p.files.join(', ')}</span>
  const row = 'flex flex-wrap items-center gap-x-3 gap-y-1'
  if (p.app) return <li className={row}><a href={`#/apps/${p.app.slug}/setup`} className={cx(look, 'transition-colors hover:bg-ink/10')}><AppIcon app={p.app} size={20} />{p.app.name}</a>{files}</li>
  const clients = p.computer!.clients.filter((c) => c.file && p.files.includes(c.file))
  return (
    <li className={row}><span className={look}>
      {clients.length ? clients.map((c) => <span key={c.id} title={nameOf(c.id)}><AiIcon id={c.id} name={nameOf(c.id)} size={20} /></span>) : <Monitor size={17} className="mx-0.5 text-ink2" />}
      {p.computer!.name}
    </span>{files}</li>
  )
}
const nameOf = (id: string) => CLIENTS.find((c) => c.id === id)?.name ?? id

function ComputerCard({ c }: { c: Rec<Computer> }) {
  return (
    <Card title={c.name} action={<ConfirmButton label="Remove" small question={`${c.name} and its tools disappear from this list. Nothing changes on the computer itself.`} onConfirm={() => void act((v) => v.commit([{ remove: c.id }]), `${c.name} removed`)} />}>
      <p className="-mt-1 mb-3 text-ink2">{[c.os, `scanned ${since(c.at)}`].filter(Boolean).join(', ')}</p>
      <ul className="flex flex-wrap gap-2">{c.clients.map((x) => <li key={x.id} title={x.file} className="flex items-center gap-2 rounded-lg bg-ink/5 py-1 pr-3 pl-1.5 text-[0.92rem]"><AiIcon id={x.id} name={nameOf(x.id)} size={22} />{nameOf(x.id)}</li>)}</ul>
      {c.ai.guides.length > 0 && <p className="mt-3 text-[0.92rem] text-ink2 [overflow-wrap:anywhere]">Instructions in {c.ai.guides.join(', ')}</p>}
    </Card>
  )
}

export function ToolsPage() {
  const d = useData()
  const [q, setQ] = useState('')
  const [kind, setKind] = useState<ToolKind | 'all'>('all')
  const all = useMemo(() => toolList(d), [d])
  const open = useMemo(() => writtenOut(d), [d])
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  const list = all.filter((t) => (kind === 'all' || t.kind === kind) && words.every((w) => `${t.name} ${t.runs ?? ''} ${TOOL[t.kind]} ${t.places.map((p) => `${placeName(p)} ${p.files.join(' ')}`).join(' ')}`.toLowerCase().includes(w)))
  const kinds = (Object.keys(TOOL) as ToolKind[]).map((k) => ({ value: k, label: `${TOOL[k]}s`, count: all.filter((t) => t.kind === k).length })).filter((k) => k.count)
  const scan = (
    <>
      <p className="mb-3 text-ink2">Run this on each computer you use. It reads the settings of your AI tools and saves the names of what it finds. Keys are never read into it.</p>
      <CodeBlock wrap code={SCAN} />
      <p className="mt-3 text-ink2">The program is not there yet? <a className="underline underline-offset-3" href="#/connect/cli">Get it here</a>. What is inside a project comes from scanning that project.</p>
    </>
  )
  return (
    <Page title="AI tools" sub="The MCP servers, skills, agents and commands on your computers and in your projects, and where each one is.">
      {open.length > 0 && (
        <div role="note" className="flex gap-3 rounded-2xl bg-danger-soft p-5">
          <ShieldAlert size={22} className="mt-0.5 shrink-0 text-danger" />
          <div className="min-w-0">
            <p className="font-medium">{open.length === 1 ? 'A key is written out in a settings file' : `${open.length} keys are written out in settings files`}</p>
            <ul className="my-1.5 space-y-0.5">{open.slice(0, 12).map((x) => <li key={`${x.what} ${x.file} ${(x.app ?? x.computer)!.name}`} className="[overflow-wrap:anywhere]"><code className="font-mono text-[0.9em]">{x.what}</code> in <code className="font-mono text-[0.9em]">{x.file}</code>, {x.app ? x.app.name : x.computer!.name}</li>)}</ul>
            {open.length > 12 && <p>And {open.length - 12} more.</p>}
            <p className="text-ink2">Every program on that computer can read them, and a file in a project may have been committed. Save the key here, make a new one where you can, and let the settings read it from a variable.</p>
          </div>
        </div>
      )}
      {all.length > 0 ? (
        <>
          <div className="flex flex-wrap items-center gap-3">
            {kinds.length > 1 && <Segmented label="Show" value={kind} onChange={setKind} options={[{ value: 'all', label: 'All', count: all.length }, ...kinds]} />}
            <div className="relative min-w-48 flex-1 sm:max-w-80"><Search size={17} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink3" /><Input type="search" aria-label="Filter tools" placeholder="Name, app, computer" value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" /></div>
          </div>
          <Card flush>
            {list.length ? <ul>{list.map((t) => (
              <li key={t.id} className="grid gap-x-5 gap-y-2.5 border-b border-line px-5 py-3.5 last:border-0 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] md:items-center">
                <span className="flex min-w-0 items-center gap-3.5"><ToolIcon t={t} /><span className="min-w-0"><span className="block font-semibold [overflow-wrap:anywhere]">{t.name}</span><span className="block text-[0.9rem] text-ink2 [overflow-wrap:anywhere]">{t.kind === 'server' ? (t.runs ?? 'MCP server') : TOOL[t.kind]}</span></span></span>
                <ul className="space-y-1.5">{t.places.map((p) => <Where key={p.app?.id ?? p.computer!.id} p={p} />)}</ul>
              </li>
            ))}</ul> : <Empty title="Nothing matches">Try another word, or show all kinds.</Empty>}
          </Card>
        </>
      ) : <Card><Empty bay title="No AI tools found yet" action={<Button look="primary" onClick={() => go('connect/cli')}>Get the command</Button>}>Scan a computer, or a project that has AI settings, and they show up here.</Empty></Card>}
      <div className="grid items-start gap-5 lg:grid-cols-2">
        {d.computers.map((c) => <ComputerCard key={c.id} c={c} />)}
        <Card title={d.computers.length ? 'Add or refresh a computer' : 'Scan a computer'}>{scan}</Card>
      </div>
      {all.length > 0 && <p className="text-[0.92rem] text-ink3">{plural(d.computers.length, 'computer')} and {plural(d.apps.filter((a) => a.needs?.ai).length, 'project')} with AI settings.</p>}
    </Page>
  )
}
