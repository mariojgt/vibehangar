import { Box, FileKey2, Globe, Maximize, Minus, Plus, Server, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent } from 'react'
import { NODE_H, NODE_W, type Graph, type GraphEdge, type GraphNode } from '../../shared/graph.ts'
import { PROVIDER } from '../../shared/providers.ts'
import { AppIcon, brandHex, ProviderIcon } from './icons.tsx'
import { cx, IconButton } from './ui.tsx'

type Point = { x: number; y: number }
interface Props {
  graph: Graph
  height?: string
  /** Part of a larger board: no frame and no zoom buttons. */
  bare?: boolean
  onOpen: (n: GraphNode) => void
  onMove?: (positions: Record<string, Point>) => void
  onConnect?: (from: GraphNode, to: GraphNode) => void
  onDisconnect?: (e: GraphEdge) => void
  appColors?: Map<string, string | undefined>
}

type Side = 'left' | 'right' | 'top' | 'bottom'
interface Wire {
  e: GraphEdge
  s: Point
  t: Point
  d: string
  mid: Point
  brand?: string
}

/** Lays out the cables. Each one gets its own socket, spread along the side of the box it leaves or enters. */
function plug(edges: GraphEdge[], at: Map<string, GraphNode>, W: number, H: number): Wire[] {
  const sockets = new Map<string, { side: Side; node: GraphNode; other: GraphNode; put: (p: Point) => void }[]>()
  const socket = (node: GraphNode, side: Side, other: GraphNode, put: (p: Point) => void) => {
    const k = `${node.id}|${side}`
    sockets.set(k, [...(sockets.get(k) ?? []), { side, node, other, put }])
  }
  const wires = edges.flatMap((e) => {
    const a = at.get(e.from)
    const b = at.get(e.to)
    if (!a || !b) return []
    const service = b.type === 'service' ? b : a.type === 'service' ? a : undefined
    const w = { e, s: { x: 0, y: 0 }, t: { x: 0, y: 0 }, d: '', mid: { x: 0, y: 0 }, brand: service && brandHex(service.provider) }
    // Boxes above each other are joined top to bottom, or the cable would hide behind them.
    const stacked = Math.abs(b.x - a.x) < W * 0.9
    const forward = stacked ? b.y > a.y : b.x > a.x
    socket(a, stacked ? (forward ? 'bottom' : 'top') : forward ? 'right' : 'left', b, (p) => (w.s = p))
    socket(b, stacked ? (forward ? 'top' : 'bottom') : forward ? 'left' : 'right', a, (p) => (w.t = p))
    return [{ w, stacked }]
  })
  for (const list of sockets.values()) {
    const flat = list[0]!.side === 'top' || list[0]!.side === 'bottom'
    list.sort((p, q) => (flat ? p.other.x - q.other.x : p.other.y - q.other.y))
    list.forEach(({ side, node, put }, i) => {
      const f = (i + 1) / (list.length + 1)
      put(flat ? { x: node.x + W * f, y: node.y + (side === 'bottom' ? H : 0) } : { x: node.x + (side === 'right' ? W : 0), y: node.y + H * f })
    })
  }
  return wires.map(({ w, stacked }) => {
    const { s, t } = w
    w.mid = { x: (s.x + t.x) / 2, y: (s.y + t.y) / 2 }
    if (stacked) w.d = `M${s.x} ${s.y}C${s.x} ${w.mid.y} ${t.x} ${w.mid.y} ${t.x} ${t.y}`
    else {
      const bend = Math.max(44, Math.abs(t.x - s.x) * 0.5) * (t.x > s.x ? 1 : -1)
      w.d = `M${s.x} ${s.y}C${s.x + bend} ${s.y} ${t.x - bend} ${t.y} ${t.x} ${t.y}`
    }
    return w
  })
}

const LABEL_H = 40

/** Pan by dragging the background or scrolling sideways, zoom with a pinch or Ctrl/Cmd + scroll. */
export function Canvas({ graph, height = 'h-[560px]', bare, onOpen, onMove, onConnect, onDisconnect, appColors }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const { w: W, h: H } = graph.size ?? { w: NODE_W, h: NODE_H }
  const [view, setView] = useState({ x: 0, y: 0, k: 1 })
  const [moved, setMoved] = useState<Record<string, Point>>({})
  const [hover, setHover] = useState<string | null>(null)
  const [wire, setWire] = useState<{ from: string; to: Point; over: string | null } | null>(null)
  const drag = useRef<{ id: string | null; start: Point; origin: Point; far: boolean } | null>(null)

  const nodes = useMemo(() => graph.nodes.map((n) => ({ ...n, ...moved[n.id] })), [graph, moved])
  const at = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes])
  const wires = useMemo(() => plug(graph.edges, at, W, H), [graph, at, W, H])
  // Saved positions arrive back through `graph`, so the local copy is no longer needed.
  useEffect(() => setMoved({}), [graph])

  const shape = graph.nodes.map((n) => n.id).join()
  const fit = () => {
    const el = box.current
    if (!el || !nodes.length) return
    const x0 = Math.min(...nodes.map((n) => n.x))
    const y0 = Math.min(...nodes.map((n) => n.y)) - (graph.columns ? LABEL_H : 0)
    const w = Math.max(...nodes.map((n) => n.x)) + W - x0
    const h = Math.max(...nodes.map((n) => n.y)) + H - y0
    const pad = el.clientWidth < 600 ? 32 : 64
    const k = Math.max(el.clientWidth < 600 && !bare ? 0.62 : 0.4, Math.min(bare ? 1.15 : 1, (el.clientWidth - pad) / w, (el.clientHeight - 56) / h))
    // When it cannot all fit, start at the top left so the first boxes are readable.
    setView({ k, x: Math.max(pad / 2 - 1, (el.clientWidth - w * k) / 2) - x0 * k, y: Math.max(24, (el.clientHeight - h * k) / 2) - y0 * k })
  }
  useLayoutEffect(fit, [shape, W])
  const refit = useRef(fit)
  refit.current = fit
  useEffect(() => {
    if (!bare) return
    const o = new ResizeObserver(() => refit.current())
    o.observe(box.current!)
    return () => o.disconnect()
  }, [bare])

  const zoom = (factor: number, c?: Point) =>
    setView((v) => {
      const p = c ?? { x: box.current!.clientWidth / 2, y: box.current!.clientHeight / 2 }
      const k = Math.min(1.6, Math.max(0.25, v.k * factor))
      return { k, x: p.x - ((p.x - v.x) / v.k) * k, y: p.y - ((p.y - v.y) / v.k) * k }
    })
  useEffect(() => {
    const el = box.current!
    const wheel = (e: WheelEvent) => {
      const r = el.getBoundingClientRect()
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        zoom(Math.exp(-e.deltaY * 0.01), { x: e.clientX - r.left, y: e.clientY - r.top })
      } else if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        e.preventDefault()
        setView((v) => ({ ...v, x: v.x - e.deltaX }))
      }
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [])

  const toWorld = (e: { clientX: number; clientY: number }): Point => {
    const r = box.current!.getBoundingClientRect()
    return { x: (e.clientX - r.left - view.x) / view.k, y: (e.clientY - r.top - view.y) / view.k }
  }
  const down = (e: RPointerEvent, id: string | null) => {
    if (e.button !== 0) return
    const n = id ? at.get(id)! : null
    drag.current = { id, start: { x: e.clientX, y: e.clientY }, origin: n ? { x: n.x, y: n.y } : { x: view.x, y: view.y }, far: false }
    box.current!.setPointerCapture(e.pointerId)
    e.stopPropagation()
  }
  const move = (e: RPointerEvent) => {
    if (wire) {
      const el = document.elementsFromPoint(e.clientX, e.clientY).find((x) => x instanceof HTMLElement && x.dataset.node) as HTMLElement | undefined
      return setWire({ ...wire, to: toWorld(e), over: el && el.dataset.node !== wire.from ? el.dataset.node! : null })
    }
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.start.x
    const dy = e.clientY - d.start.y
    if (!d.far && Math.hypot(dx, dy) < 4) return
    d.far = true
    if (!d.id) setView((v) => ({ ...v, x: d.origin.x + dx, y: d.origin.y + dy }))
    else if (onMove) setMoved((m) => ({ ...m, [d.id!]: { x: Math.round(d.origin.x + dx / view.k), y: Math.round(d.origin.y + dy / view.k) } }))
  }
  const up = () => {
    if (wire) {
      if (wire.over) onConnect?.(at.get(wire.from)!, at.get(wire.over)!)
      return setWire(null)
    }
    const d = drag.current
    drag.current = null
    if (!d?.id) return
    if (!d.far) onOpen(at.get(d.id)!)
    else if (onMove && moved[d.id]) onMove(Object.fromEntries(nodes.map((n) => [n.id, { x: n.x, y: n.y }])))
  }

  const near = useMemo(() => {
    if (!hover) return null
    const s = new Set([hover])
    for (const e of graph.edges) {
      if (e.from === hover) s.add(e.to)
      if (e.to === hover) s.add(e.from)
    }
    return s
  }, [hover, graph])
  const lit = (w: Wire) => hover === w.e.from || hover === w.e.to
  const color = (w: Wire): CSSProperties => ({ '--b': w.brand ?? '#868c90' }) as CSSProperties
  const from = wire && at.get(wire.from)

  return (
    <div data-theme="dark" className={cx('board relative overflow-hidden', !bare && 'rounded-2xl', height)}>
      <div
        ref={box}
        className={cx('dots absolute inset-0 cursor-grab select-none active:cursor-grabbing', bare ? 'touch-pan-y' : 'touch-none')}
        style={{ backgroundSize: `${22 * view.k}px ${22 * view.k}px`, backgroundPosition: `${view.x}px ${view.y}px` }}
        onPointerDown={(e) => down(e, null)}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={() => ((drag.current = null), setWire(null), setMoved({}))}
      >
        <div className="absolute top-0 left-0 origin-top-left" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
          {!Object.keys(moved).length && graph.columns?.map((c) => <p key={c.label} className="absolute text-[0.95rem] font-medium whitespace-nowrap text-ink3" style={{ left: c.x + 2, top: -LABEL_H + Math.min(...nodes.map((n) => n.y)) }}>{c.label}</p>)}
          <svg className="pointer-events-none absolute top-0 left-0 overflow-visible" width="1" height="1" fill="none" strokeLinecap="round" aria-hidden>
            {wires.map((w, i) => (
              <g key={w.e.id} className="brand transition-opacity duration-150" style={color(w)} opacity={near && !lit(w) ? 0.12 : 1}>
                <path d={w.d} stroke="var(--brand)" strokeWidth={lit(w) ? 3 : 2.25} {...(w.e.dashed ? { className: 'appear', strokeDasharray: '1 7' } : { className: 'cable', pathLength: 1 })} style={{ animationDelay: `${150 + Math.min(i * 22, 500)}ms` }} />
                {lit(w) ? <path d={w.d} stroke="#fff" strokeWidth={3} className="pulse" /> : bare && <path d={w.d} stroke="#fff" strokeOpacity={0.85} strokeWidth={2.25} className="stream" style={{ animationDelay: `${-i * 0.53}s` }} />}
              </g>
            ))}
            {from && <path d={`M${from.x + W} ${from.y + H / 2}L${wire.to.x} ${wire.to.y}`} stroke="var(--c-accent)" strokeWidth={2.5} strokeDasharray="5 6" />}
          </svg>
          {nodes.map((n, i) => (
            <NodeCard
              key={n.id}
              n={n}
              w={W}
              h={H}
              delay={Math.min(i * 22, 400)}
              color={appColors?.get(n.id)}
              dim={!!near && !near.has(n.id)}
              target={wire?.over === n.id}
              draggable={!!onMove}
              onDown={(e) => down(e, n.id)}
              onKey={() => onOpen(n)}
              onHover={(v) => setHover(v ? n.id : null)}
              onWire={onConnect && ((e) => {
                e.stopPropagation()
                box.current!.setPointerCapture(e.pointerId)
                setWire({ from: n.id, to: toWorld(e), over: null })
              })}
            />
          ))}
          <svg className="pointer-events-none absolute top-0 left-0 overflow-visible" width="1" height="1" aria-hidden>
            {wires.map((w) => (
              <g key={w.e.id} className="brand transition-opacity duration-150" style={color(w)} fill="var(--brand)" stroke="var(--c-bg)" strokeWidth={H < NODE_H ? 1.5 : 2.5} opacity={near && !lit(w) ? 0.12 : 1}>
                <circle cx={w.s.x} cy={w.s.y} r={H < NODE_H ? 3.4 : 5} className="appear" /><circle cx={w.t.x} cy={w.t.y} r={H < NODE_H ? 3.4 : 5} className="appear" style={{ animationDelay: '500ms' }} />
              </g>
            ))}
          </svg>
          {wires.map(({ e, mid }) => (e.label || e.custom) && (
            <div key={e.id} className={cx('absolute flex h-6 -translate-x-1/2 -translate-y-1/2 items-center rounded-md bg-bg px-1.5 text-[0.8rem] font-medium whitespace-nowrap text-ink2 transition-opacity', near && hover !== e.from && hover !== e.to && 'opacity-20')} style={{ left: mid.x, top: mid.y }}>
              {e.label}
              {e.custom && onDisconnect && <button type="button" aria-label="Remove connection" title="Remove connection" className="relative grid size-5 place-items-center rounded hover:bg-ink/10 hover:text-danger after:absolute after:-inset-2" onPointerDown={(x) => x.stopPropagation()} onClick={() => onDisconnect(e)}><X size={13} /></button>}
            </div>
          ))}
        </div>
      </div>
      {!bare && (
        <div className="absolute bottom-3 left-3 flex rounded-[10px] bg-surface p-0.5 shadow-card">
          <IconButton icon={Minus} label="Zoom out" onClick={() => zoom(0.8)} />
          <IconButton icon={Plus} label="Zoom in" onClick={() => zoom(1.25)} />
          <IconButton icon={Maximize} label="Fit everything" size={15} onClick={fit} />
        </div>
      )}
    </div>
  )
}

function NodeIcon({ n, color, size: ICON }: { n: GraphNode; color?: string; size: number }) {
  if (n.type === 'app') return <AppIcon app={{ id: n.recordId, name: n.title, color }} size={ICON} />
  if (n.type === 'service' || n.type === 'repo') return <ProviderIcon id={n.provider} size={ICON} />
  if (n.type === 'environment' && n.provider && PROVIDER.has(n.provider)) return <ProviderIcon id={n.provider} size={ICON} />
  const Icon = n.type === 'domain' ? Globe : n.type === 'environment' ? Server : n.type === 'files' ? FileKey2 : Box
  return <span className="grid shrink-0 place-items-center rounded-[11px] bg-soft text-accent-ink" style={{ width: ICON, height: ICON }}><Icon size={ICON / 2} /></span>
}

const TYPE: Record<GraphNode['type'], string> = { app: 'App', domain: 'Domain', repo: 'Repository', environment: 'Environment', service: 'Service', files: 'Files' }

function NodeCard({ n, w, h, delay, color, dim, target, draggable, onDown, onKey, onHover, onWire }: {
  n: GraphNode; w: number; h: number; delay: number; color?: string; dim: boolean; target: boolean; draggable: boolean; onDown: (e: RPointerEvent) => void; onKey: () => void; onHover: (v: boolean) => void; onWire?: (e: RPointerEvent) => void
}) {
  const small = h < NODE_H
  return (
    <div
      role="button"
      tabIndex={0}
      data-node={n.id}
      className={cx('appear group absolute flex items-center bg-surface pr-3 transition-[opacity,box-shadow] duration-150', small ? 'gap-2.5 rounded-xl pl-2' : 'gap-3 rounded-[14px] pl-3.5', target ? 'shadow-[0_0_0_2px_var(--c-accent-ink)]' : 'shadow-[0_0_0_1px_rgb(255_255_255/0.08),0_10px_24px_-10px_rgb(0_0_0/0.7)] hover:shadow-[0_0_0_1px_rgb(255_255_255/0.24),0_14px_30px_-10px_rgb(0_0_0/0.9)]', dim && 'opacity-25', draggable && 'active:cursor-grabbing')}
      style={{ left: n.x, top: n.y, width: w, height: h, animationDelay: `${delay}ms` }}
      onPointerDown={onDown}
      onPointerEnter={() => onHover(true)}
      onPointerLeave={() => onHover(false)}
      onFocus={() => onHover(true)}
      onBlur={() => onHover(false)}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onKey())}
    >
      <NodeIcon n={n} color={color} size={small ? 30 : 42} />
      <div className="min-w-0 flex-1">
        <span className="sr-only">{TYPE[n.type]}:</span>
        <p className="truncate text-[1.03rem] leading-tight font-semibold" title={n.title}>{n.title}</p>
        {!small && <p className="truncate text-[0.87rem] leading-snug text-ink2" title={n.subtitle}>{n.subtitle}</p>}
        {!small && n.badges.length > 0 && <p className="truncate text-[0.84rem] leading-snug text-ink3 tabular-nums">{n.badges.join(' · ')}</p>}
      </div>
      {onWire && n.type !== 'files' && (
        <span
          aria-hidden
          title="Drag to another box to connect them"
          onPointerDown={onWire}
          className="absolute top-1/2 -right-2.5 z-10 grid size-5 -translate-y-1/2 cursor-crosshair place-items-center rounded-full bg-accent text-on-accent opacity-0 transition-opacity group-hover:opacity-100 group-focus:opacity-100 after:absolute after:-inset-2.5"
        >
          <Plus size={13} strokeWidth={3} />
        </span>
      )}
    </div>
  )
}
