import { Check, ClipboardCopy, ShieldAlert } from 'lucide-react'
import { allLeaks, IN_REPO, LEAK_ORDER, LEAK_TEXT, leakIds, leaksOf, leakTask, PUBLIC_RISK } from '../../shared/leaks.ts'
import { isPublic } from '../../shared/live.ts'
import { variablesOf } from '../../shared/lookup.ts'
import type { App, Data, Rec } from '../../shared/model.ts'
import { plural } from '../../shared/text.ts'
import { AppIcon } from './icons.tsx'
import { ReplaceButton } from './replace.tsx'
import { act } from './store.ts'
import { Button, Card, copy, cx, Tag } from './ui.tsx'

/** The same for one app, and a way back for what was marked as fine. */
export function AppLeaks({ app, d }: { app: Rec<App>; d: Data }) {
  const fine = (app.notNeeded ?? []).filter((x) => x.startsWith('leak:'))
  return (
    <>
      <Leaks d={d} list={leaksOf(d, app).map((leak) => ({ app, leak }))} />
      {fine.length > 0 && <p className="text-[0.92rem] text-ink2">You marked {plural(fine.length, 'key')} in such places as fine. <button type="button" className="font-medium text-ink underline underline-offset-2" onClick={() => void act((v) => v.patch<App>(app.id, { notNeeded: app.notNeeded!.filter((x) => !fine.includes(x)) }), 'Shown again')}>Show again</button></p>}
    </>
  )
}

/** Places where others may see a key, with what to do about each. `apps` shows whose they are. */
export function Leaks({ list, apps, d }: { list: ReturnType<typeof allLeaks>; apps?: boolean; d?: Data }) {
  if (!list.length) return null
  return (
    <Card title="Keys that others may see" flush action={<Button small look="quiet" icon={ClipboardCopy} onClick={() => void copy(leakTask(list), 'Copied. Paste it into your AI tool.')}>Copy as a task for AI</Button>}>
      {LEAK_ORDER.map((where) => {
        const open = (app: Rec<App>) => !!d && IN_REPO.includes(where) && isPublic(d, app)
        const mine = list.filter((x) => x.leak.where === where).sort((a, b) => Number(open(b.app)) - Number(open(a.app)))
        const { title, risk, fix } = LEAK_TEXT[where]
        const bad = where !== 'next'
        return mine.length > 0 && (
          <section key={where} aria-label={title} className="border-t border-line px-5 py-4 first-of-type:border-0 first-of-type:pt-1">
            <div className="flex gap-3">
              <span className={cx('grid size-8 shrink-0 place-items-center rounded-lg', bad ? 'bg-danger-soft text-danger' : 'bg-warn-soft text-warn')}><ShieldAlert size={18} aria-hidden /></span>
              <div className="min-w-0"><h3 className="font-semibold">{title}</h3><p className="max-w-[75ch] text-ink2">{risk} {fix}</p>{mine.some((x) => open(x.app)) && <p className="mt-1 max-w-[75ch] font-medium text-danger">{PUBLIC_RISK}</p>}</div>
            </div>
            <ul className="mt-2 sm:ml-11">{mine.map(({ app, leak }) => (
              <li key={app.id + leak.file + leak.what.join()} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
                {apps && <a href={`#/apps/${app.slug}/variables`} className="flex items-center gap-2 font-medium hover:underline"><AppIcon app={app} size={22} />{app.name}</a>}
                {open(app) && <Tag tone="bad">Public repository</Tag>}
                <span className="min-w-0 flex-1 basis-60 font-mono text-[0.88rem] [overflow-wrap:anywhere]">{leak.what.join(', ')}<span className="text-ink2"> in {leak.file}{leak.line ? `:${leak.line}` : ''}</span></span>
                {d && leak.what.slice(0, 2).map((k) => {
                  const saved = variablesOf(d, app.id).filter((s) => s.key === k)
                  const s = saved.find((x) => d.environments.find((e) => e.id === x.environmentId)?.type === 'production') ?? saved[0]
                  return s && <ReplaceButton key={k} text id={s.id} name={`${k} of ${app.name}`} />
                })}
                <Button small look="quiet" icon={Check} className="max-sm:-ml-2" aria-label={`This is fine: ${leak.file}`} onClick={() => void act((v) => v.patch<App>(app.id, { notNeeded: [...new Set([...(app.notNeeded ?? []), ...leakIds(leak)])] }), 'Marked as fine')}>This is fine</Button>
              </li>
            ))}</ul>
          </section>
        )
      })}
      <p className="border-t border-line px-5 py-3 text-[0.92rem] text-ink2">A scan finds these, and the next one notices when they are gone. Only names and places are saved here. To stop a key before it gets into Git, run <code className="font-mono text-[0.87em]">node ~/.vibehangar/cli.mjs guard on</code> in the folder of a project, or in the one with all of them.</p>
    </Card>
  )
}
