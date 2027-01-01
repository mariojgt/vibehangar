import { History as HistoryIcon, RotateCcw } from 'lucide-react'
import { useState } from 'react'
import type { Revision } from '../../shared/api.ts'
import { act, getVault, message, toast } from './store.ts'
import { ago, Button } from './ui.tsx'

/** Earlier versions of one record, so an overwritten value can be brought back. */
export function History({ id, onRestored }: { id: string; onRestored: () => void }) {
  const [list, setList] = useState<Revision[] | null>(null)
  const load = () => void getVault().api.json<Revision[]>('GET', `/revisions?id=${id}`).then(setList, (e: unknown) => toast(message(e), true))
  const restore = async (rev: number) => {
    const ok = await act(async (v) => {
      await v.api.json('POST', '/revisions/restore', { items: [{ id, rev }] })
      await v.sync()
    }, 'Earlier version restored')
    if (ok) onRestored()
  }
  if (!list) return <Button look="quiet" small icon={HistoryIcon} className="-ml-2" onClick={load}>Earlier versions</Button>
  return (
    <section aria-label="Earlier versions" className="border-t border-line pt-3">
      <h3 className="mb-1 font-semibold">Earlier versions</h3>
      {list.length ? (
        <ul>{list.map((r) => (
          <li key={r.rev} className="flex items-center gap-3 py-0.5"><span className="min-w-0 flex-1 truncate text-ink2">Saved {ago(r.at)} by {r.by}</span><Button look="quiet" small icon={RotateCcw} onClick={() => void restore(r.rev)}>Restore</Button></li>
        ))}</ul>
      ) : <p className="text-ink2">This is the first version.</p>}
    </section>
  )
}
