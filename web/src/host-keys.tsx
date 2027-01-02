import { Check, CircleCheck } from 'lucide-react'
import { CONNECTOR_NAME } from '../../shared/connectors.ts'
import { hostKeys, hostMark, type HostKeys } from '../../shared/live.ts'
import type { App, Data, Rec } from '../../shared/model.ts'
import { plural } from '../../shared/text.ts'
import { ProviderIcon } from './icons.tsx'
import { act } from './store.ts'
import { ago, Breaks, Button, Card, Ext } from './ui.tsx'

/** What Vercel or Netlify has for production, next to what is saved here. */
export function HostCards({ app, d }: { app: Rec<App>; d: Data }) {
  return hostKeys(d, app).map((h) => <HostCard key={h.rows[0]!.connection.id} h={h} app={app} at={d.live.find((l) => l.connectionId === h.rows[0]!.connection.id)?.at} />)
}
function HostCard({ h, app, at }: { h: HostKeys; app: Rec<App>; at?: number }) {
  const name = CONNECTOR_NAME[h.provider]
  const gaps = [
    { title: `Not on ${name}`, names: h.missing, text: `Saved here for ${h.env?.name}. If the app uses ${h.missing.length === 1 ? 'it' : 'them'}, it may break when it runs there.` },
    { title: `Only on ${name}`, names: h.extra, text: `${h.extra.length === 1 ? 'Its value is' : 'Their values are'} not saved here${h.env ? ` for ${h.env.name}` : ''}. Should that project ever be deleted, ${h.extra.length === 1 ? 'it is' : 'they are'} gone.` },
  ].filter((g) => g.names.length)
  const dismiss = (names: string[]) => void act((v) => v.patch<App>(app.id, { notNeeded: [...new Set([...(app.notNeeded ?? []), ...names.map(hostMark)])] }), 'Marked as fine')
  return (
    <Card flush>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-3">
        <ProviderIcon id={h.provider} size={28} />
        <div className="min-w-0 flex-1 basis-56">
          <p className="font-semibold">{gaps.length ? `${name} has other keys than this vault` : h.same.length ? `${name} has the same keys` : `No keys on ${name}`}</p>
          <p className="text-[0.92rem] text-ink2">{[h.same.length && `${plural(h.same.length, 'key')} on both sides`, at && `names read ${ago(at)}`].filter(Boolean).join(', ').replace(/^./, (c) => c.toUpperCase())}</p>
        </div>
        {!gaps.length && h.same.length > 0 && <CircleCheck size={20} className="text-good" aria-hidden />}
        {h.url && <Ext href={h.url} className="text-[0.95rem] font-medium">Open on {name}</Ext>}
      </div>
      {gaps.map((g) => (
        <section key={g.title} aria-label={g.title} className="border-t border-line px-5 py-3">
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1"><h3 className="font-medium">{g.title}</h3><p className="text-[0.95rem] text-ink2">{g.text}</p></div>
            <Button small look="quiet" icon={Check} aria-label={`This is fine: ${g.title}`} onClick={() => dismiss(g.names)}>This is fine</Button>
          </div>
          <ul className="mt-2 flex flex-wrap gap-1.5">{g.names.map((n) => <li key={n} className="rounded-md bg-sunken px-2 py-1 font-mono text-[0.84rem] [overflow-wrap:anywhere]"><Breaks>{n}</Breaks></li>)}</ul>
        </section>
      ))}
    </Card>
  )
}
