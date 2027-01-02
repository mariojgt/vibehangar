import { Check, Link2, X } from 'lucide-react'
import { useState } from 'react'
import { sayTypes } from '../../shared/apptypes.ts'
import type { App, Data, Rec } from '../../shared/model.ts'
import { guesses, relatedTo, sayGuess, setRelated, setUnrelated, type Guess } from '../../shared/related.ts'
import { AppIcon } from './icons.tsx'
import { act } from './store.ts'
import { Button, cx, Dialog } from './ui.tsx'

/** Asks about two apps that seem to belong together. */
function Ask({ d, g }: { d: Data; g: Guess }) {
  const link = () => void act((v) => setRelated(v, g.app.id, [...relatedTo(d, g.app).map((a) => a.id), g.other.id]), `${g.app.name} and ${g.other.name} are linked`)
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2.5 rounded-xl bg-surface px-4 py-3 shadow-card">
      <span className="flex shrink-0 -space-x-2"><AppIcon app={g.app} size={30} /><AppIcon app={g.other} size={30} /></span>
      <p className="min-w-0 flex-1 basis-60"><span className="font-medium">Do {g.app.name} and {g.other.name} belong together?</span> <span className="text-ink2">{sayGuess(g)}</span></p>
      <span className="flex gap-2">
        <Button small icon={Check} onClick={link}>Yes, link them</Button>
        <Button small look="quiet" icon={X} onClick={() => void act((v) => setUnrelated(v, g.app.id, g.other.id), 'Vibehangar will not ask again')}>No</Button>
      </span>
    </li>
  )
}
export function Guesses({ d, app, max = 3 }: { d: Data; app?: Rec<App>; max?: number }) {
  const list = guesses(d, app).slice(0, max)
  return list.length ? <ul aria-label="Apps that may belong together" className="my-4 space-y-2">{list.map((g) => <Ask key={`${g.app.id} ${g.other.id}`} d={d} g={g} />)}</ul> : null
}

/** In a card that is a link itself, so these are only names. */
export function WorksWith({ d, app }: { d: Data; app: Rec<App> }) {
  const linked = relatedTo(d, app)
  return linked.length ? <span className="mt-3 flex items-center gap-2 text-[0.92rem] text-ink2"><Link2 size={15} className="shrink-0" /><span className="truncate">Works with {linked.map((a) => a.name).join(', ')}</span></span> : null
}

/** The apps that work with this one, and the way to change that. */
export function Related({ d, app }: { d: Data; app: Rec<App> }) {
  const [open, setOpen] = useState(false)
  const linked = relatedTo(d, app)
  if (d.apps.length < 2) return null
  return (
    <div className="flex flex-wrap items-center gap-2">
      {linked.length > 0 && <span>Works with</span>}
      {linked.map((a) => (
        <a key={a.id} href={`#/apps/${a.slug}`} title={sayTypes(a) || undefined} className="flex h-9 items-center gap-2 rounded-lg bg-surface pr-3 pl-1.5 font-medium text-ink shadow-card hover:bg-soft"><AppIcon app={a} size={22} />{a.name}</a>
      ))}
      <Button look="quiet" small icon={Link2} onClick={() => setOpen(true)}>{linked.length ? 'Change' : 'Link an app'}</Button>
      {open && <Choose d={d} app={app} onClose={() => setOpen(false)} />}
    </div>
  )
}

function Choose({ d, app, onClose }: { d: Data; app: Rec<App>; onClose: () => void }) {
  const before = relatedTo(d, app).map((a) => a.id)
  const [ids, setIds] = useState(before)
  const [busy, setBusy] = useState(false)
  const changed = ids.length !== before.length || ids.some((x) => !before.includes(x))
  const save = async () => {
    setBusy(true)
    const ok = !changed || (await act((v) => setRelated(v, app.id, ids), 'Saved'))
    setBusy(false)
    if (ok) onClose()
  }
  const others = d.apps.filter((a) => a !== app && (a.status !== 'archived' || before.includes(a.id))).sort((a, b) => a.name.localeCompare(b.name))
  return (
    <Dialog kind="modal" open onClose={onClose} title={`What works with ${app.name}?`} footer={<><span className="flex-1" /><Button onClick={onClose}>Cancel</Button><Button look="primary" busy={busy} onClick={() => void save()}>Save</Button></>}>
      <p className="mb-4 text-ink2">Such as its backend, its website or its phone app, when those are apps of their own here.</p>
      <div role="group" aria-label="Apps" className="flex flex-wrap gap-1.5">
        {others.map((a) => {
          const on = ids.includes(a.id)
          return (
            <button key={a.id} type="button" aria-pressed={on} onClick={() => setIds(on ? ids.filter((x) => x !== a.id) : [...ids, a.id])} className={cx('flex h-10 items-center gap-2 rounded-lg pr-3 pl-1.5 font-medium transition-[background-color,box-shadow,color]', on ? 'bg-soft text-ink shadow-[0_0_0_1.5px_var(--c-accent-ink)]' : 'text-ink2 shadow-card hover:text-ink')}>
              <AppIcon app={a} size={24} />{a.name}
            </button>
          )
        })}
      </div>
    </Dialog>
  )
}
