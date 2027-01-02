import { Globe } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { Data } from '../../shared/model.ts'
import { money, moneyFlow } from '../../shared/report.ts'
import { appColor, AppIcon, brandHex, brandVar, ProviderIcon } from './icons.tsx'
import { go } from './store.ts'
import { cx } from './ui.tsx'

const SLOT = 40
const GAP = 6
const SCALE = 250

interface Node { id: string; name: string; value: number; y: number; h: number; mid: number }
/** Each name gets a readable slot, and the bar inside it is as tall as its share of the money. */
function stack<T extends { id: string; name: string; value: number }>(list: T[], total: number): { nodes: (T & Node)[]; height: number } {
  let y = 0
  const nodes = list.map((x) => {
    const h = Math.max(2, (x.value / total) * SCALE)
    const slot = Math.max(SLOT, h)
    const n = { ...x, h, y: y + (slot - h) / 2, mid: y + slot / 2 }
    y += slot + GAP
    return n
  })
  return { nodes, height: y - GAP }
}

/** Money from each payee to each app. Widths are to scale. */
export function MoneyFlowChart({ d }: { d: Data }) {
  const [under, setOver] = useState<{ from?: string; to?: string } | null>(null)
  const { left, right, ribbons, height, total } = useMemo(() => {
    const f = moneyFlow(d, 9, 9)
    const l = stack(f.from, f.total)
    const r = stack(f.to, f.total)
    const height = Math.max(l.height, r.height)
    for (const side of [l, r]) for (const n of side.nodes) ((n.y += (height - side.height) / 2), (n.mid += (height - side.height) / 2))
    const at = new Map([...l.nodes, ...r.nodes].map((n) => [n.id, { ...n, next: n.y }]))
    const order = new Map([...l.nodes, ...r.nodes].map((n, i) => [n.id, i]))
    const size = (v: number) => (v / f.total) * SCALE
    const list = f.links.map((x) => ({ ...x, h: size(x.value), y0: 0, y1: 0 }))
    for (const x of [...list].sort((a, b) => order.get(a.to)! - order.get(b.to)!)) ((x.y0 = at.get(x.from)!.next), (at.get(x.from)!.next += x.h))
    for (const x of [...list].sort((a, b) => order.get(a.from)! - order.get(b.from)!)) ((x.y1 = at.get(x.to)!.next), (at.get(x.to)!.next += x.h))
    return { left: l.nodes, right: r.nodes, ribbons: list, height, total: f.total }
  }, [d])
  // What the pointer is on can go away while it is there, when another device changes it.
  const has = (id?: string) => !id || left.some((n) => n.id === id) || right.some((n) => n.id === id)
  const over = under && has(under.from) && has(under.to) ? under : null
  const cur = d.settings.currency
  // Ribbons wear the color of the app, because every app has one and many brands are black.
  const tint = (id: string) => {
    const app = d.apps.find((a) => a.id === id)
    return app ? appColor(app) : '#868c90'
  }
  const show = (n: number) => money(Math.round(n * 100) / 100, cur)
  const on = (x: { from: string; to: string }) => !over || ((!over.from || over.from === x.from) && (!over.to || over.to === x.to))
  const name = (id: string) => [...left, ...right].find((n) => n.id === id)!.name
  const picked = over && ribbons.filter(on)
  const line = !over ? `${show(total)} each month` : over.from && over.to ? `${name(over.from)} for ${name(over.to)}: ${show(picked!.reduce((n, x) => n + x.value, 0))}` : over.from ? `${name(over.from)}: ${show(left.find((n) => n.id === over.from)!.value)} across ${picked!.length} ${picked!.length === 1 ? 'app' : 'apps'}` : `${name(over.to!)}: ${show(right.find((n) => n.id === over.to)!.value)} from ${picked!.length} ${picked!.length === 1 ? 'payee' : 'payees'}`
  const hit = (v: typeof over) => ({ onPointerEnter: () => setOver(v), onFocus: () => setOver(v), onPointerLeave: () => setOver(null), onBlur: () => setOver(null) })
  const label = 'absolute flex h-10 max-w-full -translate-y-1/2 items-center gap-2.5 rounded-lg text-left transition-opacity'
  return (
    <section data-theme="dark" aria-label="Where the money goes" className="board flex min-w-0 flex-col rounded-2xl">
      <header className="flex min-h-13 flex-wrap items-baseline justify-between gap-x-4 px-5 pt-4"><h2 className="font-display text-[1.15rem] font-semibold tracking-[-0.005em]">Where the money goes</h2><p className="text-[0.95rem] text-ink2 tabular-nums">{line}</p></header>
      <div className="flex flex-1 items-center px-5 pt-3 pb-5">
        <div className="relative grid w-full grid-cols-[minmax(0,7.4rem)_1fr_minmax(0,7rem)] sm:grid-cols-[minmax(0,11rem)_1fr_minmax(0,10rem)]" style={{ height }}>
          <div className="relative">{left.map((n) => (
            <button key={n.id} type="button" {...hit({ from: n.id })} onClick={() => (n.provider ? go(`services/${n.id}`) : go(n.id === 'domains' ? 'domains' : 'services'))} className={cx(label, 'left-0 pr-2', over && !ribbons.some((x) => x.from === n.id && on(x)) && 'opacity-35')} style={{ top: n.mid }}>
              <span className="max-sm:hidden">{n.id === 'domains' ? <span className="grid size-7 place-items-center rounded-lg bg-soft text-accent-ink"><Globe size={16} /></span> : <ProviderIcon id={n.provider} size={28} />}</span>
              <span className="min-w-0"><span className="block truncate leading-tight font-medium">{n.name}</span><span className="block text-[0.87rem] leading-tight text-ink2 tabular-nums">{show(n.value)}</span></span>
            </button>
          ))}</div>
          <svg aria-hidden data-flow className="w-full" style={{ height }} viewBox={`0 0 100 ${height}`} preserveAspectRatio="none">
            {ribbons.map((x, i) => {
              const mid = `M1 ${x.y0 + x.h / 2}C50 ${x.y0 + x.h / 2} 50 ${x.y1 + x.h / 2} 99 ${x.y1 + x.h / 2}`
              return (
                <g key={`${x.from}>${x.to}`} className="brand appear" style={{ ...brandVar(tint(x.to)), animationDelay: `${i * 30}ms` }}>
                  <path {...hit({ from: x.from, to: x.to })} d={`M1 ${x.y0}C50 ${x.y0} 50 ${x.y1} 99 ${x.y1}V${x.y1 + x.h}C50 ${x.y1 + x.h} 50 ${x.y0 + x.h} 1 ${x.y0 + x.h}Z`} fill="var(--brand)" className="transition-opacity" opacity={on(x) ? (over ? 0.8 : 0.5) : 0.1} />
                  {on(x) && <path d={mid} fill="none" stroke="#fff" strokeOpacity={0.75} strokeWidth={Math.min(3, Math.max(1.5, x.h / 4))} strokeLinecap="round" vectorEffect="non-scaling-stroke" className="stream pointer-events-none" style={{ animationDelay: `${-i * 0.37}s` }} />}
                </g>
              )
            })}
            {left.map((n) => <rect key={n.id} x={0} y={n.y} width={1.4} height={n.h} className="brand" style={brandVar(brandHex(n.provider))} fill="var(--brand)" />)}
            {right.map((n) => <rect key={n.id} x={98.6} y={n.y} width={1.4} height={n.h} className="brand" style={brandVar(tint(n.id))} fill="var(--brand)" />)}
          </svg>
          <div className="relative">{right.map((n) => {
            const app = d.apps.find((a) => a.id === n.id)
            return (
              <button key={n.id} type="button" {...hit({ to: n.id })} onClick={() => go(app ? `apps/${app.slug}/services` : n.id === 'others' ? 'apps' : 'services')} className={cx(label, 'left-0 w-full pl-3', over && !ribbons.some((x) => x.to === n.id && on(x)) && 'opacity-35')} style={{ top: n.mid }}>
                <span className="max-sm:hidden">{app ? <AppIcon app={app} size={28} /> : <span className="block size-7 rounded-lg border border-dashed border-ink3" />}</span>
                <span className="min-w-0"><span className="block truncate leading-tight font-medium">{n.name}</span><span className="block text-[0.87rem] leading-tight text-ink2 tabular-nums">{show(n.value)}</span></span>
              </button>
            )
          })}</div>
        </div>
      </div>
    </section>
  )
}
