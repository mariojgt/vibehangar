import { CONNECTOR_NAME } from '../shared/connectors.ts'
import { isDue, refresh } from '../shared/live.ts'
import type { Vault } from '../shared/vault.ts'

/** Refreshes connected accounts that are due, or the ones asked for. Returns a line about each. */
export async function syncAccounts(vault: Vault, o: { account?: string; now?: boolean } = {}): Promise<string[]> {
  const q = o.account?.toLowerCase()
  const list = vault.data.connections.filter((c) => !q || c.id === o.account || c.name.toLowerCase() === q || c.provider === q)
  if (!list.length) throw new Error(q ? `No connected account is called "${o.account}".` : 'No accounts are connected yet. Connect them in the web app under Accounts.')
  const out: string[] = []
  // One after another, so two refreshes never write at the same time.
  for (const c of list) {
    if (!o.now && !isDue(vault.data, c)) {
      out.push(`${c.name}: read recently, skipped`)
      continue
    }
    const l = await refresh(vault, c.id)
    out.push(l.error ? `${c.name}: failed. ${l.error}` : `${c.name}: ${[`${l.projects.length} projects`, l.alerts.length && `${l.alerts.length} security alerts`, l.costs.length && `costs of ${l.costs.length} months`].filter(Boolean).join(', ')}${c.provider === 'aws' ? ` (${CONNECTOR_NAME.aws} charges $0.01 for this)` : ''}`)
    for (const n of l.notes) out.push(`  ${n}`)
  }
  return out
}
