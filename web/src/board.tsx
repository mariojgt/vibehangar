import { ArrowDownToLine, ArrowLeft, ArrowRight, ArrowUpToLine, Ellipsis, GripVertical, LayoutTemplate, Plus, SlidersHorizontal, Trash2, Undo2 } from 'lucide-react'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type RefObject } from 'react'
import { newId } from '../../shared/crypto.ts'
import type { Data, Widget } from '../../shared/model.ts'
import { arrange, dashboardOf, layout, LAYOUTS, move, nearest, SIZES, sizesOf, step, toSave, type Place, type Shown, type Size, type Way } from '../../shared/widgets.ts'
import { Gallery, type Tab } from './gallery.tsx'
import { OUT, scrolling, still } from './motion.ts'
import { openDialogs, saveSettings, toast } from './store.ts'
import { Button, Empty, Menu } from './ui.tsx'
import { WidgetView } from './widgets/index.tsx'
import { hasSettings, nameOf, SetUp } from './widgets/set-up.tsx'

/** The part of the dashboard that people arrange themselves. Where each one goes is calculated in shared/widgets.ts. */

const area = (p: Place) => `${p.row} / ${p.col} / span ${p.h} / span ${p.w}`
/** Where each one is with one, two and three columns. The style sheet takes the one that fits, so nothing is measured and nothing jumps. */
export function placesOf(list: Shown[], fill: boolean): CSSProperties[] {
  const [one, two, three] = [1, 2, 3].map((cols) => arrange(list, cols, fill))
  return list.map((_, i) => ({ '--one': area(one![i]!), '--two': area(two![i]!), '--three': area(three![i]!) }) as CSSProperties)
}
const columns = (deck: HTMLElement) => getComputedStyle(deck).gridTemplateColumns.split(' ').length

/** While arranging all rows have one height, so each card slides from where it was to where it is now. `held` is under the pointer and not moved here. */
function useSlide(deck: RefObject<HTMLElement | null>, on: boolean, held: string | undefined, show: RefObject<string | undefined>) {
  const was = useRef(new Map<string, { x: number; y: number }>())
  const going = useRef(new Map<string, Animation>())
  useLayoutEffect(() => {
    const before = was.current
    was.current = new Map()
    if (!on) return
    const bays = [...deck.current!.querySelectorAll<HTMLElement>(':scope > [data-id]')].map((el) => {
      const now = new DOMMatrixReadOnly(getComputedStyle(el).transform)
      return { el, id: el.dataset.id!, x: el.offsetLeft, y: el.offsetTop, byX: now.m41, byY: now.m42 }
    })
    for (const { el, id, x, y, byX, byY } of bays) {
      const old = before.get(id)
      was.current.set(id, { x, y })
      if (id === held) continue
      // From where it is at this moment, also when it was still on its way.
      const dx = old ? old.x + byX - x : 0
      const dy = old ? old.y + byY - y : 0
      going.current.get(id)?.cancel()
      el.style.transform = ''
      if (show.current === id) {
        show.current = undefined
        el.scrollIntoView({ block: 'nearest', behavior: scrolling() })
      }
      if ((!dx && !dy) || still()) continue
      const a = el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 260, easing: OUT })
      going.current.set(id, a)
      a.onfinish = a.oncancel = () => going.current.get(id) === a && going.current.delete(id)
    }
  })
}

const Inside = memo(function Inside({ d, w, onSetUp }: { d: Data; w: Shown; onSetUp: (id: string) => void }) {
  return <WidgetView d={d} w={w} setUp={() => onSetUp(w.id)} />
})

interface Held { id: string; /** Where it would go now. */ to: number; by: 'pointer' | 'keys' }
interface Past { raw: Widget[] | undefined; what: string }
const KEYS = 'Press Enter to pick it up, move it with the arrow keys, and press Enter again to put it down. Escape puts it back.'
const WAYS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']

export function Board({ d, arranging, onDone }: { d: Data; arranging: boolean; onDone: () => void }) {
  // What is on its way to the vault is shown at once.
  const [sending, setSending] = useState<{ raw: Widget[] | undefined } | null>(null)
  const raw = sending ? sending.raw : d.settings.dashboard
  const list = useMemo(() => dashboardOf(d, raw), [d, raw])
  const [past, setPast] = useState<Past[]>([])
  const [held, setHeld] = useState<Held | null>(null)
  const [settings, setSettings] = useState<string | null>(null)
  const [gallery, setGallery] = useState<Tab | null>(null)
  const [said, setSaid] = useState('')
  const deck = useRef<HTMLDivElement>(null)
  const bar = useRef<HTMLDivElement>(null)
  const show = useRef<string | undefined>(undefined)
  const focus = useRef<string | null>(null)
  const latest = useRef({ d, raw, list, held, past })
  useLayoutEffect(() => void (latest.current = { d, raw, list, held, past }))

  // ---- saving
  const turn = useRef(0)
  const send = async (next: Widget[] | undefined) => {
    const mine = ++turn.current
    setSending({ raw: next })
    await saveSettings({ dashboard: next })
    if (turn.current === mine) setSending(null)
  }
  const away = useRef(() => {})
  const undo = (to?: Past) => {
    const { past } = latest.current
    const last = to ?? past.at(-1)
    if (!last) return
    away.current()
    setPast(past.slice(0, past.indexOf(last)))
    setSaid(`Undone: ${last.what}`)
    void send(last.raw)
  }
  /** Saves it at once, and remembers how it was. With `tell` a message with a button to undo it comes up. The usual ones are not written down, so that they can change with what is in the vault. */
  const change = (next: Shown[] | 'usual', what: string, tell = false) => {
    const now: Past = { raw: latest.current.raw, what }
    const newer = toSave(now.raw, [])
    setPast((p) => [...p.slice(-49), now])
    // The message is read out too.
    setSaid(tell ? '' : what)
    away.current()
    if (tell) away.current = toast(what, false, () => undo(now))
    void send(next !== 'usual' ? [...next, ...newer] : newer.length ? [...layout('overview', d), ...newer] : undefined)
  }

  const places = useMemo(() => placesOf(list, !arranging), [list, arranging])
  const going = held && list.some((w) => w.id === held.id) ? held : null
  const next = useMemo(() => (going ? move(list, going.id, going.to) : list), [list, going])
  const moved = useMemo(() => (going ? new Map(placesOf(next, false).map((p, i) => [next[i]!.id, p])) : null), [next, going])
  useSlide(deck, arranging, going?.by === 'pointer' ? going.id : undefined, show)

  // ---- with a mouse or a finger
  const stop = useRef<(() => void) | null>(null)
  const dragged = useRef(false)
  useEffect(() => () => stop.current?.(), [])
  useEffect(() => void (arranging || (stop.current?.(), setHeld(null), setPast([]), away.current())), [arranging])
  const grab = (e: PointerEvent<HTMLElement>, id: string) => {
    dragged.current = false
    const target = e.target as Element
    const handle = target.closest('[data-handle]')
    if (e.button || stop.current || (!handle && (e.pointerType !== 'mouse' || target.closest('button, [role=menu]')))) return
    const el = e.currentTarget
    const main = el.closest('main')!
    const cols = columns(deck.current!)
    const gap = parseFloat(getComputedStyle(deck.current!).columnGap)
    const unit = { x: (deck.current!.offsetWidth + gap) / cols, y: parseFloat(getComputedStyle(deck.current!).gridAutoRows) + gap }
    const from = { x: e.clientX, y: e.clientY, top: main.scrollTop }
    const middle = { x: el.offsetLeft + (el.offsetWidth + gap) / 2, y: el.offsetTop + (el.offsetHeight + gap) / 2 }
    const pointer = e.pointerId
    let { x, y } = from
    let frame = 0
    let at = ''
    let to = latest.current.list.findIndex((w) => w.id === id)
    const tick = () => {
      const { list } = latest.current
      if (!list.some((w) => w.id === id)) return end(false)
      const view = main.getBoundingClientRect()
      const top = view.top + (bar.current?.offsetHeight ?? 0) + 40
      const past = y < top ? y - top : y > view.bottom - 70 ? y - view.bottom + 70 : 0
      if (past) main.scrollTop += Math.sign(past) * Math.min(22, Math.ceil(Math.abs(past) / 5))
      const dx = x - from.x
      const dy = y - from.y + main.scrollTop - from.top
      if (at !== `${dx} ${dy}`) {
        at = `${dx} ${dy}`
        el.style.transform = `translate(${dx}px, ${dy}px)`
        const now = nearest(list, id, cols, { x: middle.x + dx, y: middle.y + dy }, unit)
        if (now !== to) setHeld({ id, to: (to = now), by: 'pointer' })
      }
      frame = requestAnimationFrame(tick)
    }
    const onMove = (e: globalThis.PointerEvent) => {
      if (e.pointerId !== pointer) return
      ;({ clientX: x, clientY: y } = e)
      if (frame || Math.hypot(x - from.x, y - from.y) < 5) return
      dragged.current = true
      setHeld({ id, to, by: 'pointer' })
      frame = requestAnimationFrame(tick)
    }
    const end = (drop: boolean) => {
      cancelAnimationFrame(frame)
      for (const [type, f] of Object.entries(on)) removeEventListener(type, f as EventListener, true)
      stop.current = null
      if (frame) put(id, to, drop)
    }
    const on = {
      pointermove: onMove,
      pointerup: (e: globalThis.PointerEvent) => e.pointerId === pointer && end(true),
      pointercancel: (e: globalThis.PointerEvent) => e.pointerId === pointer && end(false),
      blur: (e: Event) => e.target === window && end(false),
      keydown: (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape' && frame) (e.preventDefault(), e.stopPropagation(), end(false)) },
    }
    for (const [type, f] of Object.entries(on)) addEventListener(type, f as EventListener, true)
    stop.current = () => end(false)
  }
  const of = (i: number) => `place ${i + 1} of ${latest.current.list.length}`
  /** The end of each way to move one. */
  const put = (id: string, to: number, drop: boolean) => {
    const { list, d } = latest.current
    const from = list.findIndex((w) => w.id === id)
    setHeld(null)
    if (from < 0) return
    const name = nameOf(d, list[from]!)
    if (drop && to !== from) change(move(list, id, to), `${name} is now at ${of(to)}`)
    else setSaid(`${name} is back at ${of(from)}`)
  }

  // ---- with the keyboard
  const press = (w: Shown) => {
    if (going?.by === 'keys' && going.id === w.id) return (focus.current = w.id), put(w.id, going.to, true)
    const to = list.indexOf(w)
    setHeld({ id: w.id, to, by: 'keys' })
    setSaid(`Picked up ${nameOf(d, w)}, ${of(to)}. Move it with the arrow keys, press Enter to put it down, or Escape to put it back.`)
  }
  const keys = (e: KeyboardEvent, w: Shown) => {
    if (going?.by !== 'keys' || going.id !== w.id) return
    if (e.key === 'Escape') put(w.id, going.to, false)
    else if (WAYS.includes(e.key)) {
      const to = step(next, w.id, columns(deck.current!), e.key as Way)
      const beside = move(list, w.id, to)[to - 1]
      setSaid(to === going.to ? `It cannot go further. Still ${of(to)}.` : `${of(to)}${beside ? `, after ${nameOf(d, beside)}` : ''}`.replace(/^p/, 'P'))
      show.current = w.id
      setHeld({ ...going, to })
    } else return
    e.preventDefault()
    e.stopPropagation()
  }
  // Cards change their place in the page too, and the browser lets go of a button that is moved.
  useLayoutEffect(() => {
    if (focus.current === null) return
    const own = deck.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(focus.current)}"] [data-handle]`)
    focus.current = null
    ;(own ?? bar.current?.querySelector('button'))?.focus({ preventScroll: true })
  })
  // The cards have other heights when it is over. What somebody looked at stays where it is on the screen.
  const look = useRef<{ id: string; y: number } | null>(null)
  const done = () => {
    const top = bar.current!.getBoundingClientRect().bottom
    const first = [...deck.current!.querySelectorAll<HTMLElement>(':scope > [data-id]')].find((el) => el.getBoundingClientRect().bottom > top + 40)
    look.current = first ? { id: first.dataset.id!, y: first.getBoundingClientRect().top } : null
    onDone()
  }
  useLayoutEffect(() => {
    const el = look.current && deck.current!.querySelector(`[data-id="${CSS.escape(look.current.id)}"]`)
    if (!arranging && el) el.closest('main')!.scrollTop += el.getBoundingClientRect().top - look.current!.y
  }, [arranging])
  useEffect(() => {
    if (!arranging) return
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'z' || !(e.metaKey || e.ctrlKey) || e.shiftKey || openDialogs.size) return
      e.preventDefault()
      undo()
    }
    addEventListener('keydown', onKey)
    bar.current?.scrollIntoView({ block: 'start', behavior: scrolling() })
    return () => removeEventListener('keydown', onKey)
  }, [arranging])

  // ---- the menu of each one
  const remove = (w: Shown) => {
    const i = list.indexOf(w)
    focus.current = (list[i + 1] ?? list[i - 1])?.id ?? ''
    change(list.filter((x) => x !== w), `${nameOf(d, w)} removed`, true)
  }
  const shift = (w: Shown, to: number) => {
    focus.current = show.current = w.id
    put(w.id, to, true)
  }
  const resize = (w: Shown, size: Size) => {
    focus.current = show.current = w.id
    if (size !== w.size) change(list.map((x) => (x === w ? { ...x, size } : x)), `${nameOf(d, w)}: ${SIZES[size].toLowerCase()}`)
  }
  const openSettings = useCallback((id: string) => setSettings(id), [])
  const menu = (w: Shown, i: number) => {
    const end = list.length - 1
    return [
      { name: 'Move', items: [
        { label: 'To the start', icon: ArrowUpToLine, off: i === 0, run: () => shift(w, 0) },
        { label: 'One place back', icon: ArrowLeft, off: i === 0, run: () => shift(w, i - 1) },
        { label: 'One place on', icon: ArrowRight, off: i === end, run: () => shift(w, i + 1) },
        { label: 'To the end', icon: ArrowDownToLine, off: i === end, run: () => shift(w, end) },
      ] },
      ...(sizesOf(w.type).length > 1 ? [{ name: 'Size', items: sizesOf(w.type).map((s) => ({ label: SIZES[s], on: s === w.size, run: () => resize(w, s) })) }] : []),
      { items: [...(hasSettings(w) ? [{ label: 'Settings', icon: SlidersHorizontal, run: () => setSettings(w.id) }] : []), { label: 'Remove', icon: Trash2, bad: true, run: () => remove(w) }] },
    ]
  }
  const asked = list.find((w) => w.id === settings)
  const closeSettings = () => {
    if (arranging) focus.current = settings
    setSettings(null)
  }
  const add = ({ text, ...x }: Shown) => {
    const w = { ...x, id: newId() }
    setGallery(null)
    focus.current = show.current = w.id
    // First, where it is in view. From there it can be dragged.
    change([w, ...list], `${nameOf(d, w)} added`)
    if (w.type === 'note' || (w.type === 'budget' && !d.settings.budgets?.length)) setSettings(w.id)
  }
  return (
    <section aria-label="Your widgets" className="hall" data-arranging={arranging || undefined}>
      {arranging && (
        <div ref={bar} role="toolbar" aria-label="Arrange the dashboard" className="sticky top-0 z-40 -mx-2 mb-3 flex flex-wrap items-center gap-2 bg-bg/95 px-2 py-2.5">
          <p className="mr-auto text-ink2 max-lg:hidden"><strong className="font-semibold text-ink">Drag a card to its place.</strong> Everything is saved at once, and free places are filled when you are done.</p>
          <Button icon={Plus} onClick={() => setGallery('spending')}>Add widget</Button>
          <Button icon={LayoutTemplate} onClick={() => setGallery('ready')}>Ready-made</Button>
          <Button look="quiet" icon={Undo2} disabled={!past.length} onClick={() => undo()} title={past.length ? past.at(-1)!.what : undefined}><span className="max-sm:sr-only">Undo</span></Button>
          <Button look="primary" onClick={done}>Done</Button>
        </div>
      )}
      <p role="status" className="sr-only">{said}</p>
      <p id="how-to-move" hidden>{KEYS}</p>
      {!list.length && <Empty title="No widgets" bay action={<>{arranging && <Button icon={Plus} onClick={() => setGallery('spending')}>Add a widget</Button>}<Button onClick={() => change('usual', 'The usual widgets are back', true)}>Bring back the usual ones</Button></>}>This is the place for what you want to see every day.</Empty>}
      <div ref={deck} className="deck">
        {list.map((w, i) => {
          const name = nameOf(d, w)
          const mine = going?.id === w.id ? going.by : undefined
          // The one under the pointer stays where it was and is only drawn elsewhere. The others make room.
          return (
            <div key={w.id} data-id={w.id} data-held={mine} className="bay" style={mine === 'pointer' ? places[i] : (moved?.get(w.id) ?? places[i])} onPointerDown={arranging ? (e) => grab(e, w.id) : undefined}>
              {arranging && (
                <div className="flex h-11 items-center gap-1 pr-1 pl-0.5">
                  <button type="button" data-handle aria-label={`Move ${name}`} aria-describedby="how-to-move" aria-pressed={mine === 'keys'} onBlur={() => mine === 'keys' && put(w.id, going!.to, true)} onKeyDown={(e) => keys(e, w)}
                    onClick={(e) => { if (e.detail === 0) press(w); else if (!dragged.current) e.currentTarget.parentElement!.querySelector<HTMLElement>('[aria-haspopup]')?.click() }}
                    className="grid size-10 shrink-0 touch-none place-items-center rounded-lg text-ink3 transition-colors hover:bg-ink/6 hover:text-ink"><GripVertical aria-hidden size={18} /></button>
                  <h2 className="min-w-0 flex-1 truncate font-display text-[1.02rem] font-semibold">{name}</h2>
                  <Menu label={`Change ${name}`} icon={Ellipsis} groups={menu(w, i)} />
                </div>
              )}
              <div className="bay-in" inert={arranging}><Inside d={d} w={w} onSetUp={openSettings} /></div>
            </div>
          )
        })}
        {going?.by === 'pointer' && <div aria-hidden className="ghost" style={moved!.get(going.id)} />}
      </div>
      {asked && <SetUp d={d} w={asked} onClose={closeSettings} onSave={(x) => change(list.map((y) => (y === asked ? x : y)), `${nameOf(d, x)} changed`)} />}
      {gallery && <Gallery d={d} now={list} start={gallery} onClose={() => setGallery(null)} onAdd={add} onUse={(name, ready) => (setGallery(null), change(name === 'overview' ? 'usual' : ready, `Dashboard changed to ${LAYOUTS[name].name}`, true))} />}
    </section>
  )
}
