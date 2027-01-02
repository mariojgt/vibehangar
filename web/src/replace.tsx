import { ExternalLink, FileText, RefreshCw, Trash2 } from 'lucide-react'
import { useState, useSyncExternalStore, type ReactNode } from 'react'
import { CONNECTOR_NAME } from '../../shared/connectors.ts'
import type { Data } from '../../shared/model.ts'
import { otherHost } from '../../shared/providers.ts'
import { elsewhere, issuerOf, placesOf, replaceValue, valuesOf, version, type Elsewhere, type KeyPlace } from '../../shared/replace.ts'
import { plural } from '../../shared/text.ts'
import { AppIcon, ProviderIcon } from './icons.tsx'
import { act, useData } from './store.ts'
import { Button, CodeBlock, CopyButton, Dialog, Ext, Field, IconButton, LastDay, LITERAL, Segmented, Textarea, useBusy } from './ui.tsx'

let target: string | null = null
const subs = new Set<() => void>()
const set = (id: string | null) => ((target = id), subs.forEach((f) => f()))
/** Opens the window that replaces this variable, and everything with the same value. */
export const replaceKey = (secretId: string): void => set(secretId)
/** Locking closes it, so that it is not open again after the next sign-in. */
export const closeReplace = (): void => set(null)
export const ReplaceButton = ({ id, name, text }: { id: string; name: string; text?: boolean }) =>
  text ? <Button small look="quiet" icon={RefreshCw} aria-label={`Replace ${name}`} onClick={() => replaceKey(id)}>Replace</Button> : <IconButton icon={RefreshCw} label={`Replace ${name}`} onClick={() => replaceKey(id)} />

/** Part of the page frame, because a key can be replaced from several pages. */
export function Replace() {
  const id = useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => target)
  const d = useData()
  const [typed, setTyped] = useState(false)
  const key = d.secrets.find((s) => s.id === id)
  const close = () => (setTyped(false), set(null))
  return (
    <Dialog kind="sheet" open={!!key} typed={() => typed} onClose={close} title={key ? `Replace ${key.key}` : ''}>
      {key && <Form key={key.id} id={key.id} d={d} onTyped={setTyped} onClose={close} />}
    </Dialog>
  )
}

const Step = ({ n, title, children }: { n: number; title: string; children: ReactNode }) => (
  <section className="flex gap-3.5">
    <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-full bg-ink text-[0.9rem] font-semibold text-surface">{n}</span>
    <div className="min-w-0 flex-1 pt-0.5"><h3 className="mb-1.5 font-semibold">{title}</h3>{children}</div>
  </section>
)

function Form({ id, d, onTyped, onClose }: { id: string; d: Data; onTyped: (x: boolean) => void; onClose: () => void }) {
  const places = placesOf(d, id)
  const key = places[0]!.secret
  const issuer = issuerOf(d, key)
  const [value, setValue] = useState('')
  const [end, setEnd] = useState('')
  // What was saved when this window opened. Somebody may replace the key on another device while it is open.
  const look = () => new Map(d.secrets.map((s) => [s.id, version(s)]))
  const [opened, setOpened] = useState(look)
  const [skip, setSkip] = useState<ReadonlySet<string>>(new Set())
  const [done, setDone] = useState<{ value: string; places: KeyPlace[]; left: Elsewhere[]; inside: KeyPlace[] } | null>(null)
  const [busy, run] = useBusy()
  const values = valuesOf(d, key)
  const chosen = places.filter((p) => !skip.has(p.secret.id))
  const moved = places.some((p) => (opened.get(p.secret.id) ?? version(p.secret)) !== version(p.secret))
  const save = () => run(async () => {
    // Worked out first: once the value is new, nothing has the old one any more.
    const left = elsewhere(d, chosen)
    let inside: KeyPlace[] = []
    if (await act(async (v) => void (inside = await replaceValue(v, chosen.map((p) => p.secret), value.trim(), end || undefined)))) {
      setDone({ value: value.trim(), places: chosen, left, inside })
      onTyped(false)
    }
  })
  if (done) return <Left {...done} issuer={issuer} onClose={onClose} />
  return (
    <form className="space-y-6" onSubmit={(e) => (e.preventDefault(), void save())}>
      {values.length > 1 && <div><p className="mb-2 text-ink2">{key.key} has different values. Which one do you want to replace?</p><Segmented label="Which one" value={values.find((v) => places.some((p) => p.secret.id === v.id))?.id ?? id} onChange={replaceKey} options={values.map((v) => ({ value: v.id, label: v.envs.map((e) => e.name).join(', ') }))} /></div>}
      <Step n={1} title={`Make a new one${issuer.name ? ` at ${issuer.name}` : ''}`}>
        <p className="text-ink2">Keep the old one until the last step, so that nothing stops working in between.</p>
        {issuer.url && <Ext href={issuer.url} className="mt-3 inline-flex h-10 items-center gap-2 rounded-lg bg-surface px-3.5 font-medium no-underline! shadow-card transition-shadow hover:shadow-card-hover"><ExternalLink size={16} />Open {issuer.at ?? issuer.name}</Ext>}
      </Step>
      <Step n={2} title="Paste it here">
        <Field label="New value"><Textarea value={value} onChange={(e) => (setValue(e.target.value), onTyped(!!e.target.value))} required rows={3} {...LITERAL} className="font-mono text-[0.88rem] break-all" /></Field>
        <LastDay className="mt-4" value={end} onChange={setEnd} from={value} />
      </Step>
      {moved && <div role="alert" className="rounded-xl bg-warn-soft p-4 text-warn"><p className="font-semibold">{key.key} got another value while this window was open</p><p className="mt-0.5 mb-3">Somebody, or one of your AI tools, may have replaced it already. Look at the activity log before you save over it.</p><Button small onClick={() => setOpened(look())}>Replace it anyway</Button></div>}
      <Step n={3} title={places.length > 1 ? `Save it in ${chosen.length === places.length ? `all ${places.length}` : `${chosen.length} of ${places.length}`} places` : 'Save it'}>
        {places.length > 1 && <p className="mb-2 text-ink2">All of these have the same value now.</p>}
        <ul className="space-y-1">{places.map((p) => (
          <li key={p.secret.id}>
            <label className="flex min-h-10 items-center gap-3">
              {places.length > 1 && <input type="checkbox" checked={!skip.has(p.secret.id)} onChange={(e) => setSkip((x) => (e.target.checked ? new Set([...x].filter((y) => y !== p.secret.id)) : new Set([...x, p.secret.id])))} className="size-[18px] shrink-0 accent-(--c-accent)" />}
              <AppIcon app={p.app} size={26} /><span className="min-w-0"><span className="font-medium">{p.app.name}</span>, {p.env.name}{p.secret.key !== key.key && <span className="block font-mono text-[0.86rem] [overflow-wrap:anywhere] text-ink2">{p.secret.key}</span>}</span>
            </label>
          </li>
        ))}</ul>
        <p className="mt-2 text-[0.92rem] text-ink2">The old value stays under "Earlier versions" of each variable.</p>
      </Step>
      <div className="flex justify-end gap-2"><Button look="quiet" onClick={onClose}>Cancel</Button><Button type="submit" look="primary" busy={busy} disabled={!chosen.length || moved}>Save new value</Button></div>
    </form>
  )
}

/** What nobody can do from here. */
function Left({ value, places, left, inside, issuer, onClose }: { value: string; places: KeyPlace[]; left: Elsewhere[]; inside: KeyPlace[]; issuer: ReturnType<typeof issuerOf>; onClose: () => void }) {
  const item = (key: string, icon: ReactNode, title: ReactNode, text: ReactNode, more?: ReactNode) => <li key={key} className="flex gap-3">{icon}<div className="min-w-0 flex-1"><p className="font-medium">{title}</p><div className="text-[0.95rem] [overflow-wrap:anywhere] text-ink2">{text}</div>{more}</div></li>
  const Glyph = ({ icon: Icon }: { icon: typeof FileText }) => <span className="grid size-[30px] shrink-0 place-items-center rounded-lg bg-ink/6 text-ink2"><Icon size={17} aria-hidden /></span>
  return (
    <div className="space-y-5">
      <p className="text-[1.05rem]">Saved in {plural(places.length, 'place')}. This is left to do, in this order:</p>
      <ul className="space-y-5">
        {inside.map((p) => item(p.secret.id, <AppIcon app={p.app} size={30} />, <span className="font-mono text-[0.92rem]">{p.secret.key}</span>, <>{p.app.name}, {p.env.name}: the old value is inside this one too. <a href={`#/apps/${p.app.slug}/variables`} onClick={onClose} className="font-medium text-ink underline underline-offset-3">Change it there</a>.</>))}
        {left.map((x, i) => x.kind === 'file'
          ? item(`${i}`, <Glyph icon={FileText} />, <span className="font-mono text-[0.88rem] font-normal [overflow-wrap:anywhere]">{x.path}</span>, <>Put the new value into this file{x.computer ? ` on ${x.computer}` : ''}. The rest of it stays as it is.</>, <div className="mt-2"><CodeBlock wrap code={x.command} /></div>)
          : x.kind === 'actions'
          ? item(`${i}`, <ProviderIcon id="github" size={30} />, `GitHub Actions, ${x.name}`, <>Set {x.keys.join(' and ')} to the new value, or the next build still uses the old one. <Ext href={x.url} className="font-medium">Open</Ext></>)
          : item(`${i}`, <ProviderIcon id={x.provider} size={30} />, x.kind === 'host' ? `${CONNECTOR_NAME[x.provider]}, ${x.name}` : x.name, <>Set {x.keys.join(' and ')} to the new value{x.kind === 'server' ? ` for ${x.app.name}, ${x.env.name}` : ', then release the app again'}. <Ext href={x.url} className="font-medium">Open{x.kind === 'server' && otherHost(x.url, x.provider) ? ` ${otherHost(x.url, x.provider)}` : ''}</Ext></>))}
        {item('old', <Glyph icon={Trash2} />, 'Switch the old key off', <>Until you do, whoever has it can still use it. {issuer.url && <Ext href={issuer.url} className="font-medium">Open {issuer.at ?? issuer.name}</Ext>}</>)}
      </ul>
      <div className="flex items-center justify-between gap-2 border-t border-line pt-4"><span className="flex items-center gap-1 text-ink2"><CopyButton text={value} label="Copy new value" />Copy new value</span><Button look="primary" onClick={onClose}>Done</Button></div>
    </div>
  )
}
