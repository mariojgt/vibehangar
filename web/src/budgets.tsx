import { CircleAlert, CircleCheck, Plus, TriangleAlert, type LucideIcon } from 'lucide-react'
import { useState, type FormEvent, type ReactNode } from 'react'
import { budgetState, type BudgetState } from '../../shared/budgets.ts'
import { costs, groupCosts } from '../../shared/costs.ts'
import { newId } from '../../shared/crypto.ts'
import { CATEGORIES, CATEGORY_LABEL, type Budget, type Data } from '../../shared/model.ts'
import { money, readAmount } from '../../shared/report.ts'
import { AppIcon, ProviderIcon } from './icons.tsx'
import { say } from './ledger.tsx'
import { saveSettings } from './store.ts'
import { Button, Card, cx, Dialog, Field, Input, Select, useBusy } from './ui.tsx'

/** Limits for a month, next to what it costs. How they are counted is in shared/budgets.ts. */

const LOOK: Record<BudgetState['state'], { Icon: LucideIcon; tone: string; fill: string }> = {
  ok: { Icon: CircleCheck, tone: 'text-ink2', fill: 'bg-series' },
  close: { Icon: TriangleAlert, tone: 'text-warn', fill: 'bg-warn' },
  over: { Icon: CircleAlert, tone: 'text-danger', fill: 'bg-danger' },
}
export const budgetName = (s: BudgetState): string => s.name || 'Everything'
/** How it stands, in words: the color only says it again. */
function Stand({ s, currency }: { s: BudgetState; currency: string }) {
  const { Icon, tone } = LOOK[s.state]
  const left = s.limit - s.planned - s.extra
  return <span className={cx('inline-flex items-center gap-1.5', tone, s.state !== 'ok' && 'font-medium')}><Icon aria-hidden size={16} strokeWidth={2.2} className="shrink-0" />{s.state === 'over' ? `${say(-left, currency)} over` : `${say(left, currency)} left`}</span>
}
/** The whole line is the limit, or what it costs when that is more. Then a mark shows where the limit was. */
function Meter({ s, thin }: { s: BudgetState; thin?: boolean }) {
  const all = Math.max(s.limit, s.planned + s.extra)
  const { fill } = LOOK[s.state]
  const part = (n: number) => `${(Math.max(0, n) / all) * 100}%`
  return (
    <span aria-hidden className={cx('relative block rounded-[4px] bg-track', thin ? 'h-2' : 'h-3')}>
      <span className="flex h-full gap-[2px] overflow-hidden rounded-[4px]">{s.planned > 0 && <span className={fill} style={{ width: part(s.planned) }} />}{s.extra > 0 && <span className={cx(fill, 'opacity-55')} style={{ width: part(s.extra) }} />}</span>
      {s.state === 'over' && <span className="absolute -inset-y-1 w-[3px] rounded-full bg-ink outline-2 outline-surface" style={{ left: `calc(${part(s.limit)} - 1.5px)` }} />}
    </span>
  )
}
const Mark = ({ s, size }: { s: BudgetState; size: number }) => (s.app ? <AppIcon app={s.app} size={size} /> : s.service ? <ProviderIcon id={s.service.provider} size={size} /> : null)

/** One budget with its number big. */
export function BudgetView({ s, currency }: { s: BudgetState; currency: string }) {
  return (
    <span className="block">
      <span className="flex min-w-0 items-center gap-2 text-ink2"><Mark s={s} size={20} /><span className="truncate">{budgetName(s)}, each month</span></span>
      <span className="mt-0.5 mb-2.5 block"><span className="font-display text-[1.9rem] leading-[1.1] font-semibold tracking-[-0.03em] tabular-nums">{say(s.planned + s.extra, currency)}</span><span className="ml-2 text-ink2">of {say(s.limit, currency)}</span></span>
      <Meter s={s} />
      <span className="mt-2 flex flex-wrap justify-between gap-x-4"><Stand s={s} currency={currency} />{s.extra > 0 && <span className="text-[0.92rem] text-ink2">{say(s.extra, currency)} more than planned</span>}</span>
    </span>
  )
}
/** Several in a list, each one a button to change it. */
export function BudgetRows({ list, currency, onOpen }: { list: BudgetState[]; currency: string; onOpen: (b: Budget) => void }) {
  return (
    <ul>{list.map((s) => (
      <li key={s.budget.id}><button type="button" onClick={() => onOpen(s.budget)} className="block w-full rounded-lg px-5 py-2 text-left transition-colors hover:bg-ink/4">
        <span className="mb-1.5 flex items-center justify-between gap-3"><span className="flex min-w-0 items-center gap-2 font-medium"><Mark s={s} size={20} /><span className="truncate">{budgetName(s)}</span></span><span className="shrink-0 text-[0.92rem]"><Stand s={s} currency={currency} /></span></span>
        <Meter s={s} thin />
        <span className="sr-only">{say(s.planned + s.extra, currency)} of {say(s.limit, currency)} each month</span>
      </button></li>
    ))}</ul>
  )
}

const OF = { all: 'Everything together', app: 'One app', type: 'One type of cost', service: 'One service' } as const
type Of = keyof typeof OF
/** Writes one down or changes it. `onSaved` gets its id, or nothing when it was deleted. */
export function BudgetForm({ d, budget, onClose, onSaved }: { d: Data; budget?: Budget; onClose: () => void; onSaved?: (id?: string) => void }) {
  const cur = d.settings.currency
  const [of, setOf] = useState<Of>(budget && Object.hasOwn(OF, budget.of) ? (budget.of as Of) : 'all')
  const choices: Record<Exclude<Of, 'all'>, [string, string][]> = {
    app: d.apps.filter((a) => a.status !== 'archived' || a.id === budget?.key).map((a) => [a.id, a.name]),
    type: CATEGORIES.map((c) => [c, CATEGORY_LABEL[c]]),
    service: [...d.services].sort((a, b) => a.name.localeCompare(b.name)).map((s) => [s.id, s.name]),
  }
  const first = (x: Of) => {
    if (x === 'all') return ''
    // The one that costs most is the most likely one.
    const most = groupCosts(d, costs(d), x).find((g) => choices[x].some(([id]) => id === g.key))
    return most?.key ?? choices[x][0]?.[0] ?? ''
  }
  const [key, setKey] = useState(budget?.key ?? '')
  const [limit, setLimit] = useState(budget ? String(budget.limit) : '')
  const [wrong, setWrong] = useState(false)
  const [busy, run] = useBusy()
  const amount = readAmount(limit)
  const currency = budget && budget.currency !== cur ? budget.currency : cur
  const next: Budget = { id: budget?.id ?? '', of, ...(of !== 'all' && { key }), limit: amount ?? 1, currency }
  const now = budgetState(d, next)
  const typed = () => limit !== (budget ? String(budget.limit) : '')
  const others = () => (d.settings.budgets ?? []).filter((b) => b.id !== budget?.id)
  const save = (e: FormEvent) => {
    e.preventDefault()
    if (!amount || amount <= 0) return setWrong(true)
    void run(async () => {
      const id = budget?.id ?? newId()
      // What a newer version knows about it stays.
      const { key: _, ...rest } = budget ?? {}
      if (await saveSettings({ budgets: [...others(), { ...rest, ...next, id }] }, 'Budget saved')) (onSaved?.(id), onClose())
    })
  }
  const remove = () => void run(async () => { if (await saveSettings({ budgets: others() }, 'Budget deleted')) (onSaved?.(), onClose()) })
  return (
    <Dialog kind="modal" open onClose={onClose} typed={typed} title={budget ? 'Change the budget' : 'Set a budget'}>
      <form onSubmit={save} className="space-y-4">
        <p className="text-ink2">What you want to pay in a month at most. When it is close or more, it is in your list of things to look at, and your AI tools and the terminal say it too.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="What for" className={of === 'all' ? 'sm:col-span-2' : undefined}><Select value={of} onChange={(e) => { const x = e.target.value as Of; setOf(x); setKey(x === budget?.of ? (budget.key ?? '') : first(x)) }}>{(Object.keys(OF) as Of[]).filter((x) => x === 'all' || choices[x].length).map((x) => <option key={x} value={x}>{OF[x]}</option>)}</Select></Field>
          {of !== 'all' && <Field label={{ app: 'App', type: 'Type', service: 'Service' }[of]}><Select value={key} onChange={(e) => setKey(e.target.value)}>{choices[of].map(([id, name]) => <option key={id} value={id}>{name}</option>)}</Select></Field>}
        </div>
        <Field label={`Limit each month, in ${currency}`} error={wrong ? 'Type an amount, such as 50.' : null} hint={now && `Now it is ${say(now.planned + now.extra, cur)} a month.`}><Input inputMode="decimal" value={limit} onChange={(e) => (setLimit(e.target.value), setWrong(false))} placeholder={now ? String(Math.ceil((now.planned + now.extra) / 1000) * 10 || 50) : '50'} className="max-w-48 tabular-nums" /></Field>
        <div className="flex items-center gap-2 pt-1">
          {budget && <Button look="quiet" className="-ml-3 text-danger hover:text-danger" disabled={busy} onClick={remove}>Delete</Button>}
          <span className="flex-1" /><Button look="quiet" onClick={onClose}>Cancel</Button><Button look="primary" type="submit" busy={busy}>Save</Button>
        </div>
      </form>
    </Dialog>
  )
}

/** All of them, on the page of the costs. */
export function Budgets({ d }: { d: Data }) {
  const [form, setForm] = useState<{ budget?: Budget } | null>(null)
  const cur = d.settings.currency
  const list = d.settings.budgets ?? []
  const add = <Button small icon={Plus} onClick={() => setForm({})}>Set a budget</Button>
  const box = 'min-w-0 rounded-xl text-left shadow-[inset_0_0_0_1px_var(--c-line)]'
  const gone = (b: Budget): ReactNode => <button type="button" onClick={() => setForm({ budget: b })} className={cx(box, 'block p-4 transition-colors hover:bg-ink/4')}><span className="block font-medium">{money(b.limit, b.currency)} a month</span><span className="block text-ink2">What this was for is gone, or its currency has no exchange rate.</span></button>
  return (
    <Card title="Budgets" action={add}>
      {list.length ? (
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{list.map((b) => {
          const s = budgetState(d, b)
          return <li key={b.id} className="grid min-w-0">{s ? <button type="button" onClick={() => setForm({ budget: b })} className={cx(box, 'block p-4 transition-colors hover:bg-ink/4')}><BudgetView s={s} currency={cur} /></button> : gone(b)}</li>
        })}</ul>
      ) : <p className="max-w-[70ch] text-ink2">Say how much you want to pay in a month at most: in all, or for one app, one type or one service. A note tells you when it is close, and a warning when it is over.</p>}
      {form && <BudgetForm d={d} budget={form.budget} onClose={() => setForm(null)} />}
    </Card>
  )
}
