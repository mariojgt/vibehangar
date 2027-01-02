import { useState, type FormEvent } from 'react'
import type { CostsBy } from '../../../shared/costs.ts'
import type { Data } from '../../../shared/model.ts'
import { budgetState } from '../../../shared/budgets.ts'
import { WIDGETS, type Shown } from '../../../shared/widgets.ts'
import { BudgetForm, budgetName } from '../budgets.tsx'
import { say } from '../ledger.tsx'
import { Button, Dialog, Field, Select, Textarea } from '../ui.tsx'
import { BY } from './money.tsx'

/** What can be chosen for one widget, apart from its size. */
export const hasSettings = (w: Shown): boolean => w.type === 'note' || w.type === 'budget' || !!WIDGETS[w.type].app || !!WIDGETS[w.type].by
/** What a widget is called on this dashboard, so that two of the same kind can be told apart. */
export function nameOf(d: Data, w: Shown): string {
  const { name, by } = WIDGETS[w.type]
  const app = d.apps.find((a) => a.id === w.app)
  const own = by ? `Costs by ${BY[(w.by as CostsBy) ?? 'service'] ?? 'service'}` : name
  return app ? `${own}, ${app.name}` : own
}

type Fields = Pick<Shown, 'app' | 'by' | 'budget' | 'text'>
export function SetUp({ d, w, onSave, onClose }: { d: Data; w: Shown; onSave: (w: Shown) => void; onClose: () => void }) {
  const kind = WIDGETS[w.type]
  const must = kind.app === 'must'
  const [v, setV] = useState<Fields>({ app: d.apps.some((a) => a.id === w.app) ? w.app : undefined, by: w.by ?? 'service', budget: w.budget, text: w.text })
  const [fresh, setFresh] = useState(false)
  const budgets = (d.settings.budgets ?? []).flatMap((b) => { const s = budgetState(d, b); return s ? [s] : [] })
  const save = (more: Fields = {}) => {
    const { app, by, budget, text, ...rest } = w
    const x = { ...v, ...more }
    onSave({ ...rest, ...(kind.app && x.app && { app: x.app }), ...(kind.by && { by: x.by }), ...(w.type === 'budget' && x.budget && { budget: x.budget }), ...(w.type === 'note' && x.text?.trim() && { text: x.text.trim() }) })
    onClose()
  }
  if (fresh || (w.type === 'budget' && !budgets.length)) return <BudgetForm d={d} onClose={onClose} onSaved={(id) => save({ budget: id })} />
  const submit = (e: FormEvent) => (e.preventDefault(), save())
  return (
    <Dialog kind="modal" open onClose={onClose} typed={() => (v.text ?? '') !== (w.text ?? '')} title={w.type === 'note' ? 'Note' : kind.name}>
      <form onSubmit={submit} className="space-y-4">
        {kind.app && <Field label="What for"><Select value={v.app ?? ''} required={must} onChange={(e) => setV({ ...v, app: e.target.value || undefined })}><option value="" disabled={must}>{must ? 'Choose an app' : 'All apps together'}</option>{d.apps.filter((a) => a.status !== 'archived' || a.id === v.app).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select></Field>}
        {kind.by && <Field label="Put together by"><Select value={v.by} onChange={(e) => setV({ ...v, by: e.target.value })}>{Object.entries(BY).map(([k, name]) => <option key={k} value={k}>{name}</option>)}</Select></Field>}
        {w.type === 'budget' && <Field label="Which one" hint={<button type="button" className="min-h-6 underline underline-offset-3" onClick={() => setFresh(true)}>Set another budget</button>}><Select value={v.budget ?? ''} onChange={(e) => setV({ ...v, budget: e.target.value || undefined })}><option value="">All of them, the one closest to its limit first</option>{budgets.map((s) => <option key={s.budget.id} value={s.budget.id}>{budgetName(s)}, {say(s.limit, d.settings.currency)} a month</option>)}</Select></Field>}
        {w.type === 'note' && <Field label="Text" hint="Do not write keys or passwords here. Your AI tools can read a note."><Textarea rows={6} maxLength={4000} value={v.text ?? ''} onChange={(e) => setV({ ...v, text: e.target.value })} /></Field>}
        <div className="flex justify-end gap-2 pt-1"><Button look="quiet" onClick={onClose}>Cancel</Button><Button look="primary" type="submit">Save</Button></div>
      </form>
    </Dialog>
  )
}
