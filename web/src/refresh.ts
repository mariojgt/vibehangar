import { useSyncExternalStore } from 'react'
import { BY_PROGRAM } from '../../shared/connectors.ts'
import { isDue, refresh } from '../../shared/live.ts'
import type { Connection, Data } from '../../shared/model.ts'
import { getVault, message, redraw, toast, useVaultOrNull } from './store.ts'

/** Ids of the accounts that are being read right now. */
let busy: ReadonlySet<string> = new Set()
const subs = new Set<() => void>()
const mark = (id: string, on: boolean) => {
  const next = new Set(busy)
  if (on) next.add(id)
  else next.delete(id)
  busy = next
  for (const f of subs) f()
}
export const useBusy = (): ReadonlySet<string> => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => busy)

/** Accounts that this page can read by itself. AWS charges for each look, so it is left out of a refresh of everything. */
export const readable = (d: Data): string[] => d.connections.filter((c) => c.provider !== 'aws' && !BY_PROGRAM.has(c.provider)).map((c) => c.id)

/** Reads accounts again, one after another so two refreshes never write at the same time. */
export async function refreshNow(ids: string[], quiet = false): Promise<void> {
  const v = getVault()
  for (const id of ids) {
    if (busy.has(id)) continue
    mark(id, true)
    try {
      const l = await refresh(v, id)
      if (!quiet) toast(l.error ?? `${v.get<Connection>(id)?.name ?? 'Account'} is up to date`, !!l.error)
    } catch (e) {
      if (!quiet) toast(message(e), true)
    } finally {
      mark(id, false)
      redraw()
    }
  }
}

/** While the vault is open, accounts are read again when their data gets old. */
export function useAutoRefresh(): void {
  const vault = useVaultOrNull()
  useSyncExternalStore(
    (f) => {
      const run = () => {
        if (!vault || document.visibilityState !== 'visible' || busy.size) return
        const due = vault.data.connections.filter((c) => !BY_PROGRAM.has(c.provider) && isDue(vault.data, c)).map((c) => c.id)
        if (due.length) void refreshNow(due, true).then(f)
      }
      const first = setTimeout(run, 1500)
      const t = setInterval(run, 60000)
      return () => (clearTimeout(first), clearInterval(t))
    },
    () => 0,
  )
}
