import { Bot, User } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { AuditCount, AuditEntry, Revision } from '../../shared/api.ts'
import { dayOf } from '../../shared/report.ts'
import { getVault, message, toast, useData } from './store.ts'
import { cx } from './ui.tsx'

/** Loads something from the server and keeps it fresh after `reload`. */
export function useLoad<T>(load: () => Promise<T>): [T | null, () => void] {
  const [v, setV] = useState<T | null>(null)
  const reload = () => void load().then(setV, (e: unknown) => toast(message(e), true))
  useEffect(reload, [])
  return [v, reload]
}
/** Loads again when the vault changes and every 20 seconds, because reading a key changes nothing else. */
export function useLive<T>(load: () => Promise<T>): T | null {
  const d = useData()
  const [v, setV] = useState<T | null>(null)
  useEffect(() => {
    let on = true
    const run = () => void load().then((x) => on && setV(x), () => {})
    run()
    const t = setInterval(() => document.visibilityState === 'visible' && run(), 20000)
    return () => ((on = false), clearInterval(t))
  }, [d])
  return v
}

/** When somebody, or a program, last made a backup. `null` means never, and `undefined` that it is not known yet. */
export function useLastBackup(): number | null | undefined {
  const d = useData()
  const r = useLive(() => getVault().api.json<{ at: number | null }>('GET', '/backup/last'))
  // The server's own list does not go back forever.
  return r ? Math.max(r.at ?? 0, d.settings.lastBackupAt ?? 0) || null : undefined
}

export const isChange = (action: string) => action.startsWith('record.')
export const isRead = (action: string) => action === 'secret.read' || action === 'file.read'
export const isTool = (actor: string) => actor !== 'You' && actor !== 'Unknown'

/** YYYY-MM-DD in the viewer's own time zone. */
export const addDays = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
export const showDay = (day: string, o: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' }): string => new Date(`${day}T00:00:00Z`).toLocaleDateString('en', { timeZone: 'UTC', ...o })
export const WEEKS = 26
export const loadCounts = () => getVault().api.json<AuditCount[]>('GET', `/audit/counts?since=${Date.now() - (WEEKS + 1) * 7 * 86400000}`)
export const loadLog = (before?: number) => getVault().api.json<AuditEntry[]>('GET', `/audit${before ? `?before=${before}` : ''}`)
export const loadTrash = async () => {
  const v = getVault()
  const list: Revision[] = []
  for (let before = 0; ; before = list.at(-1)!.seq) {
    const part = await v.api.json<Revision[]>('GET', `/revisions${before ? `?before=${before}` : ''}`)
    list.push(...part)
    if (part.length < 1000) break
  }
  // Without the damaged ones, which could not be used anyway.
  return (await Promise.all(list.map((r) => v.openRevision(r).then((data) => [{ ...r, data }], () => [])))).flat()
}

const count = (n: number, one: string) => `${n.toLocaleString('en')} ${one}${n === 1 ? '' : 's'}`

/** Half a year at a glance: one square a day, darker with more changes and key reads, and who made them. */
export function ActivityGrid({ counts, wide }: { counts: AuditCount[]; wide?: boolean }) {
  const [over, setOver] = useState<string | null>(null)
  const { days, byDay, top, actors, total, reads } = useMemo(() => {
    const today = dayOf(Date.now())
    const monday = addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7))
    const first = addDays(monday, -(WEEKS - 1) * 7)
    const days = Array.from({ length: WEEKS * 7 }, (_, i) => addDays(first, i)).map((day) => ({ day, future: day > today }))
    const byDay = new Map<string, Map<string, number>>()
    const actors = new Map<string, number>()
    let total = 0
    let reads = 0
    for (const c of counts) {
      const day = dayOf(c.at)
      if (day < first || !(isChange(c.action) || isRead(c.action))) continue
      const m = byDay.get(day) ?? new Map<string, number>()
      byDay.set(day, m.set(c.actor, (m.get(c.actor) ?? 0) + c.n))
      actors.set(c.actor, (actors.get(c.actor) ?? 0) + c.n)
      total += c.n
      if (isRead(c.action)) reads += c.n
    }
    // One very busy day, such as a first import, should not make all the others look empty.
    const sizes = [...byDay.values()].map((m) => [...m.values()].reduce((a, b) => a + b, 0)).sort((a, b) => a - b)
    return { days, byDay, top: Math.max(4, sizes[Math.floor(sizes.length * 0.9)] ?? 0), actors: [...actors].sort((a, b) => b[1] - a[1]), total, reads }
  }, [counts])
  const sum = (day: string) => [...(byDay.get(day)?.values() ?? [])].reduce((a, b) => a + b, 0)
  const shade = (n: number) => (n ? [34, 56, 78, 100][Math.min(3, Math.ceil((n / top) * 4) - 1)]! : 0)
  const fill = (n: number) => ({ background: shade(n) ? `color-mix(in oklab, var(--c-mark) ${shade(n)}%, var(--c-track))` : 'var(--c-track)' })
  const who = over && [...(byDay.get(over) ?? [])].map(([a, n]) => `${a} ${n}`).join(', ')
  return (
    <div className={wide ? 'grid items-center gap-x-10 lg:grid-cols-[1fr_320px]' : undefined}>
      <div>
      <div role="img" aria-label={`${count(total, 'change')} and key reads in the last ${WEEKS} weeks: ${actors.map(([a, n]) => `${a} ${n}`).join(', ')}`} onPointerLeave={() => setOver(null)}>
        <div className="mb-1 grid text-[0.84rem] text-ink2" style={{ gridTemplateColumns: `repeat(${WEEKS}, minmax(0, 1fr))` }}>
          {Array.from({ length: WEEKS }, (_, w) => days[w * 7]!.day).map((day, w, all) => <span key={day} className="overflow-visible whitespace-nowrap">{w < WEEKS - 1 && day.slice(5, 7) !== (all[w - 1] ?? '').slice(5, 7) && (w > 0 || all[2]!.slice(5, 7) === day.slice(5, 7)) ? showDay(day, { month: 'short' }) : ''}</span>)}
        </div>
        <div className="grid grid-flow-col grid-rows-7 gap-[3px]" style={{ gridAutoColumns: 'minmax(0, 1fr)' }}>
          {days.map(({ day, future }) => <span key={day} data-day={day} onPointerEnter={() => setOver(future ? null : day)} className={cx('aspect-square rounded-[22%]', future && 'invisible', over === day && 'outline-2 outline-ink')} style={fill(sum(day))} />)}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[0.92rem] text-ink2">
        <p className="min-h-6">{over ? <><strong className="font-semibold text-ink">{showDay(over, { weekday: 'short', month: 'short', day: 'numeric' })}</strong> {who || 'Nothing'}</> : `${count(total - reads, 'change')} and ${count(reads, 'key read')} in ${WEEKS} weeks`}</p>
        <p aria-hidden className="flex items-center gap-1">Less{[0, 1, 2, 3, 4].map((i) => <span key={i} className="size-3 rounded-[3px]" style={fill((i * top) / 4)} />)}More</p>
      </div>
      </div>
      <ul className="mt-4 space-y-2">
        {actors.slice(0, 4).map(([name, n]) => (
          <li key={name} className="grid grid-cols-[minmax(0,9rem)_1fr_3rem] items-center gap-3">
            <span className="flex min-w-0 items-center gap-2">{isTool(name) ? <Bot size={16} className="shrink-0 text-accent-ink" /> : <User size={16} className="shrink-0 text-ink2" />}<span className="truncate">{name}</span></span>
            <span className="h-2 rounded-full bg-track"><span className="block h-full rounded-full bg-mark" style={{ width: `${(n / actors[0]![1]) * 100}%` }} /></span>
            <span className="text-right tabular-nums">{n.toLocaleString('en')}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
