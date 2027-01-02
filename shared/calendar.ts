import type { Data } from './model.ts'
import { convert, datesBetween, dayOf, money, type DateEvent } from './report.ts'

/** What happens on a date, in a few words. */
export function sayDate(e: DateEvent): string {
  if (e.type === 'payment') return `${e.title}${e.cost?.amount ? ` charges ${money(e.cost.amount, e.cost.currency)}` : ' renews'}`
  return e.type === 'domain' ? `${e.title} ${e.urgent ? 'expires' : 'renews'}` : e.type === 'task' ? `${e.title} is due` : e.type === 'key' ? `${e.title} stops working` : `Token ${e.title} stops working`
}

const later = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)

export interface NextDates {
  /** The soonest first. What is paid every month is there once, and a yearly payment of a service once too. */
  list: DateEvent[]
  /** What the payments and domains among all dates of the next 30 days add up to, in the main currency. */
  soon: number
}
/** What has a date in the next year, of one app or of all of them. Something several apps share belongs to each of them. */
export function nextDates(d: Data, o: { types?: DateEvent['type'][]; app?: string; tokens?: { name: string; expiresAt: number | null }[]; now?: number } = {}): NextDates {
  const today = dayOf(o.now ?? Date.now())
  const mine = o.app && new Set([...[...d.services, ...d.domains].filter((x) => x.appIds.includes(o.app!)), ...[...d.secrets, ...d.files, ...d.tasks].filter((x) => x.appId === o.app)].map((x) => x.id))
  const all = datesBetween(d, today, later(today, 365), mine ? [] : o.tokens).filter((e) => (!o.types || o.types.includes(e.type)) && (!mine || mine.has(e.id!)))
  const seen = new Set<string>()
  const until = later(today, 30)
  return {
    list: all.filter((e) => { const key = `${e.type} ${e.id ?? e.title}`; return !seen.has(key) && seen.add(key) }),
    soon: all.reduce((n, e) => n + (e.date <= until && e.cost ? (convert(e.cost.amount, e.cost.currency, d.settings) ?? 0) : 0), 0),
  }
}

/** The dates of the next twelve months that somebody may have to do something about. Monthly payments would only fill a calendar. */
export function datesAhead(d: Data, tokens: { name: string; expiresAt: number | null }[] = [], now = Date.now()): DateEvent[] {
  const today = dayOf(now)
  return datesBetween(d, today, later(today, 365), tokens).filter((e) => e.type !== 'payment' || !e.cost || e.cost.interval === 'year' || e.cost.interval === 'once')
}

/** A domain that nobody renews is gone for good, so it is in the calendar this many days earlier too. Some calendars leave out reminders. */
const EARLY = 14
/** Reminders at nine in the morning, so many days before. */
const REMIND: Record<DateEvent['type'], number[]> = { payment: [7], domain: [1], key: [14, 3], task: [0], access: [7] }

/** A calendar file, as RFC 5545 describes it. Every calendar app opens one. Only names, dates and prices are in it. */
export function calendarFile(events: DateEvent[], now = Date.now()): string {
  const text = (s: string) => s.replace(/[\\;,]/g, '\\$&').replace(/\r\n?|\n/g, '\\n').replace(/[\u0000-\u001f\u007f]/g, '')
  const stamp = new Date(now).toISOString().replace(/[-:]|\.\d+/g, '')
  const event = (e: DateEvent, day: string, title: string, id: string) => [
    // The same id the next time, so that a calendar changes the entry instead of adding another one.
    'BEGIN:VEVENT', `UID:${id}@vibehangar`, `DTSTAMP:${stamp}`, `SEQUENCE:${Math.floor(now / 60000)}`, `DTSTART;VALUE=DATE:${day.replaceAll('-', '')}`, `DTEND;VALUE=DATE:${later(day, 1).replaceAll('-', '')}`,
    `SUMMARY:${text(title)}`, 'DESCRIPTION:From Vibehangar', 'TRANSP:TRANSPARENT',
    ...REMIND[e.type].flatMap((n) => ['BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${text(title)}`, `TRIGGER:${n ? `-P${n - 1}DT15H` : 'PT9H'}`, 'END:VALARM']),
    'END:VEVENT',
  ]
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Vibehangar//Dates//EN', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Vibehangar']
  const used = new Map<string, number>()
  for (const e of events) {
    // Everything but a token comes back every year, perhaps on another day.
    let id = `${e.type}-${encodeURIComponent((e.id ?? e.title).toWellFormed())}-${e.type === 'access' ? e.date : e.date.slice(0, 4)}`
    const n = (used.get(id) ?? 0) + 1
    used.set(id, n)
    if (n > 1) id += `-${n}`
    lines.push(...event(e, e.date, sayDate(e), id))
    const early = later(e.date, -EARLY)
    if (e.urgent && early >= dayOf(now)) lines.push(...event(e, early, `${e.title} expires in ${EARLY} days. Renew it.`, `${id}-early`))
  }
  lines.push('END:VCALENDAR')
  return lines.map(fold).join('\r\n') + '\r\n'
}

/** A line may have 75 bytes. The rest goes on the next one, after a space. */
function fold(line: string): string {
  const size = (c: string) => new TextEncoder().encode(c).length
  let out = ''
  let used = 0
  for (const c of line) {
    if (used + size(c) > 75) {
      out += '\r\n '
      used = 1
    }
    out += c
    used += size(c)
  }
  return out
}
