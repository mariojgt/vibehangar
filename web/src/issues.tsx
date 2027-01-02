import { ArrowRight, Check, CircleAlert, Info, Minus, TriangleAlert, type LucideIcon } from 'lucide-react'
import type { Data } from '../../shared/model.ts'
import type { Light } from '../../shared/overview.ts'
import type { Issue } from '../../shared/report.ts'
import { edit } from './editor.tsx'
import { go } from './store.ts'
import { cx } from './ui.tsx'

/** How a light looks everywhere. The shape says it too, for those who do not see the color. */
export const LAMP: Record<Light, { Icon: LucideIcon; look: string; tone: string }> = {
  urgent: { Icon: CircleAlert, look: 'bg-danger text-bg shadow-[0_0_18px_-2px_var(--c-danger)]', tone: 'text-danger' },
  look: { Icon: TriangleAlert, look: 'bg-warn text-bg shadow-[0_0_18px_-4px_var(--c-warn)]', tone: 'text-warn' },
  good: { Icon: Check, look: 'bg-good text-bg shadow-[0_0_18px_-4px_var(--c-good)]', tone: 'text-ink2' },
  off: { Icon: Minus, look: 'text-ink3 shadow-[inset_0_0_0_1.5px_var(--c-ink3)]', tone: 'text-ink2' },
}
const LEVEL = { critical: { Icon: CircleAlert, tone: 'text-danger', name: 'Urgent' }, warning: { Icon: TriangleAlert, tone: 'text-warn', name: 'Warning' }, info: { Icon: Info, tone: 'text-ink3', name: 'Note' } }

const open = (d: Data, i: Issue) => (i.link ? () => go(i.link!) : i.recordId ? () => edit(i.recordId!) : i.appId ? () => go(`apps/${d.apps.find((a) => a.id === i.appId)?.slug}${i.title.includes(' in ') ? '/variables' : ''}`) : undefined)

/** What needs somebody, with the way to it. `name` is left out of the titles on the page of that app. */
export function IssueList({ d, list, short, name }: { d: Data; list: Issue[]; short?: boolean; name?: string }) {
  return (
    <ul>{list.map((i) => {
      const { Icon, tone, name: level } = LEVEL[i.level]
      const to = open(d, i)
      return (
        // Whether there is a backup is known a moment later. A row must not turn into another one under the pointer.
        <li key={`${i.title} ${i.detail} ${i.recordId ?? i.appId ?? ''}`}><button type="button" disabled={!to} onClick={to} className="group flex w-full gap-3 px-4 py-2.5 text-left transition-colors enabled:hover:bg-ink/5 disabled:cursor-default">
          <Icon size={18} className={cx('mt-[3px] shrink-0', tone)} aria-label={level} />
          <span className="min-w-0 flex-1"><span className="block font-medium">{name && i.title.startsWith(`${name}: `) ? i.title.slice(name.length + 2).replace(/^./, (c) => c.toUpperCase()) : i.title}</span><span className={cx('text-[0.92rem] text-ink2', !short || !to ? 'block' : 'line-clamp-2')}>{i.detail}</span></span>
          {to && <ArrowRight aria-hidden size={16} className="mt-1 shrink-0 text-ink3 transition-[translate,color] group-hover:translate-x-0.5 group-hover:text-ink" />}
        </button></li>
      )
    })}</ul>
  )
}
