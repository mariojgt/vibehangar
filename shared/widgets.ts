import { AI_COSTS, NO_RELEASES } from './connectors.ts'
import { allVisits, liveRows, uncounted } from './live.ts'
import type { Data, Widget } from './model.ts'

/** What can be on the dashboard, how it is put in order, and the ready-made ones. How each one looks is in web/src/widgets. */

export const SIZES = { small: 'Small', wide: 'Wide', large: 'Full width' } as const
export type Size = keyof typeof SIZES
export const SPAN: Record<Size, number> = { small: 1, wide: 2, large: 3 }
export const TOPICS = { spending: 'Spending', income: 'Income', projects: 'Projects', releases: 'Releases', security: 'Security', days: 'Days and notes' } as const
export type Topic = keyof typeof TOPICS

interface Kind {
  topic: Topic
  name: string
  text: string
  /** The sizes it can have, and how many rows high it is in each. A row grows with what is in it, so this is only for what stands side by side. */
  sizes: Partial<Record<Size, number>>
  /** Whether it can show one app alone, or only that. */
  app?: 'can' | 'must'
  by?: true
}
const kinds = <T extends Record<string, Kind>>(x: T): { [K in keyof T]: Kind } => x
export const WIDGETS = kinds({
  money: { topic: 'spending', name: 'Money', text: 'What comes in, what goes out and what it is for.', sizes: { wide: 2, large: 1 } },
  total: { topic: 'spending', name: 'Costs each month', text: 'One number, and how it is billed.', sizes: { small: 1 }, app: 'can' },
  costs: { topic: 'spending', name: 'Costs in parts', text: 'The biggest ones first, by service, app, type or login.', sizes: { small: 2, wide: 2 }, app: 'can', by: true },
  budget: { topic: 'spending', name: 'Budget', text: 'Set a limit, and see when you are close to it or over it.', sizes: { small: 1, wide: 1 } },
  payments: { topic: 'spending', name: 'Next payments', text: 'What will be charged next, and when.', sizes: { small: 2, wide: 2 }, app: 'can' },
  year: { topic: 'spending', name: 'The next 12 months', text: 'What each month will cost, with yearly renewals.', sizes: { wide: 2, large: 1 } },
  ai: { topic: 'spending', name: 'What AI costs', text: 'Each month and by model, as OpenAI, Anthropic and others charged it.', sizes: { small: 2, wide: 2, large: 1 } },
  prices: { topic: 'spending', name: 'Price changes', text: 'Accounts that charged more or less than the month before.', sizes: { small: 1, wide: 1 } },
  save: { topic: 'spending', name: 'Where you may save', text: 'What nothing uses, or only apps that rest.', sizes: { small: 2, wide: 2 } },
  flow: { topic: 'spending', name: 'Where the money goes', text: 'Every payment as a cable, from the service to the app.', sizes: { large: 1 } },
  profit: { topic: 'income', name: 'In, out and left', text: 'Three numbers each month, for everything or for one app.', sizes: { small: 1, wide: 1 }, app: 'can' },
  earns: { topic: 'income', name: 'What each app leaves', text: 'In and out side by side, app by app.', sizes: { wide: 2, large: 1 } },
  months: { topic: 'income', name: 'What came in', text: 'Month by month, and what was left after fees.', sizes: { small: 2, wide: 2 } },
  late: { topic: 'income', name: 'Customers', text: 'Who pays, who is late and who is leaving.', sizes: { small: 1, wide: 1 }, app: 'can' },
  inventory: { topic: 'projects', name: 'What you have', text: 'Apps, keys, services, domains and AI tools, counted.', sizes: { large: 1 } },
  projects: { topic: 'projects', name: 'Projects', text: 'Every app with its state, its costs and its last work.', sizes: { wide: 2, large: 1 } },
  project: { topic: 'projects', name: 'One project', text: 'The state of one app at a glance.', sizes: { small: 1, wide: 1 }, app: 'must' },
  tasks: { topic: 'projects', name: 'Open tasks', text: 'The most important ones first.', sizes: { small: 1, wide: 1 }, app: 'can' },
  checklist: { topic: 'projects', name: 'What is written down', text: 'Code, address, domain, keys and prices of each app.', sizes: { wide: 2, large: 1 } },
  map: { topic: 'projects', name: 'How it is connected', text: 'The busiest services and the apps that use them.', sizes: { large: 1 } },
  lanes: { topic: 'releases', name: 'The last two weeks', text: 'Every release, build and error on a line for each app.', sizes: { large: 1 } },
  wall: { topic: 'releases', name: 'State of releases', text: 'A card for each app that is connected.', sizes: { large: 1 } },
  latest: { topic: 'releases', name: 'Latest releases', text: 'What went live, and what failed.', sizes: { small: 2, wide: 2 }, app: 'can' },
  errors: { topic: 'releases', name: 'Open errors', text: 'How many there are, and in which app.', sizes: { small: 1, wide: 1 }, app: 'can' },
  visitors: { topic: 'releases', name: 'Visitors', text: 'How many people came, and from where.', sizes: { small: 1, wide: 2, large: 1 }, app: 'can' },
  alerts: { topic: 'security', name: 'Security', text: 'Leaked keys, vulnerable packages and what else is open.', sizes: { small: 2, wide: 2 }, app: 'can' },
  ends: { topic: 'security', name: 'What runs out', text: 'Domains, keys and files with a last day.', sizes: { small: 2, wide: 2 }, app: 'can' },
  old: { topic: 'security', name: 'Keys to replace', text: 'Old ones, and those that several apps share.', sizes: { small: 1, wide: 1 } },
  tools: { topic: 'security', name: 'What AI tools did', text: 'Changes they made and keys they read, in 30 days.', sizes: { small: 1, wide: 1 } },
  changed: { topic: 'days', name: 'What changed', text: 'The latest changes, releases and keys that were read.', sizes: { small: 2, wide: 2 } },
  activity: { topic: 'days', name: 'Activity', text: 'Half a year at a glance, one square for each day.', sizes: { small: 2, wide: 2 } },
  calendar: { topic: 'days', name: 'Calendar', text: 'Payments, renewals, tasks and last days in one month.', sizes: { wide: 3, large: 1 } },
  ahead: { topic: 'days', name: 'Coming up', text: 'The next dates, also those of later months.', sizes: { small: 2, wide: 2 }, app: 'can' },
  note: { topic: 'days', name: 'Note', text: 'A few words for yourself, encrypted like everything else.', sizes: { small: 1, wide: 1 } },
})
export type Type = keyof typeof WIDGETS
const isType = (t: string): t is Type => Object.hasOwn(WIDGETS, t)
/** A widget that this version can show, in a size that it has. */
export interface Shown extends Widget { type: Type; size: Size }

export const sizesOf = (t: Type): Size[] => (Object.keys(SIZES) as Size[]).filter((s) => WIDGETS[t].sizes[s])
const sized = (t: Type, size: string): Size => (sizesOf(t).includes(size as Size) ? (size as Size) : sizesOf(t)[0]!)
/** More than anybody needs. Something that can write to the vault must not be able to make the page hang. */
export const MOST = 60

/** What is saved, without what this version does not know: a newer one may have saved it, and keeps it. */
export function shown(list: Widget[]): Shown[] {
  const ids = new Set<string>()
  return list.filter((w) => isType(w.type)).slice(0, MOST).map((w, i) => {
    const id = ids.has(w.id) ? `${w.id}-${i}` : w.id
    ids.add(id)
    return { ...w, id, type: w.type as Type, size: sized(w.type as Type, w.size) }
  })
}
/** What somebody saved, or the usual ones when nothing of it can be shown. An empty one stays empty. */
export function dashboardOf(d: Data, saved: Widget[] | undefined): Shown[] {
  const list = shown(saved ?? [])
  return list.length || saved?.length === 0 ? list : layout('overview', d)
}
/** What to save, together with what was saved before and is not shown here. */
export const toSave = (saved: Widget[] | undefined, list: Widget[]): Widget[] => [...list, ...(saved ?? []).filter((w) => !isType(w.type))]

// ------------------------------------------------------------------ where each one is

export interface Place { /** All of them start at 1. */ col: number; row: number; w: number; h: number }
type Box = Pick<Shown, 'type' | 'size'>
/**
 * Puts them into rows, in their order, so that the eye, the keyboard and a screen reader follow the same way. What is
 * left free beside or below one is filled by it, as far as it can be that wide (`fill`).
 */
export function arrange(list: Box[], cols: number, fill = true): Place[] {
  const taken: boolean[][] = []
  const free = (row: number, col: number, w: number, h: number) => {
    for (let r = row; r < row + h; r++) for (let c = col; c < col + w; c++) if (c >= cols || c < 0 || taken[r]?.[c]) return false
    return true
  }
  const take = (p: Place) => { for (let r = p.row - 1; r < p.row - 1 + p.h; r++) for (let c = p.col - 1; c < p.col - 1 + p.w; c++) (taken[r] ??= [])[c] = true }
  let from = 0
  const out = list.map(({ type, size }): Place => {
    const w = Math.min(cols, SPAN[size])
    // Nothing stands beside one that fills the row, so there is nothing to be as high as.
    const h = w === cols ? 1 : WIDGETS[type].sizes[size]!
    for (let row = from; ; row++) for (let col = 0; col + w <= cols; col++) if (free(row, col, w, h)) {
      const p = { col: col + 1, row: row + 1, w, h }
      take(p)
      from = row
      return p
    }
  })
  if (!fill) return out
  const rows = Math.max(0, ...out.map((p) => p.row - 1 + p.h))
  const most = (i: number) => Math.min(cols, Math.max(...sizesOf(list[i]!.type).map((s) => SPAN[s])))
  const grow = (i: number, by: (p: Place) => { at: [number, number, number, number]; next: Partial<Place> }, ok: (p: Place) => boolean) => {
    for (const p = out[i]!; ok(p); ) {
      const { at, next } = by(p)
      if (!free(...at)) return
      Object.assign(p, next)
      take(p)
    }
  }
  out.forEach((_, i) => grow(i, (p) => ({ at: [p.row - 1, p.col - 1 + p.w, 1, p.h], next: { w: p.w + 1 } }), (p) => p.w < most(i)))
  out.forEach((_, i) => grow(i, (p) => ({ at: [p.row - 1 + p.h, p.col - 1, p.w, 1], next: { h: p.h + 1 } }), (p) => p.row - 1 + p.h < rows))
  // One that fills the row now has nothing beside it any more, so it needs no second one.
  for (const p of out) if (p.w === cols && p.h > 1) {
    const less = p.h - 1
    p.h = 1
    for (const q of out) if (q.row > p.row) q.row -= less
  }
  return out
}

/** The same list with one of them at another place, counted from 0. */
export function move<T extends { id: string }>(list: T[], id: string, to: number): T[] {
  const mine = list.find((w) => w.id === id)
  const rest = list.filter((w) => w.id !== id)
  return mine ? [...rest.slice(0, to), mine, ...rest.slice(to)] : list
}
/** The place in the list that brings it closest to a point. Depends on nothing but the point, so that it cannot jump back and forth. */
export function nearest(list: Shown[], id: string, cols: number, at: { x: number; y: number }, unit: { x: number; y: number }): number {
  const now = list.findIndex((w) => w.id === id)
  let best = { far: Infinity, i: now }
  for (let i = 0; i < list.length; i++) {
    const p = arrange(move(list, id, i), cols, false)[i]!
    const far = Math.hypot((p.col - 1 + p.w / 2) * unit.x - at.x, (p.row - 1 + p.h / 2) * unit.y - at.y)
    if (far < best.far - 1 || (Math.abs(far - best.far) <= 1 && Math.abs(i - now) < Math.abs(best.i - now))) best = { far, i }
  }
  return best.i
}
export type Way = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown' | 'Home' | 'End'
/** Where an arrow key takes it: one place on, or into the next row that has room for it, as straight as possible. */
export function step(list: Shown[], id: string, cols: number, way: Way): number {
  const now = list.findIndex((w) => w.id === id)
  const last = list.length - 1
  if (way === 'Home' || way === 'End') return way === 'Home' ? 0 : last
  if (way === 'ArrowLeft' || way === 'ArrowRight') return Math.min(last, Math.max(0, now + (way === 'ArrowLeft' ? -1 : 1)))
  const by = way === 'ArrowUp' ? -1 : 1
  const at = (i: number) => arrange(move(list, id, i), cols, false)[i]!
  const mine = at(now)
  let best: { i: number; off: number; row: number } | undefined
  for (let i = now + by; i >= 0 && i <= last; i += by) {
    const p = at(i)
    if ((p.row - mine.row) * by <= 0) continue
    if (best && p.row !== best.row) break
    const off = Math.abs(p.col - mine.col)
    if (!best || off < best.off) best = { i, off, row: p.row }
  }
  return best?.i ?? now
}

// ------------------------------------------------------------------ ready-made

export const LAYOUTS = {
  overview: { name: 'Overview', text: 'A bit of everything. This is how it starts.' },
  spending: { name: 'Spending', text: 'What you pay, for what, when, and where you may save.' },
  profit: { name: 'Income and profit', text: 'What comes in, what goes out and what each app leaves.' },
  projects: { name: 'Projects', text: 'Every app, what is open and what is missing.' },
  security: { name: 'Security', text: 'What is open, what runs out and who read a key.' },
  releases: { name: 'Releases', text: 'What went live, what broke and who came to see it.' },
  app: { name: 'One app', text: 'Everything about a single app on one page.' },
} as const
export type Layout = keyof typeof LAYOUTS

type Entry = [type: Type, size: Size, more?: Pick<Widget, 'by'>] | false
/** A ready-made dashboard. The usual one leaves out what this vault has nothing for. */
export function layout(name: Layout, d: Data, app?: string): Shown[] {
  const releases = d.connections.some((c) => !NO_RELEASES.has(c.provider))
  const wall = liveRows(d).some((r) => r.app)
  const ai = d.connections.some((c) => AI_COSTS.has(c.provider))
  const one = app ?? (d.apps.find((a) => a.status === 'live') ?? d.apps[0])?.id
  const all: Record<Layout, Entry[]> = {
    overview: [
      ['inventory', 'large'], ['money', 'wide'], ['changed', 'small'], releases && ['lanes', 'large'], releases && wall && ['wall', 'large'], d.services.some((s) => s.appIds.length) && ['map', 'large'],
      ['calendar', 'wide'], ['tasks', 'small'], ['ahead', 'small'], (allVisits(d).size > 0 || uncounted(d).length > 0) && ['visitors', 'large'], ['checklist', 'wide'], ['activity', 'small'],
    ],
    spending: [
      ['total', 'small'], ['budget', 'small'], ['prices', 'small'], ['costs', 'wide', { by: 'service' }], ['payments', 'small'], ['costs', 'small', { by: 'type' }], ['costs', 'small', { by: 'app' }], ['save', 'small'],
      ai && ['ai', 'large'], ['year', 'large'], ['flow', 'large'],
    ],
    profit: [['profit', 'wide'], ['late', 'small'], ['earns', 'large'], ['months', 'wide'], ['payments', 'small'], ['costs', 'wide', { by: 'service' }], ['costs', 'small', { by: 'app' }]],
    projects: [['inventory', 'large'], ['projects', 'large'], ['tasks', 'small'], ['errors', 'small'], ['visitors', 'small'], ['checklist', 'wide'], ['ahead', 'small'], ['map', 'large']],
    security: [['alerts', 'wide'], ['ends', 'small'], ['old', 'wide'], ['tools', 'small'], ['checklist', 'wide'], ['changed', 'small']],
    releases: [['lanes', 'large'], ['wall', 'large'], ['latest', 'wide'], ['errors', 'small'], ['visitors', 'large'], ['alerts', 'wide'], ['changed', 'small']],
    app: [['project', 'wide'], ['total', 'small'], ['costs', 'small', { by: 'service' }], ['latest', 'small'], ['ahead', 'small'], ['tasks', 'small'], ['errors', 'small'], ['visitors', 'small'], ['alerts', 'wide'], ['ends', 'small']],
  }
  const seen = new Map<Type, number>()
  return all[name].flatMap((x): Shown[] => {
    if (!x) return []
    const [type, size, more] = x
    const n = (seen.get(type) ?? 0) + 1
    seen.set(type, n)
    return [{ id: n > 1 ? `${type}-${n}` : type, type, size, ...more, ...(name === 'app' && WIDGETS[type].app && one && { app: one }) }]
  })
}
