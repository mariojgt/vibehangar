import { useMemo } from 'react'
import { aiCosts } from '../../../shared/costs.ts'
import { monthName } from '../actual.tsx'
import { ProviderIcon } from '../icons.tsx'
import { MoneyRows, say } from '../ledger.tsx'
import { MissingRates } from '../pages/money.tsx'
import { cx } from '../ui.tsx'
import { Frame, Nothing, SeeAll, type WidgetProps } from './frame.tsx'

const MOST = 5
/** What the models of all connected AI accounts charged, month by month, and which of them cost most. */
export function AiWidget({ d, w }: WidgetProps) {
  const ai = useMemo(() => aiCosts(d), [d])
  const currency = d.settings.currency
  if (!ai) return <Frame d={d} w={w} title="What AI costs"><Nothing button="Open accounts" to="accounts">Connect OpenAI, Anthropic, OpenRouter or ElevenLabs, and see here what each model really charged you.</Nothing></Frame>
  const now = ai.months.at(-1)!
  const max = Math.max(1, ...ai.months.map((m) => m.cents))
  const told = (m: { month: string; cents: number }) => `${monthName(m.month)}${m === now ? ' so far' : ''}: ${say(m.cents, currency, true)}`
  const top = ai.models.length > MOST ? ai.models.slice(0, MOST - 1) : ai.models
  const rest = ai.models.slice(top.length)
  const rows = [
    ...top.map((m) => ({ key: m.key, name: m.name, cents: m.cents, icon: <ProviderIcon id={m.provider} size={24} /> })),
    ...(rest.length ? [{ key: 'rest', name: `${rest.length} more`, cents: rest.reduce((n, m) => n + m.cents, 0), icon: <span className="grid size-6 shrink-0 place-items-center rounded-md bg-ink/6 text-[0.8rem] text-ink2">+</span>, rest: true }] : []),
  ]
  return (
    <Frame d={d} w={w} title="What AI costs" action={<SeeAll to="costs">Open</SeeAll>}>
      <div className="grid flex-1 content-start gap-x-10 gap-y-4 @2xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="flex flex-col">
          <p className="flex flex-wrap items-baseline gap-x-3"><span className="font-display text-[2.1rem] leading-none font-semibold tracking-[-0.035em] tabular-nums">{say(ai.cents, currency, true)}</span><span className="text-ink2">{ai.month === now.month ? 'so far this month' : `in ${monthName(ai.month)}`}</span></p>
          {ai.month !== now.month && <p className="mt-1.5 text-ink2">{say(now.cents, currency, true)} so far in {monthName(now.month)}</p>}
          <ol className="mt-4 flex h-20 items-stretch gap-1.5 border-b border-line">{ai.months.map((m) => (
            <li key={m.month} title={told(m)} className="flex min-w-0 flex-1 flex-col justify-end">
              <span className="sr-only">{told(m)}</span>
              <span aria-hidden className={cx('mx-auto block w-full max-w-9 rounded-t-[4px]', m === now ? 'bg-series/50' : 'bg-series')} style={{ height: `${(m.cents / max) * 100}%`, minHeight: m.cents ? 2 : 0 }} />
            </li>
          ))}</ol>
          <div aria-hidden className="mt-1.5 flex gap-1.5 text-center text-[0.84rem] text-ink2">{ai.months.map((m) => <span key={m.month} className="min-w-0 flex-1 overflow-hidden">{monthName(m.month, 'short')}</span>)}</div>
        </div>
        {rows.length > 0 && <div className="-mx-2 self-center"><MoneyRows rows={rows} currency={currency} /></div>}
      </div>
      <MissingRates list={ai.unknown} />
    </Frame>
  )
}
