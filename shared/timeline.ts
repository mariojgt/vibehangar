import type { AuditCount, AuditEntry } from './api.ts'
import { liveEvents } from './live.ts'
import type { App, Data, Entity, Rec } from './model.ts'
import { dayOf } from './report.ts'

/** What happened, in one line through time: the log of the vault, and the releases and errors of connected accounts. */

type Event = ReturnType<typeof liveEvents>[number]
export type MomentKind = 'change' | 'read' | 'access' | 'release'
export interface Moment {
  key: string
  kind: MomentKind
  /** The last time and, when it is several things in a row, the first. */
  at: number
  from: number
  app?: Rec<App>
  actor?: string
  action?: string
  device?: string
  /** Each once, the newest first. An entry with very many names only the first ones, so `items` can be more. */
  recordIds: string[]
  items: number
  /** How many things were done, which is more when something was done to the same one again. */
  total: number
  event?: Event
}
export const kindOf = (action: string): MomentKind => (action.startsWith('record.') ? 'change' : action === 'secret.read' || action === 'file.read' ? 'read' : 'access')

/** The one app that a record belongs to. A service that several apps share belongs to none. */
export function appIdOf(id: string, r: Entity | undefined): string | undefined {
  if (!r) return undefined
  if (r.kind === 'app') return id
  if ('appId' in r) return r.appId
  return 'appIds' in r && r.appIds.length === 1 ? r.appIds[0] : undefined
}

const isIn = (app: string, id: string, r: Entity | undefined): boolean => appIdOf(id, r) === app || (!!r && 'appIds' in r && r.appIds.includes(app))

const NEAR = 30 * 60000
/** Newest first. What one actor did over and over, in one go, is one moment. `find` also knows what is in the trash. */
export function momentsOf(d: Data, log: AuditEntry[], find: (id: string) => Entity | undefined, o: { releases?: boolean; since?: number; only?: string } = {}): Moment[] {
  const apps = new Map(d.apps.map((a) => [a.id, a]))
  const out: Moment[] = []
  for (const l of [...log].sort((a, b) => b.at - a.at || b.id - a.id)) {
    const ids = [...new Set(o.only ? l.recordIds.filter((id) => isIn(o.only!, id, find(id))) : l.recordIds)]
    if (o.only && !ids.length) continue
    const owners = new Set(ids.map((id) => appIdOf(id, find(id))))
    const app = owners.size === 1 ? apps.get([...owners][0] ?? '') : undefined
    const total = o.only ? ids.length : Math.max(l.total ?? 0, ids.length)
    const kind = kindOf(l.action)
    const last = out.at(-1)
    // Sign-ins and settings are few, and each one matters.
    if (last && kind !== 'access' && last.actor === l.actor && last.action === l.action && last.app === app && last.from - l.at < NEAR && dayOf(last.from) === dayOf(l.at)) {
      const unnamed = last.items - last.recordIds.length + total - ids.length
      last.recordIds = [...new Set([...last.recordIds, ...ids])]
      last.items = last.recordIds.length + unnamed
      last.total += total
      last.from = l.at
    } else out.push({ key: `log:${l.id}`, kind, at: l.at, from: l.at, app, actor: l.actor, action: l.action, device: l.device, recordIds: ids, items: total, total })
  }
  if (!o.releases) return out
  const events = liveEvents(d).filter((e) => e.at >= (o.since ?? 0) && (!o.only || e.row.app?.id === o.only)).map((e, i): Moment => ({ key: `live:${e.row.key}:${e.at}:${i}`, kind: 'release', at: e.at, from: e.at, app: e.row.app, recordIds: [], items: 0, total: 1, event: e }))
  return [...out, ...events].sort((a, b) => b.at - a.at)
}

/** What each program changed and which keys it read, since then. The busiest first. Not what the owner did. */
export function toolWork(counts: AuditCount[], since: number): { name: string; changes: number; reads: number; last: number }[] {
  const by = new Map<string, { name: string; changes: number; reads: number; last: number }>()
  for (const c of counts) {
    const kind = kindOf(c.action)
    if (c.at < since || c.actor === 'You' || c.actor === 'Unknown' || (kind !== 'change' && kind !== 'read')) continue
    const x = by.get(c.actor) ?? { name: c.actor, changes: 0, reads: 0, last: 0 }
    x[kind === 'read' ? 'reads' : 'changes'] += c.n
    x.last = Math.max(x.last, c.at)
    by.set(c.actor, x)
  }
  return [...by.values()].sort((a, b) => b.changes + b.reads - a.changes - a.reads)
}

/** The days that have something, the newest first. */
export function byDay(list: Moment[]): { day: string; moments: Moment[] }[] {
  const days = new Map<string, Moment[]>()
  for (const m of list) {
    const day = dayOf(m.at)
    const has = days.get(day)
    if (has) has.push(m)
    else days.set(day, [m])
  }
  return [...days].map(([day, moments]) => ({ day, moments }))
}
