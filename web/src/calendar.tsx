import { CalendarPlus, ChevronLeft, ChevronRight, CreditCard, Globe, KeyRound, Plug, SquareCheck, type LucideIcon } from 'lucide-react'
import { useState } from 'react'
import type { TokenInfo } from '../../shared/api.ts'
import { calendarFile, datesAhead, sayDate } from '../../shared/calendar.ts'
import type { Data } from '../../shared/model.ts'
import { convert, datesBetween, dayOf, money, type DateEvent } from '../../shared/report.ts'
import { edit } from './editor.tsx'
import { addDays, showDay } from './log.tsx'
import { go } from './store.ts'
import { plural } from '../../shared/text.ts'
import { Button, Card, cx, Dialog, download, IconButton } from './ui.tsx'

export const DATE_TYPE: Record<DateEvent['type'], { icon: LucideIcon; tone: string }> = {
  payment: { icon: CreditCard, tone: 'text-series' }, domain: { icon: Globe, tone: 'text-series2' }, key: { icon: KeyRound, tone: 'text-ink2' }, task: { icon: SquareCheck, tone: 'text-ink2' }, access: { icon: Plug, tone: 'text-ink2' },
}
export const openDate = (e: DateEvent) => (e.id ? edit(e.id) : go('connect'))

/** A month with every payment, domain, key, task and token that has a date in it. */
export function Calendar({ d, tokens }: { d: Data; tokens: TokenInfo[] }) {
  const today = dayOf(Date.now())
  const [month, setMonth] = useState(today.slice(0, 7))
  const [full, setFull] = useState<string | null>(null)
  const first = `${month}-01`
  const last = addDays(`${addDays(first, 31).slice(0, 7)}-01`, -1)
  const lead = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7
  const days = Array.from({ length: Number(last.slice(8)) }, (_, i) => addDays(first, i))
  const events = datesBetween(d, first, last, tokens)
  const due = events.reduce((n, e) => n + (e.cost ? (convert(e.cost.amount, e.cost.currency, d.settings) ?? 0) : 0), 0)
  const move = (n: number) => (setFull(null), setMonth(addDays(n < 0 ? addDays(first, -1) : last, n < 0 ? 0 : 1).slice(0, 7)))
  const keyOf = (e: DateEvent) => `${e.date} ${e.type} ${e.id ?? e.title}`
  const chip = (e: DateEvent) => {
    const { icon: Icon, tone } = DATE_TYPE[e.type]
    return (
      <button key={keyOf(e)} type="button" onClick={() => openDate(e)} title={sayDate(e)} className={cx('flex min-h-6 w-full items-start gap-1.5 rounded-md px-1.5 py-0.5 text-left text-[0.84rem] leading-[1.3] font-medium transition-colors', e.urgent ? 'bg-warn-soft text-warn' : 'bg-ink/6 hover:bg-ink/10')}>
        <Icon size={13} className={cx('mt-[2px] shrink-0', e.urgent ? '' : tone)} /><span aria-hidden className="line-clamp-2 min-w-0 [overflow-wrap:anywhere]">{e.title}{e.cost?.amount ? <span className="font-normal"> {money(e.cost.amount, e.cost.currency)}</span> : null}</span><span className="sr-only">{sayDate(e)}</span>
      </button>
    )
  }
  return (
    <Card fill title={showDay(first, { month: 'long', year: 'numeric' })} action={<div className="flex items-center gap-1">{month !== today.slice(0, 7) && <Button look="quiet" small onClick={() => setMonth(today.slice(0, 7))}>Today</Button>}<IconButton icon={ChevronLeft} label="Previous month" size={18} onClick={() => move(-1)} /><IconButton icon={ChevronRight} label="Next month" size={18} onClick={() => move(1)} /></div>}>
      <div aria-hidden className="grid grid-cols-7 gap-1 pb-1.5 text-[0.87rem] text-ink2">{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((x) => <span key={x} className="px-1.5">{x}</span>)}</div>
      <ol className="grid flex-1 auto-rows-fr grid-cols-7 gap-1">
        {days.map((day, i) => {
          const list = events.filter((e) => e.date === day)
          const shown = full === day || list.length <= 2 ? list : list.slice(0, 1)
          return (
            <li key={day} aria-label={showDay(day, { month: 'long', day: 'numeric' })} style={i ? undefined : { gridColumnStart: lead + 1 }} className={cx('min-h-[46px] min-w-0 rounded-lg p-1 sm:min-h-[84px]', day === today ? 'bg-soft' : 'bg-sunken/70', day < today && 'text-ink2')}>
              <span className={cx('block px-1 text-[0.9rem] leading-6 tabular-nums', day === today && 'font-semibold text-accent-ink')}>{Number(day.slice(8))}</span>
              <div className="hidden space-y-1 sm:block">{shown.map(chip)}{shown.length < list.length && <button type="button" onClick={() => setFull(day)} className="h-6 w-full rounded-md px-1.5 text-left text-[0.84rem] text-ink2 hover:bg-ink/6">{list.length - shown.length} more</button>}</div>
              <div aria-hidden className="flex gap-0.5 px-1 sm:hidden">{list.slice(0, 3).map((e, n) => <span key={n} className={cx('size-1.5 rounded-full bg-current', e.urgent ? 'text-warn' : DATE_TYPE[e.type].tone)} />)}</div>
            </li>
          )
        })}
      </ol>
      <ul className="mt-3 space-y-1 sm:hidden">{events.map((e) => <li key={keyOf(e)} className="flex items-center gap-2"><span className="w-14 shrink-0 text-[0.9rem] text-ink2">{showDay(e.date)}</span><span className="min-w-0 flex-1">{chip(e)}</span></li>)}</ul>
      <div className="mt-3.5 flex flex-wrap items-center gap-x-5 gap-y-1 text-[0.92rem] text-ink2">
        {([['payment', 'Payments'], ['domain', 'Domains'], ['key', 'Keys'], ['task', 'Tasks'], ['access', 'AI tokens']] as const).map(([t, text]) => { const { icon: Icon, tone } = DATE_TYPE[t]; return <span key={t} className="flex items-center gap-1.5"><Icon size={14} className={tone} />{text}</span> })}
        <span className="ml-auto tabular-nums">{events.length ? <>{due > 0 && <strong className="font-semibold text-ink">{money(Math.round(due * 100) / 100, d.settings.currency)}</strong>}{due > 0 && ' on these dates'}</> : 'Nothing this month'}</span>
      </div>
      <InYourCalendar d={d} tokens={tokens} />
    </Card>
  )
}

/** So that a domain does not run out while nobody has this page open. */
function InYourCalendar({ d, tokens }: { d: Data; tokens: TokenInfo[] }) {
  const [open, setOpen] = useState(false)
  const events = datesAhead(d, tokens)
  if (!events.length) return null
  const save = () => (download('vibehangar.ics', calendarFile(events), 'text/calendar'), setOpen(false))
  return (
    <>
      <Button look="quiet" small icon={CalendarPlus} className="mt-2 -ml-2 self-start" onClick={() => setOpen(true)}>Get reminders in your own calendar</Button>
      <Dialog kind="modal" open={open} onClose={() => setOpen(false)} title="Your own calendar">
        <div className="space-y-4">
          <p>This gives you a file with {plural(events.length, 'date')} of the next 12 months: domains, yearly payments, keys and tokens that end, and tasks. Open it with Google Calendar, Apple Calendar or Outlook, and they remind you.</p>
          <p className="text-ink2">It holds names, dates and prices, and no keys. Whoever runs your calendar can read them. When something changes here, download it again. Most calendars then replace the entries instead of adding them twice.</p>
          <div className="flex justify-end gap-2"><Button look="quiet" onClick={() => setOpen(false)}>Cancel</Button><Button look="primary" icon={CalendarPlus} onClick={save}>Download the file</Button></div>
        </div>
      </Dialog>
    </>
  )
}
