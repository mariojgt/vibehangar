import { Boxes, CalendarDays, Check, CreditCard, Plus, Rocket, Shield, TrendingUp, type LucideIcon } from 'lucide-react'
import { memo, useMemo, useState } from 'react'
import type { Data } from '../../shared/model.ts'
import { overview } from '../../shared/overview.ts'
import { arrange, layout, LAYOUTS, MOST, sizesOf, TOPICS, WIDGETS, type Layout, type Shown, type Topic, type Type } from '../../shared/widgets.ts'
import { Button, cx, Dialog, Field, Select } from './ui.tsx'
import { WidgetView } from './widgets/index.tsx'
import { BY } from './widgets/money.tsx'

/** What can be put on the dashboard: whole ones that are ready, and single widgets, drawn with what is in this vault. */

const LOOK: Record<Topic, { Icon: LucideIcon; tone: string }> = {
  spending: { Icon: CreditCard, tone: 'bg-series/22' },
  income: { Icon: TrendingUp, tone: 'bg-good/24' },
  projects: { Icon: Boxes, tone: 'bg-accent/45' },
  releases: { Icon: Rocket, tone: 'bg-series2/30' },
  security: { Icon: Shield, tone: 'bg-danger/24' },
  days: { Icon: CalendarDays, tone: 'bg-ink/12' },
}
/** A small plan of it. Says nothing that the text does not say. */
function Plan({ list }: { list: Shown[] }) {
  return (
    <span aria-hidden className="grid h-44 auto-rows-fr grid-cols-3 gap-1 rounded-xl bg-sunken p-2">{arrange(list, 3).map((p, i) => {
      const { Icon, tone } = LOOK[WIDGETS[list[i]!.type].topic]
      return <span key={list[i]!.id} className={cx('grid min-h-0 place-items-center overflow-hidden rounded-[5px] text-ink2', tone)} style={{ gridArea: `${p.row} / ${p.col} / span ${p.h} / span ${p.w}` }}><Icon size={12} /></span>
    })}</span>
  )
}
const same = (a: Shown[], b: Shown[]) => a.length === b.length && a.every((w, i) => w.type === b[i]!.type && w.size === b[i]!.size && w.app === b[i]!.app && w.by === b[i]!.by)

const nothing = () => {}
/** Drawn wider than there is room, and then made smaller, so that it looks as it will on the page. */
const Preview = memo(function Preview({ d, w }: { d: Data; w: Shown }) {
  const look = w.size === 'small' ? 'w-[118%] scale-[0.8475]' : w.size === 'wide' ? 'max-sm:w-[118%] max-sm:scale-[0.8475] sm:w-[200%] sm:scale-50' : 'max-sm:w-[118%] max-sm:scale-[0.8475] sm:w-[160%] sm:scale-[0.625]'
  return (
    <div aria-hidden inert className="pointer-events-none h-52 overflow-hidden rounded-t-xl bg-bg p-3 [mask-image:linear-gradient(#000_75%,transparent)]">
      <div className={cx('grid origin-top-left grid-cols-[minmax(0,1fr)]', look)}><WidgetView d={d} w={w} setUp={nothing} /></div>
    </div>
  )
})

interface Entry { w: Shown; name: string; text: string }
function entries(topic: Topic, d: Data, app?: string): Entry[] {
  // The one that has the most to tell.
  const some = app ?? overview(d).apps[0]?.app.id
  return (Object.keys(WIDGETS) as Type[]).filter((t) => WIDGETS[t].topic === topic).flatMap((type): Entry[] => {
    const k = WIDGETS[type]
    const mine = k.app === 'must' ? some : k.app ? app : undefined
    const w: Shown = { id: type, type, size: sizesOf(type)[0]!, ...(mine && { app: mine }), ...(type === 'note' && { text: 'Ask for the new icon before the next release.' }) }
    if (!k.by) return [{ w, name: k.name, text: k.text }]
    return Object.entries(BY).filter(([by]) => !app || by !== 'app').map(([by, name]) => ({ w: { ...w, id: `${type}-${by}`, by }, name: `Costs by ${name}`, text: 'The biggest ones first, with the total of a month.' }))
  })
}

export type Tab = 'ready' | Topic
export function Gallery({ d, now, start, onUse, onAdd, onClose }: { d: Data; /** What is on the dashboard. */ now: Shown[]; start: Tab; onUse: (name: Layout, list: Shown[]) => void; onAdd: (w: Shown) => void; onClose: () => void }) {
  const [tab, setTab] = useState<Tab>(start)
  const [app, setApp] = useState<string | undefined>()
  const apps = d.apps.filter((a) => a.status !== 'archived')
  const list = useMemo(() => (tab === 'ready' ? [] : entries(tab, d, app)), [tab, d, app])
  const choose = (x: string) => setApp(x || undefined)
  const options = apps.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)
  const full = now.length >= MOST
  const tabs: [Tab, string][] = [['ready', 'Ready-made'], ...(Object.entries(TOPICS) as [Topic, string][])]
  return (
    <Dialog kind="modal" open onClose={onClose} title={tab === 'ready' ? 'Ready-made dashboards' : 'Add a widget'} className="gallery">
      <div className="sticky top-0 z-10 -mx-5 -mt-1 mb-4 flex flex-wrap items-end gap-x-4 gap-y-3 border-b border-line bg-surface px-5 pt-1 pb-3">
        <div role="group" aria-label="What to show" className="-mx-1 flex min-w-0 gap-1 overflow-x-auto p-1 max-sm:w-[calc(100%+0.5rem)]">{tabs.map(([id, name]) => (
          <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)} className={cx('h-9 shrink-0 rounded-lg px-3 font-medium whitespace-nowrap transition-colors', tab === id ? 'bg-ink text-surface' : 'text-ink2 hover:bg-ink/6 hover:text-ink')}>{name}</button>
        ))}</div>
        {tab !== 'ready' && list.some((x) => WIDGETS[x.w.type].app) && <label className="ml-auto flex items-center gap-2 text-ink2 max-sm:w-full">For<Select value={app ?? ''} onChange={(e) => choose(e.target.value)} className="h-9! w-auto! min-w-40 max-sm:flex-1"><option value="">all apps</option>{options}</Select></label>}
      </div>
      {tab === 'ready' ? (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{(Object.keys(LAYOUTS) as Layout[]).map((name) => {
          const one = app ?? apps.find((a) => a.status === 'live')?.id ?? apps[0]?.id
          const ready = layout(name, d, one)
          const on = same(now, ready)
          return (
            <li key={name} className="flex min-w-0 flex-col rounded-2xl p-3 shadow-[inset_0_0_0_1px_var(--c-line)]">
              <Plan list={ready} />
              <div className="flex flex-1 flex-col px-1 pt-3 pb-1">
                <h3 className="font-display text-[1.1rem] font-semibold">{LAYOUTS[name].name}</h3>
                <p className="mb-3 text-ink2">{LAYOUTS[name].text}</p>
                <div className="mt-auto flex flex-wrap items-end gap-2">
                  {name === 'app' && <Field label="Which app" className="w-full"><Select value={one} onChange={(e) => choose(e.target.value)}>{options}</Select></Field>}
                  {on ? <span className="inline-flex h-10 items-center gap-1.5 font-medium text-good"><Check aria-hidden size={17} />This is what you have</span> : <Button onClick={() => onUse(name, ready)} aria-label={`Use ${LAYOUTS[name].name}`}>Use</Button>}
                </div>
              </div>
            </li>
          )
        })}</ul>
      ) : (
        <>
          {full && <p className="mb-4 text-warn">A dashboard can have {MOST} widgets. Remove one to add another.</p>}
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{list.map(({ w, name, text }) => {
            const there = now.filter((x) => x.type === w.type && x.app === w.app && (!w.by || (x.by ?? 'service') === w.by)).length
            return (
              <li key={w.id} className={cx('flex min-w-0 flex-col rounded-2xl p-1 shadow-[inset_0_0_0_1px_var(--c-line)]', w.size === 'large' && 'sm:col-span-2')}>
                <Preview d={d} w={w} />
                <div className="flex flex-1 items-end gap-3 px-3.5 pt-2 pb-3">
                  <div className="min-w-0 flex-1 self-start"><h3 className="font-display text-[1.05rem] font-semibold">{name}</h3><p className="text-ink2">{text}{there > 0 && <span className="text-ink"> On your dashboard{there > 1 ? ` ${there} times` : ''}.</span>}</p></div>
                  <Button icon={Plus} disabled={full} onClick={() => onAdd(w)} aria-label={`Add ${name}`}>Add</Button>
                </div>
              </li>
            )
          })}</ul>
        </>
      )}
    </Dialog>
  )
}
