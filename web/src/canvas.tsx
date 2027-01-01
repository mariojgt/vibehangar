import { Box, FileKey2, Globe, Maximize, Minus, Plus, Server, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from 'react'
import { NODE_H, NODE_W, type Graph, type GraphEdge, type GraphNode } from '../../shared/graph.ts'
import { PROVIDER } from '../../shared/providers.ts'
import { AppIcon, ProviderIcon } from './icons.tsx'
import { cx, IconButton } from './ui.tsx'

type Point = { x: number; y: number }
interface Props {
  graph: Graph
  height?: string
  onOpen: (n: GraphNode) => void
  onMove?: (positions: Record<string, Point>) => void
  onConnect?: (from: GraphNode, to: GraphNode) => void
  onDisconnect?: (e: GraphEdge) => void
  appColors?: Map<string, string | undefined>
  children?: ReactNode
}

function edgePath(a: Point, b: Point): { d: string; mid: Point } {
  // Boxes above each other are joined top to bottom, or the line would hide behind them.
  if (Math.abs(b.x - a.x) < NODE_W * 0.9) {
    const down = b.y > a.y
    const s = { x: a.x + NODE_W / 2, y: a.y + (down ? NODE_H : 0) }
    const t = { x: b.x + NODE_W / 2, y: b.y + (down ? 0 : NODE_H) }
    const my = (s.y + t.y) / 2
    return { d: `M${s.x} ${s.y}C${s.x} ${my} ${t.x} ${my} ${t.x} ${t.y}`, mid: { x: (s.x + t.x) / 2, y: my } }
  }
  const back = b.x < a.x
  const s = { x: back ? a.x : a.x + NODE_W, y: a.y + NODE_H / 2 }
  const t = { x: back ? b.x + NODE_W : b.x, y: b.y + NODE_H / 2 }
  const bend = Math.max(44, Math.abs(t.x - s.x) * 0.45) * (back ? -1 : 1)
  return { d: `M${s.x} ${s.y}C${s.x + bend} ${s.y} ${t.x - bend} ${t.y} ${t.x} ${t.y}`, mid: { x: (s.x + t.x) / 2, y: (s.y + t.y) / 2 } }
}

/** Pan by dragging the background or scrolling, zoom with a pinch or Ctrl/Cmd + scroll. */
export function Canvas({ graph, height = 'h-[560px]', onOpen, onMove, onConnect, onDisconnect, appColors, children }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const [view, setView] = useState({ x: 0, y: 0, k: 1 })
  const [moved, setMoved] = useState<Record<string, Point>>({})
  const [hover, setHover] = useState<string | null>(null)
  const [wire, setWire] = useState<{ from: string; to: Point; over: string | null } | null>(null)
  const drag = useRef<{ id: string | null; start: Point; origin: Point; far: boolean } | null>(null)

  const nodes = useMemo(() => graph.nodes.map((n) => ({ ...n, ...moved[n.id] })), [graph, moved])
  const at = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes])
  // Saved positions arrive back through `graph`, so the local copy is no longer needed.
  useEffect(() => setMoved({}), [graph])

  const shape = graph.nodes.map((n) => n.id).join()
  const fit = () => {
    const el = box.current
    if (!el || !nodes.length) return
    const x0 = Math.min(...nodes.map((n) => n.x))
    const y0 = Math.min(...nodes.map((n) => n.y))
    const w = Math.max(...nodes.map((n) => n.x)) + NODE_W - x0
    const h = Math.max(...nodes.map((n) => n.y)) + NODE_H - y0
    const k = Math.max(el.clientWidth < 600 ? 0.62 : 0.4, Math.min(1, (el.clientWidth - 72) / w, (el.clientHeight - 72) / h))
    // When it cannot all fit, start at the top left so the first boxes are readable.
    setView({ k, x: Math.max(20, (el.clientWidth - w * k) / 2) - x0 * k, y: Math.max(36, (el.clientHeight - h * k) / 2) - y0 * k })
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(fit, [shape])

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

  return (
    <div className={cx('relative overflow-hidden rounded-2xl shadow-card', height)}>
      <div
        ref={box}
        className="canvas-grid absolute inset-0 cursor-grab touch-none select-none active:cursor-grabbing"
        style={{ backgroundSize: `${22 * view.k}px ${22 * view.k}px`, backgroundPosition: `${view.x}px ${view.y}px` }}
        onPointerDown={(e) => down(e, null)}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={() => ((drag.current = null), setWire(null), setMoved({}))}
      >
        <div className="absolute top-0 left-0 origin-top-left" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
          <svg className="pointer-events-none absolute top-0 left-0 overflow-visible" width="1" height="1" aria-hidden>
            {graph.edges.map((e) => {
              const a = at.get(e.from)
              const b = at.get(e.to)
              if (!a || !b) return null
              const active = hover === e.from || hover === e.to
              return <path key={e.id} d={edgePath(a, b).d} fill="none" stroke={active ? 'var(--c-accent)' : 'var(--c-ink3)'} strokeWidth={active ? 2.25 : 1.5} strokeDasharray={e.dashed ? '2 5' : undefined} strokeLinecap="round" opacity={near && !active ? 0.18 : active ? 1 : 0.6} className="transition-[opacity,stroke] duration-150" />
            })}
            {wire && at.get(wire.from) && <path d={`M${at.get(wire.from)!.x + NODE_W} ${at.get(wire.from)!.y + NODE_H / 2}L${wire.to.x} ${wire.to.y}`} stroke="var(--c-accent)" strokeWidth={2} strokeDasharray="5 5" fill="none" />}
          </svg>
          {graph.edges.map((e) => {
            const a = at.get(e.from)
            const b = at.get(e.to)
            if (!a || !b || (!e.label && !e.custom)) return null
            const { mid } = edgePath(a, b)
            return (
              <div key={e.id} className={cx('absolute flex h-6 -translate-x-1/2 -translate-y-1/2 items-center rounded-md bg-sunken px-1.5 text-[0.78rem] font-medium whitespace-nowrap text-ink2 transition-opacity', near && hover !== e.from && hover !== e.to && 'opacity-20')} style={{ left: mid.x, top: mid.y }}>
                {e.label}
                {e.custom && onDisconnect && <button type="button" aria-label="Remove connection" title="Remove connection" className="relative grid size-5 place-items-center rounded hover:bg-ink/10 hover:text-danger after:absolute after:-inset-2" onPointerDown={(x) => x.stopPropagation()} onClick={() => onDisconnect(e)}><X size={13} /></button>}
              </div>
            )
          })}
          {nodes.map((n) => (
            <NodeCard
              key={n.id}
              n={n}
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
        </div>
      </div>
      <div className="absolute bottom-3 left-3 flex rounded-[10px] bg-surface p-0.5 shadow-card">
        <IconButton icon={Minus} label="Zoom out" onClick={() => zoom(0.8)} />
        <IconButton icon={Plus} label="Zoom in" onClick={() => zoom(1.25)} />
        <IconButton icon={Maximize} label="Fit everything" size={15} onClick={fit} />
      </div>
      {children}
    </div>
  )
}

function NodeIcon({ n, color }: { n: GraphNode; color?: string }) {
  if (n.type === 'app') return <AppIcon app={{ name: n.title, color }} size={34} />
  if (n.type === 'service' || n.type === 'repo') return <ProviderIcon id={n.provider} size={34} />
  if (n.type === 'environment' && n.provider && PROVIDER.has(n.provider)) return <ProviderIcon id={n.provider} size={34} />
  const Icon = n.type === 'domain' ? Globe : n.type === 'environment' ? Server : n.type === 'files' ? FileKey2 : Box
  return <span className="grid size-[34px] shrink-0 place-items-center rounded-[9px] bg-soft text-accent"><Icon size={18} /></span>
}

const TYPE: Record<GraphNode['type'], string> = { app: 'App', domain: 'Domain', repo: 'Repository', environment: 'Environment', service: 'Service', files: 'Files' }

function NodeCard({ n, color, dim, target, draggable, onDown, onKey, onHover, onWire }: {
  n: GraphNode; color?: string; dim: boolean; target: boolean; draggable: boolean; onDown: (e: RPointerEvent) => void; onKey: () => void; onHover: (v: boolean) => void; onWire?: (e: RPointerEvent) => void
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      data-node={n.id}
      aria-label={`${TYPE[n.type]}: ${n.title}. ${[n.subtitle, ...n.badges].join(', ')}`}
      className={cx('group absolute flex flex-col justify-center rounded-xl bg-surface px-3 transition-[opacity,box-shadow] duration-150', target ? 'shadow-[0_0_0_2px_var(--c-accent)]' : 'shadow-card hover:shadow-card-hover', dim && 'opacity-30', draggable && 'active:cursor-grabbing')}
      style={{ left: n.x, top: n.y, width: NODE_W, height: NODE_H }}
      onPointerDown={onDown}
      onPointerEnter={() => onHover(true)}
      onPointerLeave={() => onHover(false)}
      onFocus={() => onHover(true)}
      onBlur={() => onHover(false)}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onKey())}
    >
      <div className="flex items-center gap-2.5">
        <NodeIcon n={n} color={color} />
        <div className="min-w-0 flex-1">
          <p className="truncate leading-tight font-semibold" title={n.title}>{n.title}</p>
          <p className="truncate text-[0.84rem] leading-snug text-ink2" title={n.subtitle}>{n.subtitle}</p>
          {n.badges.length > 0 && <p className="truncate text-[0.8rem] leading-snug text-ink3 tabular-nums">{n.badges.join(' · ')}</p>}
        </div>
      </div>
      {onWire && n.type !== 'files' && (
        <span
          title="Drag to another box to connect them"
          onPointerDown={onWire}
          className="absolute top-1/2 -right-2 grid size-4 -translate-y-1/2 cursor-crosshair place-items-center rounded-full bg-surface opacity-0 shadow-card transition-opacity group-hover:opacity-100 group-focus:opacity-100 after:absolute after:-inset-2.5"
        >
          <span className="size-1.5 rounded-full bg-accent" />
        </span>
      )}
    </div>
  )
}
