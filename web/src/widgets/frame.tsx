import { createContext, use, type ReactNode } from 'react'
import type { AuditCount, AuditEntry, TokenInfo } from '../../../shared/api.ts'
import type { Data } from '../../../shared/model.ts'
import type { Shown } from '../../../shared/widgets.ts'
import { AppIcon } from '../icons.tsx'
import { go } from '../store.ts'
import { Button, cx } from '../ui.tsx'

/** `setUp` opens the settings of this widget, for one that cannot show anything without them. */
export interface WidgetProps { d: Data; w: Shown; setUp: () => void }

/** What the server knows and the vault does not. Read once for all widgets. */
export interface Feeds { counts: AuditCount[] | null; tokens: TokenInfo[] | null; log: AuditEntry[] | null }
export const FeedsContext = createContext<Feeds>({ counts: null, tokens: null, log: null })
export const useFeeds = (): Feeds => use(FeedsContext)

export function Frame({ d, w, title, action, flush, children }: Pick<WidgetProps, 'd' | 'w'> & { title: string; action?: ReactNode; flush?: boolean; children: ReactNode }) {
  const app = d.apps.find((a) => a.id === w.app)
  return (
    <section className="@container flex min-w-0 flex-col rounded-2xl bg-surface shadow-card">
      <header className="flex min-h-13 shrink-0 items-center justify-between gap-3 pt-2 pr-3 pl-5">
        <h2 className="flex min-w-0 items-center gap-2 font-display text-[1.15rem] font-semibold tracking-[-0.005em]">{app && <span title={app.name}><AppIcon app={app} size={24} /></span>}<span className="truncate">{title}{app && title !== app.name && <span className="sr-only"> of {app.name}</span>}</span></h2>
        {action}
      </header>
      <div className={cx('flex min-h-0 flex-1 flex-col', flush ? 'pb-2' : 'px-5 pt-1 pb-5')}>{children}</div>
    </section>
  )
}

/** Nothing to show yet, and the next step. Inside a flush frame it brings its own margin. */
export function Nothing({ children, button, to, flush }: { children: ReactNode; button?: string; to?: string | (() => void); flush?: boolean }) {
  return (
    <div className={cx('flex flex-1 flex-col items-start gap-3', flush && 'px-5 pb-3')}>
      <p className="max-w-[56ch] text-ink2">{children}</p>
      {button && <Button small onClick={() => (typeof to === 'function' ? to() : go(to!))}>{button}</Button>}
    </div>
  )
}
/** The way to the page that has all of it. */
export const SeeAll = ({ to, children = 'See all' }: { to: string; children?: string }) => <Button look="quiet" small onClick={() => go(to)}>{children}</Button>
