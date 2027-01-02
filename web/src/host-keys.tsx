import { Check, CircleCheck, Download } from 'lucide-react'
import { useState } from 'react'
import { CONNECTOR_NAME } from '../../shared/connectors.ts'
import { newId } from '../../shared/crypto.ts'
import { copyFromHost, hostKeys, hostMark, type HostKeys } from '../../shared/live.ts'
import type { App, Data, Rec } from '../../shared/model.ts'
import { plural } from '../../shared/text.ts'
import { ProviderIcon } from './icons.tsx'
import { act, toast } from './store.ts'
import { ago, Breaks, Button, Card, Ext, useBusy } from './ui.tsx'

/** What Vercel or Netlify has for production, next to what is saved here. */
export function HostCards({ app, d }: { app: Rec<App>; d: Data }) {
  return hostKeys(d, app).map((h) => <HostCard key={h.rows[0]!.connection.id} h={h} app={app} at={d.live.find((l) => l.connectionId === h.rows[0]!.connection.id)?.at} />)
}
function HostCard({ h, app, at }: { h: HostKeys; app: Rec<App>; at?: number }) {
  const name = CONNECTOR_NAME[h.provider]
  const [busy, run] = useBusy()
  const [mixed, setMixed] = useState<{ name: string; projects: string[] }[]>([])
  const { missing, extra, hidden, same } = h
  const save = () => run(async () => {
    let r: Awaited<ReturnType<typeof copyFromHost>> | undefined
    await act(async (v) => void (r = await copyFromHost(v, newId, app, h)))
    if (!r) return
    const { saved, differ } = r
    setMixed(differ)
    toast(saved.length ? `${plural(saved.length, 'key')} saved` : differ.length ? 'Nothing was saved.' : `${name} did not show any of the values.`, !saved.length)
  })
  const many = extra.length > 1
  return (
    <Card flush>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-3">
        <ProviderIcon id={h.provider} size={28} />
        <div className="min-w-0 flex-1 basis-56">
          <p className="font-semibold">{missing.length || extra.length ? `${name} has other keys than this vault` : same.length ? `${name} has the same keys` : `No keys on ${name}`}</p>
          <p className="text-[0.92rem] text-ink2">{[same.length && `${plural(same.length, 'key')} on both sides`, at && `names read ${ago(at)}`].filter(Boolean).join(', ').replace(/^./, (c) => c.toUpperCase())}</p>
        </div>
        {!missing.length && !extra.length && same.length > 0 && <CircleCheck size={20} className="text-good" aria-hidden />}
        {h.url && <Ext href={h.url} className="text-[0.95rem] font-medium">Open on {name}</Ext>}
      </div>
      {missing.length > 0 && <Gap title={`Not on ${name}`} names={missing} app={app}>Saved here for {h.env?.name}. If the app uses {missing.length === 1 ? 'it' : 'them'}, it may break when it runs there.</Gap>}
      {extra.length > 0 && (
        <Gap title={`Only on ${name}`} names={extra} app={app} action={hidden.length < extra.length && <Button small icon={Download} busy={busy} onClick={() => void save()}>{many ? 'Save them here' : 'Save it here'}</Button>}>
          {many ? 'Their values are' : 'Its value is'} not saved here{h.env ? ` for ${h.env.name}` : ''}. Should that project ever be deleted, {many ? 'they are' : 'it is'} gone.
          {hidden.length > 0 && ` ${name} shows the value of ${hidden.length === extra.length ? (many ? 'these' : 'this one') : hidden.join(', ')} to nobody. Paste it in here if you still have it, or make a new one.`}
          {mixed.filter((m) => extra.includes(m.name)).map((m) => <span key={m.name} role="alert" className="mt-1.5 block text-ink">{m.name} was not saved, because {m.projects.join(' and ')} have different values for it. Add an environment for each of them, and paste the values there.</span>)}
        </Gap>
      )}
    </Card>
  )
}
function Gap({ title, names, app, action, children }: { title: string; names: string[]; app: Rec<App>; action?: React.ReactNode; children: React.ReactNode }) {
  const dismiss = () => void act((v) => v.patch<App>(app.id, { notNeeded: [...new Set([...(app.notNeeded ?? []), ...names.map(hostMark)])] }), 'Marked as fine')
  return (
    <section aria-label={title} className="border-t border-line px-5 py-3">
      <h3 className="font-medium">{title}</h3>
      <p className="max-w-[75ch] text-[0.95rem] text-ink2">{children}</p>
      <ul className="mt-2 flex flex-wrap gap-1.5">{names.map((n) => <li key={n} className="rounded-md bg-sunken px-2 py-1 font-mono text-[0.84rem] [overflow-wrap:anywhere]"><Breaks>{n}</Breaks></li>)}</ul>
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">{action}<Button small look="quiet" icon={Check} className={action ? undefined : '-ml-2.5'} aria-label={`This is fine: ${title}`} onClick={dismiss}>This is fine</Button></div>
    </section>
  )
}
